-- Migration v59 — Técnico muda o resultado direto pro motivo certo:
-- "Não aprovou" abre as opções Cliente não aprovou / Não tem conserto /
-- Não tinha defeito (sem cobrança).
--
--  • tecnico_change_outcome agora aceita 'sem_conserto' e 'sem_defeito':
--    o chamado fica "não aprovou" e o atendimento guarda o motivo (é o que
--    mostra a etiqueta "Sem conserto" / "Sem defeito · sem cobrança").
--  • O resto é igual à v34.
--
-- Rode DEPOIS da v58. Pode rodar de novo.

create or replace function tecnico_change_outcome(p_call_id uuid, p_status text)
returns calls
language plpgsql security definer set search_path = public as $$
declare
  v_call calls%rowtype;
  v_status text;
begin
  if p_status not in ('aprovado','orcamento','nao_aprovou','sem_conserto','sem_defeito','pagou_somente_visita','agendado') then
    raise exception 'resultado inválido';
  end if;
  v_status := case when p_status in ('sem_conserto','sem_defeito') then 'nao_aprovou' else p_status end;
  v_call := _can_work_call(p_call_id);
  if v_call.status not in ('aprovado','orcamento','nao_aprovou','pagou_somente_visita','retorno') then
    raise exception 'este chamado ainda não foi encerrado';
  end if;
  if exists (select 1 from service_orders where call_id = p_call_id) and v_status <> 'aprovado' then
    raise exception 'este chamado já tem OS lançada; peça pro escritório alterar';
  end if;

  -- A última visita passa a mostrar o resultado (e o motivo) certo
  update service_visits
  set outcome = case when p_status = 'agendado' then 'outro' else p_status end,
      notes = case when p_status = 'agendado'
                   then coalesce(notes || ' · ', '') || 'Resultado marcado por engano; voltou pra agendado'
                   else notes end
  where id = (select id from service_visits
              where call_id = p_call_id and finished_at is not null
              order by finished_at desc limit 1);

  update calls
  set status = case when v_status = 'aprovado' and v_call.return_of_call_id is not null then 'retorno' else v_status end
  where id = p_call_id
  returning * into v_call;
  return v_call;
end;
$$;

grant execute on function tecnico_change_outcome(uuid, text) to authenticated;

notify pgrst, 'reload schema';

select 'v59 ok' as resultado;
