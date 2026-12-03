-- Migration v51 — Eletromark: agendamento, galeria de termos de garantia e
-- fechamento completo do técnico.
--
--  • calls.pre_approved: chamado agendado como "Agendado / orçamento
--    aprovado" (o técnico vê o selo "Serviço" em vez de "Orçamento")
--  • Status do agendamento só "Agendado" e "Agendado / orçamento aprovado"
--  • Canais: WhatsApp, Ligação, Loja Eletromark, Site/Google
--  • Valores da visita: 50, 80, 100, 120, 150
--  • Aparelhos: Geladeira, Freezer, Máquina de Lavar, Máquina Lava e Seca,
--    com os serviços separados em 2 grupos (Geladeira/Freezer e
--    Máquina de Lavar/Lava e Seca). Limpeza e Vazando água valem pros dois.
--  • Técnico só conclui com tudo preenchido + foto do termo de garantia
--  • Menu "Termos de garantia" no app do gestor
--
-- Rode DEPOIS da v50. Pode rodar de novo.

alter table calls add column if not exists pre_approved boolean not null default false;

update tenants
set call_form_config = coalesce(call_form_config, '{}'::jsonb) || jsonb_build_object(
  'simple_status', true,
  'strict_finish', true,
  'warranty_gallery', true,
  'visit_fee_options', jsonb_build_array(50, 80, 100, 120, 150),
  'call_channels', jsonb_build_array(
    jsonb_build_object('value', 'whatsapp', 'label', '💬 WhatsApp'),
    jsonb_build_object('value', 'ligacao',  'label', '📞 Ligação'),
    jsonb_build_object('value', 'loja',     'label', '🏬 Loja Eletromark'),
    jsonb_build_object('value', 'google',   'label', '🌐 Site/Google')
  ),
  'appliance_types', jsonb_build_array('Geladeira', 'Freezer', 'Máquina de Lavar', 'Máquina Lava e Seca'),
  'appliance_service_groups', jsonb_build_object(
    'Geladeira', 'Geladeira/Freezer',
    'Freezer', 'Geladeira/Freezer',
    'Máquina de Lavar', 'Máquina de Lavar/Lava e Seca',
    'Máquina Lava e Seca', 'Máquina de Lavar/Lava e Seca'
  )
)
where slug = 'eletromark-refrigeracoes';

-- Serviços de geladeira/freezer (os que ele já tinha)
update service_types set category = 'Geladeira/Freezer'
where tenant_id = (select id from tenants where slug = 'eletromark-refrigeracoes')
  and name in ('Não gela refrigerador', 'Não gela nenhuma das duas partes', 'Não congela',
               'Troca de borracha', 'Tirar portas', 'Não desliga');

-- Valem pros dois grupos
update service_types set category = null
where tenant_id = (select id from tenants where slug = 'eletromark-refrigeracoes')
  and name in ('Limpeza', 'Vazando água');

-- Serviços de máquina de lavar / lava e seca
insert into service_types (tenant_id, name, category)
select t.id, s.name, 'Máquina de Lavar/Lava e Seca'
from tenants t
cross join (values
  ('Não liga'),
  ('Não centrifuga'),
  ('Não enche de água'),
  ('Não solta a água'),
  ('Não agita / não bate a roupa'),
  ('Barulho na centrifugação'),
  ('Não seca'),
  ('Porta não trava'),
  ('Troca de rolamento'),
  ('Troca de bomba d''água')
) as s(name)
where t.slug = 'eletromark-refrigeracoes'
on conflict (tenant_id, name) do update set category = excluded.category, active = true;

notify pgrst, 'reload schema';

-- Conferir
select coalesce(category, '(os dois)') as grupo, string_agg(name, ', ' order by name) as servicos
from service_types
where tenant_id = (select id from tenants where slug = 'eletromark-refrigeracoes') and active
group by category
order by 1;
