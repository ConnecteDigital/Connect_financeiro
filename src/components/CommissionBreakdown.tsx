'use client'

import { useEffect, useMemo, useState } from 'react'
import { createClient } from '@/lib/supabase/client'
import { osCardGross } from '@/lib/payments'
import { useTenant } from '@/lib/tenant-context'

const fmt = (v: number) => `${v < 0 ? '− ' : ''}R$ ${Math.abs(Number(v || 0)).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const one = (v: any) => Array.isArray(v) ? v[0] : v

export interface BreakdownEntry {
  amount: number
  category?: string | null
  notes?: string | null
  source_service_order_id?: string | null
}

// Resumo do acerto do técnico no período (Eletromark): bruto → peças →
// líquido → comissão; depois site, gasolina, Uber (ressarcimento) e o total.
// Tudo calculado das linhas que o banco já lançou na comissão dele.
export default function CommissionBreakdown({ entries, orders, pct, title = 'Resumo do acerto' }: {
  entries: BreakdownEntry[]
  orders: Record<string, any>
  pct?: number | null
  title?: string
}) {
  const { tenant } = useTenant()
  const partsShare = tenant?.call_form_config?.return_parts_share === true
  // Taxa de visita: o valor cobrado vem do chamado
  const visitIds = useMemo(() => entries
    .map(e => String(e.notes ?? ''))
    .filter(n => n.startsWith('taxa-visita:'))
    .map(n => n.slice('taxa-visita:'.length))
    .sort().join(','), [entries])
  const [visitFees, setVisitFees] = useState<Record<string, number>>({})
  useEffect(() => {
    if (!visitIds) return
    createClient().from('calls').select('id, visit_fee').in('id', visitIds.split(','))
      .then(({ data }) => setVisitFees(Object.fromEntries((data ?? []).map((c: any) => [c.id, Number(c.visit_fee || 0)]))))
  }, [visitIds])

  const r = useMemo(() => {
    let commission = 0, site = 0, gas = 0, uber = 0, other = 0
    const soIds = new Set<string>()
    // Serviço que deu comissão negativa (peça maior que o valor: retorno,
    // garantia): sai do bolso do técnico, então aparece em linha própria
    const losses: { label: string; amount: number }[] = []
    let visitBruto = 0
    for (const e of entries) {
      const amount = Number(e.amount || 0)
      const notes = String(e.notes ?? '')
      if (e.category === 'Uber') uber += amount
      else if (notes.startsWith('agenda-tecnico-dia:') || notes.startsWith('taxa-dia:')) site += amount
      else if (notes.startsWith('combustivel:') && amount < 0) gas += amount
      else if (notes.startsWith('taxa-visita:')) {
        commission += amount
        visitBruto += visitIds ? (visitFees[notes.slice('taxa-visita:'.length)] ?? 0) : 0
      } else if (e.category === 'Pessoal' && e.source_service_order_id) {
        if (amount < 0) {
          const so = orders[e.source_service_order_id]
          const client = one(one(so?.call)?.client)?.name ?? one(so?.call)?.contact_name
          losses.push({ label: `Peça sem cobrança${client ? ` — ${client}` : ''}${so?.os_number ? ` (${so.os_number})` : ''}`, amount })
        } else {
          commission += amount
          soIds.add(e.source_service_order_id)
        }
      } else other += amount
    }
    let bruto = visitBruto, parts = 0, uberBase = 0, cardFee = 0
    for (const id of soIds) {
      const so = orders[id]
      if (!so) continue
      // Peça na base de toda OS (Eletromark): conta o valor recebido e a peça
      const isReturn = !partsShare && !!one(so.call)?.return_of_call_id
      bruto += isReturn ? Number(so.return_service_value || 0) : Number(so.total_value || 0)
      if (!isReturn) parts += Number(so.parts_cost || 0)
      uberBase += Number(so.uber_cost || 0)
      if (so.card_net_value != null) cardFee += Math.max(osCardGross(so) - Number(so.card_net_value || 0), 0)
    }
    const liquido = Math.max(bruto - parts - uberBase - cardFee, 0)
    const lossTotal = losses.reduce((sum, l) => sum + l.amount, 0)
    const total = commission + lossTotal + site + gas + uber + other
    return { bruto, parts, uberBase, cardFee, liquido, commission, losses, site, gas, uber, other, total, services: soIds.size }
  }, [entries, orders, visitFees, visitIds, partsShare])

  if (entries.length === 0) return null

  const Row = ({ label, value, strong, cls = '' }: { label: string; value: number; strong?: boolean; cls?: string }) => (
    <div className={`flex items-center justify-between gap-3 ${strong ? 'font-bold text-zinc-900' : 'text-zinc-600'}`}>
      <span className="text-sm">{label}</span>
      <span className={`text-sm whitespace-nowrap ${cls}`}>{fmt(value)}</span>
    </div>
  )

  return (
    <div className="bg-white rounded-2xl border border-zinc-100 shadow-sm p-4 space-y-1.5">
      <p className="text-sm font-semibold text-zinc-700 mb-1">{title}</p>
      <Row label={`Bruto feito${r.services ? ` (${r.services} serviço${r.services > 1 ? 's' : ''})` : ''}`} value={r.bruto} />
      {r.parts > 0 && <Row label="Peças" value={-r.parts} cls="text-red-500" />}
      {r.uberBase > 0 && <Row label="Uber" value={-r.uberBase} cls="text-red-500" />}
      {r.cardFee > 0 && <Row label="Taxa da maquininha" value={-r.cardFee} cls="text-red-500" />}
      <div className="border-t border-zinc-100 pt-1.5"><Row label="Líquido" value={r.liquido} strong /></div>
      <Row label={`Comissão${pct ? ` (${pct}% do líquido)` : ''}`} value={r.commission} cls="text-zinc-800 font-semibold" />
      {r.site !== 0 && <Row label="Site (Google Ads)" value={r.site} cls="text-red-500" />}
      {r.gas !== 0 && <Row label="Gasolina (sua parte)" value={r.gas} cls="text-red-500" />}
      {r.losses.map((l, i) => <Row key={i} label={l.label} value={l.amount} cls="text-red-500" />)}
      {r.other !== 0 && <Row label="Outros (ajustes, estornos)" value={r.other} cls={r.other < 0 ? 'text-red-500' : ''} />}
      <div className="border-t border-zinc-100 pt-1.5"><Row label="Comissão a receber" value={r.total - r.uber} strong /></div>
      {r.uber !== 0 && <Row label="Uber (ressarcimento)" value={r.uber} cls="text-emerald-600 font-semibold" />}
      <div className="rounded-xl px-3 py-2 mt-1 flex items-center justify-between" style={{ background: 'rgba(var(--primary-rgb),0.08)' }}>
        <span className="text-sm font-bold text-zinc-900">Total do acerto</span>
        <span className="text-base font-bold" style={{ color: 'var(--primary)' }}>{fmt(r.total)}</span>
      </div>
    </div>
  )
}
