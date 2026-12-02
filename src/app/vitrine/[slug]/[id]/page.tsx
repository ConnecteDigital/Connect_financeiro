import type { Metadata } from 'next'
import { VitrineItemPage } from '@/components/Vitrine'
import { getVitrine, vitrineMediaUrl } from '@/lib/db/vitrine'

type Props = { params: Promise<{ slug: string; id: string }> }

// Prévia do link no WhatsApp: nome, preço e a primeira foto do produto
export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug, id } = await params
  try {
    const d = await getVitrine(slug, id)
    const item = d?.items[0]
    if (!d || !item) return { title: 'Produto' }
    const price = item.sale_value > 0 ? ` — R$ ${item.sale_value.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}` : ''
    const photo = item.media.find(m => !m.video)
    return {
      title: `${item.name}${price}`,
      description: item.notes ?? d.name,
      openGraph: { title: `${item.name}${price}`, description: item.notes ?? d.name, images: photo ? [vitrineMediaUrl(photo.path)] : [] },
    }
  } catch { return { title: 'Produto' } }
}

export default async function VitrineItemRoute({ params }: Props) {
  const { slug, id } = await params
  return <VitrineItemPage slug={slug} id={id} />
}
