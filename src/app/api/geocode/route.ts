import { createServerClient } from '@supabase/ssr'
import { cookies } from 'next/headers'
import { NextResponse, type NextRequest } from 'next/server'

// Acha o ponto no mapa (lat/lng) de um endereço, pra o Waze abrir direto nas
// coordenadas em vez de procurar o texto (que às vezes leva pra outra rua).
// Usa o OpenStreetMap (Nominatim, gratuito). O gestor confere e arrasta o
// pino no mapa antes de salvar, então um resultado aproximado já ajuda.

export const dynamic = 'force-dynamic'

const NOMINATIM = 'https://nominatim.openstreetmap.org/search'
const UA = 'ConnectFinanceiro/1.0 (agenda de atendimentos)'

type Precision = 'casa' | 'rua' | 'bairro' | 'cidade'
interface Hit { lat: number; lng: number; precision: Precision; label: string }

const norm = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim()

function precisionOf(r: any): Precision {
  const t = String(r.addresstype ?? r.type ?? '')
  if (['house', 'building', 'residential_building', 'apartments', 'detached', 'place'].includes(t) || r.address?.house_number) return 'casa'
  if (['road', 'street', 'residential', 'pedestrian', 'service', 'living_street', 'tertiary', 'secondary', 'primary', 'unclassified'].includes(t)) return 'rua'
  if (['suburb', 'neighbourhood', 'quarter', 'city_district', 'borough'].includes(t)) return 'bairro'
  return 'cidade'
}

async function search(params: Record<string, string>, city: string): Promise<Hit | null> {
  const qs = new URLSearchParams({ format: 'jsonv2', addressdetails: '1', countrycodes: 'br', limit: '5', 'accept-language': 'pt-BR', ...params })
  const res = await fetch(`${NOMINATIM}?${qs}`, { headers: { 'User-Agent': UA }, cache: 'no-store', signal: AbortSignal.timeout(8000) })
  if (!res.ok) return null
  const list: any[] = await res.json()
  // Só aceita resultado da mesma cidade (evita rua de mesmo nome em outra cidade)
  const c = norm(city)
  const ok = list.find(r => {
    if (!c) return true
    const a = r.address ?? {}
    return [a.city, a.town, a.municipality, a.village, a.city_district].some(v => v && norm(String(v)) === c)
  })
  if (!ok) return null
  return { lat: Number(ok.lat), lng: Number(ok.lon), precision: precisionOf(ok), label: String(ok.display_name ?? '') }
}

export async function GET(req: NextRequest) {
  // Só pra quem está logado no sistema
  const cookieStore = await cookies()
  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    { cookies: { getAll: () => cookieStore.getAll(), setAll: () => {} } },
  )
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Não autorizado' }, { status: 401 })

  const p = req.nextUrl.searchParams
  const street = (p.get('street') ?? '').trim()
  const number = (p.get('number') ?? '').trim()
  const neighborhood = (p.get('neighborhood') ?? '').trim()
  // "Belo Horizonte - MG" → cidade e UF
  const rawCity = (p.get('city') ?? '').trim()
  const m = rawCity.match(/^(.*?)\s*[-/]\s*([A-Za-z]{2})$/)
  const city = (m ? m[1] : rawCity).trim()
  const state = ((p.get('state') ?? '').trim() || m?.[2] || '').toUpperCase()
  if (!street && !neighborhood && !city) return NextResponse.json({ error: 'Endereço vazio' }, { status: 400 })

  const base: Record<string, string> = { country: 'Brasil', ...(city ? { city } : {}), ...(state ? { state } : {}) }
  const tries: Record<string, string>[] = [
    ...(street && number ? [{ ...base, street: `${number} ${street}` }] : []),
    ...(street ? [{ ...base, street }] : []),
    ...(neighborhood ? [{ q: [neighborhood, city, state, 'Brasil'].filter(Boolean).join(', ') }] : []),
    ...(city ? [{ q: [city, state, 'Brasil'].filter(Boolean).join(', ') }] : []),
  ]
  try {
    for (const t of tries) {
      const hit = await search(t, city)
      if (hit) return NextResponse.json(hit, { headers: { 'Cache-Control': 'private, max-age=86400' } })
    }
    return NextResponse.json({ error: 'Endereço não encontrado no mapa' }, { status: 404 })
  } catch (e) {
    console.error('geocode', e)
    return NextResponse.json({ error: 'Mapa indisponível agora' }, { status: 502 })
  }
}
