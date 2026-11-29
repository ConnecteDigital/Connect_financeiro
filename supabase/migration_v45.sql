-- Migration v45 — Eletromark: Uber pago pelo técnico volta pra ele no acerto.
--
-- No fechamento do serviço o técnico informa o Uber que pagou. Na Eletromark
-- (call_form_config.uber_reimburse = true) esse valor vira "Reembolso Uber"
-- na comissão DELE (pago no acerto do dia, junto com a comissão), em vez de
-- uma saída solta de Uber da empresa. A conta da comissão não muda: o Uber
-- continua saindo da base antes da % (como a peça).
-- Na Rodrigues nada muda.
--
-- Rode DEPOIS da v44. Pode rodar de novo sem duplicar nada.

-- Mesma função da v34, só muda o bloco do Uber.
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

  v_aux_id := case
    when v_is_return and v_ret_service <= 0 then null
    when v_card_pending then null
    else coalesce(v_so.auxiliary_id, v_call.technician_id) end;

  delete from expenses
  where source_service_order_id = v_so.id and category = 'Pessoal'
    and auxiliary_id is not null and auxiliary_id is distinct from v_aux_id;

  if v_aux_id is not null then
    select * into v_aux from auxiliaries where id = v_aux_id;
    v_pct := case when v_so.after_hours and v_aux.percentage_after_hours is not null
                  then v_aux.percentage_after_hours
                  else coalesce(v_aux.percentage, 0) end;
    v_base := case when v_is_return
      then greatest(v_ret_service - coalesce(v_so.uber_cost, 0) - v_fee, 0)
      else greatest(coalesce(v_so.total_value, 0) - coalesce(v_so.parts_cost, 0)
                    - coalesce(v_so.uber_cost, 0) - v_fee, 0) end;
    perform _sync_auto_expense(v_so.tenant_id, v_so.id, 'Pessoal', v_aux_id,
      round(v_base * v_pct / 100, 2), v_so.date,
      'Comissão — ' || coalesce(v_aux.name, 'técnico')
        || case when v_is_return then ' (retorno)' else '' end
        || case when v_so.after_hours then ' (fora do horário) ' else ' ' end
        || v_label);
  end if;
end;
$$;

revoke all on function _sync_os_auto_expenses_core(uuid) from public, anon, authenticated;

-- Liga pra Eletromark
update tenants
set call_form_config = coalesce(call_form_config, '{}'::jsonb) || jsonb_build_object('uber_reimburse', true)
where slug = 'eletromark-refrigeracoes';

-- Refaz as OS da Eletromark que têm Uber (comissão ainda não paga)
do $$
declare
  r record;
begin
  for r in select so.id from service_orders so
           where so.tenant_id = (select id from tenants where slug = 'eletromark-refrigeracoes')
             and coalesce(so.uber_cost, 0) > 0 loop
    perform _sync_os_auto_expenses_core(r.id);
  end loop;
end $$;

notify pgrst, 'reload schema';

-- Conferir
with t as (select id from tenants where slug = 'eletromark-refrigeracoes')
select 'v45 ok' as resultado,
  (select call_form_config ->> 'uber_reimburse' from tenants where id = (select id from t)) as uber_volta_pro_tecnico,
  (select count(*) from expenses where tenant_id = (select id from t) and category = 'Uber' and auxiliary_id is not null) as reembolsos_uber;
