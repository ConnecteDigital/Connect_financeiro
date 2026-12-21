-- v64: vários aparelhos na MESMA OS (Rodrigues)
--  • calls.extra_appliances: os outros aparelhos do mesmo atendimento
--    [{appliance, brand, model, service}] — o 1º aparelho continua nas
--    colunas de sempre (appliance_type, device_brand, device_model)
--  • service_orders.appliances: o resultado de cada aparelho no fechamento
--    [{appliance, brand, model, defect, approved, description, value}]
--    (aprovado: o que foi feito e o valor; não aprovado: o orçamento)

alter table calls add column if not exists extra_appliances jsonb;
alter table service_orders add column if not exists appliances jsonb;

notify pgrst, 'reload schema';

select 'v64 ok' as resultado,
  (select count(*) from information_schema.columns
    where (table_name = 'calls' and column_name = 'extra_appliances')
       or (table_name = 'service_orders' and column_name = 'appliances')) as colunas;
