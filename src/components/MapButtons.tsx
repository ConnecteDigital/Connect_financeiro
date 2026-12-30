'use client'

import { useEffect, useState } from 'react'
import { Navigation, MapPin, CheckCircle2, AlertTriangle } from 'lucide-react'
import { mapsUrl, googleMapsUrl, wazePointUrl, googlePointUrl } from '@/lib/maps'
import { navigationAddress, geoAddress, type AddressParts } from '@/lib/address'
import { addressKey, autoHousePoint, type GeoPoint, type GeoSource } from '@/lib/geo'
import { createClient } from '@/lib/supabase/client'
import LocationPicker from '@/components/LocationPicker'

// Botões de rota do endereço do chamado: Waze (principal) e Google Maps.
// Com o local conferido no mapa (point), os dois abrem direto nas
// coordenadas — sem o Waze procurar o texto e cair numa rua de mesmo nome.
// callId: mostra "Corrigir local no mapa" (técnico no cliente ou gestor).
export default function MapButtons({ parts, point = null, callId }: { parts: AddressParts; point?: (GeoPoint & { source?: GeoSource | null }) | null; callId?: string }) {
  const [pt, setPt] = useState<GeoPoint | null>(point)
  const [source, setSource] = useState<GeoSource | null>(point?.source ?? null)
  const [open, setOpen] = useState(false)
  const [error, setError] = useState('')
  // Chamado sem local conferido: o Google acha o ponto da casa (número exato) na hora
  const [autoPt, setAutoPt] = useState<GeoPoint | null>(null)
  const addrKey = addressKey(parts)
  useEffect(() => {
    if (pt) return
    let alive = true
    autoHousePoint(parts).then(p => { if (alive) setAutoPt(p) })
    return () => { alive = false }
  }, [pt, addrKey]) // eslint-disable-line react-hooks/exhaustive-deps
  const target = pt ?? autoPt

  async function save(p: GeoPoint) {
    setOpen(false); setError('')
    if (!callId) return
    const { error: e } = await createClient().rpc('set_call_location', { p_call_id: callId, p_lat: p.lat, p_lng: p.lng })
    if (e) { console.error(e); setError(/set_call_location/.test(e.message ?? '') ? 'Falta atualizar o sistema (migration_v66).' : 'Não foi possível salvar o local.'); return }
    setPt(p); setSource('manual')
  }

  return (
    <>
      <div className="mt-3 grid grid-cols-[1fr_auto] gap-2">
        <a href={target ? wazePointUrl(target.lat, target.lng) : mapsUrl(navigationAddress(parts))} target="_blank" rel="noopener noreferrer"
          className="flex items-center justify-center gap-2 text-sm font-bold px-4 py-3 rounded-xl bg-blue-600 text-white hover:bg-blue-700 active:scale-[0.98] transition shadow-sm">
          <Navigation className="w-4 h-4" /> Abrir no Waze
        </a>
        <a href={target ? googlePointUrl(target.lat, target.lng) : googleMapsUrl(geoAddress(parts))} target="_blank" rel="noopener noreferrer"
          className="flex items-center justify-center gap-1.5 text-sm font-bold px-3 py-3 rounded-xl bg-white border border-slate-200 text-slate-700 active:scale-[0.98] transition">
          <MapPin className="w-4 h-4 text-red-500" /> Google Maps
        </a>
      </div>
      <div className="mt-1.5 flex items-center justify-between gap-2 text-xs">
        {pt
          ? <span className="flex items-center gap-1 text-emerald-700 font-medium"><CheckCircle2 className="w-3.5 h-3.5" /> {source === 'google' ? 'Número achado pelo Google' : source === 'manual' ? 'Local conferido no mapa' : 'Local exato no mapa'}</span>
          : autoPt ? <span className="flex items-center gap-1 text-emerald-700 font-medium"><CheckCircle2 className="w-3.5 h-3.5" /> Número achado pelo Google</span>
          : <span className="flex items-center gap-1 text-amber-700 font-medium"><AlertTriangle className="w-3.5 h-3.5" /> Local não conferido no mapa</span>}
        {callId && (
          <button type="button" onClick={() => setOpen(true)} className="font-semibold underline text-slate-600">
            {pt ? 'Corrigir local' : 'Marcar no mapa'}
          </button>
        )}
      </div>
      {error && <p className="text-xs text-red-600 mt-1">{error}</p>}
      {open && <LocationPicker parts={parts} initial={pt ?? autoPt} onConfirm={save} onClose={() => setOpen(false)} />}
    </>
  )
}

// No agendamento / edição: marcar e confirmar o local antes de salvar.
// value.key = endereço na hora em que confirmou; se o endereço mudar, pede de novo.
export interface ConfirmedPoint extends GeoPoint { key: string }

export function LocationConfirm({ parts, value, onChange }: { parts: AddressParts; value: ConfirmedPoint | null; onChange: (v: ConfirmedPoint | null) => void }) {
  const [open, setOpen] = useState(false)
  const key = addressKey(parts)
  const ok = !!value && value.key === key
  const stale = !!value && value.key !== key
  const hasAddress = !!(String(parts.address ?? '').trim() || String(parts.neighborhood ?? '').trim())
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} disabled={!hasAddress}
        className={`mt-2 w-full flex items-center justify-center gap-2 text-sm font-bold px-4 py-3 rounded-xl border-2 active:scale-[0.98] transition disabled:opacity-50 ${ok ? 'bg-emerald-50 border-emerald-500 text-emerald-700' : 'bg-white border-blue-600 text-blue-700'}`}>
        {ok ? <><CheckCircle2 className="w-4 h-4" /> Local confirmado no mapa · alterar</> : <><MapPin className="w-4 h-4" /> Marcar local no mapa</>}
      </button>
      <p className={`text-xs mt-1 ${ok ? 'text-emerald-700' : 'text-amber-700'}`}>
        {ok ? 'O técnico vai abrir o Waze direto nesse ponto.'
          : stale ? 'O endereço mudou: confira o local no mapa de novo.'
          : 'Confira o pino no mapa: assim o Waze não leva pra uma rua de mesmo nome.'}
      </p>
      {open && <LocationPicker parts={parts} initial={ok ? value : null}
        onConfirm={p => { onChange({ ...p, key }); setOpen(false) }} onClose={() => setOpen(false)} />}
    </>
  )
}
