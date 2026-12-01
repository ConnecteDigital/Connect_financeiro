-- Migration v48 — Eletromark: retorno com peça, domingo/feriado e "Não tinha defeito".
--
-- 1. RETORNO COM PEÇA (call_form_config.return_parts_share = true)
--    No retorno a peça sai da base da comissão igual num serviço normal:
--      base = valor recebido − peças − Uber − taxa da maquininha
--    Ex.: retorno em garantia, peça de R$ 80, cliente não pagou nada →
--    − R$ 20 na comissão do técnico (25%). Com serviço cobrado, a % é sobre
--    (serviço − peça). Retorno "Resolvido" (sem OS) continua sem nada.
--
-- 2. DOMINGO E FERIADO (auxiliaries.percentage_holiday)
--    Comissão própria em domingo e feriado (o gestor define em
--    Configurações; começa em 35% nos técnicos da Eletromark). Vale pra
--    serviço e pra taxa de visita. Feriados nacionais calculados sozinhos
--    (inclusive Carnaval, Sexta-feira Santa e Corpus Christi) + os da
--    cidade em call_form_config.holidays (Eletromark: 15/08 e 08/12, BH).
--
-- 3. "NÃO TINHA DEFEITO" (call_form_config.reason_sem_defeito = true)
--    Novo motivo do técnico ao encerrar serviço não aprovado (vira
--    "não aprovou", igual ao "não tem conserto").
--
-- Na Rodrigues nada muda (as chaves acima só são ligadas na Eletromark e a
-- coluna nova fica vazia).
-- Rode DEPOIS da v47. Pode rodar de novo.

alter table auxiliaries add column if not exists percentage_holiday numeric;

-- Domingo de Páscoa (algoritmo de Meeus/Jones/Butcher)
create or replace function _easter(p_year int)
returns date
language plpgsql immutable as $$
declare
  a int := p_year % 19; b int := p_year / 100; c int := p_year % 100;
  d int; e int; f int; g int; h int; i int; k int; l int; m int; mon int; dy int;
begin
  d := b / 4; e := b % 4; f := (b + 8) / 25; g := (b - f + 1) / 3;
  h := (19 * a + b - d - g + 15) % 30; i := c / 4; k := c % 4;
  l := (32 + 2 * e + 2 * i - h - k) % 7; m := (a + 11 * h + 22 * l) / 451;
  mon := (h + l - 7 * m + 114) / 31; dy := ((h + l - 7 * m + 114) % 31) + 1;
  return make_date(p_year, mon, dy);
end;
$$;

-- Domingo, feriado nacional ou feriado da empresa (call_form_config.holidays)
create or replace function _is_holiday_or_sunday(p_tenant uuid, p_day date)
returns boolean
language plpgsql stable security definer set search_path = public as $$
declare
  v_easter date;
  v_list jsonb;
begin
  if p_day is null then return false; end if;
  if extract(dow from p_day) = 0 then return true; end if;
  if to_char(p_day, 'MM-DD') in ('01-01','04-21','05-01','09-07','10-12','11-02','11-15','11-20','12-25') then return true; end if;
  v_easter := _easter(extract(year from p_day)::int);
  if p_day in (v_easter - 48, v_easter - 47, v_easter - 2, v_easter + 60) then return true; end if;
  select call_form_config -> 'holidays' into v_list from tenants where id = p_tenant;
  if v_list is not null and jsonb_typeof(v_list) = 'array' then
    return exists (
      select 1 from jsonb_array_elements_text(v_list) h
      where h = to_char(p_day, 'DD/MM') or h = to_char(p_day, 'YYYY-MM-DD')
    );
  end if;
  return false;
end;
$$;

-- ─── Comissão da OS (mesma da v45 + retorno com peça + domingo/feriado) ───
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

  -- Retorno com peça (return_parts_share, Eletromark): a peça sai da base
  -- como num serviço normal, então o técnico paga a % dela mesmo sem
  -- serviço cobrado (a comissão do retorno pode ficar negativa)
  select coalesce((call_form_config ->> 'return_parts_share')::boolean, false) into v_share
  from tenants where id = v_so.tenant_id;
  v_share := v_share and v_is_return;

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

-- ─── Comissão da taxa de visita (mesma da v44 + domingo/feriado) ──────────
create or replace function _sync_visit_fee_commission(p_call calls)
returns void
language plpgsql security definer set search_path = public as $$
declare
  v_on boolean;
  v_tag text := 'taxa-visita:' || p_call.id;
  v_aux auxiliaries%rowtype;
  v_pct numeric;
  v_amount numeric;
  v_day date := coalesce(p_call.scheduled_date, p_call.date);
  v_desc text;
begin
  select coalesce((call_form_config ->> 'visit_fee_commission')::boolean, false) into v_on
  from tenants where id = p_call.tenant_id;

  if p_call.technician_id is not null then
    select * into v_aux from auxiliaries where id = p_call.technician_id;
  end if;
  -- Domingo/feriado (percentage_holiday) vale também pra taxa de visita
  v_pct := case when p_call.technician_id is not null and v_aux.percentage_holiday is not null
                     and _is_holiday_or_sunday(p_call.tenant_id, v_day) then v_aux.percentage_holiday
                else coalesce(v_aux.percentage, 0) end;
  v_amount := round(coalesce(p_call.visit_fee, 0) * v_pct / 100, 2);

  if not coalesce(v_on, false) or p_call.status is distinct from 'pagou_somente_visita'
     or p_call.technician_id is null or v_amount <= 0 then
    delete from expenses where tenant_id = p_call.tenant_id and notes = v_tag and status = 'pendente';
    return;
  end if;

  v_desc := 'Comissão taxa de visita (' || trim_scale(v_pct)::text || '%) — ' || coalesce(v_aux.name, 'técnico')
            || ' ' || coalesce(nullif(p_call.call_number, ''), '') || ' ' || to_char(v_day, 'DD/MM');
  update expenses set amount = v_amount, auxiliary_id = p_call.technician_id, due_date = v_day, description = v_desc
  where tenant_id = p_call.tenant_id and notes = v_tag and status = 'pendente';
  if not found and not exists (select 1 from expenses where tenant_id = p_call.tenant_id and notes = v_tag) then
    insert into expenses (tenant_id, description, category, amount, type, status, due_date, auxiliary_id, notes)
    values (p_call.tenant_id, v_desc, 'Pessoal', v_amount, 'avulso', 'pendente', v_day, p_call.technician_id, v_tag);
  end if;
end;
$$;


-- ─── Encerrar serviço (mesma da v41 + 'sem_defeito') ──────────────────────
create or replace function finish_service_visit(
  p_call_id uuid, p_outcome text, p_notes text default null,
  p_new_date date default null, p_new_time time default null
) returns service_visits
language plpgsql security definer set search_path = public as $$
declare
  v_call calls%rowtype;
  v_visit service_visits%rowtype;
begin
  if p_outcome not in ('aprovado','aprovado_reagendado','resolvido','orcamento','remarcado','faltou_peca','cliente_ausente',
                       'nao_aprovou','sem_conserto','sem_defeito','pagou_somente_visita','outro') then
    raise exception 'resultado inválido';
  end if;
  if p_outcome = 'aprovado_reagendado' and p_new_date is null then
    raise exception 'informe a nova data do serviço';
  end if;
  v_call := _can_work_call(p_call_id);
  if p_outcome = 'resolvido' then
    if v_call.return_of_call_id is null then raise exception '"Resolvido" é só pra retorno'; end if;
    if nullif(trim(coalesce(p_notes, '')), '') is null then raise exception 'descreva o que foi resolvido'; end if;
  end if;

  update service_visits
  set finished_at = now(), outcome = p_outcome, notes = nullif(trim(coalesce(p_notes, '')), '')
  where call_id = p_call_id and finished_at is null
  returning * into v_visit;
  if not found then raise exception 'nenhum serviço em andamento neste chamado'; end if;

  if p_outcome in ('aprovado', 'resolvido') then
    update calls
    set status = case when v_call.return_of_call_id is not null then 'retorno' else 'aprovado' end
    where id = p_call_id;
  elsif p_outcome in ('orcamento','nao_aprovou','pagou_somente_visita') then
    update calls set status = p_outcome where id = p_call_id;
  elsif p_outcome in ('sem_conserto', 'sem_defeito') then
    update calls set status = 'nao_aprovou' where id = p_call_id;
  elsif p_new_date is not null then
    update calls
    set status = 'agendado', scheduled_date = p_new_date,
        scheduled_time = coalesce(p_new_time, scheduled_time)
    where id = p_call_id;
  end if;

  return v_visit;
end;
$$;

grant execute on function finish_service_visit(uuid, text, text, date, time) to authenticated;

-- ─── Liga pra Eletromark ──────────────────────────────────────────────────
update tenants
set call_form_config = coalesce(call_form_config, '{}'::jsonb) || jsonb_build_object(
  'return_parts_share', true,
  'reason_sem_defeito', true,
  'holidays', coalesce(call_form_config -> 'holidays', '["15/08", "08/12"]'::jsonb)
)
where slug = 'eletromark-refrigeracoes';

-- 35% em domingo e feriado pros técnicos da Eletromark que ainda não têm
update auxiliaries set percentage_holiday = 35
where tenant_id = (select id from tenants where slug = 'eletromark-refrigeracoes')
  and type = 'tecnico' and percentage_holiday is null;

-- Recalcula as OS da Eletromark que mudam (retornos e serviços de domingo/
-- feriado), só as que a comissão ainda não foi paga
do $$
declare
  r record;
  vc calls%rowtype;
  v_tenant uuid := (select id from tenants where slug = 'eletromark-refrigeracoes');
begin
  for r in
    select so.id from service_orders so
    join calls c on c.id = so.call_id
    where so.tenant_id = v_tenant
      and (c.return_of_call_id is not null or _is_holiday_or_sunday(v_tenant, so.date))
      and not exists (select 1 from expenses e where e.source_service_order_id = so.id
                      and e.category = 'Pessoal' and e.status = 'pago')
  loop
    perform _sync_os_auto_expenses_core(r.id);
  end loop;
  for vc in
    select * from calls
    where tenant_id = v_tenant and status = 'pagou_somente_visita'
      and _is_holiday_or_sunday(v_tenant, coalesce(scheduled_date, date))
  loop
    perform _sync_visit_fee_commission(vc);
  end loop;
end $$;

notify pgrst, 'reload schema';

-- Conferir
select 'v48 ok' as resultado,
  _is_holiday_or_sunday(null, date '2026-11-29') as domingo_29_11,
  _is_holiday_or_sunday(null, date '2027-02-09') as carnaval_2027,
  (select string_agg(name || ' ' || coalesce(percentage_holiday::text, '-') || '%', ', ')
     from auxiliaries where tenant_id = (select id from tenants where slug = 'eletromark-refrigeracoes') and type = 'tecnico') as domingo_feriado,
  (select call_form_config -> 'holidays' from tenants where slug = 'eletromark-refrigeracoes') as feriados_da_cidade;
