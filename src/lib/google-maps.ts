'use client'

// Google Maps (Maps JavaScript API + Geocoder), com a chave do Google Console
// na variável NEXT_PUBLIC_GOOGLE_MAPS_KEY da Vercel. Sem a chave, o app usa o
// mapa gratuito (OpenStreetMap).
import type { AddressParts } from '@/lib/address'
import type { GeoHit, GeoPrecision } from '@/lib/geo'

export const GOOGLE_MAPS_KEY = process.env.NEXT_PUBLIC_GOOGLE_MAPS_KEY ?? ''
export const hasGoogleMaps = () => !!GOOGLE_MAPS_KEY

let loading: Promise<any> | null = null

// Carrega o script do Google uma vez só
export function loadGoogleMaps(): Promise<any | null> {
  if (!GOOGLE_MAPS_KEY || typeof window === 'undefined') return Promise.resolve(null)
  const w = window as any
  if (w.google?.maps?.Geocoder) return Promise.resolve(w.google)
  if (loading) return loading
  loading = new Promise(resolve => {
    const cb = `__gmapsReady${Date.now()}`
    w[cb] = () => { resolve(w.google ?? null); delete w[cb] }
    const s = document.createElement('script')
    s.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(GOOGLE_MAPS_KEY)}&language=pt-BR&region=BR&callback=${cb}`
    s.async = true
    s.onerror = () => { loading = null; resolve(null) }
    document.head.appendChild(s)
    // Chave errada / API desligada: o Google chama esta função
    w.gm_authFailure = () => { console.error('Google Maps: chave recusada'); loading = null; resolve(null) }
  })
  return loading
}

// ROOFTOP = a casa; RANGE_INTERPOLATED = o número estimado na rua
const PRECISION: Record<string, GeoPrecision> = { ROOFTOP: 'casa', RANGE_INTERPOLATED: 'casa', GEOMETRIC_CENTER: 'rua', APPROXIMATE: 'bairro' }

const norm = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim()

export async function googleGeocode(p: AddressParts): Promise<GeoHit | null> {
  const g = await loadGoogleMaps()
  if (!g) return null
  const street = [p.address, p.number].map(v => String(v ?? '').trim()).filter(Boolean).join(', ')
  const rawCity = String(p.city ?? '').trim()
  const m = rawCity.match(/^(.*?)\s*[-/]\s*([A-Za-z]{2})$/)
  const city = (m ? m[1] : rawCity).trim()
  const uf = (String(p.state ?? '').trim() || m?.[2] || '').toUpperCase()
  const cep = String(p.cep ?? '').replace(/\D/g, '')
  const address = [street, p.neighborhood, [city, uf].filter(Boolean).join(' - '), cep.length === 8 ? `${cep.slice(0, 5)}-${cep.slice(5)}` : '', 'Brasil']
    .map(v => String(v ?? '').trim()).filter(Boolean).join(', ')
  if (!address) return null
  try {
    const { results } = await new g.maps.Geocoder().geocode({ address, componentRestrictions: { country: 'BR' }, region: 'BR' })
    // Só aceita resultado da mesma cidade (evita rua de mesmo nome em outra cidade)
    const c = norm(city)
    const ok = (results ?? []).find((r: any) => !c || (r.address_components ?? []).some((a: any) =>
      (a.types.includes('administrative_area_level_2') || a.types.includes('locality')) && norm(a.long_name) === c))
    if (!ok) return null
    const loc = ok.geometry.location
    return { lat: loc.lat(), lng: loc.lng(), precision: PRECISION[ok.geometry.location_type] ?? 'cidade', label: ok.formatted_address ?? '' }
  } catch (e) {
    console.error('Google geocode', e)
    return null
  }
}

// Em que rua o pino está (pra avisar quando não é a rua do cliente)
export async function googleReverse(lat: number, lng: number): Promise<{ street: string; label: string } | null> {
  const g = await loadGoogleMaps()
  if (!g) return null
  try {
    const { results } = await new g.maps.Geocoder().geocode({ location: { lat, lng } })
    const r = (results ?? [])[0]
    if (!r) return null
    const route = (r.address_components ?? []).find((a: any) => a.types.includes('route'))
    return { street: route?.long_name ?? '', label: r.formatted_address ?? '' }
  } catch { return null }
}

// "R. Dom Sebastião Leme" x "Rua Dom Sebastião Leme": compara sem o tipo da rua
export function sameStreet(a: string, b: string): boolean {
  const clean = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/^(rua|r\.?|avenida|av\.?|travessa|tv\.?|alameda|al\.?|praca|pca\.?|rodovia|rod\.?|estrada|est\.?|beco)\s+/, '')
    .replace(/[^a-z0-9]+/g, ' ').trim()
  const x = clean(a), y = clean(b)
  return !!x && !!y && (x === y || x.includes(y) || y.includes(x))
}
