-- Eletromark: abre o "Líquido" do Início em pedaços pra comparar com o banco.
-- Só LÊ, não muda nada. Troque as datas se o Início estiver em outro período.

-- 1) Resumo do período (mesma conta do Início)
with t as (select id from tenants where slug = 'eletromark-refrigeracoes'),
p as (select date '2026-11-01' as ini, date '2026-11-30' as fim),
os as (select * from service_orders where tenant_id = (select id from t) and date between (select ini from p) and (select fim from p)),
pg as (select (l ->> 'method') as forma, (l ->> 'amount')::numeric as valor
       from os, jsonb_array_elements(coalesce(os.payments, '[]'::jsonb)) l)
select
  (select coalesce(sum(total_value), 0) from os) as bruto_servicos,
  (select coalesce(sum(visit_fee), 0) from calls where tenant_id = (select id from t) and status = 'pagou_somente_visita'
     and date between (select ini from p) and (select fim from p)) as taxas_de_visita,
  (select coalesce(sum(amount), 0) from expenses where tenant_id = (select id from t) and due_date between (select ini from p) and (select fim from p)) as saidas_total,
  (select coalesce(sum(amount), 0) from expenses where tenant_id = (select id from t) and status = 'pendente' and due_date between (select ini from p) and (select fim from p)) as saidas_ainda_nao_pagas,
  (select coalesce(sum(valor), 0) from pg where forma = 'Dinheiro') as recebido_dinheiro,
  (select coalesce(sum(valor), 0) from pg where forma = 'PIX') as recebido_pix,
  (select coalesce(sum(valor), 0) from pg where forma = 'Cartão') as recebido_cartao,
  (select coalesce(sum(valor), 0) from pg where forma = 'Boleto') as boleto,
  (select count(*) from os where card_net_value is null and payments::text like '%Cartão%') as os_cartao_sem_confirmar,
  (select coalesce(sum(remaining_amount), 0) from os where payment_status in ('pendente', 'pago_parcial')) as a_receber;

-- 2) Saídas do período por tipo e situação
with t as (select id from tenants where slug = 'eletromark-refrigeracoes')
select category as tipo,
  case when auxiliary_id is not null then 'técnico' else 'empresa' end as de_quem,
  status, count(*) as qtd, sum(amount) as total
from expenses
where tenant_id = (select id from t) and due_date between date '2026-11-01' and date '2026-11-30'
group by 1, 2, 3
order by 1, 2, 3;
