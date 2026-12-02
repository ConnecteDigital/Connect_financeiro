import { VitrineList } from '@/components/Vitrine'

export default async function VitrinePage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params
  return <VitrineList slug={slug} />
}
