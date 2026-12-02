-- Migration v49 — Eletromark: a % do técnico na peça vale pra toda OS.
--
-- Na v48 a peça só saía da comissão do técnico quando o chamado era um
-- RETORNO lançado pelo botão "Retorno". Retorno lançado como chamado comum
-- (valor R$ 0 e peça de R$ 219,70, por exemplo) ficava com comissão zero e a
-- empresa pagava 100% da peça. Agora, em qualquer OS da Eletromark:
--   comissão = % × (valor − peças − Uber − taxa da maquininha)
-- e pode ficar negativa (ex.: R$ 0 − R$ 219,70 → − R$ 54,93 com 25%).
--
-- Rode DEPOIS da v48. Pode rodar de novo.

create or replace function _sync_os_auto_expenses_core(p_service_order_id uuid)
returns void
language plpgsql security definer set search_path = public as $$
declare
  v_so service_orders%rowtype;
  v_call calls%rowtype;
  v_aux auxiliaries%rowtype;
  v_aux_id uuid;
  v_label text;
  v_card numeric;
  v_fee numeric;
  v_card_pending boolean;
  v_base numeric;
  v_pct numeric;
  v_is_return boolean;
  v_ret_service numeric;
  v_uber_tec boolean;
  v_tec_id uuid;
  v_tec_name text;
  v_holiday boolean;
  v_share boolean;
  v_amt numeric;
  v_line uuid;
begin
  select * into v_so from service_orders where id = p_service_order_id;
  if not found then return; end if;
  select * into v_call from calls where id = v_so.call_id;

  v_label := coalesce(v_so.os_number, '') || ' — ' || coalesce(v_call.contact_name, 'chamado');

  perform _sync_auto_expense(v_so.tenant_id, v_so.id, 'Peças', null,
    v_so.parts_cost, v_so.date, 'Peça utilizada ' || v_label);

  -- Uber: na Eletromark (uber_reimburse) quem paga é o técnico → a linha
  -- vai pra ele (volta no acerto). Nos outros, é saída da empresa.
  select coalesce((call_form_config ->> 'uber_reimburse')::boolean, false) into v_uber_tec
  from tenants where id = v_so.tenant_id;
  v_tec_id := case when v_uber_tec then coalesce(v_so.auxiliary_id, v_call.technician_id) end;
  delete from expenses
  where source_service_order_id = v_so.id and category = 'Uber'
    and auxiliary_id is not null and auxiliary_id is distinct from v_tec_id;
  if v_tec_id is not null then
    perform _sync_auto_expense(v_so.tenant_id, v_so.id, 'Uber', null, 0, v_so.date, '');
    select name into v_tec_name from auxiliaries where id = v_tec_id;
    perform _sync_auto_expense(v_so.tenant_id, v_so.id, 'Uber', v_tec_id,
      v_so.uber_cost, v_so.date, 'Reembolso Uber — ' || coalesce(v_tec_name, 'técnico') || ' ' || v_label);
  else
    perform _sync_auto_expense(v_so.tenant_id, v_so.id, 'Uber', null,
      v_so.uber_cost, v_so.date, 'Uber (entrega de peça) ' || v_label);
  end if;

  v_card := _os_card_gross(v_so);
  v_card_pending := v_card > 0 and v_so.card_net_value is null;
  v_fee := case when v_card > 0 and v_so.card_net_value is not null
                then greatest(v_card - v_so.card_net_value, 0) else 0 end;
  perform _sync_auto_expense(v_so.tenant_id, v_so.id, 'Taxa Maquininha', null,
    v_fee, v_so.date, 'Taxa da maquininha ' || v_label);

  v_is_return := v_call.status = 'retorno' or v_call.return_of_call_id is not null;
  v_ret_service := coalesce(v_so.return_service_value, 0);

  -- Peça paga pela metade de cada um (return_parts_share, Eletromark):
  -- em QUALQUER OS (retorno pelo botão "Retorno" ou chamado normal com valor
  -- zerado/menor que a peça) a peça sai da base, e a comissão pode ficar
  -- negativa — o técnico paga a % dele da peça e a empresa o resto.
  select coalesce((call_form_config ->> 'return_parts_share')::boolean, false) into v_share
  from tenants where id = v_so.tenant_id;

  v_aux_id := case
    when v_card_pending then null
    when v_share then coalesce(v_so.auxiliary_id, v_call.technician_id)
    when v_is_return and v_ret_service <= 0 then null
    else coalesce(v_so.auxiliary_id, v_call.technician_id) end;

  delete from expenses
  where source_service_order_id = v_so.id and category = 'Pessoal'
    and auxiliary_id is not null and auxiliary_id is distinct from v_aux_id;

  if v_aux_id is not null then
    select * into v_aux from auxiliaries where id = v_aux_id;
    -- Domingo/feriado (percentage_holiday) > fora do horário > comercial
    v_holiday := _is_holiday_or_sunday(v_so.tenant_id, v_so.date);
    v_pct := case
      when v_holiday and v_aux.percentage_holiday is not null then v_aux.percentage_holiday
      when v_so.after_hours and v_aux.percentage_after_hours is not null then v_aux.percentage_after_hours
      else coalesce(v_aux.percentage, 0) end;
    v_label := 'Comissão — ' || coalesce(v_aux.name, 'técnico')
        || case when v_is_return then ' (retorno)' else '' end
        || case when v_holiday and v_aux.percentage_holiday is not null then ' (domingo/feriado) '
                when v_so.after_hours then ' (fora do horário) ' else ' ' end
        || v_label;

    if v_share then
      v_base := coalesce(v_so.total_value, 0) - coalesce(v_so.parts_cost, 0)
                - coalesce(v_so.uber_cost, 0) - v_fee;
      v_amt := round(v_base * v_pct / 100, 2);
      select id into v_line from expenses
      where source_service_order_id = v_so.id and category = 'Pessoal' and auxiliary_id = v_aux_id limit 1;
      if v_amt = 0 then
        if v_line is not null then delete from expenses where id = v_line; end if;
      elsif v_line is not null then
        update expenses set amount = v_amt, due_date = v_so.date, description = v_label where id = v_line;
      else
        insert into expenses (tenant_id, description, category, amount, type, status, due_date, source_service_order_id, auxiliary_id)
        values (v_so.tenant_id, v_label, 'Pessoal', v_amt, 'avulso', 'pendente', v_so.date, v_so.id, v_aux_id);
      end if;
    else
      v_base := case when v_is_return
        then greatest(v_ret_service - coalesce(v_so.uber_cost, 0) - v_fee, 0)
        else greatest(coalesce(v_so.total_value, 0) - coalesce(v_so.parts_cost, 0)
                      - coalesce(v_so.uber_cost, 0) - v_fee, 0) end;
      perform _sync_auto_expense(v_so.tenant_id, v_so.id, 'Pessoal', v_aux_id,
        round(v_base * v_pct / 100, 2), v_so.date, v_label);
    end if;
  end if;
end;
$$;

revoke all on function _sync_os_auto_expenses_core(uuid) from public, anon, authenticated;

notify pgrst, 'reload schema';

-- Recalcula as OS da Eletromark em que a peça é maior que o valor (comissão
-- ainda não paga) e mostra como ficaram
do $$
declare
  r record;
  v_tenant uuid := (select id from tenants where slug = 'eletromark-refrigeracoes');
begin
  for r in
    select so.id from service_orders so
    where so.tenant_id = v_tenant
      and coalesce(so.total_value, 0) - coalesce(so.parts_cost, 0) - coalesce(so.uber_cost, 0) < 0
      and not exists (select 1 from expenses e where e.source_service_order_id = so.id
                      and e.category = 'Pessoal' and e.status = 'pago')
  loop
    perform _sync_os_auto_expenses_core(r.id);
  end loop;
end $$;

select so.os_number as os, so.date as dia, coalesce(c.contact_name, '') as cliente,
  so.total_value as valor, so.parts_cost as pecas,
  (select sum(amount) from expenses e where e.source_service_order_id = so.id and e.category = 'Pessoal') as comissao_tecnico
from service_orders so
join calls c on c.id = so.call_id
where so.tenant_id = (select id from tenants where slug = 'eletromark-refrigeracoes')
  and coalesce(so.total_value, 0) - coalesce(so.parts_cost, 0) - coalesce(so.uber_cost, 0) < 0
order by so.date desc;
