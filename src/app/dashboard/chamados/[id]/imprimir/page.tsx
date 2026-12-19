'use client'

import SignaturePad from '@/components/SignaturePad'
import { getOsSignature, saveOsSignature, deleteOsSignature, getTecnicoSignature, type OsSignature } from '@/lib/db/signatures'
import { getCallVisits } from '@/lib/db/service-visits'
import { servicePhotosSince } from '@/lib/service-photos'
import ReportPhotoPicker, { useReportPhotos } from '@/components/ReportPhotoPicker'
import { useEffect, useState, useRef } from 'react'
import { use } from 'react'
import Link from 'next/link'
import { getCall } from '@/lib/db/calls'
import { useTenant } from '@/lib/tenant-context'
import { getServiceOrderParts } from '@/lib/db/stock'
import { createClient } from '@/lib/supabase/client'
import RodriguesCertificado from '@/components/RodriguesCertificado'
import RodriguesDocument, { DOC_WIDTH } from '@/components/RodriguesDocument'
import ScaledSheet from '@/components/ScaledSheet'
import { rodriguesOsDoc, OS_DOC_KINDS, type GroupEntry } from '@/lib/rodrigues-os-doc'
import { useSheetShare } from '@/lib/use-sheet-share'
import { ArrowLeft, Share2, Loader2, FileImage, FileText, PenLine, CheckCircle2 } from 'lucide-react'

const BRL = (v: number | string) =>
  `R$ ${Number(v).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}`

const B = '1px solid black'

function ImprimirContent({ id }: { id: string }) {
  const { tenant } = useTenant()
  const [call, setCall] = useState<any>(null)
  const [loading, setLoading] = useState(true)
  const [sharing, setSharing] = useState<'png' | 'pdf' | null>(null)
  const sheetRef = useRef<HTMLDivElement>(null)
  const isRodrigues = tenant?.call_form_config?.rodrigues_custom === true
  const [parts, setParts] = useState<any[]>([])
  const [group, setGroup] = useState<GroupEntry[]>([])
  // Retorno: de qual serviço é (data e nº da OS do chamado original)
  const [originalCall, setOriginalCall] = useState<{ date?: string | null; os_number?: string | null } | null>(null)
  const [tecnicoName, setTecnicoName] = useState('')
  // Rodrigues: o mesmo serviço sai como Ordem de serviço, Orçamento ou
  // Laudo técnico (modelo novo), ou como Certificado de garantia
  const [docKind, setDocKind] = useState<'os' | 'orcamento' | 'laudo' | 'certificado'>('os')
  const isSheet = docKind !== 'certificado'
  const kindLabel = OS_DOC_KINDS.find(k => k.key === docKind)?.label ?? 'Ordem de Serviço'
  const docRef = useRef<HTMLDivElement>(null)
  // Fotos do serviço (as que o gestor anexou ao agendar ficam de fora). Só
  // entram no documento as que forem marcadas na faixa "Fotos no documento".
  const soCreatedAt: string | undefined = call?.service_orders?.[0]?.created_at
  const [photosSince, setPhotosSince] = useState<string | null | undefined>(undefined)
  useEffect(() => {
    if (!isRodrigues || !id || !call) return
    let alive = true
    getCallVisits(id).catch(() => [] as any[])
      .then(visits => { if (alive) setPhotosSince(servicePhotosSince(visits, soCreatedAt)) })
    return () => { alive = false }
  }, [id, isRodrigues, call, soCreatedAt])
  const reportPhotos = useReportPhotos(id, photosSince, isRodrigues)
  const photos = reportPhotos.photos
  const osNum = call?.service_orders?.[0]?.os_number ?? 'OS'
  // Rodrigues: assinatura do cliente (feita com o dedo, na hora) — sai na OS e no certificado
  const soId: string | undefined = call?.service_orders?.[0]?.id
  const [signature, setSignature] = useState<OsSignature | null>(null)
  const [signing, setSigning] = useState(false)
  const [signError, setSignError] = useState('')
  // Assinatura fixa do técnico que fez o serviço (cadastrada por ele em Ajustes)
  const [tecSignature, setTecSignature] = useState<string | null>(null)
  const tecId: string | undefined = call?.service_orders?.[0]?.auxiliary_id ?? call?.technician_id
  useEffect(() => {
    if (!isRodrigues || !tecId) return
    getTecnicoSignature(tecId).then(setTecSignature)
  }, [isRodrigues, tecId])
  useEffect(() => {
    if (!isRodrigues || !soId) return
    getOsSignature(soId).then(sig => {
      setSignature(sig)
      // Veio do botão "Assinatura do cliente" do chamado: já abre pra assinar
      if (!sig && new URLSearchParams(window.location.search).get('assinar') === '1') setSigning(true)
    })
  }, [isRodrigues, soId])
  async function saveSignature(png: string) {
    if (!soId || !tenant?.id) return
    setSignError('')
    try {
      setSignature(await saveOsSignature(soId, tenant.id, png))
      setSigning(false)
    } catch (e: any) {
      console.error(e)
      setSigning(false)
      setSignError(/os_signatures|schema cache/i.test(e?.message ?? '') ? 'Pra salvar a assinatura, rode a migration_v37.sql no Supabase.' : `Não foi possível salvar a assinatura.${e?.message ? ` (${e.message})` : ''}`)
    }
  }
  async function removeSignature() {
    if (!soId || !confirm('Remover a assinatura do cliente desta OS?')) return
    try { await deleteOsSignature(soId); setSignature(null) } catch (e) { console.error(e); alert('Não foi possível remover.') }
  }
  const osShare = useSheetShare(docRef,
    `${docKind === 'os' ? 'OS' : docKind === 'orcamento' ? 'Orcamento' : 'Laudo'}-${osNum}`.replace(/[^a-zA-Z0-9._-]+/g, '_'), `${kindLabel} ${osNum}`,
    JSON.stringify([call?.id, call?.service_orders?.[0]?.updated_at ?? call?.service_orders?.[0]?.total_value, tenant?.id, photos.length, docKind, group.map(g => `${g.call.id}:${g.call.status}:${g.so?.total_value ?? ''}`).join(','), parts.length, originalCall?.os_number ?? '', signature?.signed_at ?? '', tecSignature ? 1 : 0]),
    isRodrigues && isSheet && !!call?.service_orders?.[0])

  useEffect(() => {
    getCall(id).then(setCall).catch(console.error).finally(() => setLoading(false))
  }, [id])

  useEffect(() => {
    const orig = call?.return_of_call_id
    if (!isRodrigues || !orig || orig === call.id) return
    createClient().from('calls').select('date, scheduled_date, service_orders(os_number, date)').eq('id', orig).maybeSingle()
      .then(({ data }) => {
        if (!data) return
        const so0 = (data as any).service_orders?.[0]
        setOriginalCall({ date: so0?.date ?? (data as any).scheduled_date ?? (data as any).date, os_number: so0?.os_number ?? null })
      })
  }, [isRodrigues, call])

  // Vários aparelhos no mesmo local (group_id): os outros saem na mesma nota
  useEffect(() => {
    if (!isRodrigues || !call?.group_id) return
    let alive = true
    createClient().from('calls')
      .select('*, service_orders(*, items:service_order_items(*))')
      .eq('group_id', call.group_id).neq('id', call.id).order('created_at')
      .then(async ({ data, error }) => {
        if (error) { console.error(error); return }
        const calls = (data ?? []) as any[]
        // Retorno resolvido sem OS: o que o técnico escreveu ao resolver
        const retIds = calls.filter(c => c.status === 'retorno' && !c.service_orders?.[0]).map(c => c.id)
        const notes = new Map<string, string>()
        if (retIds.length) {
          const { data: vs } = await createClient().from('service_visits').select('call_id, notes, finished_at').in('call_id', retIds).not('finished_at', 'is', null)
          for (const v of ((vs ?? []) as any[]).sort((a, b) => String(a.finished_at).localeCompare(String(b.finished_at)))) if (v.notes) notes.set(v.call_id, v.notes)
        }
        if (alive) setGroup(calls.map(c => ({ call: c, so: c.service_orders?.[0] ?? null, notes: notes.get(c.id) ?? null })))
      })
    return () => { alive = false }
  }, [isRodrigues, call])

  // Rodrigues: peças usadas e nome do técnico da OS, pro certificado
  useEffect(() => {
    const so = call?.service_orders?.[0]
    if (!isRodrigues || !so) return
    getServiceOrderParts(so.id).then(setParts).catch(console.error)
    const auxId = so.auxiliary_id ?? call.technician_id
    const fallback = call.driver ?? ''
    if (!auxId) { Promise.resolve().then(() => setTecnicoName(fallback)); return }
    createClient().from('auxiliaries').select('name').eq('id', auxId).maybeSingle()
      .then(({ data }) => setTecnicoName(data?.name ?? fallback))
  }, [call, isRodrigues])

  async function buildCanvas() {
    if (isRodrigues) {
      const { buildSheetCanvas } = await import('@/lib/sheet-capture')
      // Ordem de serviço: folha A4 fixa, copiada fora da tela
      if (isSheet) return buildSheetCanvas(docRef.current!)
      // Certificado: sempre na largura de papel, mesmo gerado no celular
      return buildSheetCanvas(sheetRef.current!, { fixedWidth: 720 })
    }
    const html2canvas = (await import('html2canvas')).default
    return html2canvas(sheetRef.current!, {
      scale: 2,
      backgroundColor: '#ffffff',
      useCORS: true,
      logging: false,
    })
  }

  async function handleSharePng() {
    if (!sheetRef.current || sharing) return
    setSharing('png')
    try {
      const canvas = await buildCanvas()
      const blob: Blob | null = await new Promise(res => canvas.toBlob(res, 'image/png'))
      if (!blob) throw new Error('Falha ao gerar imagem')
      const osNumber = call?.service_orders?.[0]?.os_number ?? 'OS'
      const file = new File([blob], `OS-${osNumber}.png`, { type: 'image/png' })
      if (navigator.canShare?.({ files: [file] })) {
        await navigator.share({ files: [file], title: `Ordem de Serviço ${osNumber}` })
      } else {
        const url = URL.createObjectURL(blob)
        const a = document.createElement('a')
        a.href = url; a.download = `OS-${osNumber}.png`; a.click()
        URL.revokeObjectURL(url)
      }
    } catch (e: any) {
      if (e?.name !== 'AbortError') alert('Não foi possível compartilhar a imagem.')
    } finally {
      setSharing(null)
    }
  }

  async function handleSharePdf() {
    if (!sheetRef.current || sharing) return
    setSharing('pdf')
    try {
      const canvas = await buildCanvas()
      const { jsPDF } = await import('jspdf')
      const imgData = canvas.toDataURL('image/png')
      const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' })
      const pageW = pdf.internal.pageSize.getWidth()
      const pageH = pdf.internal.pageSize.getHeight()
      const ratio = canvas.height / canvas.width
      const imgW = pageW
      const imgH = imgW * ratio
      if (isRodrigues) {
        // Certificado da Rodrigues sempre em uma página só
        const h = Math.min(imgH, pageH)
        const w = h / ratio
        pdf.addImage(imgData, 'PNG', (pageW - w) / 2, 0, w, h)
      }
      // Se a imagem for maior que uma página, adiciona páginas extras
      let y = 0
      let remaining = imgH
      while (!isRodrigues && remaining > 0) {
        pdf.addImage(imgData, 'PNG', 0, -y, imgW, imgH)
        remaining -= pageH
        y += pageH
        if (remaining > 0) pdf.addPage()
      }
      const osNumber = call?.service_orders?.[0]?.os_number ?? 'OS'
      const pdfBlob = pdf.output('blob')
      const file = new File([pdfBlob], `OS-${osNumber}.pdf`, { type: 'application/pdf' })
      if (navigator.canShare?.({ files: [file] })) {
        await navigator.share({ files: [file], title: `Ordem de Serviço ${osNumber}` })
      } else {
        const url = URL.createObjectURL(pdfBlob)
        const a = document.createElement('a')
        a.href = url; a.download = `OS-${osNumber}.pdf`; a.click()
        URL.revokeObjectURL(url)
      }
    } catch (e: any) {
      if (e?.name !== 'AbortError') alert('Não foi possível gerar o PDF.')
    } finally {
      setSharing(null)
    }
  }

  if (loading) return <div className="flex items-center justify-center h-screen text-slate-500">Carregando...</div>
  if (!call) return <div className="flex items-center justify-center h-screen text-slate-500">Chamado não encontrado.</div>

  const so = call.service_orders?.[0]
  if (!so) return <div className="flex items-center justify-center h-screen text-slate-500">Este chamado não possui ordem de serviço.</div>

  const isMillenium = tenant?.call_form_config?.millenium_custom_os === true
  const companyName = tenant?.name ?? 'Empresa'
  const tenantTagline = 'Atendimento 24h · Domingos e Feriados'
  const origin = call.origin as string | null
  const originBranding = origin ? (tenant?.origin_branding?.[origin] ?? null) : null
  const logoUrl = originBranding?.logo_url ?? tenant?.logo_url
  const brandColor = originBranding?.color ?? tenant?.primary_color ?? '#555555'

  const client = call.client
  const clientName = client?.name ?? call.contact_name ?? '—'
  const items: any[] = so.items ?? []
  const TOTAL_ROWS = 6
  const emptyRows = Math.max(0, TOTAL_ROWS - items.length)
  const valorTotal = Number(so.total_value ?? 0)
  const osDate = so.date ? new Date(so.date + 'T12:00:00').toLocaleDateString('pt-BR') : '—'

  const labelSt: React.CSSProperties = { fontSize: 8, fontWeight: 700, textTransform: 'uppercase', color: '#555', display: 'block', marginBottom: 2 }
  const valueSt: React.CSSProperties = { fontSize: 12, fontWeight: 700, minHeight: 16 }
  const cellSt: React.CSSProperties = { padding: '5px 8px', verticalAlign: 'top' }

  return (
    <>
      <div className="print:hidden sticky top-0 z-30 bg-white/95 backdrop-blur flex items-center max-w-3xl mx-auto pb-2 px-3" style={{ paddingTop: 'calc(env(safe-area-inset-top, 0px) + 12px)' }}>
        <Link href={`/dashboard/chamados/${id}`}
          className="flex items-center gap-1.5 text-sm font-semibold text-slate-700 bg-slate-100 rounded-xl px-3 py-2 transition">
          <ArrowLeft className="w-4 h-4" /> Voltar
        </Link>
      </div>

      {isRodrigues && (
        <div className="print:hidden max-w-3xl mx-auto px-3 pb-3">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-1 bg-zinc-100 rounded-xl p-1">
            {([['os', 'Ordem de serviço'], ['orcamento', 'Orçamento'], ['laudo', 'Laudo técnico'], ['certificado', 'Certificado de garantia']] as const).map(([k, l]) => (
              <button key={k} type="button" onClick={() => setDocKind(k)}
                className={`py-2 px-1 rounded-lg text-sm font-semibold transition ${docKind === k ? 'bg-white text-zinc-900 shadow-sm' : 'text-zinc-500'}`}>
                {l}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Assinatura do cliente: aparece na Ordem de serviço e no Certificado */}
      {isRodrigues && (docKind === 'os' || docKind === 'certificado') && (
        <div className="print:hidden max-w-3xl mx-auto px-3 pb-3">
          {signature ? (
            <div className="flex items-center justify-between gap-3 rounded-xl bg-emerald-50 border border-emerald-200 px-4 py-2.5">
              <p className="text-sm font-semibold text-emerald-800 flex items-center gap-2 min-w-0">
                <CheckCircle2 className="w-5 h-5 flex-shrink-0" />
                <span className="truncate">Assinado pelo cliente · {new Date(signature.signed_at).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}</span>
              </p>
              <div className="flex items-center gap-3 flex-shrink-0 text-xs font-semibold">
                <button type="button" onClick={() => setSigning(true)} className="text-emerald-800 underline">Refazer</button>
                <button type="button" onClick={removeSignature} className="text-red-600 underline">Remover</button>
              </div>
            </div>
          ) : (
            <button type="button" onClick={() => setSigning(true)}
              className="w-full flex items-center justify-center gap-2 py-3 rounded-xl text-sm font-bold text-white shadow-sm" style={{ background: 'var(--primary)' }}>
              <PenLine className="w-4 h-4" /> Cliente assinar
            </button>
          )}
          {signError && <p className="text-sm text-red-600 mt-2">{signError}</p>}
        </div>
      )}
      {signing && (
        <SignaturePad title="Assinatura do cliente" onClose={() => setSigning(false)} onSave={saveSignature}
          subtitle={undefined} />
      )}

      {isRodrigues && docKind !== 'certificado' && <ReportPhotoPicker {...reportPhotos} />}

      {isRodrigues && docKind !== 'certificado' ? (
        <>
          <div className="max-w-3xl mx-auto px-3">
            <ScaledSheet width={DOC_WIDTH}><RodriguesDocument {...rodriguesOsDoc(tenant, call, so, docKind, group, { parts, original: originalCall })} photos={photos} clientSignature={signature?.image} signerSignature={tecSignature} /></ScaledSheet>
          </div>
          <div style={{ position: 'fixed', left: -10000, top: 0 }} aria-hidden>
            <div ref={docRef}><RodriguesDocument {...rodriguesOsDoc(tenant, call, so, docKind, group, { parts, original: originalCall })} photos={photos} clientSignature={signature?.image} signerSignature={tecSignature} /></div>
          </div>
        </>
      ) : (
      /* OS Sheet */
      <div
        ref={sheetRef}
        className="os-sheet bg-white mx-auto"
        style={{ maxWidth: 720, fontFamily: 'Arial, sans-serif', fontSize: 11, color: '#000', padding: 16 }}
      >
        {isRodrigues ? (
          <RodriguesCertificado tenant={tenant} call={call} so={so} parts={parts} tecnicoName={tecnicoName} clientSignature={signature?.image} tecnicoSignature={tecSignature} />
        ) : (<>
        {/* ── Header ── */}
        <div style={{ display: 'flex', border: B, marginBottom: 0 }}>
          {/* Logo / Company */}
          <div style={{ flex: 1, padding: '14px 18px', borderRight: B }}>
            {logoUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={logoUrl} alt={companyName} loading="eager"
                style={{ maxHeight: 56, maxWidth: 200, objectFit: 'contain', display: 'block', marginBottom: 4 }} />
            ) : (
              <p style={{ fontWeight: 900, fontSize: 20, color: brandColor, letterSpacing: '-0.02em', lineHeight: 1.1 }}>{companyName.toUpperCase()}</p>
            )}
            <p style={{ fontSize: 10, color: '#777', marginTop: 4 }}>{tenantTagline}</p>
          </div>
          {/* OS Number */}
          <div style={{ width: 160, padding: '14px 16px', textAlign: 'right', flexShrink: 0 }}>
            <p style={{ fontSize: 9, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.08em', color: '#777' }}>Ordem de Serviço</p>
            <p style={{ fontSize: 42, fontWeight: 900, lineHeight: 1, color: '#000', marginTop: 4 }}>{so.os_number}</p>
          </div>
        </div>

        {/* ── DADOS DO CLIENTE ── */}
        <div style={{ border: B, borderTop: 'none', background: '#f5f5f5', padding: '3px 8px', textAlign: 'center', fontWeight: 700, fontSize: 11, letterSpacing: '0.04em' }}>
          DADOS DO CLIENTE
        </div>

        {/* Nome | CNPJ/CPF */}
        <div style={{ display: 'flex', border: B, borderTop: 'none' }}>
          <div style={{ flex: 1, ...cellSt, borderRight: B }}>
            <span style={labelSt}>Nome</span>
            <span style={valueSt}>{clientName}</span>
          </div>
          <div style={{ width: 200, ...cellSt }}>
            <span style={labelSt}>CNPJ / CPF</span>
            <span style={valueSt}>{client?.cpf_cnpj || call.contact_cpf || ''}</span>
          </div>
        </div>

        {/* Endereço | Bairro | CEP */}
        <div style={{ display: 'flex', border: B, borderTop: 'none' }}>
          <div style={{ flex: 2, ...cellSt, borderRight: B }}>
            <span style={labelSt}>Endereço</span>
            <span style={valueSt}>{client?.address || call.call_address || ''}</span>
          </div>
          <div style={{ flex: 1, ...cellSt, borderRight: B }}>
            <span style={labelSt}>Bairro</span>
            <span style={valueSt}>{client?.neighborhood || call.call_neighborhood || ''}</span>
          </div>
          <div style={{ width: 90, ...cellSt }}>
            <span style={labelSt}>CEP</span>
            <span style={valueSt}>{client?.cep || ''}</span>
          </div>
        </div>

        {/* Município | Telefone | UF */}
        <div style={{ display: 'flex', border: B, borderTop: 'none' }}>
          <div style={{ flex: 1, ...cellSt, borderRight: B }}>
            <span style={labelSt}>Município</span>
            <span style={valueSt}>{call.call_city || client?.city || ''}</span>
          </div>
          <div style={{ flex: 1, ...cellSt, borderRight: B }}>
            <span style={labelSt}>Telefone</span>
            <span style={valueSt}>{call.contact_phone || client?.phone || ''}</span>
          </div>
          <div style={{ width: 60, ...cellSt }}>
            <span style={labelSt}>UF</span>
            <span style={valueSt}>{client?.state || ''}</span>
          </div>
        </div>

        {/* ── DADOS DO SERVIÇO ── */}
        <div style={{ border: B, borderTop: 'none', background: '#f5f5f5', padding: '3px 8px', textAlign: 'center', fontWeight: 700, fontSize: 11, letterSpacing: '0.04em' }}>
          DADOS DO SERVIÇO
        </div>

        {/* Categoria | Data (Rodrigues: "Defeito Apresentado", sem data duplicada — fica só no rodapé) */}
        <div style={{ display: 'flex', border: B, borderTop: 'none' }}>
          <div style={{ flex: 1, ...cellSt, borderRight: B }}>
            <span style={labelSt}>Categoria</span>
            <span style={valueSt}>{call.service_category || '—'}</span>
          </div>
          <div style={{ width: 150, ...cellSt }}>
            <span style={labelSt}>Data</span>
            <span style={valueSt}>{osDate}</span>
          </div>
        </div>

        {/* Endereço do Serviço */}
        <div style={{ border: B, borderTop: 'none', ...cellSt }}>
          <span style={labelSt}>Endereço do Serviço</span>
          <span style={valueSt}>{call.call_address ? `${call.call_address}${call.call_city ? ` - ${call.call_city}` : ''}` : (client?.address || '')}</span>
        </div>

        {/* ── SERVIÇOS / PEÇAS ── */}
        <div style={{ border: B, borderTop: 'none', background: '#f5f5f5', padding: '3px 8px', textAlign: 'center', fontWeight: 700, fontSize: 11, letterSpacing: '0.04em' }}>
          SERVIÇOS / PEÇAS
        </div>

        <table style={{ width: '100%', borderCollapse: 'collapse', borderTop: 'none' }}>
          <thead>
            <tr>
              <th style={{ border: B, borderTop: 'none', padding: '4px 8px', textAlign: 'left', width: 55, fontWeight: 700 }}>Qtd</th>
              <th style={{ border: B, borderTop: 'none', padding: '4px 8px', textAlign: 'left', fontWeight: 700 }}>Descrição</th>
              <th style={{ border: B, borderTop: 'none', padding: '4px 8px', textAlign: 'right', width: 100, fontWeight: 700 }}>Vlr Unit.</th>
              <th style={{ border: B, borderTop: 'none', padding: '4px 8px', textAlign: 'right', width: 110, fontWeight: 700 }}>Vlr Total</th>
            </tr>
          </thead>
          <tbody>
            {items.map((it: any, idx: number) => (
              <tr key={it.id ?? idx}>
                <td style={{ border: B, padding: '5px 8px', textAlign: 'left', verticalAlign: 'top' }}>
                  {it.quantity}
                  {isMillenium && it.category === 'Hidrojateamento' && ' M'}
                  {isMillenium && it.category === 'Sucção' && ' L'}
                </td>
                <td style={{ border: B, padding: '5px 8px', verticalAlign: 'top' }}>
                  {it.description}
                  {it.notes && <span style={{ display: 'block', fontSize: 9, color: '#555', marginTop: 2 }}>{it.notes}</span>}
                </td>
                <td style={{ border: B, padding: '5px 8px', textAlign: 'right', verticalAlign: 'top' }}>{BRL(it.unit_price)}</td>
                <td style={{ border: B, padding: '5px 8px', textAlign: 'right', verticalAlign: 'top' }}>{BRL(it.total ?? it.quantity * it.unit_price)}</td>
              </tr>
            ))}
            {Array.from({ length: emptyRows }).map((_, i) => (
              <tr key={`e${i}`}>
                <td style={{ border: B, padding: '5px 8px', height: 24 }}>&nbsp;</td>
                <td style={{ border: B, padding: '5px 8px' }}>&nbsp;</td>
                <td style={{ border: B, padding: '5px 8px' }}>&nbsp;</td>
                <td style={{ border: B, padding: '5px 8px' }}>&nbsp;</td>
              </tr>
            ))}
          </tbody>
        </table>

        {/* ── TOTAL row ── */}
        <div style={{ border: B, borderTop: 'none', display: 'flex', justifyContent: 'flex-end', alignItems: 'center' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 48, padding: '6px 12px' }}>
            <span style={{ fontWeight: 900, fontSize: 13, letterSpacing: '0.04em' }}>TOTAL</span>
            <span style={{ fontWeight: 900, fontSize: 14 }}>{BRL(valorTotal)}</span>
          </div>
        </div>

        {/* ── Forma de Pagamento ── */}
        <div style={{ border: B, borderTop: 'none', ...cellSt }}>
          <span style={labelSt}>Forma de Pagamento</span>
          <span style={valueSt}>{so.payment_method || ''}</span>
        </div>

        {/* ── Levantamento (garantia / planta) ── */}
        {(() => {
          const garantia = so.has_guarantee ? 'Garantia 30 dias'
            : so.has_guarantee_60 ? 'Garantia 60 dias'
            : so.has_guarantee_90 ? 'Garantia 90 dias'
            : so.has_guarantee_6m ? 'Garantia 6 meses'
            : so.has_guarantee_1y ? 'Garantia 1 ano'
            : so.has_no_guarantee ? 'Sem garantia' : ''

          const plantaBaixa = so.has_floor_plan ? 'Com planta baixa'
            : so.has_no_floor_plan ? 'Sem planta baixa'
            : so.has_no_knowledge ? 'Sem conhecimento' : ''
          const plantaHidraulica = so.has_hydraulic_plan ? 'Com planta hidráulica'
            : so.has_no_hydraulic_plan ? 'Sem planta hidráulica' : ''
          if (!garantia && !plantaBaixa && !plantaHidraulica) return null
          return (
            <>
              <div style={{ border: B, borderTop: 'none', background: '#f5f5f5', padding: '3px 8px', textAlign: 'center', fontWeight: 700, fontSize: 11, letterSpacing: '0.04em' }}>
                LEVANTAMENTO
              </div>
              <div style={{ display: 'flex', border: B, borderTop: 'none' }}>
                <div style={{ flex: 1, ...cellSt, borderRight: B }}>
                  <span style={labelSt}>Planta Baixa</span>
                  <span style={valueSt}>{plantaBaixa || '—'}</span>
                </div>
                <div style={{ flex: 1, ...cellSt, borderRight: B }}>
                  <span style={labelSt}>Planta Hidráulica</span>
                  <span style={valueSt}>{plantaHidraulica || '—'}</span>
                </div>
                <div style={{ flex: 1, ...cellSt }}>
                  <span style={labelSt}>Garantia</span>
                  <span style={valueSt}>{garantia || '—'}</span>
                </div>
              </div>
            </>
          )
        })()}

        {/* ── Signature row ── */}
        <div style={{ display: 'flex', border: B, borderTop: 'none' }}>
          {/* Data */}
          <div style={{ flex: 1, padding: '8px 12px', borderRight: B }}>
            <span style={labelSt}>Data</span>
            <div style={{ borderBottom: B, marginTop: 28, marginBottom: 4 }} />
            <span style={{ fontSize: 10, color: '#555' }}>{osDate}</span>
          </div>
          {/* Técnico */}
          <div style={{ flex: 1, padding: '8px 12px', borderRight: B }}>
            <span style={labelSt}>Técnico Responsável</span>
            <div style={{ borderBottom: B, marginTop: 28, marginBottom: 4 }} />
            <span style={{ fontSize: 10, color: '#555' }}>{so.driver || ''}</span>
          </div>
          {/* Assinatura cliente */}
          <div style={{ flex: 1, padding: '8px 12px' }}>
            <span style={labelSt}>Assinatura do Cliente</span>
            <div style={{ borderBottom: B, marginTop: 28, marginBottom: 4 }} />
            <span style={{ fontSize: 10, color: '#555' }}>{clientName}</span>
          </div>
        </div>

        {/* ── Footer ── */}
        <p style={{ textAlign: 'center', fontSize: 10, color: '#777', marginTop: 10 }}>
          {companyName.toUpperCase()} · {tenantTagline}
        </p>
        </>)}
      </div>
      )}

      {/* Espaço para o botão fixo não cobrir o fim da folha */}
      <div className="print:hidden" style={{ height: 96 }} />

      {/* Botões de compartilhar fixos no rodapé */}
      {(() => { const b = sharing ?? osShare.busy; return (
      <div className="print:hidden fixed bottom-6 inset-x-0 flex justify-center gap-3 z-50"
        style={isRodrigues ? { bottom: 'calc(var(--bottom-nav-height, 0px) + var(--safe-bottom, 0px) + 12px)' } : undefined}>
        <button
          onClick={isRodrigues && isSheet ? () => osShare.send('png') : handleSharePng}
          disabled={!!b}
          className="flex items-center gap-2 text-white font-semibold px-6 py-3.5 rounded-2xl shadow-2xl transition active:scale-95 disabled:opacity-70"
          style={{ backgroundColor: '#16a34a', boxShadow: '0 8px 24px rgba(22,163,74,0.40)' }}>
          {b === 'png' ? <Loader2 className="w-5 h-5 animate-spin" /> : <FileImage className="w-5 h-5" />}
          {b === 'png' ? 'Gerando...' : 'Imagem'}
        </button>
        <button
          onClick={isRodrigues && isSheet ? () => osShare.send('pdf') : handleSharePdf}
          disabled={!!b}
          className="flex items-center gap-2 text-white font-semibold px-6 py-3.5 rounded-2xl shadow-2xl transition active:scale-95 disabled:opacity-70"
          style={{ backgroundColor: '#2563eb', boxShadow: '0 8px 24px rgba(37,99,235,0.40)' }}>
          {b === 'pdf' ? <Loader2 className="w-5 h-5 animate-spin" /> : <FileText className="w-5 h-5" />}
          {b === 'pdf' ? 'Gerando...' : 'PDF'}
        </button>
      </div>
      ) })()}

      <style>{`
        @media print {
          @page { margin: 7mm; size: A4; }
          html, body { background: white !important; height: auto !important; overflow: visible !important; }
          .print\\:hidden { display: none !important; }
          aside, nav, header { display: none !important; }
          main { padding: 0 !important; margin: 0 !important; }
          .os-sheet { max-width: 100% !important; padding: 4px !important; }
        }
      `}</style>
    </>
  )
}

function OSCell({ label, value, colSpan, style }: { label: string; value: string; colSpan?: number; style?: React.CSSProperties }) {
  return (
    <td colSpan={colSpan} style={{ border: '1px solid black', padding: '2px 5px', verticalAlign: 'top', ...style }}>
      <p style={{ fontSize: 8, fontWeight: 700, textTransform: 'uppercase', color: '#6b7280', lineHeight: 1, marginBottom: 2 }}>{label}</p>
      <p style={{ fontSize: 11, minHeight: 14 }}>{value || ' '}</p>
    </td>
  )
}

function TotalRow({ label, value }: { label: string; value: string }) {
  return (
    <div style={{ display: 'flex', justifyContent: 'space-between', padding: '4px 8px', borderBottom: '1px solid black', fontSize: 10 }}>
      <span>{label}</span>
      <span style={{ fontWeight: 600 }}>{value}</span>
    </div>
  )
}

function SigCell({ label, bottom, flex }: { label: string; bottom: string; flex: number }) {
  return (
    <div style={{ flex, borderLeft: flex > 1 ? 'none' : '1px solid black', borderRight: '1px solid black', padding: '5px 8px' }}>
      <p style={{ fontSize: 9, fontWeight: 700, textTransform: 'uppercase' }}>{label}</p>
      <div style={{ borderBottom: '1px solid black', marginTop: 24, paddingBottom: 2 }}>
        {bottom && <span style={{ fontSize: 9, color: '#555' }}>{bottom}</span>}
      </div>
    </div>
  )
}

export default function ImprimirOSPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params)
  return <ImprimirContent id={id} />
}
