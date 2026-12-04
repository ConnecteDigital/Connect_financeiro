-- Migration v53 — Minha conta: o próprio usuário troca o nome e o e-mail de
-- login (tela Configurações / Minha conta). A senha já se troca pelo app.
--
--  • set_my_name(nome): muda o nome que aparece no app (profiles.name)
--  • change_my_email(novo_email, senha_atual): muda o e-mail de login na
--    hora, sem e-mail de confirmação (o plano grátis do Supabase não
--    entrega e-mail pra clientes). Pede a senha atual pra confirmar que é
--    o dono da conta. Não deixa usar um e-mail que já é de outra conta.
--
-- Vale pra qualquer conta. Pode rodar de novo.

create or replace function set_my_name(p_name text)
returns void
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Faça login de novo.'; end if;
  if coalesce(trim(p_name), '') = '' then raise exception 'Digite o nome.'; end if;
  update profiles set name = trim(p_name) where id = auth.uid();
end;
$$;

create or replace function change_my_email(p_new_email text, p_password text)
returns text
language plpgsql security definer set search_path = public, extensions as $$
declare
  v_uid uuid := auth.uid();
  v_email text := lower(trim(coalesce(p_new_email, '')));
  v_hash text;
begin
  if v_uid is null then raise exception 'Faça login de novo.'; end if;
  if v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'E-mail inválido.'; end if;

  select encrypted_password into v_hash from auth.users where id = v_uid;
  if v_hash is null or v_hash = '' or extensions.crypt(coalesce(p_password, ''), v_hash) <> v_hash then
    raise exception 'Senha atual incorreta.';
  end if;

  if exists (select 1 from auth.users where lower(email) = v_email and id <> v_uid) then
    raise exception 'Esse e-mail já é usado por outra conta.';
  end if;

  update auth.users
  set email = v_email,
      email_confirmed_at = coalesce(email_confirmed_at, now()),
      email_change = '',
      email_change_token_new = '',
      email_change_token_current = '',
      updated_at = now()
  where id = v_uid;

  update auth.identities
  set identity_data = coalesce(identity_data, '{}'::jsonb) || jsonb_build_object('email', v_email),
      updated_at = now()
  where user_id = v_uid and provider = 'email';

  return v_email;
end;
$$;

revoke all on function set_my_name(text) from public, anon;
revoke all on function change_my_email(text, text) from public, anon;
grant execute on function set_my_name(text) to authenticated;
grant execute on function change_my_email(text, text) to authenticated;

notify pgrst, 'reload schema';

-- Conferir
select 'v53 ok' as resultado,
  (select count(*) from pg_proc where proname in ('set_my_name', 'change_my_email')) as funcoes;
