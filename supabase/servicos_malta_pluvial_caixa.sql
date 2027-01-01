-- Cliente do login malta@gmail.com: novos tipos de serviço no lançamento do
-- serviço realizado — "Pluvial" e "Limpeza de caixa d'água".
-- Só cadastra (ou reativa, se já existia desativado); não duplica nem apaga nada.

insert into service_types (tenant_id, name, active)
select p.tenant_id, s.name, true
from auth.users u
join profiles p on p.id = u.id
cross join (values ('Pluvial'), ('Limpeza de caixa d''água')) as s(name)
where u.email = 'malta@gmail.com'
on conflict (tenant_id, name) do update set active = true;

select t.name as empresa, st.name as servico, st.active as ativo
from auth.users u
join profiles p on p.id = u.id
join tenants t on t.id = p.tenant_id
join service_types st on st.tenant_id = p.tenant_id
where u.email = 'malta@gmail.com' and st.name in ('Pluvial', 'Limpeza de caixa d''água');
