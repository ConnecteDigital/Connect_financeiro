'use client'

import MoneyInput from '@/components/MoneyInput'
import { CheckCircle, XCircle } from 'lucide-react'
import { applianceLabel, BRL, type ApplianceResult } from '@/lib/appliances'

// Fechamento com vários aparelhos na mesma OS: em cada um o técnico marca se
// o cliente aprovou (o que foi feito + valor) ou não (o orçamento + valor).
// O total da OS é a soma dos aprovados.
export default function ApplianceResultsEditor({ value, onChange, inputCls }: {
  value: ApplianceResult[]
  onChange: (v: ApplianceResult[]) => void
  inputCls: string
}) {
  const set = (i: number, patch: Partial<ApplianceResult>) => onChange(value.map((a, j) => j === i ? { ...a, ...patch } : a))
  const total = value.filter(a => a.approved).reduce((t, a) => t + (Number(a.value) || 0), 0)

  return (
    <div className="space-y-3">
      <p className="text-sm font-medium text-slate-700">Aparelhos deste atendimento</p>
      {value.map((a, i) => (
        <div key={i} className={`rounded-xl border p-3 space-y-2.5 ${a.approved === true ? 'border-emerald-200 bg-emerald-50/40' : a.approved === false ? 'border-amber-200 bg-amber-50/40' : 'border-slate-200'}`}>
          <div>
            <p className="text-sm font-bold text-slate-800">{i + 1}. {applianceLabel(a)}{a.model ? <span className="font-normal text-slate-500"> · {a.model}</span> : null}</p>
            {a.defect && <p className="text-xs text-slate-500">Defeito: {a.defect}</p>}
          </div>
          <div className="grid grid-cols-2 gap-2">
            <button type="button" onClick={() => set(i, { approved: true })}
              className={`flex items-center justify-center gap-1.5 py-2.5 rounded-xl text-sm font-semibold border transition ${a.approved === true ? 'bg-emerald-500 border-emerald-500 text-white' : 'bg-white border-slate-200 text-slate-600'}`}>
              <CheckCircle className="w-4 h-4" /> Aprovou
            </button>
            <button type="button" onClick={() => set(i, { approved: false })}
              className={`flex items-center justify-center gap-1.5 py-2.5 rounded-xl text-sm font-semibold border transition ${a.approved === false ? 'bg-amber-500 border-amber-500 text-white' : 'bg-white border-slate-200 text-slate-600'}`}>
              <XCircle className="w-4 h-4" /> Não aprovou
            </button>
          </div>
          {a.approved !== null && (
            <>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">{a.approved ? 'O que foi feito *' : 'Orçamento: o que precisa fazer *'}</label>
                <textarea rows={2} value={a.description} onChange={e => set(i, { description: e.target.value })}
                  className={`${inputCls} resize-none`} placeholder={a.approved ? 'Ex: troca do compressor 1/4 e carga de gás' : 'Ex: troca da placa eletrônica'} />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">{a.approved ? 'Valor cobrado (R$) *' : 'Valor do orçamento (R$)'}</label>
                <MoneyInput min="0" step="0.01" value={a.value || ''} onChange={e => set(i, { value: Number(e.target.value) })} className={inputCls} placeholder="0,00" />
              </div>
              {a.approved === false && <p className="text-[11px] text-amber-800">Sai na nota como orçamento não aprovado (não soma no total).</p>}
            </>
          )}
        </div>
      ))}
      <div className="rounded-lg bg-slate-50 border border-slate-100 px-3 py-2.5 text-sm flex justify-between font-semibold text-slate-800">
        <span>Total recebido (aprovados)</span><span>{BRL(total)}</span>
      </div>
    </div>
  )
}

// O que falta preencher (ou '' se está tudo certo)
export function applianceResultsError(list: ApplianceResult[]): string {
  for (const a of list) {
    const n = applianceLabel(a)
    if (a.approved === null) return `Marque se o cliente aprovou: ${n}.`
    if (a.approved && !a.description.trim()) return `Escreva o que foi feito: ${n}.`
    if (a.approved && !(Number(a.value) > 0)) return `Informe o valor cobrado: ${n}.`
    if (a.approved === false && !a.description.trim()) return `Escreva o orçamento: ${n}.`
  }
  if (!list.some(a => a.approved)) return 'Nenhum aparelho foi aprovado: volte e use "Não aprovado" no atendimento.'
  return ''
}
