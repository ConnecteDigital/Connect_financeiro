-- Migration v52 — Loja (Rodrigues): serviços do catálogo por aparelho e
-- fotos internas fora da vitrine.
--
--  • shop_catalog.appliance: aparelho do serviço (vazio = todos). No pedido
--    aparecem só os serviços do aparelho escolhido.
--  • vitrine(): não devolve as fotos marcadas como internas
--    (media[].internal = true) — essas são só pra empresa.
--
-- Rode DEPOIS da v51. Pode rodar de novo.

alter table shop_catalog add column if not exists appliance text;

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
        'media', coalesce((
          select jsonb_agg(m) from jsonb_array_elements(coalesce(s.media, '[]'::jsonb)) m
          where not coalesce((m ->> 'internal')::boolean, false)
        ), '[]'::jsonb)
      ) order by s.name)
      from stock_items s
      where s.tenant_id = v_t.id and s.auxiliary_id is null and s.quantity > 0
        and (case when p_item is null then s.kind = 'maquina' else s.id = p_item end)
    ), '[]'::jsonb)
  );
end;
$$;

grant execute on function vitrine(text, uuid) to anon, authenticated;

notify pgrst, 'reload schema';

-- Conferir
select 'v52 ok' as resultado,
  (select count(*) from information_schema.columns where table_name = 'shop_catalog' and column_name = 'appliance') as coluna_aparelho,
  (select count(*) from shop_catalog where tenant_id = (select id from tenants where slug = 'rodrigues-loja')) as servicos_no_catalogo;
