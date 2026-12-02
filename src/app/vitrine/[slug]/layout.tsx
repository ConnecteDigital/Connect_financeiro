import type { Metadata } from 'next'
import { getVitrine } from '@/lib/db/vitrine'

// Prévia do link da vitrine inteira no WhatsApp
export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params
  try {
    const d = await getVitrine(slug)
    if (!d) return { title: 'Vitrine' }
    const name = d.name.replace(/\s*[–-]\s*Loja$/i, '')
    return {
      title: `${name} — produtos disponíveis`,
      description: `${d.items.length} produto${d.items.length !== 1 ? 's' : ''} disponíve${d.items.length !== 1 ? 'is' : 'l'}`,
      openGraph: { title: `${name} — produtos disponíveis`, images: d.logo_url ? [d.logo_url] : [] },
    }
  } catch { return { title: 'Vitrine' } }
}

export default function VitrineLayout({ children }: { children: React.ReactNode }) {
  return children
}
