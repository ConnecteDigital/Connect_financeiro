-- Migration v58 — Rodrigues: motivo "Não tinha defeito (sem cobrança)" pro
-- técnico ao encerrar serviço não aprovado (cliente antigo, não cobra a
-- visita). Igual ao da Eletromark: não cobra taxa nem serviço e aparece com a
-- etiqueta "Sem defeito · sem cobrança" nas listas do técnico.
-- Pode rodar de novo.

update tenants
set call_form_config = coalesce(call_form_config, '{}'::jsonb) || jsonb_build_object('reason_sem_defeito', true)
where slug = 'rodrigues-refrigeracao';

-- Conferir
select slug, call_form_config ->> 'reason_sem_defeito' as nao_tinha_defeito
from tenants where slug = 'rodrigues-refrigeracao';
