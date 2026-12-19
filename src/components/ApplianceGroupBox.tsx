'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { Layers, ChevronRight, Receipt } from 'lucide-react'
import { createClient } from '@/lib/supabase/client'

const BRL = (v: number) => `R$ ${Number(v || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

const STATUS: Record<string, { label: string; cls: string }> = {
  agendado: { label: 'Agendado', cls: 'bg-sky-50 text-sky-700 border-sky-200' },
  aprovado: { label: 'Aprovado', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
  orcamento: { label: 'Orçamento', cls: 'bg-amber-50 text-amber-700 border-amber-200' },
  nao_aprovou: { label: 'Não aprovou', cls: 'bg-red-50 text-red-600 border-red-200' },
  pagou_somente_visita: { label: 'Só a taxa', cls: 'bg-red-50 text-red-600 border-red-200' },
  retorno: { label: 'Retorno', cls: 'bg-violet-50 text-violet-700 border-violet-200' },
}

export interface GroupSibling {
  id: string
  call_number: string | null
  appliance_type: string | null
  device_brand: string | null
  service_category: string | null
  status: string
  quote_description: string | null
  quote_value: number | null
}

// Outros aparelhos do mesmo atendimento (mesmo group_id) — carregados direto
// do banco; o técnico só enxerga os chamados dele (RLS)
export async function getGroupSiblings(call: { id: string; group_id?: string | null }): Promise<GroupSibling[]> {
  if (!call.group_id) return []
  const { data, error } = await createClient().from('calls')
    .select('id, call_number, appliance_type, device_brand, service_category, status, quote_description, quote_value, created_at')
    .eq('group_id', call.group_id).neq('id', call.id).order('created_at')
  if (error) { console.error(error); return [] }
  return (data ?? []) as GroupSibling[]
}

// No chamado: o orçamento que o técnico passou (quando não aprovou) e os
// outros aparelhos atendidos no mesmo local
export default function ApplianceGroupBox({ call }: { call: any }) {
  const [siblings, setSiblings] = useState<GroupSibling[]>([])
  useEffect(() => {
    let alive = true
    getGroupSiblings(call).then(s => { if (alive) setSiblings(s) })
    return () => { alive = false }
  }, [call])

  const hasQuote = !!(call.quote_description || Number(call.quote_value) > 0)
  if (!hasQuote && siblings.length === 0) return null

  return (
    <div className="space-y-3">
      {hasQuote && (
        <div className="bg-amber-50 rounded-xl border border-amber-200 p-4 text-sm space-y-1">
          <p className="text-amber-900 font-semibold flex items-center gap-2"><Receipt className="w-4 h-4" /> Orçamento passado ao cliente</p>
          {call.quote_description && <p className="text-amber-900 whitespace-pre-line">{call.quote_description}</p>}
          {Number(call.quote_value) > 0 && <p className="text-amber-900">Valor: <b>{BRL(Number(call.quote_value))}</b></p>}
        </div>
      )}
      {siblings.length > 0 && (
        <div className="bg-white rounded-xl border border-sky-100 shadow-sm overflow-hidden">
          <p className="px-4 py-2.5 text-sm font-semibold text-sky-800 bg-sky-50 border-b border-sky-100 flex items-center gap-1.5">
            <Layers className="w-4 h-4" /> Outro{siblings.length > 1 ? 's' : ''} aparelho{siblings.length > 1 ? 's' : ''} neste atendimento
          </p>
          <div className="divide-y divide-slate-50">
            {siblings.map(s => {
              const st = STATUS[s.status]
              return (
                <Link key={s.id} href={`/dashboard/chamados/${s.id}`} className="flex items-center gap-3 px-4 py-3 hover:bg-slate-50">
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-semibold text-slate-800 truncate">{s.appliance_type || 'Aparelho'}{s.device_brand ? ` · ${s.device_brand}` : ''}</p>
                    {s.service_category && <p className="text-xs text-slate-500 truncate">{s.service_category}</p>}
                  </div>
                  {st && <span className={`px-2 py-0.5 rounded-md text-[11px] font-semibold border flex-shrink-0 ${st.cls}`}>{st.label}</span>}
                  <ChevronRight className="w-4 h-4 text-slate-300 flex-shrink-0" />
                </Link>
              )
            })}
          </div>
          <p className="px-4 py-2 text-[11px] text-slate-500 border-t border-slate-50">Na nota (OS) saem todos juntos: o aprovado com valor e o não aprovado como orçamento.</p>
        </div>
      )}
    </div>
  )
}
