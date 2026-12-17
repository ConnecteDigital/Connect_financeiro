-- Migration v60 — Rodrigues (e Loja): registro de compras de peças, com a
-- nota e a garantia do fornecedor.
--
--  • part_purchases: cada compra de peça — data, loja/fornecedor, número da
--    nota, código/série da peça, quantidade, custo, dias de garantia (90 por
--    padrão) e a foto/PDF da nota (arquivos no bucket chamados-anexos,
--    pasta compras-{id}/).
--  • Só o gestor/loja vê e mexe (técnico não).
--  • call_form_config.part_purchases = true nas duas contas da Rodrigues
--    (mostra o botão "Compras e notas" no Estoque).
--
-- Rode DEPOIS da v59. Pode rodar de novo.

create table if not exists part_purchases (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  stock_item_id uuid references stock_items(id) on delete set null,
  item_name text not null,
  part_code text,
  quantity numeric not null default 1,
  unit_cost numeric not null default 0,
  purchase_date date not null default current_date,
  supplier text,
  invoice_number text,
  guarantee_days int not null default 90,
  notes text,
  files jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists part_purchases_tenant_date on part_purchases (tenant_id, purchase_date desc);

alter table part_purchases enable row level security;

drop policy if exists "part_purchases_tenant" on part_purchases;
create policy "part_purchases_tenant" on part_purchases for all using (
  tenant_id = my_tenant_id() and my_role() <> 'tecnico'
) with check (
  tenant_id = my_tenant_id() and my_role() <> 'tecnico'
);

update tenants
set call_form_config = coalesce(call_form_config, '{}'::jsonb) || jsonb_build_object('part_purchases', true)
where slug in ('rodrigues-refrigeracao', 'rodrigues-loja');

notify pgrst, 'reload schema';

-- Conferir
select 'v60 ok' as resultado,
  (select count(*) from information_schema.tables where table_name = 'part_purchases') as tabela,
  (select string_agg(slug, ', ') from tenants where (call_form_config ->> 'part_purchases')::boolean) as contas;
