-- v65: Compras e notas — peça "usada por fora" (Rodrigues)
-- Peça da nota que foi trocada fora de uma OS (ex.: troca em garantia sem
-- cobrança, ou usada em outro cliente): registra o cliente, a data e o motivo,
-- e a peça sai de "Disponíveis" e entra em "Já usadas".
--   part_purchases.manual_uses: [{id, code, quantity, client, date, reason, notes, stock_taken}]

alter table part_purchases add column if not exists manual_uses jsonb not null default '[]'::jsonb;

notify pgrst, 'reload schema';

select 'v65 ok' as resultado,
  (select count(*) from information_schema.columns where table_name = 'part_purchases' and column_name = 'manual_uses') as coluna;
