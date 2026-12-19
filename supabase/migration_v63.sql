-- v63: vários aparelhos no mesmo atendimento (Rodrigues)
--  • calls.group_id: os chamados agendados juntos (mesmo cliente, local e
--    horário, um por aparelho) têm o mesmo group_id
--  • calls.quote_description / quote_value: o orçamento que o técnico passou
--    quando o cliente NÃO aprovou (sai na nota e fica guardado no chamado)
--  • flag quote_on_refusal: mostra os campos do orçamento no "Não aprovado"

alter table calls add column if not exists group_id uuid;
alter table calls add column if not exists quote_description text;
alter table calls add column if not exists quote_value numeric;
create index if not exists calls_group_id_idx on calls (group_id) where group_id is not null;

create or replace function set_call_quote(p_call_id uuid, p_description text, p_value numeric)
returns void
language plpgsql security definer set search_path = public as $$
declare
  v_call calls%rowtype;
begin
  select * into v_call from calls where id = p_call_id and tenant_id = my_tenant_id();
  if not found then raise exception 'chamado não encontrado'; end if;
  if my_role() = 'tecnico' and v_call.technician_id is distinct from my_auxiliary_id() then
    raise exception 'sem permissão';
  end if;
  update calls set
    quote_description = nullif(trim(coalesce(p_description, '')), ''),
    quote_value = case when coalesce(p_value, 0) > 0 then p_value else null end
  where id = p_call_id;
end;
$$;

grant execute on function set_call_quote(uuid, text, numeric) to authenticated;

update tenants
set call_form_config = coalesce(call_form_config, '{}'::jsonb) || '{"quote_on_refusal": true, "multi_appliance": true}'::jsonb
where slug = 'rodrigues-refrigeracao';

notify pgrst, 'reload schema';

select 'v63 ok' as resultado,
  (select count(*) from information_schema.columns where table_name = 'calls' and column_name in ('group_id', 'quote_description', 'quote_value')) as colunas,
  (select count(*) from pg_proc where proname = 'set_call_quote') as funcao,
  (select (call_form_config ->> 'multi_appliance') from tenants where slug = 'rodrigues-refrigeracao') as rodrigues;
