-- Migration v61 — Rodrigues: código da peça instalada (motor, compressor,
-- placa, resistência, peça eletrônica).
--
--  • service_order_parts.part_code: o código que está escrito na peça,
--    digitado pelo técnico ao concluir o serviço. Na garantia, o gestor busca
--    pelo código em "Compras e notas" e acha o cliente, a OS e a compra.
--  • stock_items.requires_code: o gestor marca no Estoque "Pede código"
--    (peça eletrônica). Sem marcação, vale o nome (motor, compressor, placa,
--    resistência, eletrônica, módulo, inverter).
--  • call_form_config.part_codes = true na Rodrigues: o fechamento do técnico
--    pede o código dessas peças (obrigatório).
--
-- Rode DEPOIS da v60. Pode rodar de novo.

alter table service_order_parts add column if not exists part_code text;
alter table stock_items add column if not exists requires_code boolean;

create index if not exists service_order_parts_code
  on service_order_parts (lower(part_code)) where part_code is not null;

update tenants
set call_form_config = coalesce(call_form_config, '{}'::jsonb) || jsonb_build_object('part_codes', true)
where slug = 'rodrigues-refrigeracao';

notify pgrst, 'reload schema';

-- Conferir
select 'v61 ok' as resultado,
  (select count(*) from information_schema.columns where table_name = 'service_order_parts' and column_name = 'part_code') as coluna_codigo,
  (select count(*) from information_schema.columns where table_name = 'stock_items' and column_name = 'requires_code') as coluna_marcacao,
  (select call_form_config ->> 'part_codes' from tenants where slug = 'rodrigues-refrigeracao') as pede_codigo;
