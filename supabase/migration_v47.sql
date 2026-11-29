-- Migration v47 — Corrige a gasolina no financeiro (Eletromark).
--
-- Erro da v46: de R$ 100 de gasolina, lançava R$ 75 de gasto da empresa E
-- tirava R$ 25 da comissão do técnico. Como a comissão a pagar também é
-- saída, os R$ 25 eram descontados duas vezes: o painel mostrava R$ 50 de
-- custo em vez de R$ 75, e o "Líquido" ficava R$ 25 maior a cada R$ 100.
--
-- Certo: a empresa paga a bomba inteira (R$ 100 de gasto) e o técnico
-- devolve a parte dele na comissão (− R$ 25). Custo final da empresa: R$ 75.
-- Pro técnico nada muda.
--
-- Rode DEPOIS da v46. Pode rodar de novo.

create or replace function _fuel_company_expense(v_log fuel_logs)
returns void
language plpgsql security definer set search_path = public as $$
declare
  v_name text;
  v_desc text;
begin
  if coalesce(v_log.amount, 0) <= 0 then return; end if;
  select name into v_name from auxiliaries where id = v_log.auxiliary_id;
  v_desc := 'Gasolina — ' || coalesce(v_name, 'técnico') || ' ' || to_char(v_log.date, 'DD/MM')
            || case when coalesce(v_log.commission_pct, 0) > 0
                    then ' (técnico paga ' || trim_scale(v_log.commission_pct)::text || '% na comissão)' else '' end;
  update expenses set amount = v_log.amount, description = v_desc
  where notes = 'combustivel:' || v_log.id and auxiliary_id is null;
  if not found then
    insert into expenses (tenant_id, description, category, amount, type, status, due_date, paid_date, notes)
    values (v_log.tenant_id, v_desc, 'Combustível', v_log.amount, 'avulso', 'pago', v_log.date, v_log.date, 'combustivel:' || v_log.id);
  end if;
end;
$$;

revoke all on function _fuel_company_expense(fuel_logs) from public, anon, authenticated;

-- Corrige os abastecimentos já lançados
do $$
declare
  l fuel_logs%rowtype;
begin
  for l in select * from fuel_logs loop
    perform _fuel_company_expense(l);
  end loop;
end $$;

notify pgrst, 'reload schema';

-- Conferir: empresa = valor da bomba; técnico = − a % dele
select f.date as dia, a.name as tecnico, f.amount as gasolina,
  (select sum(amount) from expenses e where e.notes = 'combustivel:' || f.id and e.auxiliary_id is null) as gasto_empresa,
  (select sum(amount) from expenses e where e.notes = 'combustivel:' || f.id and e.auxiliary_id is not null) as parte_tecnico
from fuel_logs f join auxiliaries a on a.id = f.auxiliary_id
order by f.date desc, a.name;
