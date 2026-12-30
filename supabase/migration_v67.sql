-- v67: de onde veio o ponto do chamado no mapa (Rodrigues)
--   call_geo_source: 'manual' = alguém marcou/conferiu o pino no mapa
--                    'google' = o app salvou sozinho o número achado pelo Google
-- Assim a tela mostra "Local conferido no mapa" ou "Número achado pelo Google".

alter table calls add column if not exists call_geo_source text;

-- Pino corrigido pelo chamado (técnico ou gestor) é sempre conferido por uma pessoa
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
  update calls set call_lat = p_lat, call_lng = p_lng, call_geo_confirmed = true, call_geo_source = 'manual' where id = p_call_id;
end;
$$;

grant execute on function set_call_location(uuid, double precision, double precision) to authenticated;

notify pgrst, 'reload schema';

select 'v67 ok' as resultado,
  (select count(*) from information_schema.columns where table_name = 'calls' and column_name = 'call_geo_source') as coluna;
