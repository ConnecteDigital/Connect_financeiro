-- Migration v56 — Técnico edita o atendimento que já encerrou (sem OS):
-- retorno resolvido, orçamento, não aprovou, pagou só a taxa etc.
--
--  • tecnico_update_visit_notes(chamado, texto): troca a descrição /
--    observação do último atendimento encerrado do chamado. O técnico só
--    mexe nos chamados dele (mesma regra de iniciar/encerrar).
--
-- Rode DEPOIS da v55. Pode rodar de novo.

create or replace function tecnico_update_visit_notes(p_call_id uuid, p_notes text)
returns void
language plpgsql security definer set search_path = public as $$
declare
  v_call calls%rowtype;
  v_visit uuid;
begin
  v_call := _can_work_call(p_call_id);
  select id into v_visit from service_visits
  where call_id = p_call_id and finished_at is not null
  order by finished_at desc limit 1;
  if v_visit is null then raise exception 'Esse chamado ainda não tem atendimento encerrado.'; end if;
  update service_visits set notes = nullif(trim(coalesce(p_notes, '')), '') where id = v_visit;
end;
$$;

revoke all on function tecnico_update_visit_notes(uuid, text) from public, anon;
grant execute on function tecnico_update_visit_notes(uuid, text) to authenticated;

notify pgrst, 'reload schema';

-- Conferir
select 'v56 ok' as resultado, count(*) as funcao from pg_proc where proname = 'tecnico_update_visit_notes';
