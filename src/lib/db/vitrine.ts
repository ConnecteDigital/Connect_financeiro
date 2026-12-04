import { createClient as createSupabase } from '@supabase/supabase-js'

// Vitrine pública da conta Loja (sem login): equipamentos disponíveis, com
// fotos e preço de venda. Os dados vêm da função vitrine() do banco
// (migration_v50), que só devolve o que pode aparecer pro cliente — nada de
// custo, só item com quantidade > 0 e só se a empresa ligou a vitrine.
export interface VitrineMedia { path: string; video: boolean; internal?: boolean }
export interface VitrineItem {
  id: string
  kind: 'maquina' | 'peca'
  name: string
  equipment_type: string | null
  brand: string | null
  model: string | null
  notes: string | null
  sale_value: number
  quantity: number
  media: VitrineMedia[]
}
export interface VitrineData {
  name: string
  slug: string
  logo_url: string | null
  phone: string | null
  document_header: Record<string, any> | null
  items: VitrineItem[]
}

function anonClient() {
  return createSupabase(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false },
  })
}

export async function getVitrine(slug: string, itemId?: string | null): Promise<VitrineData | null> {
  const { data, error } = await anonClient().rpc('vitrine', { p_slug: slug, p_item: itemId ?? null })
  if (error) throw error
  if (!data) return null
  const d = data as any
  return {
    ...d,
    items: (Array.isArray(d.items) ? d.items : []).map((i: any) => ({
      ...i,
      sale_value: Number(i.sale_value || 0),
      quantity: Number(i.quantity || 0),
      // Foto interna (só a empresa) nunca vai pro cliente
      media: (Array.isArray(i.media) ? i.media : []).filter((m: any) => !m?.internal),
    })),
  }
}

export const vitrineMediaUrl = (path: string) =>
  `${process.env.NEXT_PUBLIC_SUPABASE_URL}/storage/v1/object/public/chamados-anexos/${path.split('/').map(encodeURIComponent).join('/')}`
