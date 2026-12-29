-- v66: local exato do chamado no mapa (Rodrigues)
-- O Waze recebia só o texto do endereço e às vezes escolhia outra rua.
-- Agora o gestor marca/confirma o ponto no mapa ao agendar e o Waze abre
-- direto nas coordenadas.
--   call_lat / call_lng: o ponto
--   call_geo_confirmed: true quando alguém conferiu o pino no mapa

alter table calls add column if not exists call_lat double precision;
alter table calls add column if not exists call_lng double precision;
alter table calls add column if not exists call_geo_confirmed boolean not null default false;

-- Corrigir o local depois (técnico no cliente ou gestor), sem mexer no resto do chamado
create or replace function set_call_location(p_call_id uuid, p_lat double precision, p_lng double precision)
returns void
language plpgsql security definer set search_path = public as $$
declare
  v_call calls%rowtype;
begin
  if p_lat is null or p_lng is null or p_lat not between -35 and 6 or p_lng not between -75 and -30 then
    raise exception 'local inválido';
  end if;
  select * into v_call from calls where id = p_call_id and tenant_id = my_tenant_id();
  if not found then raise exception 'chamado não encontrado'; end if;
  if my_role() = 'tecnico' and v_call.technician_id is distinct from my_auxiliary_id() then
    raise exception 'sem permissão';
  end if;
  update calls set call_lat = p_lat, call_lng = p_lng, call_geo_confirmed = true where id = p_call_id;
end;
$$;

grant execute on function set_call_location(uuid, double precision, double precision) to authenticated;

notify pgrst, 'reload schema';

select 'v66 ok' as resultado,
  (select count(*) from information_schema.columns where table_name = 'calls' and column_name in ('call_lat', 'call_lng', 'call_geo_confirmed')) as colunas,
  (select count(*) from pg_proc where proname = 'set_call_location') as funcao;
