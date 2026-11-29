-- Conta "Eletromark Refrigerações – Loja": controle de estoque (equipamentos e
-- peças), vendas e gastos da loja. Mesmo sistema da Loja da Rodrigues; dados
-- separados da conta de chamados da Eletromark.
--
-- ANTES: Supabase → Authentication → Users → Add user → Create new user
-- (e-mail + senha, marque "Auto Confirm User").
-- Depois troque o e-mail na linha marcada abaixo (se for outro) e rode.
-- Pode rodar de novo sem duplicar nada.

insert into tenants (slug, name, primary_color, call_origins, call_form_config)
values (
  'eletromark-loja',
  'Eletromark Refrigerações – Loja',
  '#2563eb',
  array[]::text[],
  '{"loja_mode": true}'::jsonb
)
on conflict (slug) do update
  set call_form_config = coalesce(tenants.call_form_config, '{}'::jsonb) || '{"loja_mode": true}'::jsonb;

-- Logo, CNPJ, endereço e cabeçalho dos documentos (recibo) da Eletromark
update tenants l
set logo_url = coalesce(l.logo_url, e.logo_url),
    cnpj = coalesce(l.cnpj, e.cnpj),
    phone = coalesce(l.phone, e.phone),
    address = coalesce(l.address, e.address),
    call_form_config = l.call_form_config
      || jsonb_strip_nulls(jsonb_build_object('document_header', e.call_form_config -> 'document_header'))
from tenants e
where l.slug = 'eletromark-loja' and e.slug = 'eletromark-refrigeracoes';

-- Login da loja
do $$
declare
  v_email text := 'eletromarkloja@gmail.com';   -- ← e-mail do login da loja
  v_uid uuid;
  v_tenant uuid;
begin
  select id into v_tenant from tenants where slug = 'eletromark-loja';
  select id into v_uid from auth.users where lower(email) = lower(trim(v_email));
  if v_uid is null then
    raise notice 'NÃO ACHEI o login %: crie em Authentication → Users e rode de novo.', v_email;
    return;
  end if;
  insert into profiles (id, tenant_id, name, role)
  values (v_uid, v_tenant, 'Eletromark Refrigerações – Loja', 'admin')
  on conflict (id) do update set tenant_id = excluded.tenant_id, role = 'admin', name = excluded.name;
end $$;

-- Conferir
select t.name, t.slug, t.call_form_config -> 'loja_mode' as loja, u.email, p.role
from tenants t
left join profiles p on p.tenant_id = t.id
left join auth.users u on u.id = p.id
where t.slug = 'eletromark-loja';
