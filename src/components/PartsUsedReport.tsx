'use client'

import { useEffect, useMemo, useState } from 'react'
import { ChevronLeft, ChevronRight, Package } from 'lucide-react'
import { createClient } from '@/lib/supabase/client'
import { periodOf } from '@/lib/period'

const fmt = (v: number) => `R$ ${Number(v || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').trim().toLowerCase()

interface Line { name: string; quantity: number; total: number; unit: number }

// Peças usadas no dia (todas as OS do dia, de todos os técnicos), somadas
// por peça: pra saber o que repor e quanto foi gasto em peça no dia.
export default function PartsUsedReport() {
  const [offset, setOffset] = useState(0)
  const period = useMemo(() => periodOf('dia', offset), [offset])
  const [rows, setRows] = useState<any[] | null>(null)

  useEffect(() => {
    setRows(null)
    createClient().from('service_orders')
      .select('id, parts_cost, parts:service_order_parts(item_name, quantity, unit_value, total_value)')
      .eq('date', period.start)
      .then(({ data, error }) => {
        if (error) console.error(error)
        setRows(data ?? [])
      })
  }, [period.start])

  const { lines, avulsas, total, units } = useMemo(() => {
    const m = new Map<string, Line>()
    let avulsas = 0
    for (const so of rows ?? []) {
      const parts: any[] = Array.isArray(so.parts) ? so.parts : []
      let soParts = 0
      for (const p of parts) {
        const qty = Number(p.quantity || 0)
        const tot = Number(p.total_value || 0) || qty * Number(p.unit_value || 0)
        soParts += tot
        const key = norm(String(p.item_name ?? ''))
        const cur = m.get(key) ?? { name: String(p.item_name ?? 'Peça'), quantity: 0, total: 0, unit: 0 }
        cur.quantity += qty; cur.total += tot
        m.set(key, cur)
      }
      // Custo de peça digitado à parte (não cadastrada no estoque)
      avulsas += Math.max(Number(so.parts_cost || 0) - soParts, 0)
    }
    const lines = Array.from(m.values())
      .map(l => ({ ...l, unit: l.quantity > 0 ? l.total / l.quantity : 0 }))
      .sort((a, b) => b.total - a.total || a.name.localeCompare(b.name))
    const total = lines.reduce((s, l) => s + l.total, 0) + avulsas
    const units = lines.reduce((s, l) => s + l.quantity, 0)
    return { lines, avulsas, total, units }
  }, [rows])

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between bg-white rounded-2xl border border-zinc-100 px-4 py-2.5 shadow-sm">
        <button type="button" aria-label="Dia anterior" onClick={() => setOffset(o => o - 1)} className="p-1.5 hover:bg-zinc-100 rounded-lg text-zinc-500"><ChevronLeft className="w-5 h-5" /></button>
        <p className="font-semibold text-zinc-800 text-sm capitalize">{period.label}</p>
        <button type="button" aria-label="Próximo dia" onClick={() => setOffset(o => Math.min(0, o + 1))} disabled={offset === 0} className="p-1.5 hover:bg-zinc-100 rounded-lg text-zinc-500 disabled:opacity-30"><ChevronRight className="w-5 h-5" /></button>
      </div>

      <div className="rounded-2xl p-4 text-white shadow-sm" style={{ background: 'var(--primary)' }}>
        <p className="text-xs font-medium uppercase tracking-wide text-white/80">Gasto em peças no dia</p>
        <p className="text-2xl font-bold mt-0.5">{rows === null ? '—' : fmt(total)}</p>
        <p className="text-xs text-white/80 mt-0.5">{rows === null ? '' : `${units} peça${units !== 1 ? 's' : ''} do estoque · ${lines.length} tipo${lines.length !== 1 ? 's' : ''}`}</p>
      </div>

      <div className="bg-white rounded-2xl border border-zinc-100 shadow-sm overflow-hidden">
        <p className="px-4 py-3 border-b border-zinc-100 text-sm font-semibold text-zinc-700">Peças usadas</p>
        {rows === null ? (
          <div className="p-4 space-y-2">{[...Array(3)].map((_, i) => <div key={i} className="h-10 bg-zinc-50 rounded-lg animate-pulse" />)}</div>
        ) : lines.length === 0 && avulsas === 0 ? (
          <div className="px-4 py-10 text-center">
            <Package className="w-8 h-8 text-zinc-300 mx-auto mb-2" />
            <p className="text-sm text-zinc-400">Nenhuma peça usada neste dia</p>
          </div>
        ) : (
          <div className="divide-y divide-zinc-50">
            {lines.map(l => (
              <div key={l.name} className="flex items-center justify-between gap-3 px-4 py-3">
                <div className="min-w-0">
                  <p className="text-sm font-medium text-zinc-800 break-words">{l.name}</p>
                  <p className="text-xs text-zinc-500">{l.quantity} un. × {fmt(l.unit)}</p>
                </div>
                <p className="text-sm font-bold text-zinc-800 flex-shrink-0">{fmt(l.total)}</p>
              </div>
            ))}
            {avulsas > 0 && (
              <div className="flex items-center justify-between gap-3 px-4 py-3">
                <div className="min-w-0">
                  <p className="text-sm font-medium text-zinc-800">Peças fora do estoque</p>
                  <p className="text-xs text-zinc-500">Custo digitado à parte no fechamento</p>
                </div>
                <p className="text-sm font-bold text-zinc-800 flex-shrink-0">{fmt(avulsas)}</p>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
