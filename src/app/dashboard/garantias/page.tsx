'use client'

import { useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { ChevronLeft, ChevronRight, ShieldCheck, Loader2, ImageOff, X } from 'lucide-react'
import { createClient } from '@/lib/supabase/client'
import { useTenant } from '@/lib/tenant-context'
import { periodOf } from '@/lib/period'
import Portal from '@/components/Portal'

const one = (v: any) => Array.isArray(v) ? v[0] : v
const isImage = (n: string) => /\.(jpe?g|png|gif|webp|heic)$/i.test(n)

interface Entry {
  soId: string
  callId: string
  os: string | null
  client: string
  tecnico: string | null
  termos: string[]   // fotos marcadas como termo de garantia
  fotos: string[]    // outras fotos tiradas no serviço
}

// Galeria dos termos de garantia (Eletromark): pra cada serviço concluído no
// dia, as fotos do termo que o técnico tirou ao finalizar. Serviços antigos,
// de antes do campo do termo, mostram as fotos do serviço.
export default function GarantiasPage() {
  const { tenant, isTecnico, loading: tenantLoading } = useTenant()
  const [offset, setOffset] = useState(0)
  const period = useMemo(() => periodOf('dia', offset), [offset])
  const [entries, setEntries] = useState<Entry[] | null>(null)
  const [zoom, setZoom] = useState<string | null>(null)

  useEffect(() => {
    if (tenantLoading || isTecnico) return
    let alive = true
    setEntries(null)
    const sb = createClient()
    const storage = sb.storage.from('chamados-anexos')
    ;(async () => {
      const { data: orders } = await sb.from('service_orders')
        .select('id, os_number, call_id, created_at, auxiliary:auxiliaries(name), call:calls(id, contact_name, technician_id, client:clients(name))')
        .eq('date', period.start).not('call_id', 'is', null)
        .order('created_at', { ascending: true })
      const list = orders ?? []
      const callIds = list.map((o: any) => o.call_id)
      const [{ data: visits }, { data: auxs }] = await Promise.all([
        callIds.length ? sb.from('service_visits').select('call_id, started_at').in('call_id', callIds) : Promise.resolve({ data: [] as any[] }),
        sb.from('auxiliaries').select('id, name'),
      ])
      const auxName = (id: string | null | undefined) => (auxs ?? []).find((a: any) => a.id === id)?.name ?? null
      const out = await Promise.all(list.map(async (o: any): Promise<Entry> => {
        const call = one(o.call)
        const starts = (visits ?? []).filter((v: any) => v.call_id === o.call_id).map((v: any) => new Date(v.started_at).getTime())
        // Foto "do serviço": depois do início do atendimento (ou um pouco antes da OS)
        const since = starts.length ? Math.min(...starts) : new Date(o.created_at).getTime() - 10 * 60_000
        const { data: files } = await storage.list(o.call_id, { sortBy: { column: 'created_at', order: 'asc' } })
        const names = (files ?? []).map(f => f.name).filter(isImage)
        const url = (n: string) => storage.getPublicUrl(`${o.call_id}/${n}`).data.publicUrl
        const termos = names.filter(n => n.includes('_termo_')).map(url)
        const fotos = names.filter(n => !n.includes('_termo_')).filter(n => {
          const m = n.match(/^(\d{12,14})_/)
          return !!m && Number(m[1]) >= since
        }).map(url)
        return {
          soId: o.id, callId: o.call_id, os: o.os_number,
          client: one(call?.client)?.name ?? call?.contact_name ?? 'Cliente',
          tecnico: one(o.auxiliary)?.name ?? auxName(call?.technician_id),
          termos, fotos,
        }
      }))
      if (alive) setEntries(out)
    })().catch(e => { console.error(e); if (alive) setEntries([]) })
    return () => { alive = false }
  }, [period.start, tenantLoading, isTecnico])

  if (!tenantLoading && (isTecnico || tenant?.call_form_config?.rodrigues_custom !== true)) {
    return <p className="text-center text-zinc-500 py-16 text-sm">Esta função não está disponível para esta conta.</p>
  }

  const withTerm = (entries ?? []).filter(e => e.termos.length > 0).length

  return (
    <div className="max-w-3xl mx-auto space-y-4">
      <div>
        <h1 className="text-2xl font-bold text-zinc-900 flex items-center gap-2"><ShieldCheck className="w-6 h-6" style={{ color: 'var(--primary)' }} /> Termos de garantia</h1>
        <p className="text-sm text-zinc-500">Fotos que os técnicos tiraram ao concluir cada serviço</p>
      </div>

      <div className="flex items-center justify-between bg-white rounded-2xl border border-zinc-100 px-3 py-2 shadow-sm">
        <button type="button" aria-label="Dia anterior" onClick={() => setOffset(o => o - 1)} className="p-1.5 rounded-lg text-zinc-500"><ChevronLeft className="w-5 h-5" /></button>
        <p className="text-sm font-semibold text-zinc-800 capitalize">{period.label}</p>
        <button type="button" aria-label="Próximo dia" onClick={() => setOffset(o => Math.min(0, o + 1))} disabled={offset === 0} className="p-1.5 rounded-lg text-zinc-500 disabled:opacity-30"><ChevronRight className="w-5 h-5" /></button>
      </div>

      {entries === null ? (
        <div className="flex justify-center py-16"><Loader2 className="w-7 h-7 animate-spin text-zinc-400" /></div>
      ) : entries.length === 0 ? (
        <p className="text-center text-sm text-zinc-400 py-14 bg-white rounded-2xl border border-zinc-100">Nenhum serviço concluído neste dia</p>
      ) : (
        <>
          <p className="text-xs text-zinc-500 px-1">{entries.length} serviço{entries.length !== 1 ? 's' : ''} · {withTerm} com foto do termo</p>
          {entries.map(e => (
            <div key={e.soId} className="bg-white rounded-2xl border border-zinc-100 shadow-sm p-4 space-y-2">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="font-semibold text-zinc-900 truncate">{e.client}</p>
                  <p className="text-xs text-zinc-500">{[e.os, e.tecnico].filter(Boolean).join(' · ')}</p>
                </div>
                <Link href={`/dashboard/chamados/${e.callId}`} className="text-xs font-semibold flex-shrink-0" style={{ color: 'var(--primary)' }}>Ver chamado</Link>
              </div>
              {e.termos.length > 0 ? (
                <div>
                  <p className="text-[11px] font-semibold text-emerald-700 uppercase tracking-wide mb-1">Termo de garantia</p>
                  <div className="flex gap-2 flex-wrap">
                    {e.termos.map(u => (
                      <button key={u} type="button" onClick={() => setZoom(u)} className="w-24 h-24 rounded-xl overflow-hidden border-2 border-emerald-300 bg-zinc-100">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={u} alt="Termo de garantia" loading="lazy" className="w-full h-full object-cover" />
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                <p className="text-xs text-amber-700 bg-amber-50 border border-amber-100 rounded-lg px-2.5 py-1.5 flex items-center gap-1.5"><ImageOff className="w-3.5 h-3.5" /> Sem foto do termo</p>
              )}
              {e.fotos.length > 0 && (
                <div>
                  <p className="text-[11px] font-semibold text-zinc-500 uppercase tracking-wide mb-1">Fotos do serviço</p>
                  <div className="flex gap-2 flex-wrap">
                    {e.fotos.map(u => (
                      <button key={u} type="button" onClick={() => setZoom(u)} className="w-16 h-16 rounded-lg overflow-hidden border border-zinc-200 bg-zinc-100">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={u} alt="Foto do serviço" loading="lazy" className="w-full h-full object-cover" />
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          ))}
        </>
      )}

      {zoom && (
        <Portal>
          <div className="fixed inset-0 z-[90] bg-black/90 flex items-center justify-center p-3" onClick={() => setZoom(null)}>
            <button type="button" aria-label="Fechar" className="absolute right-3 text-white p-2" style={{ top: 'calc(env(safe-area-inset-top, 0px) + 8px)' }}><X className="w-6 h-6" /></button>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={zoom} alt="" className="max-w-full max-h-full object-contain" />
          </div>
        </Portal>
      )}
    </div>
  )
}
