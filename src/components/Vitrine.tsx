'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { Loader2, MessageCircle, ArrowLeft, PackageX, Play } from 'lucide-react'
import { getVitrine, vitrineMediaUrl, type VitrineData, type VitrineItem } from '@/lib/db/vitrine'
import { docHeaderOf } from '@/lib/rodrigues-doc'

const fmt = (v: number) => `R$ ${Number(v || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}`
const subOf = (i: VitrineItem) => [i.equipment_type && i.equipment_type !== i.name ? i.equipment_type : null, i.brand, i.model].filter(Boolean).join(' · ')

function whatsappOf(d: VitrineData) {
  const phone = docHeaderOf({ call_form_config: { document_header: d.document_header ?? {} } }).phone || d.phone || ''
  const digits = phone.replace(/\D/g, '')
  if (digits.length < 10) return null
  return digits.startsWith('55') ? digits : `55${digits}`
}

function waLink(d: VitrineData, item?: VitrineItem) {
  const n = whatsappOf(d)
  if (!n) return null
  const url = typeof window !== 'undefined' ? window.location.href : ''
  const text = item ? `Olá! Tenho interesse: ${item.name}${item.sale_value ? ` (${fmt(item.sale_value)})` : ''}. ${url}` : 'Olá! Vi a vitrine de vocês e quero saber mais.'
  return `https://wa.me/${n}?text=${encodeURIComponent(text)}`
}

// Fotos e vídeos lado a lado (arrasta pro lado)
function Gallery({ item, big = false }: { item: VitrineItem; big?: boolean }) {
  if (item.media.length === 0) {
    return <div className={`${big ? 'aspect-[4/3]' : 'aspect-[4/3]'} bg-zinc-100 flex items-center justify-center text-zinc-300`}><PackageX className="w-10 h-10" /></div>
  }
  return (
    <div className="flex overflow-x-auto snap-x snap-mandatory" style={{ scrollbarWidth: 'none' }}>
      {item.media.map((m, i) => (
        <div key={m.path} className="relative w-full flex-shrink-0 snap-center aspect-[4/3] bg-black">
          {m.video ? (
            <video src={vitrineMediaUrl(m.path)} controls={big} muted playsInline preload="metadata" className="w-full h-full object-contain" />
          ) : (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={vitrineMediaUrl(m.path)} alt={item.name} loading={i === 0 ? 'eager' : 'lazy'} className="w-full h-full object-cover" />
          )}
          {m.video && !big && <span className="absolute inset-0 flex items-center justify-center"><span className="bg-black/50 rounded-full p-3"><Play className="w-6 h-6 text-white" /></span></span>}
          {item.media.length > 1 && (
            <span className="absolute bottom-2 right-2 text-[11px] font-semibold text-white bg-black/55 rounded-full px-2 py-0.5">{i + 1}/{item.media.length}</span>
          )}
        </div>
      ))}
    </div>
  )
}

function Header({ d }: { d: VitrineData }) {
  return (
    <header className="bg-white border-b border-zinc-100 sticky top-0 z-10" style={{ paddingTop: 'env(safe-area-inset-top, 0px)' }}>
      <div className="max-w-2xl mx-auto px-4 py-3 flex items-center gap-3">
        {d.logo_url && (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={d.logo_url} alt="" className="w-10 h-10 rounded-xl object-cover border border-zinc-100" />
        )}
        <div className="min-w-0">
          <p className="font-bold text-zinc-900 truncate">{d.name.replace(/\s*[–-]\s*Loja$/i, '')}</p>
          <p className="text-xs text-zinc-500">Produtos disponíveis</p>
        </div>
      </div>
    </header>
  )
}

function useVitrine(slug: string, itemId?: string) {
  const [d, setD] = useState<VitrineData | null | undefined>(undefined)
  useEffect(() => {
    getVitrine(slug, itemId).then(setD).catch(e => { console.error(e); setD(null) })
  }, [slug, itemId])
  return d
}

function Shell({ children }: { children: React.ReactNode }) {
  return <div className="min-h-screen bg-zinc-50 text-zinc-900">{children}</div>
}

function NotFound({ text }: { text: string }) {
  return (
    <Shell>
      <div className="min-h-screen flex flex-col items-center justify-center p-6 text-center">
        <PackageX className="w-10 h-10 text-zinc-300 mb-3" />
        <p className="text-zinc-600">{text}</p>
      </div>
    </Shell>
  )
}

const Loading = () => <Shell><div className="min-h-screen flex items-center justify-center"><Loader2 className="w-6 h-6 animate-spin text-zinc-400" /></div></Shell>

// Todos os equipamentos disponíveis
export function VitrineList({ slug }: { slug: string }) {
  const d = useVitrine(slug)
  if (d === undefined) return <Loading />
  if (d === null) return <NotFound text="Vitrine não encontrada." />
  const wa = waLink(d)
  return (
    <Shell>
      <Header d={d} />
      <main className="max-w-2xl mx-auto px-4 py-4 space-y-4" style={{ paddingBottom: 'calc(env(safe-area-inset-bottom, 0px) + 96px)' }}>
        {d.items.length === 0 ? (
          <p className="text-center text-zinc-500 py-16">Nenhum produto disponível no momento.</p>
        ) : d.items.map(i => (
          <article key={i.id} className="bg-white rounded-2xl border border-zinc-100 shadow-sm overflow-hidden">
            <Link href={`/vitrine/${slug}/${i.id}`}><Gallery item={i} /></Link>
            <div className="p-4">
              <Link href={`/vitrine/${slug}/${i.id}`}>
                <h2 className="font-bold text-zinc-900 text-lg leading-tight">{i.name}</h2>
                {subOf(i) && <p className="text-sm text-zinc-500 mt-0.5">{subOf(i)}</p>}
              </Link>
              {i.sale_value > 0 && <p className="text-2xl font-extrabold text-emerald-600 mt-2">{fmt(i.sale_value)}</p>}
              {i.notes && <p className="text-sm text-zinc-600 mt-1 line-clamp-2">{i.notes}</p>}
              <Link href={`/vitrine/${slug}/${i.id}`} className="mt-3 block text-center py-2.5 rounded-xl text-sm font-semibold bg-zinc-100 text-zinc-800">Ver fotos e detalhes</Link>
            </div>
          </article>
        ))}
      </main>
      {wa && (
        <a href={wa} target="_blank" rel="noopener noreferrer"
          className="fixed left-4 right-4 max-w-2xl mx-auto flex items-center justify-center gap-2 py-3.5 rounded-2xl text-white font-bold shadow-lg bg-[#25D366]"
          style={{ bottom: 'calc(env(safe-area-inset-bottom, 0px) + 16px)' }}>
          <MessageCircle className="w-5 h-5" /> Falar no WhatsApp
        </a>
      )}
    </Shell>
  )
}

// Um produto só (link individual)
export function VitrineItemPage({ slug, id }: { slug: string; id: string }) {
  const d = useVitrine(slug, id)
  if (d === undefined) return <Loading />
  if (d === null) return <NotFound text="Vitrine não encontrada." />
  const item = d.items[0]
  if (!item) return <NotFound text="Esse produto não está mais disponível." />
  const wa = waLink(d, item)
  return (
    <Shell>
      <Header d={d} />
      <main className="max-w-2xl mx-auto" style={{ paddingBottom: 'calc(env(safe-area-inset-bottom, 0px) + 96px)' }}>
        <Gallery item={item} big />
        <div className="px-4 py-4 space-y-3">
          <div>
            <h1 className="font-bold text-2xl text-zinc-900 leading-tight">{item.name}</h1>
            {subOf(item) && <p className="text-zinc-500 mt-0.5">{subOf(item)}</p>}
          </div>
          {item.sale_value > 0 && <p className="text-3xl font-extrabold text-emerald-600">{fmt(item.sale_value)}</p>}
          {item.notes && <p className="text-zinc-700 whitespace-pre-wrap">{item.notes}</p>}
          <Link href={`/vitrine/${slug}`} className="inline-flex items-center gap-1.5 text-sm font-semibold text-zinc-600 pt-2">
            <ArrowLeft className="w-4 h-4" /> Ver todos os produtos
          </Link>
        </div>
      </main>
      {wa && (
        <a href={wa} target="_blank" rel="noopener noreferrer"
          className="fixed left-4 right-4 max-w-2xl mx-auto flex items-center justify-center gap-2 py-3.5 rounded-2xl text-white font-bold shadow-lg bg-[#25D366]"
          style={{ bottom: 'calc(env(safe-area-inset-bottom, 0px) + 16px)' }}>
          <MessageCircle className="w-5 h-5" /> Tenho interesse
        </a>
      )}
    </Shell>
  )
}
