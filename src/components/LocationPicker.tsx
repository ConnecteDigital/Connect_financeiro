'use client'

import 'leaflet/dist/leaflet.css'
import { useEffect, useRef, useState } from 'react'
import { MapPin, Check, X, Loader2, Crosshair, ExternalLink } from 'lucide-react'
import Portal from '@/components/Portal'
import { geocodeAddress, DEFAULT_CENTER, type GeoPoint, type GeoPrecision } from '@/lib/geo'
import { geoAddress, navigationAddress, type AddressParts } from '@/lib/address'
import { googleMapsUrl } from '@/lib/maps'
import { hasGoogleMaps, loadGoogleMaps, googleReverse, sameStreet, cepMatches, neighborhoodMatches } from '@/lib/google-maps'

const ZOOM: Record<GeoPrecision, number> = { casa: 18, rua: 17, bairro: 15, cidade: 13 }
const HINT: Record<GeoPrecision | 'nada', string> = {
  casa: 'Achei o número no mapa. Confira se o pino está na casa certa.',
  rua: 'Achei a rua, mas não o número: arraste o pino (ou toque no mapa) até a casa do cliente.',
  bairro: 'Não achei a rua no mapa: aproxime e toque no local certo.',
  cidade: 'Não achei o endereço no mapa: aproxime e toque no local certo.',
  nada: 'Não achei o endereço no mapa: aproxime e toque no local certo.',
}

// Marcar / conferir o local exato do cliente no mapa. O Waze abre direto
// nesse ponto (coordenadas), em vez de procurar o texto do endereço.
export default function LocationPicker({ parts, initial, onConfirm, onClose }: {
  parts: AddressParts
  initial?: GeoPoint | null
  onConfirm: (p: GeoPoint) => void
  onClose: () => void
}) {
  const [el, setEl] = useState<HTMLDivElement | null>(null)
  const mapRef = useRef<any>(null)
  const markerRef = useRef<any>(null)
  const [point, setPoint] = useState<GeoPoint | null>(initial ?? null)
  const [hint, setHint] = useState(initial ? 'Local já marcado. Se estiver errado, arraste o pino.' : 'Procurando o endereço no mapa...')
  const [loading, setLoading] = useState(!initial)
  const [locating, setLocating] = useState(false)
  // Com o Google: em que rua o pino está (confere com a rua do cliente)
  const [pinAt, setPinAt] = useState<{ street: string; label: string; neighborhood?: string; cep?: string } | null>(null)
  useEffect(() => {
    if (!point || !hasGoogleMaps()) return
    let alive = true
    const t = setTimeout(() => googleReverse(point.lat, point.lng).then(r => { if (alive) setPinAt(r) }), 400)
    return () => { alive = false; clearTimeout(t) }
  }, [point])
  const street = String(parts.address ?? '').trim()
  const wrongStreet = !!pinAt?.street && !!street && !sameStreet(pinAt.street, street)
  // Mesma rua, mas em outro bairro / outro CEP (rua de mesmo nome em outro lugar)
  const wantBairro = String(parts.neighborhood ?? '').trim()
  const wrongPlace = !!pinAt && !wrongStreet && (!neighborhoodMatches(pinAt.neighborhood ?? '', wantBairro) || !cepMatches(pinAt.cep ?? '', String(parts.cep ?? '')))
  const pinWrong = wrongStreet || wrongPlace

  useEffect(() => {
    if (!el) return
    let alive = true
    let map: any
    // Pino colocado: mostra o resultado da busca (ou o já salvo)
    const afterMap = async (place: (p: GeoPoint) => void, setView: (p: GeoPoint, z: number) => void) => {
      if (initial) { place(initial); return }
      const hit = await geocodeAddress(parts)
      if (!alive) return
      setLoading(false)
      if (hit) {
        setView(hit, ZOOM[hit.precision])
        place({ lat: hit.lat, lng: hit.lng })
        setHint(HINT[hit.precision])
      } else setHint(HINT.nada)
    }
    ;(async () => {
      // Google Maps (com satélite) quando a chave está configurada
      const g = hasGoogleMaps() ? await loadGoogleMaps() : null
      if (!alive) return
      if (g) {
        const start = initial ?? DEFAULT_CENTER
        const gmap = new g.maps.Map(el, {
          center: start, zoom: initial ? 19 : 13, gestureHandling: 'greedy', clickableIcons: false,
          streetViewControl: false, fullscreenControl: false, mapTypeControl: true,
          mapTypeControlOptions: { mapTypeIds: ['roadmap', 'hybrid'] },
        })
        let marker: any = null
        const place = (p: GeoPoint) => {
          setPoint(p)
          if (marker) marker.setPosition(p)
          else {
            marker = new g.maps.Marker({ position: p, map: gmap, draggable: true })
            marker.addListener('dragend', () => { const ll = marker.getPosition(); setPoint({ lat: ll.lat(), lng: ll.lng() }) })
          }
        }
        mapRef.current = { setView: (ll: [number, number], z: number) => { gmap.setCenter({ lat: ll[0], lng: ll[1] }); gmap.setZoom(z) }, _placePin: place }
        gmap.addListener('click', (e: any) => place({ lat: e.latLng.lat(), lng: e.latLng.lng() }))
        await afterMap(place, (p, z) => { gmap.setCenter({ lat: p.lat, lng: p.lng }); gmap.setZoom(z + 1) })
        return
      }
      const L = (await import('leaflet')).default
      if (!alive) return
      const start = initial ?? DEFAULT_CENTER
      map = L.map(el, { zoomControl: true, attributionControl: true }).setView([start.lat, start.lng], initial ? 18 : 13)
      mapRef.current = map
      L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
        maxZoom: 19, attribution: '© OpenStreetMap',
      }).addTo(map)
      const icon = L.divIcon({
        className: '',
        html: '<div style="transform:translate(-50%,-100%);width:36px;height:36px"><svg viewBox="0 0 24 24" width="36" height="36"><path fill="#dc2626" stroke="#fff" stroke-width="1.5" d="M12 2C8.1 2 5 5.1 5 9c0 5.2 7 13 7 13s7-7.8 7-13c0-3.9-3.1-7-7-7z"/><circle cx="12" cy="9" r="2.6" fill="#fff"/></svg></div>',
        iconSize: [0, 0],
      })
      const place = (p: GeoPoint) => {
        setPoint(p)
        if (markerRef.current) markerRef.current.setLatLng([p.lat, p.lng])
        else {
          markerRef.current = L.marker([p.lat, p.lng], { draggable: true, icon }).addTo(map)
          markerRef.current.on('dragend', () => { const ll = markerRef.current.getLatLng(); setPoint({ lat: ll.lat, lng: ll.lng }) })
        }
      }
      ;(map as any)._placePin = place
      map.on('click', (e: any) => place({ lat: e.latlng.lat, lng: e.latlng.lng }))
      await afterMap(place, (p, z) => map.setView([p.lat, p.lng], z))
    })().catch(e => { console.error(e); setLoading(false); setHint(HINT.nada) })
    return () => { alive = false; map?.remove(); mapRef.current = null; markerRef.current = null }
  }, [el]) // eslint-disable-line react-hooks/exhaustive-deps

  // No local do cliente: usar o GPS do celular
  function useMyLocation() {
    if (!navigator.geolocation) return
    setLocating(true)
    navigator.geolocation.getCurrentPosition(pos => {
      setLocating(false)
      const p = { lat: pos.coords.latitude, lng: pos.coords.longitude }
      mapRef.current?.setView([p.lat, p.lng], 18)
      mapRef.current?._placePin?.(p)
      setHint('Pino no lugar onde você está agora. Confira e confirme.')
    }, () => { setLocating(false); setHint('Não deu pra pegar sua localização. Toque no mapa no local certo.') }, { enableHighAccuracy: true, timeout: 10000 })
  }

  return (
    <Portal>
      <div className="fixed inset-0 z-[110] bg-white flex flex-col" style={{ paddingTop: 'env(safe-area-inset-top, 0px)', paddingBottom: 'env(safe-area-inset-bottom, 0px)' }}>
        <div className="flex items-center justify-between px-4 py-3 border-b border-slate-100">
          <div className="min-w-0">
            <p className="text-base font-bold text-slate-900 flex items-center gap-1.5"><MapPin className="w-4 h-4 text-red-600" /> Local do cliente</p>
            <p className="text-xs text-slate-500 truncate">{navigationAddress(parts) || 'Endereço'}</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Fechar" className="p-2 text-slate-400"><X className="w-5 h-5" /></button>
        </div>
        <div className={`px-4 py-2.5 text-xs font-medium flex items-start gap-2 ${loading ? 'bg-slate-50 text-slate-600' : 'bg-amber-50 text-amber-900'}`}>
          {loading && <Loader2 className="w-3.5 h-3.5 animate-spin flex-shrink-0 mt-0.5" />}<span>{hint}</span>
        </div>
        <div ref={setEl} className="flex-1 min-h-0 z-0" />
        {pinAt && (
          <div className={`px-4 py-2 text-xs font-medium ${pinWrong ? 'bg-red-50 text-red-700' : 'bg-emerald-50 text-emerald-800'}`}>
            {wrongStreet
              ? <>⚠ O pino está na <b>{pinAt.street}</b>, não na {street}. Arraste até a casa certa antes de confirmar.</>
              : wrongPlace
              ? <>⚠ Essa {street} fica em <b>{pinAt.neighborhood || pinAt.label}</b>{pinAt.cep ? ` (CEP ${pinAt.cep})` : ''}, não em {wantBairro || 'o bairro do cliente'}. Pode ser outra rua com o mesmo nome: confira antes de confirmar.</>
              : <>📍 Pino em: {pinAt.label}</>}
          </div>
        )}
        <div className="px-4 pt-3 pb-4 space-y-2 border-t border-slate-100">
          <div className="grid grid-cols-2 gap-2">
            <button type="button" onClick={useMyLocation} disabled={locating}
              className="flex items-center justify-center gap-1.5 py-2.5 rounded-xl text-xs font-semibold border border-slate-200 text-slate-700 disabled:opacity-60">
              {locating ? <Loader2 className="w-4 h-4 animate-spin" /> : <Crosshair className="w-4 h-4" />} Estou no cliente
            </button>
            <a href={googleMapsUrl(geoAddress(parts))} target="_blank" rel="noopener noreferrer"
              className="flex items-center justify-center gap-1.5 py-2.5 rounded-xl text-xs font-semibold border border-slate-200 text-slate-700">
              <ExternalLink className="w-4 h-4" /> Comparar no Google
            </a>
          </div>
          <button type="button" onClick={() => point && (!pinWrong || confirm(wrongStreet ? `O pino não está na ${street}. Confirmar mesmo assim?` : `O pino está em outro bairro/CEP. Confirmar mesmo assim?`)) && onConfirm(point)} disabled={!point}
            className="w-full flex items-center justify-center gap-2 py-3.5 rounded-xl text-base font-bold text-white disabled:opacity-50"
            style={{ background: 'var(--primary)' }}>
            <Check className="w-5 h-5" /> Confirmar local
          </button>
        </div>
      </div>
    </Portal>
  )
}
