import type { AddressParts } from '@/lib/address'

// Local exato do chamado no mapa (migration_v66)
export interface GeoPoint { lat: number; lng: number }
// De onde veio o ponto (migration_v67): pessoa conferiu ou o app achou pelo Google
export type GeoSource = 'manual' | 'google'
export type GeoPrecision = 'casa' | 'rua' | 'bairro' | 'cidade'
export interface GeoHit extends GeoPoint { precision: GeoPrecision; label: string }

// Centro padrão do mapa quando não acha nada (Belo Horizonte)
export const DEFAULT_CENTER: GeoPoint = { lat: -19.9191, lng: -43.9386 }

// Chave do endereço: se mudar depois de confirmar o pino, o pino precisa ser conferido de novo
export const addressKey = (p: AddressParts) =>
  [p.address, p.number, p.neighborhood, p.city].map(v => String(v ?? '').trim().toLowerCase()).join('|')

// Google primeiro (quando a chave está configurada), senão o mapa gratuito
export async function geocodeAddress(p: AddressParts): Promise<GeoHit | null> {
  const { hasGoogleMaps, googleGeocode } = await import('@/lib/google-maps')
  if (hasGoogleMaps()) {
    const hit = await googleGeocode(p)
    if (hit) return hit
  }
  return osmGeocode(p)
}

// Sem conferir o pino: só usa o ponto quando o Google achou a casa (número exato)
export async function autoHousePoint(p: AddressParts): Promise<GeoPoint | null> {
  const { hasGoogleMaps, googleGeocode } = await import('@/lib/google-maps')
  // Sem cidade não dá pra saber se é a rua certa: não salva sozinho
  if (!hasGoogleMaps() || !String(p.city ?? '').trim()) return null
  const hit = await googleGeocode(p)
  return hit && hit.precision === 'casa' ? { lat: hit.lat, lng: hit.lng } : null
}

async function osmGeocode(p: AddressParts): Promise<GeoHit | null> {
  const qs = new URLSearchParams({
    street: String(p.address ?? ''), number: String(p.number ?? ''), neighborhood: String(p.neighborhood ?? ''),
    city: String(p.city ?? ''), state: String(p.state ?? ''),
  })
  try {
    const res = await fetch(`/api/geocode?${qs}`)
    if (!res.ok) return null
    const d = await res.json()
    return Number.isFinite(d.lat) && Number.isFinite(d.lng) ? d as GeoHit : null
  } catch { return null }
}

// Coordenadas salvas no chamado (só valem se alguém conferiu o pino)
export function callPoint(call: any): (GeoPoint & { source: GeoSource | null }) | null {
  const lat = Number(call?.call_lat), lng = Number(call?.call_lng)
  if (!call?.call_geo_confirmed || !Number.isFinite(lat) || !Number.isFinite(lng) || (lat === 0 && lng === 0)) return null
  return { lat, lng, source: call?.call_geo_source === 'manual' || call?.call_geo_source === 'google' ? call.call_geo_source : null }
}
