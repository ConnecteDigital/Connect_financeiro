-- Eletromark: na fila do técnico, o próximo chamado de hoje só libera
-- quando faltar 1 hora (ou menos) pro horário dele, mesmo com o anterior
-- concluído. Ex.: chamados às 8h e 12h → o de 12h libera às 11h.
-- Pra mudar o tempo, troque o 60 (minutos). Pra desligar, use 0.
update tenants
set call_form_config = coalesce(call_form_config, '{}'::jsonb) || jsonb_build_object('queue_unlock_minutes_before', 60)
where slug = 'eletromark-refrigeracoes';

select name, call_form_config ->> 'queue_unlock_minutes_before' as libera_minutos_antes
from tenants where slug = 'eletromark-refrigeracoes';
