-- Migration v46 — Gasolina SEM reembolso (Eletromark).
--
-- Antes (v40): o técnico recebia a gasolina de volta (+ R$ 100) e perdia a
-- % dele (− R$ 25).
-- Agora: não tem reembolso. De R$ 100 de gasolina:
--   • R$ 75 (100% − % do técnico) entram como gasto da empresa ("Combustível")
--   • − R$ 25 (% do técnico) entram como desconto na comissão dele
--
-- Os abastecimentos já lançados são convertidos: some o "Reembolso da
-- gasolina" ainda não pago e entra o gasto da empresa. O que já foi pago
-- não é mexido.
--
-- Rode DEPOIS da v45. Pode rodar de novo sem duplicar nada.

create or replace function _fuel_company_expense(v_log fuel_logs)
returns void
language plpgsql security definer set search_path = public as $$
declare
  v_name text;
  v_company numeric := round(v_log.amount - v_log.amount * coalesce(v_log.commission_pct, 0) / 100, 2);
begin
  if exists (select 1 from expenses where notes = 'combustivel:' || v_log.id and auxiliary_id is null) then return; end if;
  if v_company <= 0 then return; end if;
  select name into v_name from auxiliaries where id = v_log.auxiliary_id;
  insert into expenses (tenant_id, description, category, amount, type, status, due_date, paid_date, notes)
  values (v_log.tenant_id,
          'Gasolina (' || trim_scale(100 - coalesce(v_log.commission_pct, 0))::text || '% empresa) — '
            || coalesce(v_name, 'técnico') || ' ' || to_char(v_log.date, 'DD/MM'),
          'Combustível', v_company, 'avulso', 'pago', v_log.date, v_log.date, 'combustivel:' || v_log.id);
end;
$$;

create or replace function register_fuel(
  p_amount numeric, p_date date default null, p_photo_path text default null,
  p_notes text default null, p_auxiliary_id uuid default null
) returns fuel_logs
language plpgsql security definer set search_path = public as $$
declare
  v_aux auxiliaries%rowtype;
  v_log fuel_logs%rowtype;
  v_date date := coalesce(p_date, (now() at time zone 'America/Sao_Paulo')::date);
  v_pct numeric;
begin
  if coalesce(p_amount, 0) <= 0 then raise exception 'informe o valor do abastecimento'; end if;
  if my_role() = 'tecnico' then
    select * into v_aux from auxiliaries where id = my_auxiliary_id();
  else
    select * into v_aux from auxiliaries where id = p_auxiliary_id and tenant_id = my_tenant_id();
  end if;
  if not found then raise exception 'técnico não encontrado'; end if;

  v_pct := coalesce(v_aux.percentage, 0);
  insert into fuel_logs (tenant_id, auxiliary_id, date, amount, photo_path, notes, commission_pct)
  values (v_aux.tenant_id, v_aux.id, v_date, p_amount, nullif(trim(coalesce(p_photo_path, '')), ''),
          nullif(trim(coalesce(p_notes, '')), ''), v_pct)
  returning * into v_log;

  -- Parte do técnico: desconto na comissão do dia
  if v_pct > 0 then
    insert into expenses (tenant_id, description, category, amount, type, status, due_date, auxiliary_id, notes)
    values (v_aux.tenant_id, 'Gasolina (' || trim_scale(v_pct)::text || '% sua parte) — ' || coalesce(v_aux.name, 'técnico') || ' ' || to_char(v_date, 'DD/MM'),
            'Pessoal', -round(p_amount * v_pct / 100, 2), 'avulso', 'pendente', v_date, v_aux.id, 'combustivel:' || v_log.id);
  end if;
  -- Parte da empresa: gasto
  perform _fuel_company_expense(v_log);
  return v_log;
end;
$$;

create or replace function delete_fuel(p_id uuid)
returns text
language plpgsql security definer set search_path = public as $$
declare
  v_log fuel_logs%rowtype;
begin
  select * into v_log from fuel_logs where id = p_id and tenant_id = my_tenant_id();
  if not found then raise exception 'abastecimento não encontrado'; end if;
  if my_role() = 'tecnico' and v_log.auxiliary_id is distinct from my_auxiliary_id() then
    raise exception 'sem permissão';
  end if;
  if exists (select 1 from expenses where notes = 'combustivel:' || v_log.id and auxiliary_id is not null and status = 'pago') then
    raise exception 'a comissão com esse abastecimento já foi paga; peça pro escritório ajustar';
  end if;
  delete from expenses where notes = 'combustivel:' || v_log.id;
  delete from fuel_logs where id = v_log.id;
  return v_log.photo_path;
end;
$$;

grant execute on function register_fuel(numeric, date, text, text, uuid) to authenticated;
grant execute on function delete_fuel(uuid) to authenticated;
revoke all on function _fuel_company_expense(fuel_logs) from public, anon, authenticated;

-- Converte os abastecimentos já lançados
do $$
declare
  l fuel_logs%rowtype;
  v_removed int := 0;
  v_n int;
begin
  for l in select * from fuel_logs loop
    delete from expenses
    where notes = 'combustivel:' || l.id and auxiliary_id is not null and amount > 0 and status = 'pendente';
    get diagnostics v_n = row_count;
    v_removed := v_removed + v_n;
    perform _fuel_company_expense(l);
  end loop;
  raise notice '% reembolsos de gasolina removidos', v_removed;
end $$;

notify pgrst, 'reload schema';

-- Conferir: cada abastecimento com a parte da empresa e a do técnico
select f.date as dia, a.name as tecnico, f.amount as gasolina,
  (select sum(amount) from expenses e where e.notes = 'combustivel:' || f.id and e.auxiliary_id is null) as empresa,
  (select sum(amount) from expenses e where e.notes = 'combustivel:' || f.id and e.auxiliary_id is not null) as tecnico_parte
from fuel_logs f join auxiliaries a on a.id = f.auxiliary_id
order by f.date desc, a.name;
