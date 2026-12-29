'use client'

import { cleanPartsGuarantee } from '@/lib/parts-guarantee'
import { usePhotoEditor } from '@/components/PhotoEditor'
import MoneyInput from '@/components/MoneyInput'
import { useEffect, useState, useRef } from 'react'
import Portal from '@/components/Portal'
import MapButtons from '@/components/MapButtons'
import { callPoint } from '@/lib/geo'
import { ArrowLeft, Phone, CheckCircle, XCircle, Clock, Edit, DollarSign, User, FileText, Wrench, Paperclip, Upload, Trash2, Download, Printer, ClipboardList, Navigation, Copy, Check, MoreVertical, CalendarClock, Wallet, RotateCcw, Film, Image as ImageIcon, X } from 'lucide-react'
import Link from 'next/link'
import { use } from 'react'
import { useRouter } from 'next/navigation'
import { getCall, deleteCall, getReturnCalls, getCallSummary, updateCall } from '@/lib/db/calls'
import { createClient } from '@/lib/supabase/client'
import { getOriginLabel } from '@/lib/use-call-origins'
import { useTenant } from '@/lib/tenant-context'
import { mapsUrl } from '@/lib/maps'
import { formatAddress, navigationAddress } from '@/lib/address'
import { serviceWithoutAppliance } from '@/lib/service-config'
import ServiceTimer from '@/components/ServiceTimer'
import ApplianceGroupBox from '@/components/ApplianceGroupBox'
import { callAppliances, hasExtraAppliances } from '@/lib/appliances'
import TecnicoCallView from '@/components/TecnicoCallView'
import { useTecnicoQueue } from '@/lib/tecnico-queue'
import { paymentsFromOs, formatPaymentLine, osCardPending, osCardGross } from '@/lib/payments'
import { syncOsAutoExpenses } from '@/lib/db/service-orders'
import OsRefunds from '@/components/OsRefunds'

const statusConfig: Record<string, { label: string; color: string; bg: string; icon: React.ElementType }> = {
  agendado: { label: 'Agendado', color: 'text-blue-700', bg: 'bg-blue-100', icon: Clock },
  aprovado: { label: 'Aprovado', color: 'text-emerald-700', bg: 'bg-emerald-100', icon: CheckCircle },
  nao_aprovou: { label: 'Não aprovou', color: 'text-amber-700', bg: 'bg-amber-100', icon: XCircle },
  nao_quis_visita: { label: 'Não quis visita', color: 'text-slate-600', bg: 'bg-slate-100', icon: XCircle },
  cancelado: { label: 'Cancelado', color: 'text-red-600', bg: 'bg-red-100', icon: XCircle },
  pagou_somente_visita: { label: 'Pagou a visita', color: 'text-cyan-700', bg: 'bg-cyan-100', icon: Wallet },
  retorno: { label: 'Retorno', color: 'text-violet-700', bg: 'bg-violet-100', icon: RotateCcw },
  orcamento: { label: 'Orçamento', color: 'text-sky-700', bg: 'bg-sky-100', icon: FileText },
}

const paymentBadge: Record<string, { label: string; color: string }> = {
  pago: { label: 'Pago', color: 'bg-emerald-100 text-emerald-700' },
  pago_parcial: { label: 'Pago parcialmente', color: 'bg-amber-100 text-amber-700' },
  pendente: { label: 'Pendente', color: 'bg-red-100 text-red-600' },
}

const serviceTypeLabel: Record<string, string> = {
  proprio: 'Serviço Próprio',
  terceirizado_saida: 'Terceirizado (passamos para parceiro)',
  terceirizado_entrada: 'Recebido de parceiro',
}

const fmt = (v: number) => `R$ ${Number(v).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}`

// Observação do chamado: o gestor edita só ela, sem abrir o "Editar" inteiro
function NotesEditor({ callId, notes, onSaved }: { callId: string; notes: string | null; onSaved: (n: string | null) => void }) {
  const [editing, setEditing] = useState(false)
  const [text, setText] = useState(notes ?? '')
  const [saving, setSaving] = useState(false)
  async function save() {
    setSaving(true)
    try {
      const value = text.trim() || null
      await updateCall(callId, { notes: value })
      onSaved(value)
      setEditing(false)
    } catch (e) {
      console.error(e)
      alert('Não foi possível salvar a observação.')
    } finally { setSaving(false) }
  }
  if (!editing) {
    return (
      <div className="flex items-start justify-between gap-2">
        <p className={`text-sm whitespace-pre-wrap ${notes ? 'text-slate-600' : 'text-slate-400 italic'}`}>{notes || 'Sem observação'}</p>
        <button type="button" onClick={() => { setText(notes ?? ''); setEditing(true) }}
          className="flex items-center gap-1 text-xs font-semibold text-slate-500 bg-slate-100 rounded-lg px-2 py-1 flex-shrink-0">
          <Edit className="w-3.5 h-3.5" /> {notes ? 'Editar' : 'Adicionar'}
        </button>
      </div>
    )
  }
  return (
    <div className="space-y-2">
      <textarea rows={3} value={text} onChange={e => setText(e.target.value)} autoFocus
        className="w-full px-3 py-2 border border-slate-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-orange-400 resize-none"
        placeholder="Observação pro técnico..." />
      <div className="flex gap-2 justify-end">
        <button type="button" onClick={() => setEditing(false)} className="px-3 py-1.5 rounded-lg text-sm bg-slate-100 text-slate-600">Cancelar</button>
        <button type="button" onClick={save} disabled={saving} className="px-3 py-1.5 rounded-lg text-sm font-semibold text-white bg-orange-500 disabled:opacity-60">
          {saving ? 'Salvando...' : 'Salvar'}
        </button>
      </div>
    </div>
  )
}

export default function ChamadoDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params)
  const router = useRouter()
  const { tenant, isTecnico } = useTenant()
  const isRodrigues = tenant?.call_form_config?.rodrigues_custom === true
  const [call, setCall] = useState<any>(null)
  const [loading, setLoading] = useState(true)
  const [updatingPayment, setUpdatingPayment] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [attachments, setAttachments] = useState<any[]>([])
  const [uploading, setUploading] = useState(false)
  const [attachError, setAttachError] = useState('')
  const [moreOpen, setMoreOpen] = useState(false)
  const [addressCopied, setAddressCopied] = useState(false)
  const [returnCalls, setReturnCalls] = useState<any[]>([])
  const [originalCall, setOriginalCall] = useState<any>(null)
  const [cardNet, setCardNet] = useState('')
  const [confirmingCard, setConfirmingCard] = useState(false)
  const [cardError, setCardError] = useState('')
  const fileInputRef = useRef<HTMLInputElement>(null)
  // Zoom, enquadrar e cortar a foto antes de usar
  const photoEd = usePhotoEditor()
  const [preview, setPreview] = useState<string | null>(null)
  const kindOf = (name: string): 'video' | 'foto' | 'arquivo' =>
    /\.(mp4|mov|m4v|webm|3gp|avi|mkv)$/i.test(name) ? 'video' : /\.(jpe?g|png|gif|webp|heic|heif)$/i.test(name) ? 'foto' : 'arquivo'
  const attachmentUrl = (name: string) => createClient().storage.from('chamados-anexos').getPublicUrl(`${id}/${name}`).data.publicUrl
  const queue = useTecnicoQueue(isTecnico)

  async function copyAddress(text: string) {
    try {
      await navigator.clipboard.writeText(text)
      setAddressCopied(true)
      setTimeout(() => setAddressCopied(false), 2000)
    } catch { /* clipboard pode não estar disponível */ }
  }

  useEffect(() => {
    getCall(id).then(setCall).catch(console.error).finally(() => setLoading(false))
  }, [id])

  // Retorno (Rodrigues): o chamado original de um retorno, e os retornos de um chamado
  useEffect(() => {
    if (!isRodrigues || !call) return
    if (call.return_of_call_id) {
      // Retorno de cliente atendido antes do sistema aponta pra ele mesmo
      if (call.return_of_call_id !== call.id) getCallSummary(call.return_of_call_id).then(setOriginalCall).catch(console.error)
    } else {
      getReturnCalls(call.id).then(setReturnCalls).catch(console.error)
    }
  }, [isRodrigues, call])

  useEffect(() => {
    if (!id) return
    loadAttachments()
  }, [id])

  async function loadAttachments() {
    try {
      const supabase = createClient()
      const { data } = await supabase.storage.from('chamados-anexos').list(id, { sortBy: { column: 'created_at', order: 'desc' } })
      setAttachments(data ?? [])
    } catch { /* bucket pode não existir ainda */ }
  }

  // Anexos: fotos, vídeos e documentos (vários de uma vez)
  const handleUpload = photoEd.onChange(files => { uploadFiles(files) })
  async function uploadFiles(files: File[]) {
    if (files.length === 0) return
    setUploading(true)
    setAttachError('')
    try {
      const supabase = createClient()
      for (const file of files) {
        const safeName = file.name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-zA-Z0-9._-]/g, '_')
        const path = `${id}/${Date.now()}_${safeName}`
        const { error } = await supabase.storage.from('chamados-anexos').upload(path, file, { contentType: file.type || undefined })
        if (error) {
          if (/maximum allowed size|too large|413/i.test(error.message ?? '')) throw new Error(`"${file.name}" é grande demais. Grave um vídeo mais curto (até uns 50 MB).`)
          throw error
        }
      }
      await loadAttachments()
    } catch (err: any) {
      await loadAttachments()
      setAttachError('Erro ao enviar: ' + (err.message ?? 'Tente novamente'))
    } finally {
      setUploading(false)
      if (fileInputRef.current) fileInputRef.current.value = ''
    }
  }

  async function handleDeleteAttachment(name: string) {
    if (!confirm(`Remover o arquivo "${name}"?`)) return
    try {
      const supabase = createClient()
      await supabase.storage.from('chamados-anexos').remove([`${id}/${name}`])
      await loadAttachments()
    } catch (err: any) {
      setAttachError('Erro ao remover arquivo. Tente novamente.')
    }
  }

  async function getDownloadUrl(name: string) {
    const supabase = createClient()
    const { data } = supabase.storage.from('chamados-anexos').getPublicUrl(`${id}/${name}`)
    window.open(data.publicUrl, '_blank')
  }

  async function handleDeleteCall() {
    if (!confirm('Excluir este chamado? Esta ação não pode ser desfeita e removerá também a ordem de serviço vinculada.')) return
    setDeleting(true)
    try {
      await deleteCall(id)
      router.push('/dashboard/chamados')
    } catch (err) {
      console.error(err)
      console.error('Erro ao excluir o chamado.')
      setDeleting(false)
    }
  }

  async function updatePaymentStatus(soId: string, status: string) {
    setUpdatingPayment(true)
    try {
      const supabase = createClient()
      await supabase.from('service_orders').update({ payment_status: status }).eq('id', soId)
      const updated = await getCall(id)
      setCall(updated)
    } finally {
      setUpdatingPayment(false)
    }
  }

  // Rodrigues: o dono informa quanto caiu do cartão; aí a OS fica paga e a
  // taxa da maquininha e a comissão do técnico são lançadas
  async function confirmCard(soRow: any) {
    const net = Number(cardNet.replace(',', '.'))
    if (!cardNet || !(net >= 0)) { setCardError('Informe o valor líquido que caiu.'); return }
    setConfirmingCard(true)
    setCardError('')
    try {
      const supabase = createClient()
      const total = Number(soRow.total_value || 0)
      const { error } = await supabase.from('service_orders').update({
        card_net_value: net, payment_status: 'pago', amount_paid: total, remaining_amount: 0,
      }).eq('id', soRow.id)
      if (error) throw error
      await syncOsAutoExpenses(soRow.id)
      setCardNet('')
      setCall(await getCall(id))
    } catch (err: any) {
      setCardError('Erro ao confirmar: ' + (err.message ?? 'tente novamente'))
    } finally {
      setConfirmingCard(false)
    }
  }

  if (loading) {
    return (
      <div className="max-w-4xl mx-auto space-y-4 animate-pulse">
        <div className="h-8 bg-slate-100 rounded w-48" />
        <div className="bg-white rounded-xl border border-slate-100 p-6 space-y-3">
          {[...Array(4)].map((_, i) => <div key={i} className="h-4 bg-slate-100 rounded" />)}
        </div>
      </div>
    )
  }

  if (!call) {
    return (
      <div className="max-w-4xl mx-auto text-center py-20">
        <p className="text-slate-500">Chamado não encontrado.</p>
        <Link href="/dashboard/chamados" className="text-blue-600 text-sm mt-2 inline-block hover:underline">← Voltar</Link>
      </div>
    )
  }

  if (isTecnico) {
    if (!queue.loaded) {
      return <div className="max-w-2xl mx-auto h-40 bg-slate-50 rounded-xl animate-pulse" />
    }
    return (
      <TecnicoCallView call={call} lock={queue.lockOf(call)}
        onChanged={() => { getCall(id).then(setCall).catch(console.error); queue.reload().catch(console.error) }} />
    )
  }

  const so = call.service_orders?.[0]
  const addressParts = {
    address: call.call_address, number: call.address_number, complement: call.address_complement,
    neighborhood: call.call_neighborhood, city: call.call_city,
    state: call.call_state ?? call.client?.state, cep: call.call_cep ?? call.client?.cep,
  }
  const fullAddress = formatAddress(addressParts)
  const StatusIcon = statusConfig[call.status]?.icon || Phone
  const cfg = statusConfig[call.status]

  return (
    <div className="max-w-4xl mx-auto space-y-4">
      {/* Header */}
      <div className="flex flex-col gap-3">
        <div className="flex items-start gap-3">
          <Link href="/dashboard/chamados" className="p-2 hover:bg-slate-100 rounded-lg transition text-slate-500 flex-shrink-0 mt-0.5">
            <ArrowLeft className="w-5 h-5" />
          </Link>
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h1 className="text-xl sm:text-2xl font-bold text-slate-800">
                {call.client?.name ?? call.contact_name ?? 'Chamado sem identificação'}
              </h1>
              <span className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-semibold flex-shrink-0 ${cfg?.bg} ${cfg?.color}`}>
                <StatusIcon className="w-3 h-3" />
                {cfg?.label}
              </span>
            </div>
            <p className="text-slate-500 text-xs sm:text-sm mt-0.5">
              {call.call_number && <span className="font-mono font-semibold text-orange-500">{call.call_number}{' · '}</span>}
              {new Date(call.date).toLocaleDateString('pt-BR', { day: 'numeric', month: 'long', year: 'numeric' })}
              {!isRodrigues && <>{' · '}{getOriginLabel(call.origin)}</>}
            </p>
          </div>
        </div>

        {/* Action buttons — wrap, compact on mobile */}
        {isRodrigues ? (
          <div className="flex items-center gap-2">
            <Link href={`/dashboard/chamados/${id}/editar`}
              className="flex-1 flex items-center justify-center gap-1.5 bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold px-3 py-2.5 rounded-lg transition">
              <Edit className="w-4 h-4" />
              Editar
            </Link>
            {so && call.status !== 'agendado' && (
              <Link href={`/dashboard/chamados/${id}/imprimir`}
                className="flex-1 flex items-center justify-center gap-1.5 bg-emerald-500 hover:bg-emerald-600 text-white text-sm font-semibold px-3 py-2.5 rounded-lg transition">
                <Printer className="w-4 h-4" />
                Compartilhar OS
              </Link>
            )}
            {!so && ['nao_aprovou', 'pagou_somente_visita', 'orcamento'].includes(call.status) && (
              <Link href={`/dashboard/chamados/${id}/relatorio`}
                className="flex-1 flex items-center justify-center gap-1.5 bg-slate-700 hover:bg-slate-800 text-white text-sm font-semibold px-3 py-2.5 rounded-lg transition">
                <FileText className="w-4 h-4" />
                Relatório
              </Link>
            )}
            <div className="relative flex-shrink-0">
              <button onClick={() => setMoreOpen(o => !o)}
                className="p-2.5 rounded-lg border border-slate-200 text-slate-500 hover:bg-slate-50 transition">
                <MoreVertical className="w-4 h-4" />
              </button>
              {moreOpen && (
                <>
                  <div className="fixed inset-0 z-10" onClick={() => setMoreOpen(false)} />
                  <div className="absolute right-0 top-full mt-1 bg-white border border-slate-200 rounded-lg shadow-lg z-20 overflow-hidden w-48">
                    {call.status === 'agendado' && (
                      <Link href={`/dashboard/chamados/${id}/romaneio`} onClick={() => setMoreOpen(false)}
                        className="flex items-center gap-2 px-3 py-2.5 text-sm text-slate-700 hover:bg-slate-50 transition">
                        <FileText className="w-4 h-4" /> Romaneio
                      </Link>
                    )}
                    {!isTecnico && (call.status === 'agendado' || call.status === 'aprovado') && (
                      <Link href={`/dashboard/orcamentos/novo?from_call=${id}`} onClick={() => setMoreOpen(false)}
                        className="flex items-center gap-2 px-3 py-2.5 text-sm text-slate-700 hover:bg-slate-50 transition">
                        <ClipboardList className="w-4 h-4" /> Gerar Orçamento
                      </Link>
                    )}
                    {!isTecnico && (
                      <button onClick={() => { setMoreOpen(false); handleDeleteCall() }} disabled={deleting}
                        className="w-full flex items-center gap-2 px-3 py-2.5 text-sm text-red-600 hover:bg-red-50 transition">
                        <Trash2 className="w-4 h-4" /> {deleting ? 'Excluindo...' : 'Excluir'}
                      </button>
                    )}
                  </div>
                </>
              )}
            </div>
          </div>
        ) : (
          <div className="flex items-center gap-2 flex-wrap">
            {call.status === 'agendado' && (
              <Link href={`/dashboard/chamados/${id}/romaneio`}
                className="flex items-center gap-1.5 bg-emerald-500 hover:bg-emerald-600 text-white text-xs sm:text-sm font-semibold px-3 py-2 rounded-lg transition">
                <FileText className="w-3.5 h-3.5" />
                Romaneio
              </Link>
            )}
            {so && call.status !== 'agendado' && (
              <Link href={`/dashboard/chamados/${id}/imprimir`}
                className="flex items-center gap-1.5 bg-emerald-500 hover:bg-emerald-600 text-white text-xs sm:text-sm font-semibold px-3 py-2 rounded-lg transition">
                <Printer className="w-3.5 h-3.5" />
                Compartilhar OS
              </Link>
            )}
            {!isTecnico && (call.status === 'agendado' || call.status === 'aprovado') && (
              <Link href={`/dashboard/orcamentos/novo?from_call=${id}`}
                className="flex items-center gap-1.5 bg-violet-600 hover:bg-violet-700 text-white text-xs sm:text-sm font-semibold px-3 py-2 rounded-lg transition">
                <ClipboardList className="w-3.5 h-3.5" />
                Gerar Orçamento
              </Link>
            )}
            <Link href={`/dashboard/chamados/${id}/editar`}
              className="flex items-center gap-1.5 bg-blue-600 hover:bg-blue-700 text-white text-xs sm:text-sm font-semibold px-3 py-2 rounded-lg transition">
              <Edit className="w-3.5 h-3.5" />
              Editar
            </Link>
            {!isTecnico && (
              <button onClick={handleDeleteCall} disabled={deleting}
                className="flex items-center gap-1.5 bg-red-50 hover:bg-red-100 disabled:opacity-50 text-red-600 text-xs sm:text-sm font-semibold px-3 py-2 rounded-lg transition border border-red-200">
                <Trash2 className="w-3.5 h-3.5" />
                {deleting ? 'Excluindo...' : 'Excluir'}
              </button>
            )}
          </div>
        )}
      </div>

      {isRodrigues ? (
        <>
          <ServiceTimer callId={id} status={call.status} isReturn={!!call.return_of_call_id} inGroup={!!call.group_id || hasExtraAppliances(call)} appliances={callAppliances(call)}
            onChanged={() => getCall(id).then(setCall).catch(console.error)} />

          <ApplianceGroupBox call={call} />

          {(call.status === 'retorno' || call.return_of_call_id) && (
            <div className="bg-violet-50 rounded-xl border border-violet-100 p-4 text-sm space-y-1">
              <p className="text-violet-800 font-semibold flex items-center gap-2">
                <RotateCcw className="w-4 h-4" />
                {call.return_of_call_id === call.id ? 'Retorno de cliente atendido antes do sistema' : <>Retorno do chamado{' '}
                {originalCall ? (
                  <Link href={`/dashboard/chamados/${originalCall.id}`} className="underline">
                    {originalCall.call_number ?? originalCall.client?.name ?? originalCall.contact_name ?? 'original'}
                  </Link>
                ) : '…'}</>}
              </p>
              {(call.return_parts_paid != null || call.service_orders?.[0]) && (
                <p className="text-violet-700">Cliente pagou a peça: <span className="font-semibold">
                  {(call.return_parts_paid ?? (Number(call.service_orders[0].total_value || 0) - Number(call.service_orders[0].return_service_value || 0)) > 0) ? 'Sim' : 'Não'}
                </span></p>
              )}
              {Number(call.service_orders?.[0]?.return_service_value || 0) > 0 && (
                <p className="text-violet-700">Serviço cobrado no retorno: <span className="font-semibold">{fmt(call.service_orders[0].return_service_value)}</span> (gera comissão pro técnico)</p>
              )}
            </div>
          )}

          {/* Serviço Previsto */}
          <div className="bg-white rounded-xl border border-slate-100 shadow-sm p-5">
            <h2 className="font-semibold text-slate-800 mb-3 flex items-center gap-2 text-sm">
              <Wrench className="w-4 h-4 text-blue-600" />
              Serviço Previsto
            </h2>
            <p className="text-lg font-bold text-slate-800">
              {[call.appliance_type, call.device_brand].filter(Boolean).join(' ') || call.service_category || '—'}
            </p>
            {(call.appliance_type || call.device_brand) && serviceWithoutAppliance(call.service_category, call.appliance_type, call.device_brand) && (
              <p className="text-sm text-slate-500 mt-0.5">{serviceWithoutAppliance(call.service_category, call.appliance_type, call.device_brand)}</p>
            )}
          </div>

          {/* Agendamento */}
          <div className="bg-white rounded-xl border border-slate-100 shadow-sm p-5">
            <h2 className="font-semibold text-slate-800 mb-3 flex items-center gap-2 text-sm">
              <CalendarClock className="w-4 h-4 text-blue-600" />
              Agendamento
            </h2>
            <p className="text-slate-700 font-medium">
              {cfg?.label}
              {call.created_by_profile?.name && ` · agendado por ${call.created_by_profile.name}`}
            </p>
            <p className="text-sm text-slate-500 mt-0.5">
              {call.scheduled_date
                ? new Date(call.scheduled_date + 'T12:00:00').toLocaleDateString('pt-BR', { day: 'numeric', month: 'long' })
                : new Date(call.date).toLocaleDateString('pt-BR', { day: 'numeric', month: 'long' })}
              {' · '}
              {call.scheduled_time ? `às ${String(call.scheduled_time).slice(0, 5)}` : 'qualquer horário'}
            </p>
            {call.visit_fee > 0 && (
              <p className="text-sm text-slate-500 mt-1.5">Valor da visita: R$ {Number(call.visit_fee).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}{call.visit_fee_payment ? ` · pago em ${call.visit_fee_payment}` : ''}</p>
            )}
            <div className="mt-2 pt-2 border-t border-slate-50">
              <NotesEditor callId={id} notes={call.notes} onSaved={notes => setCall((c: any) => ({ ...c, notes }))} />
            </div>
          </div>

          {/* Cliente */}
          {(call.client || call.contact_name) && (
            <div className="bg-white rounded-xl border border-slate-100 shadow-sm p-5">
              <h2 className="font-semibold text-slate-800 mb-3 flex items-center gap-2 text-sm">
                <User className="w-4 h-4 text-blue-600" />
                Cliente
              </h2>
              <p className="text-slate-800 font-semibold">{call.client?.name ?? call.contact_name}</p>
              {call.contact_phone && <p className="text-sm text-slate-500 mt-0.5">{call.contact_phone}</p>}
              {fullAddress && (
                <div className="flex items-start justify-between gap-2 mt-2 pt-2 border-t border-slate-50">
                  <div className="flex-1">
                    <p className="text-sm text-slate-600">📍 {fullAddress}</p>
                    {call.address_reference && <p className="text-xs text-slate-400 mt-0.5">Referência: {call.address_reference}</p>}
                  </div>
                  <button onClick={() => copyAddress(fullAddress)}
                    className="flex-shrink-0 p-1.5 text-slate-400 hover:text-slate-600 hover:bg-slate-50 rounded-lg transition">
                    {addressCopied ? <Check className="w-4 h-4 text-emerald-500" /> : <Copy className="w-4 h-4" />}
                  </button>
                </div>
              )}
              {fullAddress && (
                <MapButtons parts={addressParts} point={callPoint(call)} callId={call.id} />
              )}
            </div>
          )}
          {returnCalls.length > 0 && (
            <div className="bg-white rounded-xl border border-slate-100 shadow-sm p-5">
              <h2 className="font-semibold text-slate-800 mb-3 flex items-center gap-2 text-sm">
                <RotateCcw className="w-4 h-4 text-violet-600" />
                Retornos
              </h2>
              <div className="divide-y divide-slate-50">
                {returnCalls.map(r => (
                  <Link key={r.id} href={`/dashboard/chamados/${r.id}`}
                    className="flex items-center justify-between py-2 text-sm hover:bg-slate-50 rounded-lg px-1">
                    <span className="text-slate-700">
                      {new Date((r.scheduled_date ?? r.date) + 'T12:00:00').toLocaleDateString('pt-BR')}
                      {r.call_number && <span className="text-slate-400"> · {r.call_number}</span>}
                    </span>
                    <span className="text-xs text-slate-400">
                      {r.return_parts_paid == null ? 'sem peça' : r.return_parts_paid ? 'peça paga' : 'peça não paga'}
                    </span>
                  </Link>
                ))}
              </div>
            </div>
          )}
        </>
      ) : (
        <>
          {/* Info do chamado */}
          <div className="bg-white rounded-xl border border-slate-100 shadow-sm p-6">
            <h2 className="font-semibold text-slate-800 mb-4 flex items-center gap-2">
              <Phone className="w-4 h-4 text-blue-600" />
              Informações do Chamado
            </h2>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-4 text-sm">
              {(call.contact_name || call.client?.name) && (
                <div>
                  <p className="text-slate-400 text-xs uppercase tracking-wide font-medium">Contato</p>
                  <p className="text-slate-700 font-medium mt-0.5">{call.client?.name ?? call.contact_name}</p>
                </div>
              )}
              {!isRodrigues && <div>
                <p className="text-slate-400 text-xs uppercase tracking-wide font-medium">Origem</p>
                <p className="text-slate-700 font-medium mt-0.5">{getOriginLabel(call.origin)}</p>
              </div>}
              <div>
                <p className="text-slate-400 text-xs uppercase tracking-wide font-medium">Status</p>
                <p className="text-slate-700 font-medium mt-0.5">{cfg?.label}</p>
              </div>
              {call.contact_phone && (
                <div>
                  <p className="text-slate-400 text-xs uppercase tracking-wide font-medium">Telefone</p>
                  <p className="text-slate-700 font-medium mt-0.5">{call.contact_phone}</p>
                </div>
              )}
              {call.scheduled_date && (
                <div>
                  <p className="text-slate-400 text-xs uppercase tracking-wide font-medium">Data do Serviço</p>
                  <p className="text-slate-700 font-medium mt-0.5">{new Date(call.scheduled_date + 'T12:00:00').toLocaleDateString('pt-BR')}</p>
                </div>
              )}
              {call.service_category && (
                <div>
                  <p className="text-slate-400 text-xs uppercase tracking-wide font-medium">Tipo de Serviço</p>
                  <p className="text-slate-700 font-medium mt-0.5">{call.service_category}</p>
                </div>
              )}
              {call.scheduled_time && (
                <div>
                  <p className="text-slate-400 text-xs uppercase tracking-wide font-medium">Horário Agendado</p>
                  <p className="text-blue-600 font-semibold mt-0.5">🕐 {String(call.scheduled_time).slice(0,5)}</p>
                </div>
              )}
              {(call.call_city || call.call_neighborhood) && (
                <div>
                  <p className="text-slate-400 text-xs uppercase tracking-wide font-medium">Cidade / Bairro</p>
                  <p className="text-slate-700 font-medium mt-0.5">{[call.call_city, call.call_neighborhood].filter(Boolean).join(' / ')}</p>
                </div>
              )}
              {call.call_address && (
                <div className="col-span-2">
                  <p className="text-slate-400 text-xs uppercase tracking-wide font-medium">Endereço do Serviço</p>
                  <p className="text-slate-700 mt-0.5">📍 {call.call_address}</p>
                </div>
              )}
              {!isRodrigues && (
                <div className="col-span-2 sm:col-span-3">
                  <p className="text-slate-400 text-xs uppercase tracking-wide font-medium">Observações</p>
                  <NotesEditor callId={id} notes={call.notes} onSaved={notes => setCall((c: any) => ({ ...c, notes }))} />
                </div>
              )}
            </div>
          </div>

          {/* Cliente */}
          {call.client && (
            <div className="bg-white rounded-xl border border-slate-100 shadow-sm p-6">
              <h2 className="font-semibold text-slate-800 mb-4 flex items-center gap-2">
                <User className="w-4 h-4 text-blue-600" />
                Cliente
              </h2>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-4 text-sm">
                <div>
                  <p className="text-slate-400 text-xs uppercase tracking-wide font-medium">Nome</p>
                  <p className="text-slate-700 font-medium mt-0.5">{call.client.name}</p>
                </div>
                {call.client.cpf_cnpj && <div>
                  <p className="text-slate-400 text-xs uppercase tracking-wide font-medium">CPF/CNPJ</p>
                  <p className="text-slate-700 mt-0.5">{call.client.cpf_cnpj}</p>
                </div>}
                {call.client.phone && <div>
                  <p className="text-slate-400 text-xs uppercase tracking-wide font-medium">Telefone</p>
                  <p className="text-slate-700 mt-0.5">{call.client.phone}</p>
                </div>}
                {call.client.city && <div>
                  <p className="text-slate-400 text-xs uppercase tracking-wide font-medium">Cidade</p>
                  <p className="text-slate-700 mt-0.5">{call.client.city}{call.client.state ? ` - ${call.client.state}` : ''}</p>
                </div>}
                {call.client.address && <div className="col-span-2">
                  <p className="text-slate-400 text-xs uppercase tracking-wide font-medium">Endereço</p>
                  <p className="text-slate-700 mt-0.5">{call.client.address}</p>
                </div>}
              </div>
            </div>
          )}
        </>
      )}

      {/* Ordem de Serviço */}
      {so && (
        <>
          <div className="bg-white rounded-xl border border-slate-100 shadow-sm p-6">
            <div className="flex items-center justify-between mb-4">
              <h2 className="font-semibold text-slate-800 flex items-center gap-2">
                <FileText className="w-4 h-4 text-blue-600" />
                Ordem de Serviço — <span className="text-blue-600">{so.os_number}</span>
              </h2>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 text-sm mb-4">
              {(so.team || so.team_name) && <div>
                <p className="text-slate-400 text-xs uppercase tracking-wide font-medium">Equipe</p>
                <p className="text-slate-700 font-medium mt-0.5">{so.team?.name ?? so.team_name}</p>
              </div>}
              {so.driver && <div>
                <p className="text-slate-400 text-xs uppercase tracking-wide font-medium">Motorista</p>
                <p className="text-slate-700 mt-0.5">{so.driver}</p>
              </div>}
              {so.nf_number && <div>
                <p className="text-slate-400 text-xs uppercase tracking-wide font-medium">Nº NF</p>
                <p className="text-slate-700 mt-0.5">{so.nf_number}</p>
              </div>}
              {so.vehicle && <div>
                <p className="text-slate-400 text-xs uppercase tracking-wide font-medium">Veículo</p>
                <p className="text-slate-700 mt-0.5">{so.vehicle}</p>
              </div>}
              {isRodrigues && Array.isArray(so.payments) ? <div className="col-span-2">
                <p className="text-slate-400 text-xs uppercase tracking-wide font-medium">Forma de Pag.</p>
                {paymentsFromOs(so).map((l, i) => <p key={i} className="text-slate-700 mt-0.5">{formatPaymentLine(l)}</p>)}
              </div> : so.payment_method && <div>
                <p className="text-slate-400 text-xs uppercase tracking-wide font-medium">Forma de Pag.</p>
                <p className="text-slate-700 mt-0.5">
                  {so.payment_method}
                  {so.card_type && ` (${so.card_type === 'credito' ? 'Crédito' : 'Débito'}${so.card_type === 'credito' && so.card_fee_pct ? ` — taxa ${so.card_fee_pct}%` : ''}${so.card_type === 'credito' && so.installments > 1 ? ` — ${so.installments}x` : ''})`}
                </p>
              </div>}
              {so.partner_name && <div>
                <p className="text-slate-400 text-xs uppercase tracking-wide font-medium">
                  {so.service_type === 'terceirizado_entrada' ? 'Recebido de' : 'Passado para'}
                </p>
                <p className="text-slate-700 mt-0.5">{so.partner_name}</p>
              </div>}
              <div>
                <p className="text-slate-400 text-xs uppercase tracking-wide font-medium">Tipo</p>
                <p className="text-slate-700 mt-0.5">{serviceTypeLabel[so.service_type]}</p>
              </div>
            </div>

            {/* Itens */}
            {so.items?.length > 0 && (
              <div className="border-t border-slate-100 pt-4">
                <p className="text-xs font-semibold text-slate-500 uppercase tracking-wide mb-3">Itens do Serviço</p>
                <div className="space-y-2">
                  {so.items.map((item: any) => (
                    <div key={item.id} className="flex items-center justify-between text-sm">
                      <span className="text-slate-700">{item.quantity}x {item.description}</span>
                      <span className="font-medium text-slate-800">{fmt(item.total ?? item.quantity * item.unit_price)}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Totais */}
            <div className="border-t border-slate-100 pt-4 mt-4 space-y-1.5">
              {Number(so.equipment_rental_value) > 0 && (
                <div className="flex justify-between text-sm text-slate-600">
                  <span>Locação equip. e M.O.</span>
                  <span>{fmt(so.equipment_rental_value)}</span>
                </div>
              )}
              {Number(so.discount) > 0 && (
                <div className="flex justify-between text-sm text-slate-600">
                  <span>Desconto</span>
                  <span>- {fmt(so.discount)}</span>
                </div>
              )}
              {Number(so.taxes) > 0 && (
                <div className="flex justify-between text-sm text-slate-600">
                  <span>Impostos</span>
                  <span>{fmt(so.taxes)}</span>
                </div>
              )}
              <div className="flex justify-between font-bold text-base pt-2 border-t border-slate-100">
                <span className="text-slate-800">Valor Total</span>
                <span className="text-blue-600">{fmt(so.total_value)}</span>
              </div>
            </div>

            {/* Garantia por peça (Rodrigues) */}
            {isRodrigues && cleanPartsGuarantee(so.parts_guarantee).length > 0 && (
              <div className="border-t border-slate-100 pt-4 mt-4">
                <p className="text-xs font-semibold text-slate-500 uppercase tracking-wide mb-2">Garantia das peças</p>
                <div className="space-y-1 text-sm">
                  {cleanPartsGuarantee(so.parts_guarantee).map((g, i) => (
                    <div key={i} className="flex justify-between gap-3"><span className="text-slate-700">{g.part}</span><span className="font-medium text-slate-800">{g.period}</span></div>
                  ))}
                </div>
              </div>
            )}

            {/* Custos lançados pelo técnico (Rodrigues) */}
            {isRodrigues && (Number(so.parts_cost) > 0 || Number(so.uber_cost) > 0) && (
              <div className="border-t border-slate-100 pt-4 mt-4">
                <p className="text-xs font-semibold text-slate-500 uppercase tracking-wide mb-3">Custos do Serviço</p>
                <div className="grid grid-cols-2 gap-3 text-sm">
                  {[
                    { label: 'Peças', val: so.parts_cost },
                    { label: 'Uber (entrega de peça)', val: so.uber_cost },
                  ].filter(x => Number(x.val) > 0).map(x => (
                    <div key={x.label}>
                      <p className="text-slate-400 text-xs">{x.label}</p>
                      <p className="text-slate-700 font-medium">{fmt(x.val)}</p>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Custos serviço próprio */}
            {!isRodrigues && so.service_type === 'proprio' && (Number(so.own_material_cost) > 0 || Number(so.own_fuel_cost) > 0 || Number(so.own_other_cost) > 0 || Number(so.other_service_value) > 0) && (
              <div className="border-t border-slate-100 pt-4 mt-4">
                <p className="text-xs font-semibold text-slate-500 uppercase tracking-wide mb-3">Custos do Serviço</p>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-sm">
                  {[
                    { label: 'Material', val: so.own_material_cost },
                    { label: 'Combustível', val: so.own_fuel_cost },
                    { label: 'Outros Custos', val: so.own_other_cost },
                    { label: 'Outro serviço contratado', val: so.other_service_value },
                  ].filter(x => Number(x.val) > 0).map(x => (
                    <div key={x.label}>
                      <p className="text-slate-400 text-xs">{x.label}</p>
                      <p className="text-slate-700 font-medium">{fmt(x.val)}</p>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Custos terceirizado */}
            {so.service_type !== 'proprio' && (
              <div className="border-t border-slate-100 pt-4 mt-4">
                <p className="text-xs font-semibold text-slate-500 uppercase tracking-wide mb-3">Custos do Serviço</p>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-sm">
                  {[
                    { label: 'Gasolina', val: so.outsource_fuel_cost },
                    { label: 'Almoço', val: so.outsource_meal_cost },
                    { label: 'Aluguel Caminhão', val: so.outsource_truck_cost },
                    { label: 'Outros', val: so.outsource_other_cost },
                  ].filter(x => Number(x.val) > 0).map(x => (
                    <div key={x.label}>
                      <p className="text-slate-400 text-xs">{x.label}</p>
                      <p className="text-slate-700 font-medium">{fmt(x.val)}</p>
                    </div>
                  ))}
                  <div>
                    <p className="text-slate-400 text-xs">Lucro líquido (50%)</p>
                    <p className="text-emerald-600 font-bold">
                      {fmt((Number(so.total_value) - Number(so.outsource_fuel_cost || 0) - Number(so.outsource_meal_cost || 0) - Number(so.outsource_truck_cost || 0) - Number(so.outsource_other_cost || 0)) / 2)}
                    </p>
                  </div>
                </div>
              </div>
            )}
          </div>

          {isRodrigues && osCardPending(so) && (
            <div className="bg-amber-50 rounded-xl border border-amber-200 p-5 space-y-3">
              <h2 className="font-semibold text-amber-800 flex items-center gap-2 text-sm">
                <Wallet className="w-4 h-4" /> Confirmar pagamento no cartão
              </h2>
              <p className="text-sm text-amber-800">
                Total no cartão: <span className="font-semibold">{fmt(osCardGross(so) || Number(so.total_value || 0))}</span>.
                Informe quanto caiu de fato — a taxa da maquininha e a comissão do técnico são lançadas depois disso.
              </p>
              <div className="flex flex-wrap items-end gap-2">
                <div>
                  <label className="block text-xs font-medium text-amber-800 mb-1">Valor líquido que caiu (R$)</label>
                  <MoneyInput min="0" step="0.01" value={cardNet} onChange={e => setCardNet(e.target.value)}
                    className="w-40 px-3 py-2 border border-amber-200 rounded-lg text-sm bg-white focus:outline-none focus:ring-2 focus:ring-amber-400" />
                </div>
                <button onClick={() => confirmCard(so)} disabled={confirmingCard}
                  className="px-4 py-2 rounded-lg text-sm font-semibold text-white bg-amber-600 hover:bg-amber-700 disabled:opacity-50">
                  {confirmingCard ? 'Confirmando...' : 'Confirmar'}
                </button>
              </div>
              {cardError && <p className="text-xs text-red-600">{cardError}</p>}
            </div>
          )}

          {/* Devolução / estorno ao cliente (Rodrigues) */}
          {isRodrigues && <OsRefunds so={so} />}

          {/* Pagamento */}
          <div className="bg-white rounded-xl border border-slate-100 shadow-sm p-6">
            <h2 className="font-semibold text-slate-800 mb-4 flex items-center gap-2">
              <DollarSign className="w-4 h-4 text-blue-600" />
              Pagamento
            </h2>
            <div className="flex items-center gap-3 flex-wrap">
              {Object.entries(paymentBadge).map(([val, { label, color }]) => (
                <button
                  key={val}
                  onClick={() => updatePaymentStatus(so.id, val)}
                  disabled={updatingPayment}
                  className={`px-4 py-2 rounded-lg text-sm font-medium transition border-2 ${
                    so.payment_status === val
                      ? `${color} border-current`
                      : 'bg-slate-50 text-slate-500 border-transparent hover:border-slate-200'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            {so.payment_status === 'pago_parcial' && (
              <div className="mt-4 grid grid-cols-3 gap-4 text-sm">
                <div>
                  <p className="text-slate-400 text-xs uppercase tracking-wide font-medium">Valor Pago</p>
                  <p className="text-emerald-600 font-semibold mt-0.5">{fmt(so.amount_paid || 0)}</p>
                </div>
                <div>
                  <p className="text-slate-400 text-xs uppercase tracking-wide font-medium">Valor Restante</p>
                  <p className="text-amber-600 font-semibold mt-0.5">{fmt(so.remaining_amount || 0)}</p>
                </div>
                {so.remaining_due_date && <div>
                  <p className="text-slate-400 text-xs uppercase tracking-wide font-medium">Vencimento</p>
                  <p className="text-slate-700 font-medium mt-0.5">{new Date(so.remaining_due_date + 'T12:00:00').toLocaleDateString('pt-BR')}</p>
                </div>}
              </div>
            )}
          </div>
        </>
      )}

      {!so && call.status !== 'aprovado' && (
        <div className="bg-slate-50 rounded-xl border border-dashed border-slate-200 p-8 text-center">
          <Wrench className="w-8 h-8 text-slate-300 mx-auto mb-2" />
          <p className="text-slate-500 text-sm">Este chamado ainda não possui ordem de serviço.</p>
          <p className="text-slate-400 text-xs mt-1">Altere o status para "Aprovado" para criar uma OS.</p>
        </div>
      )}

      {/* Anexos */}
      <div className="bg-white rounded-xl border border-slate-100 shadow-sm p-6">
        <div className="flex items-center justify-between mb-4">
          <h2 className="font-semibold text-slate-800 flex items-center gap-2">
            <Paperclip className="w-4 h-4 text-blue-600" />
            Documentos Anexados
          </h2>
          <button
            onClick={() => fileInputRef.current?.click()}
            disabled={uploading}
            className="flex items-center gap-2 btn-primary disabled:opacity-50 text-xs font-semibold px-3 py-2 rounded-lg transition">
            <Upload className="w-3.5 h-3.5" />
            {uploading ? 'Enviando...' : 'Anexar arquivo'}
          </button>
          <input ref={fileInputRef} type="file" multiple className="hidden" onChange={handleUpload}
            accept="image/*,video/*,.pdf,.doc,.docx,.xls,.xlsx" />
            {photoEd.element}
        </div>

        {attachError && <div className="bg-red-50 border border-red-200 text-red-700 text-sm rounded-lg px-4 py-2.5">{attachError}</div>}

        {attachments.length === 0 ? (
          <div className="border-2 border-dashed border-slate-200 rounded-lg p-8 text-center">
            <Paperclip className="w-6 h-6 text-slate-300 mx-auto mb-2" />
            <p className="text-slate-400 text-sm">Nenhum documento anexado</p>
            <p className="text-slate-300 text-xs mt-1">Clique em "Anexar arquivo" para adicionar fotos, vídeos, nota fiscal ou outros documentos</p>
          </div>
        ) : (
          <div className="space-y-2">
            {attachments.map((file: any) => {
              const displayName = file.name.replace(/^\d+_/, '')
              const sizeKb = file.metadata?.size ? Math.round(file.metadata.size / 1024) : null
              return (
                <div key={file.name} className="flex items-center justify-between p-3 bg-slate-50 rounded-lg hover:bg-slate-100 transition">
                  <button type="button" onClick={() => kindOf(file.name) === 'arquivo' ? getDownloadUrl(file.name) : setPreview(file.name)}
                    className="flex items-center gap-3 min-w-0 text-left">
                    {kindOf(file.name) === 'video' ? <Film className="w-4 h-4 text-violet-500 flex-shrink-0" />
                      : kindOf(file.name) === 'foto' ? <ImageIcon className="w-4 h-4 text-emerald-500 flex-shrink-0" />
                      : <FileText className="w-4 h-4 text-blue-500 flex-shrink-0" />}
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-slate-700 truncate">{displayName}</p>
                      {sizeKb && <p className="text-xs text-slate-400">{sizeKb >= 1024 ? `${(sizeKb / 1024).toFixed(1)} MB` : `${sizeKb} KB`}</p>}
                    </div>
                  </button>
                  <div className="flex items-center gap-2 flex-shrink-0">
                    <button onClick={() => getDownloadUrl(file.name)}
                      className="p-1.5 text-blue-500 hover:bg-blue-50 rounded-lg transition" title="Baixar">
                      <Download className="w-4 h-4" />
                    </button>
                    <button onClick={() => handleDeleteAttachment(file.name)}
                      className="p-1.5 text-red-400 hover:bg-red-50 rounded-lg transition" title="Remover">
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </div>

      {preview && (
        <Portal>
          <div className="fixed inset-0 z-[100] bg-black/95 flex flex-col" onClick={() => setPreview(null)}>
            <div className="flex justify-end px-3" style={{ paddingTop: 'calc(env(safe-area-inset-top, 0px) + 8px)' }}>
              <button type="button" aria-label="Fechar" onClick={() => setPreview(null)} className="p-2 text-white"><X className="w-6 h-6" /></button>
            </div>
            <div className="flex-1 flex items-center justify-center p-3 min-h-0" onClick={e => e.stopPropagation()}>
              {kindOf(preview) === 'video'
                ? <video src={attachmentUrl(preview)} controls autoPlay playsInline className="max-w-full max-h-full" />
                // eslint-disable-next-line @next/next/no-img-element
                : <img src={attachmentUrl(preview)} alt="" className="max-w-full max-h-full object-contain" />}
            </div>
            <div className="flex justify-center pb-4" style={{ paddingBottom: 'calc(env(safe-area-inset-bottom, 0px) + 16px)' }} onClick={e => e.stopPropagation()}>
              <button type="button" onClick={() => getDownloadUrl(preview)} className="flex items-center gap-2 text-white/80 text-sm font-semibold px-4 py-2 rounded-xl bg-white/10">
                <Download className="w-4 h-4" /> Baixar
              </button>
            </div>
          </div>
        </Portal>
      )}
    </div>
  )
}
