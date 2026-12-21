'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { usePhotoEditor } from '@/components/PhotoEditor'
import { useRouter } from 'next/navigation'
import { Play, CheckCircle, XCircle, Loader2, Timer, Camera, Paperclip, X, CalendarClock, Wrench } from 'lucide-react'
import {
  getCallVisits, startServiceVisit, finishServiceVisit, VISIT_OUTCOME_LABEL, type VisitOutcome,
} from '@/lib/db/service-visits'
import { formatDuration } from '@/lib/business-hours'
import { useTenant } from '@/lib/tenant-context'
import { createClient } from '@/lib/supabase/client'
import Portal from '@/components/Portal'
import MoneyInput from '@/components/MoneyInput'

const END_REASONS: { value: VisitOutcome; label: string; date: 'required' | 'optional' | 'none'; notes: boolean; time?: boolean }[] = [
  { value: 'orcamento', label: 'Orçamento — cliente vai decidir', date: 'none', notes: false },
  { value: 'nao_aprovou', label: 'Cliente não aprovou', date: 'none', notes: false },
  { value: 'sem_conserto', label: 'Não tem conserto', date: 'none', notes: false },
  { value: 'sem_defeito', label: 'Não tinha defeito (sem cobrança)', date: 'none', notes: false },
  { value: 'pagou_somente_visita', label: 'Pagou somente a taxa', date: 'none', notes: false },
  { value: 'cliente_ausente', label: 'Cliente não estava em casa', date: 'optional', notes: false },
  { value: 'remarcado', label: 'Cliente remarcou', date: 'optional', notes: false },
  { value: 'faltou_peca', label: 'Faltou peça', date: 'optional', notes: false },
  { value: 'outro', label: 'Outro', date: 'optional', notes: true },
]

// No login do técnico o "Encerrar serviço" é só pra serviço que NÃO foi fechado
// ("Não tinha defeito" só onde a empresa ligou: call_form_config.reason_sem_defeito — Eletromark)
const TECNICO_END_REASONS: VisitOutcome[] = ['nao_aprovou', 'sem_conserto', 'sem_defeito', 'pagou_somente_visita']
// Motivos em que o técnico passou um orçamento (call_form_config.quote_on_refusal)
const QUOTE_REASONS: VisitOutcome[] = ['nao_aprovou', 'orcamento', 'pagou_somente_visita']

function timeOf(iso: string) {
  return new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
}

// Iniciar / encerrar serviço (Rodrigues). O tempo nunca é guardado no
// celular: o banco grava a hora de início e a tela só mostra quanto passou
// desde então — fechar o app, trocar de aparelho etc. não perde nada.
export default function ServiceTimer({ callId, status, onChanged, isReturn = false, inGroup = false, appliances = [] }: {
  callId: string
  status: string
  onChanged: () => void
  isReturn?: boolean   // retorno: tem o botão "Resolvido"
  inGroup?: boolean    // um dos aparelhos de um atendimento com vários: o orçamento sai na nota final
  appliances?: { appliance: string; brand?: string | null }[]   // vários aparelhos na mesma OS: orçamento de cada um
}) {
  const router = useRouter()
  const { isTecnico, tenant } = useTenant()
  const noDefect = tenant?.call_form_config?.reason_sem_defeito === true
  // "Pagou somente a taxa": o técnico diz como o cliente pagou (Rodrigues)
  const askFeePayment = tenant?.call_form_config?.visit_fee_payment_method === true
  const [feePay, setFeePay] = useState('')
  // Cliente não aprovou: o orçamento que o técnico passou (sai na nota e fica no chamado — migration_v63)
  const quoteOnRefusal = tenant?.call_form_config?.quote_on_refusal === true
  const [quoteDesc, setQuoteDesc] = useState('')
  const [quoteValue, setQuoteValue] = useState(0)
  // Vários aparelhos no mesmo chamado: um orçamento por aparelho
  const multiQuote = appliances.length > 1
  const [quoteParts, setQuoteParts] = useState<{ desc: string; value: number }[]>([])
  const qp = (i: number) => quoteParts[i] ?? { desc: '', value: 0 }
  const setQp = (i: number, patch: Partial<{ desc: string; value: number }>) =>
    setQuoteParts(prev => appliances.map((_, j) => j === i ? { ...qp(j), ...patch } : (prev[j] ?? { desc: '', value: 0 })))
  const brl = (v: number) => `R$ ${v.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
  // Junta os orçamentos num texto só (fica no chamado e sai na nota)
  const composedQuote = () => multiQuote
    ? appliances.map((a, i) => qp(i).desc.trim() ? `${a.appliance}${a.brand ? ` ${a.brand}` : ''}: ${qp(i).desc.trim()}${qp(i).value > 0 ? ` (${brl(qp(i).value)})` : ''}` : '').filter(Boolean).join('\n')
    : quoteDesc.trim()
  const composedValue = () => multiQuote ? appliances.reduce((t, _, i) => t + (qp(i).value || 0), 0) : quoteValue
  const [visits, setVisits] = useState<any[]>([])
  const [loaded, setLoaded] = useState(false)
  const [now, setNow] = useState(() => Date.now())
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [endOpen, setEndOpen] = useState(false)
  // "Serviço aprovado": feito agora (vai pra OS) ou aprovado pra fazer em outro horário
  const [approveOpen, setApproveOpen] = useState(false)
  const [later, setLater] = useState(false)
  // Retorno resolvido: descrição do que foi feito
  const [resolvedOpen, setResolvedOpen] = useState(false)
  const [resolvedNotes, setResolvedNotes] = useState('')
  const [laterDate, setLaterDate] = useState('')
  const [laterTime, setLaterTime] = useState('')
  const [reason, setReason] = useState<VisitOutcome | null>(null)
  const [newDate, setNewDate] = useState('')
  const [notes, setNotes] = useState('')
  const [newTime, setNewTime] = useState('')
  // Fotos de como o técnico encontrou o aparelho (ficam no chamado e saem no relatório)
  const [photos, setPhotos] = useState<{ id: string; file: File; preview: string }[]>([])
  const cameraRef = useRef<HTMLInputElement>(null)
  const galleryRef = useRef<HTMLInputElement>(null)
  // Zoom, enquadrar e cortar a foto antes de usar
  const photoEd = usePhotoEditor()

  const load = useCallback(() => {
    getCallVisits(callId)
      .then(setVisits)
      .catch(console.error)
      .finally(() => setLoaded(true))
  }, [callId])

  useEffect(() => { load() }, [load])

  const open = visits.find(v => !v.finished_at)
  const finished = visits.filter(v => v.finished_at)

  useEffect(() => {
    if (!open) return
    setNow(Date.now())
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [open])

  async function handleStart() {
    setBusy(true); setError('')
    try {
      await startServiceVisit(callId)
      load()
    } catch (e: any) {
      setError(e?.message ?? 'Não foi possível iniciar o serviço.')
    } finally { setBusy(false) }
  }

  async function handleApproved() {
    setBusy(true); setError('')
    try {
      await finishServiceVisit(callId, 'aprovado')
      // Técnico completa a OS numa tela própria (não edita o chamado do dono)
      router.push(`/dashboard/chamados/${callId}/${isTecnico ? 'finalizar' : 'editar'}`)
    } catch (e: any) {
      setError(e?.message ?? 'Não foi possível encerrar o serviço.')
      setBusy(false)
    }
  }

  async function handleResolved() {
    if (!resolvedNotes.trim()) { setError('Descreva o que foi resolvido.'); return }
    setBusy(true); setError('')
    try {
      await finishServiceVisit(callId, 'resolvido', resolvedNotes.trim())
      if (photos.length > 0) {
        const storage = createClient().storage.from('chamados-anexos')
        await Promise.all(photos.map(({ file }, i) => {
          const safe = file.name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-zA-Z0-9._-]/g, '_')
          return storage.upload(`${callId}/${Date.now() + i}_${safe}`, file).catch(console.error)
        }))
        photos.forEach(p => URL.revokeObjectURL(p.preview))
      }
      setResolvedOpen(false); setResolvedNotes(''); setPhotos([])
      load()
      onChanged()
    } catch (e: any) {
      setError(/resultado inv/i.test(e?.message ?? '') ? 'Falta rodar a migration_v41.sql no Supabase.' : (e?.message ?? 'Não foi possível salvar.'))
    } finally { setBusy(false) }
  }

  // Cliente aprovou, mas o técnico tem outro serviço agora: o chamado continua
  // agendado, já como aprovado, na nova data e horário
  async function handleApprovedLater() {
    if (!laterDate || !laterTime) { setError('Escolha a nova data e o horário.'); return }
    setBusy(true); setError('')
    try {
      await finishServiceVisit(callId, 'aprovado_reagendado', undefined, laterDate, laterTime)
      setApproveOpen(false); setLater(false); setLaterDate(''); setLaterTime('')
      load()
      onChanged()
    } catch (e: any) {
      setError(/resultado inv|p_new_time|finish_service_visit/i.test(e?.message ?? '') ? 'Falta rodar a migration_v38.sql no Supabase.' : (e?.message ?? 'Não foi possível salvar.'))
    } finally { setBusy(false) }
  }

  const endReasons = (isTecnico ? END_REASONS.filter(r => TECNICO_END_REASONS.includes(r.value)) : END_REASONS)
    .filter(r => r.value !== 'sem_defeito' || noDefect)
  const reasonCfg = endReasons.find(r => r.value === reason) ?? null
  const missing = !reasonCfg ? 'Escolha o motivo'
    : reasonCfg.date === 'required' && !newDate ? 'Escolha a nova data'
    : reasonCfg.time && !newTime ? 'Escolha o novo horário'
    : reasonCfg.notes && !notes.trim() ? 'Escreva uma observação'
    : askFeePayment && reasonCfg.value === 'pagou_somente_visita' && !feePay ? 'Escolha como o cliente pagou a taxa'
    : quoteOnRefusal && inGroup && !multiQuote && QUOTE_REASONS.includes(reasonCfg.value) && !quoteDesc.trim() ? 'Escreva o orçamento (o que precisa fazer)'
    : quoteOnRefusal && multiQuote && reasonCfg.value === 'nao_aprovou' && appliances.some((_, i) => !qp(i).desc.trim()) ? 'Escreva o orçamento de cada aparelho'
    : ''
  const canConfirmEnd = !missing

  function addPhotos(list: FileList | File[] | null) {
    if (!list?.length) return
    setPhotos(prev => [...prev, ...Array.from(list).map(file => ({ id: `${Date.now()}${Math.random()}`, file, preview: URL.createObjectURL(file) }))])
  }

  async function handleEnd() {
    if (!canConfirmEnd || !reasonCfg) return
    setBusy(true); setError('')
    try {
      await finishServiceVisit(callId, reasonCfg.value, notes, reasonCfg.date === 'none' ? undefined : (newDate || undefined), reasonCfg.time ? (newTime || undefined) : undefined)
      if (quoteOnRefusal && QUOTE_REASONS.includes(reasonCfg.value) && (composedQuote() || composedValue() > 0)) {
        const { error: qErr } = await createClient().rpc('set_call_quote', { p_call_id: callId, p_description: composedQuote(), p_value: composedValue() || 0 })
        if (qErr) console.error(qErr)
      }
      if (askFeePayment && reasonCfg.value === 'pagou_somente_visita' && feePay) {
        const { error: payErr } = await createClient().rpc('set_visit_fee_payment', { p_call_id: callId, p_method: feePay })
        if (payErr) console.error(payErr)
      }
      // Fotos de como encontrou o aparelho: sobem depois de encerrar (se alguma falhar, o encerramento vale)
      if (photos.length > 0) {
        const storage = createClient().storage.from('chamados-anexos')
        await Promise.all(photos.map(({ file }, i) => {
          const safe = file.name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-zA-Z0-9._-]/g, '_')
          return storage.upload(`${callId}/${Date.now() + i}_${safe}`, file).catch(console.error)
        }))
        photos.forEach(p => URL.revokeObjectURL(p.preview))
      }
      setEndOpen(false)
      setNotes(''); setNewDate(''); setNewTime(''); setReason(null); setPhotos([]); setFeePay(''); setQuoteDesc(''); setQuoteValue(0); setQuoteParts([])
      load()
      onChanged()
    } catch (e: any) {
      setError(/resultado inv|p_new_time|finish_service_visit/i.test(e?.message ?? '') ? 'Esse motivo é novo: rode a migration_v38.sql no Supabase.' : (e?.message ?? 'Não foi possível encerrar o serviço.'))
    } finally { setBusy(false) }
  }

  if (!loaded) return null
  if (status !== 'agendado' && !open && finished.length === 0) return null

  return (
    <div className="bg-white rounded-xl border border-slate-100 shadow-sm p-5 space-y-4">
      <h2 className="font-semibold text-slate-800 flex items-center gap-2 text-sm">
        <Timer className="w-4 h-4 text-blue-600" />
        Atendimento
      </h2>

      {open ? (
        <div className="space-y-3">
          <div className="text-center">
            <p className="text-xs text-slate-500">Serviço em andamento desde {timeOf(open.started_at)}</p>
            <p className="text-4xl font-bold tabular-nums text-slate-800 mt-1">
              {formatDuration(now - new Date(open.started_at).getTime())}
            </p>
          </div>
          {isReturn && (
            <button onClick={() => { setError(''); setResolvedOpen(true) }} disabled={busy}
              className="w-full flex items-center justify-center gap-2 py-3 rounded-xl text-sm font-bold bg-violet-600 text-white hover:bg-violet-700 disabled:opacity-60 transition">
              <Wrench className="w-4 h-4" /> Resolvido
            </button>
          )}
          <div className="grid grid-cols-2 gap-2">
            <button onClick={() => { setError(''); setLater(false); setApproveOpen(true) }} disabled={busy}
              className="flex items-center justify-center gap-2 py-3 rounded-xl text-sm font-bold bg-emerald-500 text-white hover:bg-emerald-600 disabled:opacity-60 transition">
              {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <CheckCircle className="w-4 h-4" />}
              Serviço aprovado
            </button>
            <button onClick={() => setEndOpen(true)} disabled={busy}
              className="flex items-center justify-center gap-2 py-3 rounded-xl text-sm font-bold bg-red-50 text-red-600 border border-red-200 hover:bg-red-100 disabled:opacity-60 transition">
              <XCircle className="w-4 h-4" />
              {isTecnico ? 'Não aprovado' : 'Encerrar serviço'}
            </button>
          </div>
        </div>
      ) : status === 'agendado' && (
        <button onClick={handleStart} disabled={busy}
          className="w-full flex items-center justify-center gap-2 py-3.5 rounded-xl text-base font-bold text-white disabled:opacity-60 transition active:scale-[0.98]"
          style={{ background: 'var(--primary)' }}>
          {busy ? <Loader2 className="w-5 h-5 animate-spin" /> : <Play className="w-5 h-5" />}
          Iniciar serviço
        </button>
      )}

      {error && <p className="text-sm text-red-500">{error}</p>}

      {photoEd.element}
      {finished.length > 0 && (
        <div className="border-t border-slate-100 pt-3 space-y-2">
          <p className="text-xs font-semibold text-slate-500 uppercase tracking-wide">Visitas anteriores</p>
          {finished.map(v => (
            <div key={v.id} className="text-sm">
              <p className="text-slate-700">
                <span className="font-medium">{new Date(v.started_at).toLocaleDateString('pt-BR')}</span>
                {' · '}{timeOf(v.started_at)}–{timeOf(v.finished_at)}
                {' · '}<span className="font-semibold">{formatDuration(new Date(v.finished_at).getTime() - new Date(v.started_at).getTime())}</span>
              </p>
              <p className="text-xs text-slate-500">
                {VISIT_OUTCOME_LABEL[v.outcome] ?? v.outcome ?? 'Encerrado manualmente'}{v.notes ? ` — ${v.notes}` : ''}
              </p>
            </div>
          ))}
        </div>
      )}

      {resolvedOpen && (
        <Portal>
        <div className="fixed inset-0 z-[70] flex items-center justify-center p-4" style={{ backdropFilter: 'blur(4px)', background: 'rgba(0,0,0,0.4)' }}>
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-sm p-6 space-y-4 max-h-[90dvh] overflow-y-auto">
            <div>
              <h2 className="text-lg font-bold text-zinc-900">Retorno resolvido</h2>
              <p className="text-xs text-zinc-500 mt-0.5">Sem cobrança. Se usou peça ou cobrou algo, use "Serviço aprovado".</p>
            </div>
            <div>
              <label className="block text-xs font-medium text-zinc-500 mb-1.5">O que foi resolvido? *</label>
              <textarea rows={4} value={resolvedNotes} onChange={e => setResolvedNotes(e.target.value)} autoFocus
                className="w-full border border-zinc-200 rounded-xl px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-violet-400 resize-none"
                placeholder="Ex: regulei o termostato e troquei a borracha da porta, que estava descolada" />
            </div>
            <div>
              <label className="block text-xs font-medium text-zinc-500 mb-1.5">Fotos (opcional)</label>
              <div className="flex flex-wrap gap-2">
                <button type="button" onClick={() => cameraRef.current?.click()}
                  className="flex items-center gap-1.5 px-3 py-2 rounded-xl text-sm font-medium bg-orange-50 border border-orange-200 text-orange-600"><Camera className="w-4 h-4" /> Tirar foto</button>
                <button type="button" onClick={() => galleryRef.current?.click()}
                  className="flex items-center gap-1.5 px-3 py-2 rounded-xl text-sm font-medium bg-zinc-50 border border-zinc-200 text-zinc-600"><Paperclip className="w-4 h-4" /> Galeria</button>
              </div>
              <input ref={cameraRef} type="file" accept="image/*" capture="environment" className="hidden" onChange={photoEd.onChange(addPhotos)} />
              <input ref={galleryRef} type="file" accept="image/*" multiple className="hidden" onChange={photoEd.onChange(addPhotos)} />
              {photos.length > 0 && (
                <div className="grid grid-cols-3 gap-2 mt-2">
                  {photos.map(p => (
                    <div key={p.id} className="relative rounded-lg overflow-hidden border border-zinc-200 bg-zinc-50">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={p.preview} alt="" className="w-full h-20 object-cover" />
                      <button type="button" onClick={() => { URL.revokeObjectURL(p.preview); setPhotos(l => l.filter(x => x.id !== p.id)) }}
                        className="absolute top-1 right-1 bg-black/60 text-white rounded-full p-1"><X className="w-3 h-3" /></button>
                    </div>
                  ))}
                </div>
              )}
            </div>
            {error && <p className="text-sm text-red-500">{error}</p>}
            <div className="flex gap-3">
              <button onClick={() => { setResolvedOpen(false); setError('') }} disabled={busy}
                className="flex-1 py-2.5 rounded-xl text-sm font-medium bg-zinc-100 text-zinc-600 hover:bg-zinc-200 transition">Cancelar</button>
              <button onClick={handleResolved} disabled={busy || !resolvedNotes.trim()}
                className="flex-1 py-2.5 rounded-xl text-sm font-semibold text-white bg-violet-600 disabled:opacity-50 transition">
                {busy ? 'Salvando...' : 'Confirmar'}
              </button>
            </div>
          </div>
        </div>
        </Portal>
      )}

      {approveOpen && (
        <Portal>
        <div className="fixed inset-0 z-[70] flex items-center justify-center p-4" style={{ backdropFilter: 'blur(4px)', background: 'rgba(0,0,0,0.4)' }}>
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-sm p-6 space-y-4 max-h-[90dvh] overflow-y-auto">
            <h2 className="text-lg font-bold text-zinc-900">Serviço aprovado</h2>
            <div className="space-y-2">
              <button type="button" onClick={handleApproved} disabled={busy}
                className="w-full flex items-center gap-3 p-4 rounded-xl text-left bg-emerald-500 text-white disabled:opacity-60">
                {busy && !later ? <Loader2 className="w-5 h-5 animate-spin flex-shrink-0" /> : <CheckCircle className="w-5 h-5 flex-shrink-0" />}
                <span><span className="block text-sm font-bold">Feito agora</span><span className="block text-xs opacity-90">Completar a ordem de serviço</span></span>
              </button>
              <button type="button" onClick={() => { setLater(true); setError('') }} disabled={busy}
                className="w-full flex items-center gap-3 p-4 rounded-xl text-left border transition"
                style={{ borderColor: later ? '#f97316' : '#e4e4e7', background: later ? '#fff7ed' : '#fff' }}>
                <CalendarClock className="w-5 h-5 flex-shrink-0 text-orange-500" />
                <span><span className="block text-sm font-bold text-zinc-800">Vou fazer em outro horário</span><span className="block text-xs text-zinc-500">Cliente aprovou, mas o serviço fica pra depois</span></span>
              </button>
            </div>
            {later && (
              <>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-zinc-500 mb-1.5">Nova data *</label>
                    <input type="date" value={laterDate} onChange={e => setLaterDate(e.target.value)}
                      className="w-full border border-zinc-200 rounded-xl px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-orange-400" />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-zinc-500 mb-1.5">Novo horário *</label>
                    <input type="time" value={laterTime} onChange={e => setLaterTime(e.target.value)}
                      className="w-full border border-zinc-200 rounded-xl px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-orange-400" />
                  </div>
                </div>
                <p className="text-xs text-emerald-700 bg-emerald-50 border border-emerald-100 rounded-lg px-3 py-2">
                  O chamado continua na agenda, já como aprovado, no dia e horário escolhidos.
                </p>
              </>
            )}
            {error && <p className="text-sm text-red-500">{error}</p>}
            <div className="flex gap-3">
              <button onClick={() => { setApproveOpen(false); setError('') }} disabled={busy}
                className="flex-1 py-2.5 rounded-xl text-sm font-medium bg-zinc-100 text-zinc-600 hover:bg-zinc-200 transition">Cancelar</button>
              {later && (
                <button onClick={handleApprovedLater} disabled={busy || !laterDate || !laterTime}
                  className="flex-1 py-2.5 rounded-xl text-sm font-semibold text-white bg-orange-500 disabled:opacity-50 transition">
                  {busy ? 'Salvando...' : 'Confirmar'}
                </button>
              )}
            </div>
          </div>
        </div>
        </Portal>
      )}

      {endOpen && (
        <Portal>
        <div className="fixed inset-0 z-[70] flex items-center justify-center p-4" style={{ backdropFilter: 'blur(4px)', background: 'rgba(0,0,0,0.4)' }}>
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-sm p-6 space-y-4 max-h-[90dvh] overflow-y-auto">
            <h2 className="text-lg font-bold text-zinc-900">{isTecnico ? 'Serviço não aprovado' : 'Encerrar serviço'}</h2>
            <div className="space-y-2">
              {endReasons.map(r => (
                <label key={r.value} className="flex items-center gap-3 p-3 border rounded-xl cursor-pointer transition hover:bg-zinc-50"
                  style={{ borderColor: reason === r.value ? '#f97316' : '#e4e4e7' }}>
                  <input type="radio" name="endReason" checked={reason === r.value}
                    onChange={() => setReason(r.value)} className="accent-orange-500" />
                  <span className="text-sm font-medium text-zinc-700">{r.label}</span>
                </label>
              ))}
            </div>
            {reasonCfg && reasonCfg.date !== 'none' && (
              <div className={reasonCfg.time ? 'grid grid-cols-2 gap-3' : ''}>
                <div>
                  <label className="block text-xs font-medium text-zinc-500 mb-1.5">
                    Nova data {reasonCfg.date === 'required' ? '*' : '(opcional)'}
                  </label>
                  <input type="date" value={newDate} onChange={e => setNewDate(e.target.value)}
                    className="w-full border border-zinc-200 rounded-xl px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-orange-400" />
                </div>
                {reasonCfg.time && (
                  <div>
                    <label className="block text-xs font-medium text-zinc-500 mb-1.5">Novo horário *</label>
                    <input type="time" value={newTime} onChange={e => setNewTime(e.target.value)}
                      className="w-full border border-zinc-200 rounded-xl px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-orange-400" />
                  </div>
                )}
              </div>
            )}
            {askFeePayment && reason === 'pagou_somente_visita' && (
              <div>
                <label className="block text-xs font-medium text-zinc-500 mb-1.5">Como o cliente pagou a taxa? *</label>
                <div className="grid grid-cols-3 gap-2">
                  {['PIX', 'Dinheiro', 'Cartão'].map(m => (
                    <button key={m} type="button" onClick={() => setFeePay(m)}
                      className={`py-2.5 rounded-xl text-sm font-semibold border transition ${feePay === m ? 'bg-orange-500 border-orange-500 text-white' : 'bg-white border-zinc-200 text-zinc-600'}`}>
                      {m}
                    </button>
                  ))}
                </div>
              </div>
            )}
            {quoteOnRefusal && reasonCfg && QUOTE_REASONS.includes(reasonCfg.value) && (
              <div className="rounded-xl border border-amber-200 bg-amber-50/60 p-3 space-y-2">
                <p className="text-sm font-semibold text-amber-900">Orçamento passado ao cliente</p>
                {multiQuote ? appliances.map((a, i) => (
                  <div key={i} className="rounded-lg bg-white border border-amber-100 p-2.5 space-y-2">
                    <p className="text-xs font-bold text-zinc-700">{i + 1}. {a.appliance}{a.brand ? ` ${a.brand}` : ''}</p>
                    <textarea rows={2} value={qp(i).desc} onChange={e => setQp(i, { desc: e.target.value })}
                      className="w-full border border-zinc-200 rounded-xl px-3 py-2 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-orange-400 resize-none"
                      placeholder={reason === 'nao_aprovou' ? 'O que precisa fazer *' : 'O que precisa fazer'} />
                    <MoneyInput min="0" step="0.01" value={qp(i).value || ''} onChange={e => setQp(i, { value: Number(e.target.value) })}
                      className="w-full border border-zinc-200 rounded-xl px-3 py-2 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-orange-400" placeholder="Valor do orçamento (R$)" />
                  </div>
                )) : (<>
                <div>
                  <label className="block text-xs font-medium text-zinc-600 mb-1">O que precisa fazer {inGroup ? '*' : '(opcional)'}</label>
                  <textarea rows={2} value={quoteDesc} onChange={e => setQuoteDesc(e.target.value)}
                    className="w-full border border-zinc-200 rounded-xl px-3 py-2.5 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-orange-400 resize-none"
                    placeholder="Ex: troca da placa eletrônica" />
                </div>
                <div>
                  <label className="block text-xs font-medium text-zinc-600 mb-1">Valor do orçamento (R$)</label>
                  <MoneyInput min="0" step="0.01" value={quoteValue || ''} onChange={e => setQuoteValue(Number(e.target.value))}
                    className="w-full border border-zinc-200 rounded-xl px-3 py-2.5 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-orange-400" />
                </div>
                </>)}
                <p className="text-[11px] text-amber-800">Fica guardado no chamado{inGroup ? ' e sai na nota junto com o outro aparelho' : ''}: se o cliente ligar de novo, já sabe o que fazer.</p>
              </div>
            )}
            {reasonCfg?.time && (
              <p className="text-xs text-emerald-700 bg-emerald-50 border border-emerald-100 rounded-lg px-3 py-2">
                O chamado continua na sua agenda, já como aprovado, no dia e horário escolhidos.
              </p>
            )}
            <div>
              <label className="block text-xs font-medium text-zinc-500 mb-1.5">
                Observação {reasonCfg?.notes ? '*' : '(opcional)'}
              </label>
              <textarea rows={3} value={notes} onChange={e => setNotes(e.target.value)}
                className="w-full border border-zinc-200 rounded-xl px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-orange-400 resize-none"
                placeholder="Ex: precisa de compressor 1/4 HP..." />
            </div>
            <div>
              <label className="block text-xs font-medium text-zinc-500 mb-1.5">Foto de como encontrou o aparelho (opcional)</label>
              <div className="flex flex-wrap gap-2">
                <button type="button" onClick={() => cameraRef.current?.click()}
                  className="flex items-center gap-1.5 px-3 py-2 rounded-xl text-sm font-medium bg-orange-50 border border-orange-200 text-orange-600"><Camera className="w-4 h-4" /> Tirar foto</button>
                <button type="button" onClick={() => galleryRef.current?.click()}
                  className="flex items-center gap-1.5 px-3 py-2 rounded-xl text-sm font-medium bg-zinc-50 border border-zinc-200 text-zinc-600"><Paperclip className="w-4 h-4" /> Galeria</button>
              </div>
              <input ref={cameraRef} type="file" accept="image/*" capture="environment" className="hidden" onChange={photoEd.onChange(addPhotos)} />
              <input ref={galleryRef} type="file" accept="image/*" multiple className="hidden" onChange={photoEd.onChange(addPhotos)} />
              {photos.length > 0 && (
                <div className="grid grid-cols-3 gap-2 mt-2">
                  {photos.map(p => (
                    <div key={p.id} className="relative rounded-lg overflow-hidden border border-zinc-200 bg-zinc-50">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={p.preview} alt="" className="w-full h-20 object-cover" />
                      <button type="button" onClick={() => { URL.revokeObjectURL(p.preview); setPhotos(l => l.filter(x => x.id !== p.id)) }}
                        className="absolute top-1 right-1 bg-black/60 text-white rounded-full p-1"><X className="w-3 h-3" /></button>
                    </div>
                  ))}
                </div>
              )}
            </div>
            {error && <p className="text-sm text-red-500">{error}</p>}
            {missing && <p className="text-xs text-zinc-400 text-center">{missing} pra confirmar.</p>}
            <div className="flex gap-3">
              <button onClick={() => { setEndOpen(false); setError('') }} disabled={busy}
                className="flex-1 py-2.5 rounded-xl text-sm font-medium bg-zinc-100 text-zinc-600 hover:bg-zinc-200 transition">
                Cancelar
              </button>
              <button onClick={handleEnd} disabled={busy || !canConfirmEnd}
                className="flex-1 py-2.5 rounded-xl text-sm font-semibold bg-red-500 text-white hover:bg-red-600 disabled:opacity-50 transition">
                {busy ? 'Salvando...' : 'Confirmar'}
              </button>
            </div>
          </div>
        </div>
        </Portal>
      )}
    </div>
  )
}
