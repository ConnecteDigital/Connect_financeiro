-- Migration v50 — Rodrigues: forma de pagamento da taxa de visita e vitrine
-- pública da Loja.
--
-- 1. TAXA DE VISITA (call_form_config.visit_fee_payment_method = true)
--    Quando o técnico encerra como "Pagou somente a taxa", ele escolhe como
--    o cliente pagou (PIX, Dinheiro ou Cartão). Fica em calls.visit_fee_payment.
--
-- 2. VITRINE (call_form_config.vitrine = true, conta Loja)
--    Link público (sem login) com os equipamentos disponíveis: fotos,
--    vídeos, preço de venda e observação. Não mostra custo nem lucro.
--    /vitrine/<slug> = todos os equipamentos com quantidade > 0
--    /vitrine/<slug>/<id> = um produto
--
-- Rode DEPOIS da v49. Pode rodar de novo.

-- ─── 1. Taxa de visita ───────────────────────────────────────────────
alter table calls add column if not exists visit_fee_payment text;

create or replace function set_visit_fee_payment(p_call_id uuid, p_method text)
returns void
language plpgsql security definer set search_path = public as $$
declare
  v_call calls%rowtype;
begin
  if p_method not in ('PIX', 'Dinheiro', 'Cartão') then raise exception 'forma de pagamento inválida'; end if;
  select * into v_call from calls where id = p_call_id and tenant_id = my_tenant_id();
  if not found then raise exception 'chamado não encontrado'; end if;
  if my_role() = 'tecnico' and v_call.technician_id is distinct from my_auxiliary_id() then
    raise exception 'sem permissão';
  end if;
  update calls set visit_fee_payment = p_method where id = p_call_id;
end;
$$;

grant execute on function set_visit_fee_payment(uuid, text) to authenticated;

-- ─── 2. Vitrine pública ──────────────────────────────────────────────
create or replace function vitrine(p_slug text, p_item uuid default null)
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_t tenants%rowtype;
begin
  select * into v_t from tenants where slug = p_slug;
  if not found or not coalesce((v_t.call_form_config ->> 'vitrine')::boolean, false) then return null; end if;
  return jsonb_build_object(
    'name', v_t.name,
    'slug', v_t.slug,
    'logo_url', v_t.logo_url,
    'phone', v_t.phone,
    'document_header', v_t.call_form_config -> 'document_header',
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', s.id, 'kind', s.kind, 'name', s.name, 'equipment_type', s.equipment_type,
        'brand', s.brand, 'model', s.model, 'notes', s.notes,
        'sale_value', s.sale_value, 'quantity', s.quantity,
        'media', coalesce(s.media, '[]'::jsonb)
      ) order by s.name)
      from stock_items s
      where s.tenant_id = v_t.id and s.auxiliary_id is null and s.quantity > 0
        and (case when p_item is null then s.kind = 'maquina' else s.id = p_item end)
    ), '[]'::jsonb)
  );
end;
$$;

grant execute on function vitrine(text, uuid) to anon, authenticated;

-- ─── Liga na Rodrigues ───────────────────────────────────────────────
update tenants
set call_form_config = coalesce(call_form_config, '{}'::jsonb) || jsonb_build_object('visit_fee_payment_method', true)
where slug = 'rodrigues-refrigeracao';

update tenants
set call_form_config = coalesce(call_form_config, '{}'::jsonb) || jsonb_build_object('vitrine', true)
where slug = 'rodrigues-loja';

notify pgrst, 'reload schema';

-- Conferir
select 'v50 ok' as resultado,
  (select call_form_config ->> 'visit_fee_payment_method' from tenants where slug = 'rodrigues-refrigeracao') as taxa_forma_pagamento,
  (select call_form_config ->> 'vitrine' from tenants where slug = 'rodrigues-loja') as vitrine_ligada,
  (select jsonb_array_length(vitrine('rodrigues-loja') -> 'items')) as equipamentos_na_vitrine;
