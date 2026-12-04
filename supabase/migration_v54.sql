-- Migration v54 — Rodrigues (e Loja): técnico também troca o próprio nome e
-- e-mail de login em Ajustes.
--
--  • set_my_name agora também atualiza o nome do técnico na lista de
--    técnicos (auxiliaries), pra o nome ficar igual em todo lugar
--  • call_form_config.account_self_edit = true nas duas contas da Rodrigues
--    (mostra "Trocar nome" e "Trocar e-mail" no Ajustes do técnico)
--
-- Rode DEPOIS da v53. Pode rodar de novo.

create or replace function set_my_name(p_name text)
returns void
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Faça login de novo.'; end if;
  if coalesce(trim(p_name), '') = '' then raise exception 'Digite o nome.'; end if;
  update profiles set name = trim(p_name) where id = auth.uid();
  update auxiliaries set name = trim(p_name) where profile_id = auth.uid();
end;
$$;

revoke all on function set_my_name(text) from public, anon;
grant execute on function set_my_name(text) to authenticated;

update tenants
set call_form_config = coalesce(call_form_config, '{}'::jsonb) || jsonb_build_object('account_self_edit', true)
where slug in ('rodrigues-refrigeracao', 'rodrigues-loja');

notify pgrst, 'reload schema';

-- Conferir
select slug, call_form_config ->> 'account_self_edit' as tecnico_troca_nome_email
from tenants where slug in ('rodrigues-refrigeracao', 'rodrigues-loja');
