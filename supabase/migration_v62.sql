-- Migration v62 — Endereço do chamado com CEP e estado, pro mapa achar o
-- lugar certo (o Waze, só com rua/bairro/cidade, às vezes levava pra uma rua
-- de mesmo nome em outro bairro ou cidade vizinha).
--
--  • calls.call_cep e calls.call_state: guardados ao agendar (vêm do CEP)
--  • Chamados antigos: copia do cadastro do cliente quando tem
--
-- Vale pra todas as contas. Pode rodar de novo.

alter table calls add column if not exists call_cep text;
alter table calls add column if not exists call_state text;

update calls c
set call_cep = coalesce(c.call_cep, nullif(cl.cep, '')),
    call_state = coalesce(c.call_state, nullif(cl.state, ''))
from clients cl
where cl.id = c.client_id and (c.call_cep is null or c.call_state is null)
  and (nullif(cl.cep, '') is not null or nullif(cl.state, '') is not null);

notify pgrst, 'reload schema';

-- Conferir
select 'v62 ok' as resultado,
  (select count(*) from information_schema.columns where table_name = 'calls' and column_name in ('call_cep', 'call_state')) as colunas,
  (select count(*) from calls where call_cep is not null) as chamados_com_cep;
