'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { Check, ImageIcon, Loader2 } from 'lucide-react'
import { listServicePhotos, photoDataUrl, type ServicePhoto } from '@/lib/service-photos'

export const MAX_DOC_PHOTOS = 6
const keyOf = (callId: string) => `fotos-documento:${callId}`

// Fotos do serviço que entram no documento (OS, laudo, relatório): só as que
// o técnico/gestor marcar. Nenhuma vem marcada. A escolha fica guardada no
// aparelho pra quando abrir o documento de novo.
export function useReportPhotos(callId: string, sinceIso: string | null | undefined, enabled: boolean) {
  const [all, setAll] = useState<ServicePhoto[] | null>(null)
  const [selected, setSelected] = useState<string[]>([])
  const [data, setData] = useState<Record<string, string>>({})
  const loadingRef = useRef(new Set<string>())

  useEffect(() => {
    if (!enabled || !callId || sinceIso === undefined) return
    let alive = true
    listServicePhotos(callId, sinceIso).then(list => {
      if (!alive) return
      setAll(list)
      let saved: string[] = []
      try { saved = JSON.parse(localStorage.getItem(keyOf(callId)) ?? '[]') } catch { saved = [] }
      setSelected(saved.filter(n => list.some(p => p.name === n)).slice(0, MAX_DOC_PHOTOS))
    }).catch(() => { if (alive) setAll([]) })
    return () => { alive = false }
  }, [callId, sinceIso, enabled])

  // Baixa só as marcadas
  useEffect(() => {
    for (const n of selected) {
      if (data[n] || loadingRef.current.has(n)) continue
      const p = all?.find(x => x.name === n)
      if (!p) continue
      loadingRef.current.add(n)
      photoDataUrl(p.url).then(d => setData(prev => ({ ...prev, [n]: d }))).finally(() => loadingRef.current.delete(n))
    }
  }, [selected, all, data])

  function toggle(name: string) {
    setSelected(prev => {
      const next = prev.includes(name) ? prev.filter(n => n !== name)
        : prev.length >= MAX_DOC_PHOTOS ? prev : [...prev, name]
      try { localStorage.setItem(keyOf(callId), JSON.stringify(next)) } catch { /* ok */ }
      return next
    })
  }

  const photos = useMemo(() => selected.map(n => data[n]).filter(Boolean) as string[], [selected, data])
  const pending = selected.some(n => !data[n])
  return { all, selected, toggle, photos, pending }
}

export default function ReportPhotoPicker({ all, selected, toggle, pending }: {
  all: ServicePhoto[] | null
  selected: string[]
  toggle: (name: string) => void
  pending: boolean
}) {
  if (all === null) return null
  return (
    <div className="print:hidden max-w-3xl mx-auto px-3 pb-3">
      <div className="bg-white rounded-xl border border-slate-200 p-3 space-y-2">
        <div className="flex items-center justify-between gap-2">
          <p className="text-sm font-semibold text-slate-800 flex items-center gap-1.5"><ImageIcon className="w-4 h-4" /> Fotos no documento</p>
          <p className="text-xs text-slate-500 flex items-center gap-1">
            {pending && <Loader2 className="w-3 h-3 animate-spin" />}
            {selected.length} de {Math.min(all.length, MAX_DOC_PHOTOS)} marcada{selected.length !== 1 ? 's' : ''}
          </p>
        </div>
        {all.length === 0 ? (
          <p className="text-xs text-slate-400">Nenhuma foto tirada neste serviço.</p>
        ) : (
          <>
            <p className="text-xs text-slate-500">Toque nas fotos que vão sair no documento{all.length > MAX_DOC_PHOTOS ? ` (até ${MAX_DOC_PHOTOS})` : ''}. As outras não aparecem.</p>
            <div className="flex gap-2 overflow-x-auto pb-1" style={{ scrollbarWidth: 'none' }}>
              {all.map(p => {
                const on = selected.includes(p.name)
                return (
                  <button key={p.name} type="button" onClick={() => toggle(p.name)} aria-pressed={on}
                    className={`relative w-20 h-20 flex-shrink-0 rounded-lg overflow-hidden border-2 transition ${on ? 'border-emerald-500' : 'border-transparent opacity-60'}`}>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={p.url} alt="" loading="lazy" className="w-full h-full object-cover" />
                    <span className={`absolute top-1 right-1 w-5 h-5 rounded-full flex items-center justify-center border ${on ? 'bg-emerald-500 border-emerald-500 text-white' : 'bg-white/80 border-slate-300'}`}>
                      {on && <Check className="w-3.5 h-3.5" />}
                    </span>
                  </button>
                )
              })}
            </div>
          </>
        )}
      </div>
    </div>
  )
}
