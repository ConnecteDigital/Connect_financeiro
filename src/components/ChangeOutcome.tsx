'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { RefreshCw, Loader2, ChevronLeft } from 'lucide-react'
import { tecnicoChangeOutcome } from '@/lib/db/service-visits'
import { createClient } from '@/lib/supabase/client'
import { useTenant } from '@/lib/tenant-context'
import { toastSuccess } from '@/components/Toast'

type Target = 'aprovado' | 'orcamento' | 'nao_aprovou' | 'sem_conserto' | 'sem_defeito' | 'pagou_somente_visita' | 'agendado'

const OPTIONS = [
  { value: 'aprovado', label: 'Cliente aprovou', cls: 'bg-emerald-500 text-white border-emerald-500' },
  { value: 'orcamento', label: 'Orçamento', cls: 'bg-sky-50 text-sky-700 border-sky-200' },
  { value: 'nao_aprovou', label: 'Não aprovou', cls: 'bg-amber-50 text-amber-700 border-amber-200' },
  { value: 'pagou_somente_visita', label: 'Pagou só a taxa', cls: 'bg-cyan-50 text-cyan-700 border-cyan-200' },
  { value: 'agendado', label: 'Ainda está agendado (cliquei errado)', cls: 'bg-white text-slate-700 border-slate-300' },
] as const

// Motivos do "Não aprovou" (o chamado fica "não aprovou"; o motivo vai pro atendimento)
const NOT_APPROVED_REASONS: { value: Target; label: string }[] = [
  { value: 'nao_aprovou', label: 'Cliente não aprovou' },
  { value: 'sem_conserto', label: 'Não tem conserto' },
  { value: 'sem_defeito', label: 'Não tinha defeito (sem cobrança)' },
]

const LABEL: Record<string, string> = {
  orcamento: 'Orçamento', nao_aprovou: 'Não aprovou', pagou_somente_visita: 'Pagou só a taxa',
  aprovado: 'Aprovado', retorno: 'Retorno aprovado',
}
const REASON_LABEL: Record<string, string> = { sem_conserto: 'Sem conserto', sem_defeito: 'Sem defeito · sem cobrança' }

// Técnico: chamado recusado, orçamento ou aprovado (ainda sem OS) → pode
// mudar o resultado, inclusive voltar pra agendado se clicou errado.
// "Cliente aprovou" leva direto pra completar a OS. "Não aprovou" já abre
// os motivos; "Pagou só a taxa" pede a forma de pagamento (Rodrigues).
export default function ChangeOutcome({ callId, status, reason, onChanged }: {
  callId: string
  status: string
  reason?: string | null   // motivo do último atendimento (sem_conserto, sem_defeito...)
  onChanged: () => void
}) {
  const router = useRouter()
  const { tenant } = useTenant()
  const noDefect = tenant?.call_form_config?.reason_sem_defeito === true
  const askFeePayment = tenant?.call_form_config?.visit_fee_payment_method === true
  const [open, setOpen] = useState(false)
  const [step, setStep] = useState<'' | 'nao_aprovou' | 'taxa'>('')
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState('')

  async function change(v: Target, feePay?: string) {
    setBusy(feePay ?? v); setError('')
    try {
      await tecnicoChangeOutcome(callId, v)
      if (feePay) {
        const { error: e } = await createClient().rpc('set_visit_fee_payment', { p_call_id: callId, p_method: feePay })
        if (e) console.error(e)
      }
      if (v === 'aprovado') {
        toastSuccess('Aprovado! Complete a OS.')
        router.push(`/dashboard/chamados/${callId}/finalizar`)
        return
      }
      toastSuccess(v === 'agendado' ? 'Voltou pra agendado!' : 'Resultado alterado!')
      setOpen(false); setStep('')
      onChanged()
    } catch (e: any) {
      const m = String(e?.message ?? '')
      setError(/resultado inv/i.test(m) && (v === 'sem_conserto' || v === 'sem_defeito') ? 'Falta atualizar o sistema (migration_v59). Avise o suporte.'
        : /tecnico_change_outcome|resultado inv/i.test(m) ? 'Rode a migration_v34.sql no Supabase.' : (m || 'Não foi possível alterar.'))
    } finally { setBusy(null) }
  }

  function pick(v: typeof OPTIONS[number]['value']) {
    if (v === 'nao_aprovou') { setStep('nao_aprovou'); return }
    if (v === 'pagou_somente_visita' && askFeePayment) { setStep('taxa'); return }
    change(v)
  }

  const approved = status === 'aprovado' || status === 'retorno'
  // Aprovado → não oferece "aprovou" de novo; os demais não voltam pra agendado.
  // "Não aprovou" continua aparecendo pra trocar o motivo.
  const options = OPTIONS.filter(o => (o.value !== status || o.value === 'nao_aprovou') && (approved ? o.value !== 'aprovado' : o.value !== 'agendado'))
  const reasons = NOT_APPROVED_REASONS.filter(r => (r.value !== 'sem_defeito' || noDefect)
    && !(status === 'nao_aprovou' && (reason === r.value || (r.value === 'nao_aprovou' && !REASON_LABEL[reason ?? '']))))
  const current = status === 'nao_aprovou' && reason && REASON_LABEL[reason] ? REASON_LABEL[reason] : (LABEL[status] ?? status)

  return (
    <div className="bg-white rounded-xl border border-slate-100 shadow-sm p-5 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <div>
          <p className="text-xs font-semibold text-slate-400 uppercase tracking-wide">Resultado</p>
          <p className="text-slate-800 font-semibold">{current}</p>
        </div>
        {!open && (
          <button type="button" onClick={() => { setOpen(true); setStep('') }}
            className="flex items-center gap-1.5 px-3 py-2 rounded-xl text-sm font-semibold border border-slate-200 text-slate-700">
            <RefreshCw className="w-4 h-4" /> {approved ? 'Cliquei errado' : 'Mudar resultado'}
          </button>
        )}
      </div>
      {open && step === '' && (
        <>
          <div className="grid grid-cols-2 gap-2">
            {options.map(o => (
              <button key={o.value} type="button" onClick={() => pick(o.value)} disabled={!!busy}
                className={`py-3 px-2 rounded-xl text-sm font-bold border transition disabled:opacity-60 ${o.cls} ${o.value === 'aprovado' || o.value === 'agendado' ? 'col-span-2' : ''}`}>
                {busy === o.value ? <Loader2 className="w-4 h-4 animate-spin inline" /> : o.label}
              </button>
            ))}
          </div>
          <button type="button" onClick={() => setOpen(false)} className="w-full py-2 text-sm text-slate-500">Cancelar</button>
        </>
      )}
      {open && step === 'nao_aprovou' && (
        <>
          <p className="text-sm font-semibold text-amber-800">Por que não aprovou?</p>
          <div className="space-y-2">
            {reasons.map(r => (
              <button key={r.value} type="button" onClick={() => change(r.value)} disabled={!!busy}
                className="w-full py-3 px-3 rounded-xl text-sm font-bold border text-left bg-amber-50 text-amber-800 border-amber-200 disabled:opacity-60 flex items-center justify-between">
                {r.label}
                {busy === r.value && <Loader2 className="w-4 h-4 animate-spin" />}
              </button>
            ))}
          </div>
          <button type="button" onClick={() => setStep('')} className="w-full py-2 text-sm text-slate-500 flex items-center justify-center gap-1"><ChevronLeft className="w-4 h-4" /> Voltar</button>
        </>
      )}
      {open && step === 'taxa' && (
        <>
          <p className="text-sm font-semibold text-cyan-800">Como o cliente pagou a taxa?</p>
          <div className="grid grid-cols-3 gap-2">
            {['PIX', 'Dinheiro', 'Cartão'].map(m => (
              <button key={m} type="button" onClick={() => change('pagou_somente_visita', m)} disabled={!!busy}
                className="py-3 rounded-xl text-sm font-bold border bg-cyan-50 text-cyan-700 border-cyan-200 disabled:opacity-60">
                {busy === m ? <Loader2 className="w-4 h-4 animate-spin inline" /> : m}
              </button>
            ))}
          </div>
          <button type="button" onClick={() => setStep('')} className="w-full py-2 text-sm text-slate-500 flex items-center justify-center gap-1"><ChevronLeft className="w-4 h-4" /> Voltar</button>
        </>
      )}
      {error && <p className="text-sm text-red-500">{error}</p>}
    </div>
  )
}
