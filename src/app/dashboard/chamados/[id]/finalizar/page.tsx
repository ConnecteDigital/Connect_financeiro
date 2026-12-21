'use client'

import { ownerNameOf } from '@/lib/greeting'
import { usePhotoEditor } from '@/components/PhotoEditor'
import PartsGuaranteeEditor from '@/components/PartsGuaranteeEditor'
import ApplianceResultsEditor, { applianceResultsError } from '@/components/ApplianceResultsEditor'
import { callAppliances, hasExtraAppliances, type ApplianceResult } from '@/lib/appliances'
import { cleanPartsGuarantee, type PartGuarantee } from '@/lib/parts-guarantee'
import MoneyInput from '@/components/MoneyInput'
import { use, useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { ArrowLeft, Camera, Loader2, Save, Trash2, X, Paperclip } from 'lucide-react'
import { getCall } from '@/lib/db/calls'
import { createServiceOrder, updateServiceOrder, syncOsAutoExpenses } from '@/lib/db/service-orders'
import { getStockItems, getServiceOrderParts, addServiceOrderParts, adjustStockQuantity, restorePreviousServiceOrderParts } from '@/lib/db/stock'
import { createClient } from '@/lib/supabase/client'
import { useTenant } from '@/lib/tenant-context'
import StockPartPicker from '@/components/StockPartPicker'
import { needsPartCode, splitCodes } from '@/lib/part-codes'
import { toastSuccess } from '@/components/Toast'
import PaymentLinesEditor from '@/components/PaymentLinesEditor'
import GuaranteePicker, { guaranteeFromOs, guaranteeFields, type GuaranteeKey } from '@/components/GuaranteePicker'
import { PaymentLine, paymentSummaryFields, paymentsFromOs, hasCard, cardGross, osCardGross } from '@/lib/payments'

interface StockLine { stock_item_id: string; item_name: string; quantity: number; unit_value: number; total_value: number; part_code?: string | null; requires_code?: boolean | null }
// Foto/arquivo do fechamento. Sobe pro armazenamento assim que é escolhido
// (status 'ok' + path): se o celular recarregar o app ao abrir a câmera, a
// foto não se perde e volta pra tela.
interface PendingFile { id: string; file?: File; name: string; preview?: string; path?: string; status: 'enviando' | 'ok' | 'erro' }

const safeFileName = (n: string) => n.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-zA-Z0-9._-]/g, '_')
const isImageName = (n: string) => /\.(jpe?g|png|gif|webp|heic|heif)$/i.test(n)
const draftKey = (id: string) => `finalizar-rascunho:${id}`

const inputCls = 'w-full px-3 py-2.5 border border-slate-200 rounded-lg text-sm bg-white focus:outline-none focus:ring-2 focus:ring-orange-400'

// Técnico (Rodrigues) completa a OS do chamado que ele aprovou. Só mexe
// na OS (valor, peças, pagamento, descrição, fotos) — nunca no chamado
// que o dono cadastrou.
// Pergunta Sim / Não (fechamento completo da Eletromark)
function YesNo({ label, value, onChange }: { label: string; value: '' | 'sim' | 'nao'; onChange: (v: 'sim' | 'nao') => void }) {
  return (
    <div>
      <label className="block text-sm font-medium text-slate-700 mb-2">{label}</label>
      <div className="grid grid-cols-2 gap-2">
        {([['sim', 'Sim'], ['nao', 'Não']] as const).map(([v, l]) => (
          <button key={v} type="button" onClick={() => onChange(v)}
            className={`py-2.5 rounded-xl text-sm font-semibold border transition ${value === v ? 'bg-orange-500 border-orange-500 text-white' : 'bg-white border-slate-200 text-slate-600'}`}>
            {l}
          </button>
        ))}
      </div>
    </div>
  )
}

// Selo na miniatura: enviando / enviada / falhou
function UploadBadge({ status }: { status: PendingFile['status'] }) {
  if (status === 'ok') return <span className="absolute bottom-1 left-1 text-[10px] font-semibold bg-emerald-600 text-white rounded-full px-1.5 py-0.5">✓ enviada</span>
  if (status === 'erro') return <span className="absolute bottom-1 left-1 text-[10px] font-semibold bg-red-600 text-white rounded-full px-1.5 py-0.5">falhou</span>
  return <span className="absolute inset-0 bg-white/60 flex items-center justify-center"><Loader2 className="w-5 h-5 animate-spin text-slate-600" /></span>
}

export default function FinalizarServicoPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params)
  const router = useRouter()
  const { tenant, isTecnico, loading: tenantLoading } = useTenant()
  // Eletromark: o técnico paga o Uber e recebe de volta no acerto
  const uberReimburse = tenant?.call_form_config?.uber_reimburse === true
  const strict = tenant?.call_form_config?.strict_finish === true
  // Eletromark: no retorno a peça sai da base da comissão, como num serviço normal
  const partsShare = tenant?.call_form_config?.return_parts_share === true
  const [call, setCall] = useState<any>(null)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  const [value, setValue] = useState(0)
  const [stockItems, setStockItems] = useState<any[]>([])
  const [stockLines, setStockLines] = useState<StockLine[]>([])
  const [extraPartsCost, setExtraPartsCost] = useState(0)
  const [uberCost, setUberCost] = useState(0)
  const [paymentLines, setPaymentLines] = useState<PaymentLine[]>([])
  const [partsPaid, setPartsPaid] = useState(false)
  // Retorno: TOTAL que o cliente pagou (0 = só garantia). O sistema não soma a peça por cima.
  const [returnTotal, setReturnTotal] = useState(0)
  const [observations, setObservations] = useState('')
  const [guarantee, setGuarantee] = useState<GuaranteeKey | ''>('90')
  const [noGuaranteeReason, setNoGuaranteeReason] = useState('')
  // Garantia de cada peça trocada (além da garantia da mão de obra)
  const [partsGuarantee, setPartsGuarantee] = useState<PartGuarantee[]>([])
  const [pendingFiles, setPendingFiles] = useState<PendingFile[]>([])
  const cameraRef = useRef<HTMLInputElement>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  // Fechamento completo obrigatório (Eletromark): responde peça e Uber,
  // descreve o serviço e fotografa o termo de garantia
  const [usedParts, setUsedParts] = useState<'' | 'sim' | 'nao'>('')
  const [hadUber, setHadUber] = useState<'' | 'sim' | 'nao'>('')
  const [termoFiles, setTermoFiles] = useState<PendingFile[]>([])
  // Técnico fotografou o termo no campo das fotos do serviço: pergunta qual é
  const [askTermo, setAskTermo] = useState(false)
  const termoRef = useRef<HTMLInputElement>(null)
  const termoGalleryRef = useRef<HTMLInputElement>(null)
  // Zoom, enquadrar e cortar a foto antes de usar
  const photoEd = usePhotoEditor()
  const draftReady = useRef(false)
  const startedAt = useRef<number>(0)

  const so = call?.service_orders?.[0] ?? null
  // Retorno (garantia): não cobra o serviço, só a peça, se o cliente pagar
  const isReturn = !!call?.return_of_call_id
  // Vários aparelhos na mesma OS (migration_v64): resultado de cada um
  const [apps, setApps] = useState<ApplianceResult[]>([])
  const multi = !isReturn && apps.length > 1

  // Só o login de técnico usa esta tela; o dono completa a OS em "Editar"
  // (com vários aparelhos na mesma OS o gestor também completa por aqui)
  useEffect(() => {
    if (!tenantLoading && !isTecnico && !loading && !(call && hasExtraAppliances(call) && !call.return_of_call_id)) router.replace(`/dashboard/chamados/${id}/editar`)
  }, [tenantLoading, isTecnico, id, router, loading, call])

  // ── Rascunho: o que o técnico já preencheu fica guardado no aparelho até
  // concluir. Se o app recarregar (ex.: ao abrir a câmera), volta tudo.
  async function restoreDraft() {
    let d: any = null
    try { d = JSON.parse(localStorage.getItem(draftKey(id)) ?? 'null') } catch { d = null }
    const fresh = !!d && Date.now() - Number(d.startedAt ?? 0) < 3 * 86400_000
    startedAt.current = fresh ? Number(d.startedAt) : Date.now()
    if (fresh) {
      if (typeof d.value === 'number') setValue(d.value)
      if (Array.isArray(d.stockLines)) setStockLines(d.stockLines)
      if (typeof d.extraPartsCost === 'number') setExtraPartsCost(d.extraPartsCost)
      if (typeof d.uberCost === 'number') setUberCost(d.uberCost)
      if (Array.isArray(d.paymentLines)) setPaymentLines(d.paymentLines)
      if (typeof d.partsPaid === 'boolean') setPartsPaid(d.partsPaid)
      if (typeof d.returnTotal === 'number') setReturnTotal(d.returnTotal)
      if (typeof d.observations === 'string') setObservations(d.observations)
      if (typeof d.guarantee === 'string') setGuarantee(d.guarantee)
      if (typeof d.noGuaranteeReason === 'string') setNoGuaranteeReason(d.noGuaranteeReason)
      if (Array.isArray(d.partsGuarantee)) setPartsGuarantee(d.partsGuarantee)
      if (Array.isArray(d.apps) && d.apps.length > 1) setApps(d.apps)
      if (d.usedParts) setUsedParts(d.usedParts)
      if (d.hadUber) setHadUber(d.hadUber)
    }
    // Fotos que já subiram neste fechamento (termo: qualquer um deste chamado)
    try {
      const storage = createClient().storage.from('chamados-anexos')
      const { data } = await storage.list(id, { sortBy: { column: 'created_at', order: 'asc' } })
      const since = startedAt.current - 60_000
      const toEntry = (n: string): PendingFile => {
        const url = storage.getPublicUrl(`${id}/${n}`).data.publicUrl
        return { id: n, name: n.replace(/^\d+_(termo_)?/, ''), path: `${id}/${n}`, status: 'ok', preview: isImageName(n) ? url : undefined }
      }
      const names = (data ?? []).map(f => f.name)
      const termos = names.filter(n => n.includes('_termo_'))
      const fotos = names.filter(n => !n.includes('_termo_') && Number(n.match(/^(\d{12,14})_/)?.[1] ?? 0) >= since)
      if (termos.length) setTermoFiles(termos.map(toEntry))
      if (fresh && fotos.length) setPendingFiles(fotos.map(toEntry))
    } catch (e) { console.error(e) }
  }

  useEffect(() => {
    getCall(id).then(async c => {
      setCall(c)
      if (c.technician_id) setStockItems(await getStockItems(c.technician_id))
      const existing = c.service_orders?.[0]
      if (Array.isArray(existing?.appliances) && existing.appliances.length > 1) setApps(existing.appliances)
      else if (hasExtraAppliances(c) && !c.return_of_call_id) {
        // O 1º já vem como aprovado (o técnico tocou em "Serviço aprovado"); os outros ele marca
        setApps(callAppliances(c).map((a, i) => ({ ...a, approved: i === 0 ? true : null, description: '', value: 0 })))
      }
      if (existing) {
        setValue(Number(existing.total_value ?? 0))
        setPaymentLines(paymentsFromOs(existing))
        setReturnTotal(Number(existing.total_value ?? 0))
        setPartsPaid(c.return_parts_paid ?? (Number(existing.total_value ?? 0) - Number(existing.return_service_value ?? 0)) > 0)
        setObservations(existing.observations ?? '')
        setGuarantee(guaranteeFromOs(existing) || '90')
        setNoGuaranteeReason(existing.no_guarantee_reason ?? '')
        setPartsGuarantee(cleanPartsGuarantee(existing.parts_guarantee))
        setUberCost(Number(existing.uber_cost ?? 0))
        const parts = await getServiceOrderParts(existing.id)
        const lines = parts.map((p: any) => ({
          stock_item_id: p.stock_item_id, item_name: p.item_name, quantity: Number(p.quantity),
          unit_value: Number(p.unit_value), total_value: Number(p.total_value), part_code: p.part_code ?? null,
        }))
        setStockLines(lines)
        const stockTotal = lines.reduce((s, l) => s + l.total_value, 0)
        setExtraPartsCost(Math.max(0, Number(existing.parts_cost ?? 0) - stockTotal))
        // Correção de um serviço já fechado: as perguntas já vêm respondidas
        setUsedParts(Number(existing.parts_cost ?? 0) > 0 ? 'sim' : 'nao')
        setHadUber(Number(existing.uber_cost ?? 0) > 0 ? 'sim' : 'nao')
      } else {
        await restoreDraft()
      }
    }).catch(console.error).finally(() => { draftReady.current = true; setLoading(false) })
  }, [id]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!draftReady.current || so) return
    try {
      localStorage.setItem(draftKey(id), JSON.stringify({
        startedAt: startedAt.current || Date.now(), value, stockLines, extraPartsCost, uberCost, paymentLines, partsPaid,
        returnTotal, observations, guarantee, noGuaranteeReason, partsGuarantee, usedParts, hadUber, apps,
      }))
    } catch { /* sem espaço / modo privado */ }
  }, [id, so, value, stockLines, extraPartsCost, uberCost, paymentLines, partsPaid, returnTotal, observations, guarantee, noGuaranteeReason, partsGuarantee, usedParts, hadUber, apps])

  // Peça que pede o código na instalação: a marcação do estoque ou, sem ela, o nome
  const lineNeedsCode = (l: StockLine) => needsPartCode(l.item_name, tenant,
    l.requires_code ?? stockItems.find(s => s.id === l.stock_item_id)?.requires_code ?? null)

  function addStockLine(item: any, quantity: number) {
    setStockLines(prev => [...prev, {
      stock_item_id: item.id, item_name: item.name, quantity,
      unit_value: Number(item.unit_value), total_value: quantity * Number(item.unit_value),
      requires_code: item.requires_code ?? null,
    }])
    // Fechamento completo: a peça já entra na garantia (90 dias); o técnico só
    // muda o prazo se for diferente
    if (strict) {
      setPartsGuarantee(prev => prev.some(g => g.part.trim().toLowerCase() === String(item.name).trim().toLowerCase())
        ? prev : [...prev, { part: item.name, period: '90 dias' }])
    }
  }

  // Sobe na hora em que escolhe/tira a foto
  async function uploadEntry(en: PendingFile, termo: boolean, i = 0): Promise<boolean> {
    if (!en.file) return en.status === 'ok'
    const set = termo ? setTermoFiles : setPendingFiles
    set(prev => prev.map(x => x.id === en.id ? { ...x, status: 'enviando' } : x))
    const path = `${id}/${Date.now() + i}_${termo ? 'termo_' : ''}${safeFileName(en.file.name)}`
    const { error: upErr } = await createClient().storage.from('chamados-anexos')
      .upload(path, en.file, { contentType: en.file.type || undefined })
    if (upErr) console.error(upErr)
    set(prev => prev.map(x => x.id === en.id ? { ...x, status: upErr ? 'erro' : 'ok', path: upErr ? undefined : path } : x))
    return !upErr
  }

  function addFiles(list: FileList | File[] | null, termo = false) {
    const files = Array.from(list ?? [])
    if (files.length === 0) return
    setError('')
    const entries: PendingFile[] = files.map((file, i) => ({
      id: `${Date.now()}_${i}_${Math.random()}`, file, name: file.name, status: 'enviando',
      preview: file.type.startsWith('image/') || isImageName(file.name) ? URL.createObjectURL(file) : undefined,
    }))
    const set = termo ? setTermoFiles : setPendingFiles
    set(prev => [...prev, ...entries])
    entries.forEach((en, i) => { uploadEntry(en, termo, i) })
  }

  function removeFile(fid: string, termo = false) {
    const set = termo ? setTermoFiles : setPendingFiles
    set(prev => {
      const f = prev.find(p => p.id === fid)
      if (f?.preview?.startsWith('blob:')) URL.revokeObjectURL(f.preview)
      if (f?.path) createClient().storage.from('chamados-anexos').remove([f.path]).catch(console.error)
      return prev.filter(p => p.id !== fid)
    })
  }

  // Passa uma foto das "fotos do serviço" pra "termo de garantia" (sobe de
  // novo com o nome de termo e apaga a anterior)
  async function markAsTermo(f: PendingFile) {
    if (f.status === 'enviando') return
    setAskTermo(false); setError('')
    setPendingFiles(prev => prev.filter(x => x.id !== f.id))
    const entry: PendingFile = { ...f, id: `${f.id}_termo`, status: 'enviando' }
    setTermoFiles(prev => [...prev, entry])
    const storage = createClient().storage.from('chamados-anexos')
    try {
      let file = f.file
      if (!file) {
        const res = await fetch(storage.getPublicUrl(f.path!).data.publicUrl)
        if (!res.ok) throw new Error(`download ${res.status}`)
        const blob = await res.blob()
        file = new File([blob], f.name, { type: blob.type || 'image/jpeg' })
      }
      const path = `${id}/${Date.now()}_termo_${safeFileName(f.name)}`
      const { error: upErr } = await storage.upload(path, file, { contentType: file.type || undefined })
      if (upErr) throw upErr
      if (f.path) storage.remove([f.path]).catch(console.error)
      setTermoFiles(prev => prev.map(x => x.id === entry.id ? { ...x, file, path, status: 'ok' } : x))
    } catch (e) {
      console.error(e)
      // Não deu: devolve a foto pro lugar dela
      setTermoFiles(prev => prev.filter(x => x.id !== entry.id))
      setPendingFiles(prev => [...prev, f])
      setError('Não foi possível usar essa foto como termo. Confira a internet e tente de novo.')
    }
  }

  const partsTotal = stockLines.reduce((s, l) => s + l.total_value, 0) + extraPartsCost
  // Valor cobrado: o que foi digitado como recebido — no retorno também.
  // (Antes o retorno somava o valor da peça do estoque por cima do que o
  // técnico digitava, e a nota saía com a peça a mais.)
  const multiTotal = apps.filter(a => a.approved).reduce((t, a) => t + (Number(a.value) || 0), 0)
  const chargedTotal = isReturn ? (returnTotal || 0) : multi ? multiTotal : value
  // Parte do retorno que é serviço (base da comissão): se o cliente pagou a
  // peça, ela já está dentro do total e é descontada; se foi garantia, não.
  const paidPart = partsPaid && partsTotal > 0   // só vale se tem peça lançada
  const returnService = isReturn ? (paidPart ? Math.max(chargedTotal - partsTotal, 0) : chargedTotal) : 0
  // Garantia: serviço normal ou retorno que virou serviço cobrado
  const withGuarantee = !isReturn || returnService > 0
  const needsPayment = chargedTotal > 0

  function fail(msg: string) { setError(msg); return false }
  function strictOk(): boolean {
    if (!strict) return true
    if (!usedParts) return fail('Responda se usou peça.')
    if (usedParts === 'sim' && partsTotal <= 0) return fail('Lance as peças que você usou.')
    if (!hadUber) return fail('Responda se teve Uber.')
    if (hadUber === 'sim' && !(uberCost > 0)) return fail('Informe o valor do Uber.')
    if (!observations.trim()) return fail('Descreva o serviço que foi feito.')
    if (withGuarantee && usedParts === 'sim' && cleanPartsGuarantee(partsGuarantee).length === 0) return fail('Informe a garantia das peças: toque na peça em "Garantia das peças" e escolha o prazo.')
    if (!so && termoFiles.length === 0) {
      // A foto do termo pode ter ido pro campo das fotos do serviço: pergunta
      // qual é, em vez de travar
      if (pendingFiles.some(f => f.preview && f.status !== 'enviando')) {
        setAskTermo(true)
        return fail('Falta a foto do termo de garantia. Se ela já está nas fotos do serviço, toque nela aqui embaixo.')
      }
      return fail('Tire a foto do termo de garantia no botão verde "Fotografar termo assinado".')
    }
    return true
  }

  async function handleSave() {
    // Motor, compressor, placa, resistência...: o código que está na peça (pra garantia)
    const noCode = stockLines.find(l => lineNeedsCode(l) && splitCodes(l.part_code).length === 0)
    if (noCode) { setError(`Digite o código que está na peça "${noCode.item_name}".`); return }
    if (multi) { const err = applianceResultsError(apps); if (err) { setError(err); return } }
    else if (!isReturn && value <= 0) { setError('Informe o valor total recebido.'); return }
    if (isReturn && paidPart && chargedTotal <= 0) { setError('Informe quanto o cliente pagou (ou marque que ele não pagou a peça).'); return }
    if (withGuarantee && !guarantee) { setError('Escolha a garantia.'); return }
    if (withGuarantee && guarantee === 'none' && !noGuaranteeReason.trim()) { setError('Escreva por que o serviço não tem garantia.'); return }
    const lines = needsPayment ? paymentLines.filter(l => l.method) : []
    if (needsPayment && lines.length === 0) { setError('Escolha a forma de pagamento.'); return }
    if (!strictOk()) return
    if ([...termoFiles, ...pendingFiles].some(f => f.status === 'enviando')) { setError('Espere as fotos terminarem de enviar (alguns segundos) e toque de novo.'); return }
    setSaving(true); setError('')
    // Foto que falhou ao enviar (internet caiu): tenta de novo agora
    const failed = [...termoFiles.filter(f => f.status === 'erro').map(f => [f, true] as const), ...pendingFiles.filter(f => f.status === 'erro').map(f => [f, false] as const)]
    if (failed.length > 0) {
      const ok = await Promise.all(failed.map(([f, termo], i) => uploadEntry(f, termo, i)))
      if (ok.some(x => !x)) { setError('Não foi possível enviar uma das fotos. Confira a internet e toque em concluir de novo.'); setSaving(false); return }
    }
    try {
      const category = call.service_category || call.appliance_type || 'Serviço'
      // Cartão fica pendente até o Rodrigues confirmar quanto caiu. Se ele já
      // confirmou e o total no cartão não mudou, mantém a confirmação.
      const keepConfirmed = !!so && so.card_net_value != null && cardGross(lines) > 0
        && Math.abs(cardGross(lines) - osCardGross(so)) < 0.01
      const cardPending = hasCard(lines) && !keepConfirmed
      const orderData = {
        call_id: id,
        date: call.scheduled_date ?? call.date,
        client_id: call.client_id ?? null,
        auxiliary_id: call.technician_id ?? null,
        service_type: 'proprio',
        subtotal: chargedTotal,
        total_value: chargedTotal,
        parts_cost: partsTotal,
        uber_cost: uberCost || 0,
        ...paymentSummaryFields(lines),
        card_net_value: keepConfirmed ? so.card_net_value : null,
        observations: observations || null,
        ...(withGuarantee ? guaranteeFields(guarantee, noGuaranteeReason) : {}),
        // Garantia por peça (coluna da migration_v36): só vai quando tem ou quando já tinha
        ...(cleanPartsGuarantee(partsGuarantee).length > 0 || cleanPartsGuarantee(so?.parts_guarantee).length > 0 ? { parts_guarantee: withGuarantee ? cleanPartsGuarantee(partsGuarantee) : [] } : {}),
        // Só manda a coluna nova quando é usada (ela vem da migration_v34)
        ...(isReturn && (returnService > 0 || Number(so?.return_service_value ?? 0) > 0) ? { return_service_value: returnService || 0 } : {}),
        payment_status: cardPending ? 'pendente' : 'pago',
        amount_paid: cardPending ? 0 : chargedTotal,
        remaining_amount: cardPending ? chargedTotal : 0,
        // Vários aparelhos: o resultado de cada um (o não aprovado sai como orçamento na nota)
        ...(multi ? { appliances: apps.map(a => ({ ...a, description: a.description.trim(), value: Number(a.value) || 0 })) } : {}),
      }
      const item = {
        quantity: 1,
        description: `${category} (valor fechado)`,
        unit_price: chargedTotal,
        category,
        sub_options: null,
        notes: null,
      }

      // Vários aparelhos: uma linha por aparelho aprovado ("Geladeira: troca do compressor")
      const items = multi
        ? apps.filter(a => a.approved).map(a => ({ quantity: 1, description: `${a.appliance}: ${a.description.trim()}`, unit_price: Number(a.value) || 0, category: a.appliance, sub_options: null, notes: null }))
        : [item]

      const supabase = createClient()
      let soId: string
      if (so) {
        await updateServiceOrder(so.id, orderData)
        await supabase.from('service_order_items').delete().eq('service_order_id', so.id)
        const { error: itemErr } = await supabase.from('service_order_items').insert(items.map(it => ({ ...it, service_order_id: so.id })))
        if (itemErr) throw itemErr
        soId = so.id
      } else {
        const order = await createServiceOrder(orderData, items)
        soId = order.id
      }

      // Devolve ao estoque as peças lançadas antes e lança a lista atual
      await restorePreviousServiceOrderParts(soId)
      if (stockLines.length > 0) {
        await addServiceOrderParts(soId, stockLines)
        await Promise.all(stockLines.map(l => adjustStockQuantity(l.stock_item_id, -l.quantity)))
      }

      await syncOsAutoExpenses(soId)
      try { localStorage.removeItem(draftKey(id)) } catch { /* ok */ }
      toastSuccess(so ? 'Correção salva!' : 'Serviço concluído!')
      router.push(`/dashboard/chamados/${id}`)
    } catch (e: any) {
      console.error(e)
      setError(/appliances/.test(e?.message ?? '') ? 'Pra salvar vários aparelhos na mesma OS, rode a migration_v64.sql no Supabase.' : /parts_guarantee/.test(e?.message ?? '') ? 'Pra salvar a garantia das peças, rode a migration_v36.sql no Supabase.' : /return_service_value/.test(e?.message ?? '') ? 'Pra cobrar serviço no retorno, rode a migration_v34.sql no Supabase.' : e?.message ? `Erro ao salvar: ${e.message}` : 'Erro ao salvar. Tente novamente.')
      setSaving(false)
    }
  }

  if (loading || !call) {
    return <div className="max-w-2xl mx-auto h-40 bg-slate-50 rounded-xl animate-pulse" />
  }

  if (call.status !== 'aprovado' && call.status !== 'retorno') {
    return (
      <div className="max-w-2xl mx-auto text-center py-16 space-y-2">
        <p className="text-slate-500">Este chamado ainda não foi aprovado.</p>
        <Link href={`/dashboard/chamados/${id}`} className="text-sm font-medium" style={{ color: 'var(--primary)' }}>← Voltar ao chamado</Link>
      </div>
    )
  }

  return (
    <div className="max-w-2xl mx-auto space-y-4">
      <div className="flex items-start gap-3">
        <Link href={`/dashboard/chamados/${id}`} className="p-2 hover:bg-slate-100 rounded-lg transition text-slate-500 flex-shrink-0 mt-0.5">
          <ArrowLeft className="w-5 h-5" />
        </Link>
        <div>
          <h1 className="text-xl font-bold text-slate-800">{isReturn ? 'Finalizar retorno' : 'Finalizar serviço'}</h1>
          <p className="text-sm text-slate-500">{call.client?.name ?? call.contact_name}{call.service_category ? ` · ${call.service_category}` : ''}</p>
        </div>
      </div>

      <div className="bg-white rounded-xl border border-slate-100 shadow-sm p-5 space-y-5">
        {isReturn ? (
          <>
            <div className="rounded-lg bg-violet-50 border border-violet-100 px-3 py-2.5 text-sm text-violet-800">
              Retorno de garantia: normalmente o cliente não paga nada. Se ele pagou alguma coisa (peça, serviço novo),
              digite abaixo o <b>total que recebeu</b> — é exatamente esse valor que sai na nota.
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1.5">Valor total recebido do cliente (R$)</label>
              <MoneyInput min="0" step="0.01" value={returnTotal || ''} onChange={e => setReturnTotal(Number(e.target.value))}
                className={inputCls} placeholder="0,00 — deixe em branco se foi só garantia" />
              <p className="text-xs text-slate-400 mt-1">Já com a peça, se o cliente pagou por ela. O sistema não soma nada por cima.</p>
            </div>
          </>
        ) : multi ? (
          <ApplianceResultsEditor value={apps} onChange={setApps} inputCls={inputCls} />
        ) : (
          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1.5">Valor total recebido (R$) *</label>
            <MoneyInput min="0" step="0.01" value={value || ''} onChange={e => setValue(Number(e.target.value))}
              className={inputCls} placeholder="0,00" />
          </div>
        )}

        {strict && (
          <YesNo label="Usou peça nesse serviço? *" value={usedParts}
            onChange={v => { setUsedParts(v); if (v === 'nao') { setStockLines([]); setExtraPartsCost(0) } }} />
        )}
        <div>
          {(!strict || usedParts === 'sim') && <>
          <label className="block text-sm font-medium text-slate-700 mb-2">Peças usadas{strict ? ' *' : ''}</label>
          {call.technician_id ? (
            <StockPartPicker items={stockItems} onAdd={addStockLine} />
          ) : (
            <p className="text-xs text-slate-400">Chamado sem técnico definido — use o campo abaixo.</p>
          )}
          {stockLines.length > 0 && (
            <div className="mt-2 space-y-1">
              {stockLines.map((l, idx) => (
                <div key={idx} className="text-sm bg-slate-50 rounded-lg px-3 py-2 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-slate-700">{l.quantity}x {l.item_name}</span>
                    <div className="flex items-center gap-2">
                      <span className="font-semibold text-slate-700">R$ {l.total_value.toFixed(2)}</span>
                      <button type="button" onClick={() => setStockLines(prev => prev.filter((_, i) => i !== idx))}
                        className="p-1 text-red-400 hover:text-red-600"><Trash2 className="w-3.5 h-3.5" /></button>
                    </div>
                  </div>
                  {lineNeedsCode(l) && (
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">
                        Código que está na peça *{l.quantity > 1 ? <span className="font-normal text-slate-500"> (um por peça, separados por vírgula)</span> : null}
                      </label>
                      <input value={l.part_code ?? ''} onChange={e => { const v = e.target.value; setStockLines(prev => prev.map((x, i) => i === idx ? { ...x, part_code: v } : x)) }}
                        placeholder="Ex: W10312345" autoCapitalize="characters" autoCorrect="off" spellCheck={false}
                        className={`${inputCls} font-mono ${splitCodes(l.part_code).length === 0 ? 'border-amber-300 bg-amber-50' : ''}`} />
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
          <div className="mt-3">
            <label className="block text-xs font-medium text-slate-600 mb-1">Outro custo de peça não cadastrada (R$)</label>
            <MoneyInput min="0" step="0.01" value={extraPartsCost || ''} onChange={e => setExtraPartsCost(Number(e.target.value))}
              className={inputCls} placeholder="0,00" />
          </div>
          </>}
          {strict && (
            <div className="mt-3">
              <YesNo label="Teve Uber nesse serviço? *" value={hadUber} onChange={v => { setHadUber(v); if (v === 'nao') setUberCost(0) }} />
            </div>
          )}
          {(!strict || hadUber === 'sim') && <div className="mt-3">
            <label className="block text-xs font-medium text-slate-600 mb-1">{uberReimburse ? 'Uber que você pagou nesse serviço (R$)' : 'Custo de Uber pra trazer peça (R$)'}{strict ? ' *' : ''}</label>
            <MoneyInput min="0" step="0.01" value={uberCost || ''} onChange={e => setUberCost(Number(e.target.value))}
              className={inputCls} placeholder="0,00 — deixe em branco se não teve" />
            <p className="text-xs text-slate-400 mt-1">{uberReimburse
              ? 'Volta pra você no acerto do dia, junto com a comissão. É descontado do valor antes de calcular a comissão, igual à peça.'
              : 'É descontado do valor antes de calcular a comissão, igual à peça.'}</p>
          </div>}
        </div>

        {isReturn && partsTotal > 0 && (
          <div>
            <label className="block text-sm font-medium text-slate-700 mb-2">O cliente pagou a peça?</label>
            <div className="flex gap-2">
              {[{ v: true, t: 'Sim' }, { v: false, t: 'Não' }].map(o => (
                <button key={o.t} type="button" onClick={() => setPartsPaid(o.v)}
                  className={`px-5 py-2 rounded-lg text-sm font-semibold transition ${partsPaid === o.v ? 'bg-orange-500 text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'}`}>
                  {o.t}
                </button>
              ))}
            </div>
            {paidPart ? (
              <div className="mt-2 space-y-1.5">
                <p className="text-xs text-slate-500">
                  A peça (R$ {partsTotal.toFixed(2)}) já está dentro do total recebido — não é somada de novo.
                </p>
                {chargedTotal <= 0 && (
                  <button type="button" onClick={() => setReturnTotal(partsTotal)}
                    className="px-3 py-2 rounded-lg text-xs font-semibold border border-orange-200 bg-orange-50 text-orange-700">
                    Recebeu só a peça? Preencher R$ {partsTotal.toFixed(2)}
                  </button>
                )}
              </div>
            ) : (
              <p className="text-xs text-slate-500 mt-2">
                Peça em garantia: o cliente não paga por ela. Ela sai do seu estoque e fica como custo da empresa.
              </p>
            )}
          </div>
        )}

        {isReturn && (
          <div className="rounded-lg bg-slate-50 border border-slate-100 px-3 py-2.5 text-sm">
            <div className="flex justify-between font-semibold text-slate-800"><span>Valor que sai na nota</span><span>R$ {chargedTotal.toFixed(2)}</span></div>
            {chargedTotal > 0 && (
              <p className="text-xs text-slate-500 mt-1">
                {paidPart ? `Peça R$ ${partsTotal.toFixed(2)} + serviço R$ ${returnService.toFixed(2)}. ` : ''}
                {partsShare
                  ? `Sua comissão é sobre R$ ${(chargedTotal - partsTotal - (uberCost || 0)).toFixed(2)} (valor − peças${uberCost > 0 ? ' − Uber' : ''}).`
                  : `Sua comissão é sobre R$ ${Math.max(returnService - (uberCost || 0), 0).toFixed(2)}${uberCost > 0 ? ' (já sem o Uber)' : ''}.`}
              </p>
            )}
            {chargedTotal <= 0 && <p className="text-xs text-slate-500 mt-1">Retorno em garantia: nada é cobrado do cliente.{partsShare && partsTotal > 0 ? ` A sua % da peça (R$ ${partsTotal.toFixed(2)}) sai da sua comissão.` : ''}</p>}
          </div>
        )}

        {needsPayment && (
          <div>
            <label className="block text-sm font-medium text-slate-700 mb-2">Forma de pagamento *</label>
            <PaymentLinesEditor lines={paymentLines} onChange={setPaymentLines} total={chargedTotal} />
            {hasCard(paymentLines) && (
              <p className="mt-2 text-xs rounded-lg bg-amber-50 border border-amber-100 text-amber-800 px-3 py-2">
                Pagamento em cartão: o {ownerNameOf(tenant)} vai confirmar o valor; sua comissão aparece depois disso.
              </p>
            )}
          </div>
        )}

        {withGuarantee && (
          <div>
            <label className="block text-sm font-medium text-slate-700 mb-2">Garantia *</label>
            <GuaranteePicker value={guarantee} onChange={setGuarantee} reason={noGuaranteeReason} onReason={setNoGuaranteeReason} inputCls={inputCls} />
            <p className="text-xs text-slate-400 mt-1.5">Essa é a garantia da mão de obra.</p>
          </div>
        )}

        {withGuarantee && (
          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1">Garantia das peças {strict && usedParts === 'sim' ? '*' : <span className="font-normal text-slate-400">(opcional)</span>}</label>
            <p className="text-xs text-slate-400 mb-2">Se alguma peça tem garantia diferente (ex.: compressor, 6 meses), coloque aqui. Sai na OS e no certificado.</p>
            <PartsGuaranteeEditor value={partsGuarantee} onChange={setPartsGuarantee} suggestions={stockLines.map(l => l.item_name)} inputCls={inputCls} />
          </div>
        )}

        <div>
          <label className="block text-sm font-medium text-slate-700 mb-1.5">{multi ? <>Observações <span className="font-normal text-slate-400">(opcional)</span></> : <>Descrição do serviço{strict ? ' *' : ''}</>}</label>
          <textarea rows={3} value={observations} onChange={e => setObservations(e.target.value)}
            placeholder="O que foi feito..." className={`${inputCls} resize-none`} />
        </div>

        {strict && (
          <div>
            <label className="block text-sm font-medium text-slate-700 mb-2">Foto do termo de garantia {so ? <span className="font-normal text-slate-400">(se quiser trocar)</span> : '*'}</label>
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={() => termoRef.current?.click()}
                className="flex items-center gap-2 px-4 py-2.5 bg-emerald-50 border border-emerald-200 text-emerald-700 rounded-xl text-sm font-semibold">
                <Camera className="w-4 h-4" /> Fotografar termo assinado
              </button>
              <button type="button" onClick={() => termoGalleryRef.current?.click()}
                className="flex items-center gap-2 px-4 py-2.5 bg-slate-50 border border-slate-200 text-slate-600 rounded-xl text-sm font-medium">
                <Paperclip className="w-4 h-4" /> Da galeria
              </button>
            </div>
            <input ref={termoRef} type="file" accept="image/*" capture="environment" className="hidden"
              onChange={photoEd.onChange(f => addFiles(f, true))} />
            <input ref={termoGalleryRef} type="file" accept="image/*" multiple className="hidden"
              onChange={photoEd.onChange(f => addFiles(f, true))} />
            {termoFiles.length > 0 && (
              <div className="grid grid-cols-3 gap-2 mt-2">
                {termoFiles.map(f => (
                  <div key={f.id} className="relative rounded-lg overflow-hidden border-2 border-emerald-300 bg-slate-50">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={f.preview} alt="Termo de garantia" className="w-full h-20 object-cover" />
                    <UploadBadge status={f.status} />
                    <button type="button" onClick={() => removeFile(f.id, true)}
                      className="absolute top-1 right-1 bg-black/60 text-white rounded-full p-1"><X className="w-3 h-3" /></button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        <div>
          <label className="block text-sm font-medium text-slate-700 mb-1">Fotos e arquivos do serviço <span className="font-normal text-slate-400">(opcional)</span></label>
          {strict && !so && <p className="text-xs text-slate-400 mb-2">Foto do aparelho ou da peça trocada, se quiser. O termo vai no botão verde acima.</p>}
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={() => cameraRef.current?.click()}
              className="flex items-center gap-2 px-4 py-2.5 bg-orange-50 border border-orange-200 text-orange-600 rounded-xl text-sm font-medium hover:bg-orange-100 transition">
              <Camera className="w-4 h-4" /> Tirar foto
            </button>
            <button type="button" onClick={() => fileRef.current?.click()}
              className="flex items-center gap-2 px-4 py-2.5 bg-slate-50 border border-slate-200 text-slate-600 rounded-xl text-sm font-medium hover:bg-slate-100 transition">
              <Paperclip className="w-4 h-4" /> Anexar arquivo / galeria
            </button>
          </div>
          <input ref={cameraRef} type="file" accept="image/*" capture="environment" multiple className="hidden"
            onChange={photoEd.onChange(f => addFiles(f))} />
          <input ref={fileRef} type="file" multiple className="hidden"
            onChange={photoEd.onChange(f => addFiles(f))} />
          {photoEd.element}
          {pendingFiles.length > 0 && (
            <div className="grid grid-cols-3 gap-2 mt-2">
              {pendingFiles.map(f => (
                <div key={f.id} className="relative rounded-lg overflow-hidden border border-slate-200 bg-slate-50">
                  <div className="relative">
                    {f.preview
                      // eslint-disable-next-line @next/next/no-img-element
                      ? <img src={f.preview} alt={f.name} className="w-full h-20 object-cover" />
                      : <p className="h-20 flex items-center justify-center text-xs text-slate-400 px-1 truncate">{f.name}</p>}
                    <UploadBadge status={f.status} />
                  </div>
                  <button type="button" onClick={() => removeFile(f.id)}
                    className="absolute top-1 right-1 bg-black/60 text-white rounded-full p-1"><X className="w-3 h-3" /></button>
                  {strict && !so && f.preview && (
                    <button type="button" onClick={() => markAsTermo(f)} disabled={f.status === 'enviando'}
                      className="w-full py-1.5 text-[11px] font-semibold text-emerald-700 bg-emerald-50 border-t border-emerald-200 disabled:opacity-40">
                      É o termo de garantia
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {error && <div className="bg-red-50 border border-red-200 text-red-700 text-sm rounded-lg px-4 py-3">{error}</div>}
      {askTermo && termoFiles.length === 0 && pendingFiles.some(f => f.preview) && (
        <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-3 space-y-2">
          <p className="text-sm font-semibold text-emerald-800">Qual dessas fotos é o termo de garantia?</p>
          <div className="grid grid-cols-3 gap-2">
            {pendingFiles.filter(f => f.preview).map(f => (
              <button key={f.id} type="button" onClick={() => markAsTermo(f)} disabled={f.status === 'enviando'}
                className="rounded-lg overflow-hidden border-2 border-emerald-300 bg-white disabled:opacity-40">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={f.preview} alt={f.name} className="w-full h-20 object-cover" />
                <span className="block py-1 text-[11px] font-semibold text-emerald-700">É esta</span>
              </button>
            ))}
          </div>
          <button type="button" onClick={() => { setAskTermo(false); setError(''); termoRef.current?.click() }}
            className="text-xs font-semibold text-emerald-700 underline">Nenhuma, vou fotografar o termo agora</button>
        </div>
      )}

      <button onClick={handleSave} disabled={saving}
        className="w-full flex items-center justify-center gap-2 py-3.5 rounded-xl text-base font-bold text-white disabled:opacity-60 transition"
        style={{ background: 'var(--primary)' }}>
        {saving ? <Loader2 className="w-5 h-5 animate-spin" /> : <Save className="w-5 h-5" />}
        {so ? 'Salvar correção' : isReturn ? 'Concluir retorno' : 'Concluir serviço'}
      </button>
    </div>
  )
}
