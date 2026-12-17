'use client'

import { useEffect, useState } from 'react'
import { Plus, Search, X, Pencil, Trash2, ShoppingCart, PackagePlus, Package, Refrigerator, Share2, FileText, ChevronRight, Receipt } from 'lucide-react'
import { getShopOrders, isSale, orderNumber } from '@/lib/db/shop-orders'
import { useTenant } from '@/lib/tenant-context'
import { ptDate } from '@/lib/period'
import { getLojaItems, deleteLojaItem, mediaUrl, lojaErrorMessage, itemCostTotal, costsTotal, EQUIPMENT_TYPES, type LojaItem, type ItemKind } from '@/lib/db/loja'
import Link from 'next/link'
import { ItemFormModal, ReceiveModal, MediaSheet, MediaThumb, ymdOf } from '@/components/LojaModals'
import { toastSuccess, toastError } from '@/components/Toast'

const fmt = (v: number) => `R$ ${Number(v || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}`
const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()

interface SoldLine {
  key: string; orderId: string; number: string; date: string; client: string; description: string; details: string | null
  price: number; quantity: number; stockItemId: string | null; guarantee: string | null
}

// Estoque da conta Loja: equipamentos e peças, com Vendi / Chegou em cada item.
// Equipamento vendido (0 un.) sai da lista e vai pra aba "Vendidos".
export default function LojaEstoque() {
  const [items, setItems] = useState<LojaItem[] | null>(null)
  const [kind, setKind] = useState<ItemKind>('maquina')
  const [query, setQuery] = useState('')
  const [form, setForm] = useState<{ item?: LojaItem | null } | null>(null)
  const [receive, setReceive] = useState<LojaItem | null>(null)
  const [mediaOf, setMediaOf] = useState<LojaItem | null>(null)
  const [loadError, setLoadError] = useState('')
  // Vitrine pública (link pro cliente ver os produtos disponíveis)
  const { tenant } = useTenant()
  const vitrineOn = tenant?.call_form_config?.vitrine === true
  async function shareLink(path: string, title: string) {
    const url = `${window.location.origin}${path}`
    try {
      if (navigator.share) { await navigator.share({ title, url }); return }
      await navigator.clipboard.writeText(url)
      toastSuccess('Link copiado! É só colar no WhatsApp.')
    } catch { /* cancelou o compartilhamento */ }
  }

  const load = () => getLojaItems().then(l => { setItems(l); setLoadError('') }).catch(e => { console.error(e); setItems([]); setLoadError(lojaErrorMessage(e, 'Não foi possível carregar o estoque.')) })
  useEffect(() => { load() }, [])

  // Equipamentos: "Disponíveis" (com unidade no estoque) ou "Vendidos" (das
  // vendas: data, comprador e o documento pra reenviar ao cliente)
  const [view, setView] = useState<'disponiveis' | 'vendidos'>('disponiveis')
  const [sold, setSold] = useState<SoldLine[] | null>(null)
  useEffect(() => {
    getShopOrders().then(orders => {
      const rows: SoldLine[] = []
      for (const o of orders) {
        if (!isSale(o) || o.status === 'cancelado') continue
        for (const [idx, p] of (o.parts ?? []).entries()) {
          rows.push({ key: `${o.id}-${idx}`, orderId: o.id, number: orderNumber(o), date: o.created_at, client: o.client_name, description: p.description, details: p.details ?? null,
            price: Number(p.unit_price || 0) * Number(p.quantity || 1), quantity: Number(p.quantity || 1), stockItemId: p.stock_item_id ?? null, guarantee: p.guarantee ?? null })
        }
      }
      setSold(rows.sort((a, b) => String(b.date).localeCompare(String(a.date))))
    }).catch(e => { console.error(e); setSold([]) })
  }, [])
  const kindOfItem = (id: string | null) => (items ?? []).find(i => i.id === id)?.kind
  // Vendidos dos equipamentos: linha ligada a um equipamento do estoque (ou produto digitado à mão)
  const soldList = (sold ?? []).filter(r => (kindOfItem(r.stockItemId) ?? 'maquina') === 'maquina'
    && norm([r.description, r.details, r.client].filter(Boolean).join(' ')).includes(norm(query.trim())))
  const showSold = kind === 'maquina' && view === 'vendidos'

  const list = (items ?? []).filter(i => i.kind === kind && (kind !== 'maquina' || i.quantity > 0) && norm([i.name, i.equipment_type, i.brand, i.model, i.serial_number].filter(Boolean).join(' ')).includes(norm(query.trim())))
  // Tipos de equipamento que a loja criou (além dos que já vêm prontos)
  const customTypes = Array.from(new Set((items ?? []).map(i => i.equipment_type ?? '').filter(t => t && !EQUIPMENT_TYPES.includes(t))))
  const of = (k: ItemKind) => (items ?? []).filter(i => i.kind === k)
  const stockValue = (l: LojaItem[]) => l.reduce((s, i) => s + i.quantity * itemCostTotal(i), 0)

  async function remove(i: LojaItem) {
    if (!confirm(`Excluir "${i.name}" do estoque?`)) return
    try {
      await deleteLojaItem(i.id, i.media)
      toastSuccess('Item excluído')
    } catch (e) { console.error(e); toastError(lojaErrorMessage(e, 'Não foi possível excluir.')) }
    load()
  }

  const done = (msg: string) => (warning?: string) => { setForm(null); setReceive(null); if (warning) toastError(warning); else toastSuccess(msg); load() }

  return (
    <div className="max-w-3xl mx-auto space-y-4">
      <div className="flex items-center justify-between gap-2">
        <div>
          <h1 className="text-2xl font-bold text-zinc-900">Estoque</h1>
          <p className="text-sm text-zinc-500">Equipamentos e peças da loja</p>
          {items && items.length > 0 && <p className="text-sm text-zinc-700 mt-0.5">Total em estoque: <b>{fmt(stockValue(items))}</b></p>}
        </div>
        <div className="flex flex-col items-end gap-2 flex-shrink-0">
          {vitrineOn && tenant && (
            <button type="button" onClick={() => shareLink(`/vitrine/${tenant.slug}`, 'Produtos disponíveis')}
              className="flex items-center gap-1.5 text-sm font-semibold px-3 py-2.5 rounded-xl bg-emerald-500 text-white">
              <Share2 className="w-4 h-4" /> Vitrine
            </button>
          )}
          {tenant?.call_form_config?.part_purchases === true && (
            <Link href="/dashboard/compras" className="flex items-center gap-1.5 text-sm font-semibold px-3 py-2.5 rounded-xl bg-sky-500 text-white">
              <Receipt className="w-4 h-4" /> Compras e notas
            </Link>
          )}
        </div>
      </div>

      {loadError && <p className="text-sm text-red-600 bg-red-50 border border-red-200 rounded-xl px-4 py-3">{loadError}</p>}

      {/* Equipamentos | Peças */}
      <div className="grid grid-cols-2 gap-2">
        {([['maquina', 'Equipamentos', Refrigerator], ['peca', 'Peças', Package]] as const).map(([k, l, Icon]) => {
          const active = kind === k
          const all = k === 'maquina' ? of(k).filter(i => i.quantity > 0) : of(k)
          return (
            <button key={k} type="button" onClick={() => setKind(k)}
              className={`text-left rounded-2xl border px-4 py-3 transition ${active ? 'bg-white shadow-sm' : 'bg-white/70 border-zinc-100'}`}
              style={active ? { borderColor: 'var(--primary)', boxShadow: '0 0 0 1px var(--primary)' } : {}}>
              <p className="text-sm font-semibold text-zinc-800 flex items-center gap-1.5"><Icon className="w-4 h-4 text-zinc-400" /> {l}</p>
              <p className="text-xl font-bold text-zinc-900">{all.reduce((s, i) => s + i.quantity, 0)} <span className="text-xs font-medium text-zinc-500">un.</span></p>
              <p className="text-[11px] text-zinc-500">{all.length} tipo{all.length !== 1 ? 's' : ''} · {fmt(stockValue(all))} em estoque</p>
            </button>
          )
        })}
      </div>

      <div className="relative">
        <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-zinc-400" />
        <input type="search" value={query} onChange={e => setQuery(e.target.value)} placeholder={kind === 'maquina' ? 'Buscar equipamento...' : 'Buscar peça...'}
          className="w-full pl-9 pr-9 py-2.5 bg-white border border-zinc-200 rounded-xl text-sm shadow-sm focus:outline-none focus:ring-2 focus:ring-[var(--primary)]" />
        {query && <button type="button" onClick={() => setQuery('')} className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5 text-zinc-400"><X className="w-4 h-4" /></button>}
      </div>

      {/* Equipamentos: disponíveis | vendidos */}
      {kind === 'maquina' && (
        <div className="flex bg-zinc-100 rounded-xl p-1">
          {([['disponiveis', `Disponíveis (${of('maquina').filter(i => i.quantity > 0).length})`], ['vendidos', `Vendidos${sold ? ` (${(sold ?? []).filter(r => (kindOfItem(r.stockItemId) ?? 'maquina') === 'maquina').length})` : ''}`]] as const).map(([v, l]) => (
            <button key={v} type="button" onClick={() => setView(v)}
              className={`flex-1 py-2 rounded-lg text-sm font-semibold transition ${view === v ? 'bg-white text-zinc-900 shadow-sm' : 'text-zinc-500'}`}>{l}</button>
          ))}
        </div>
      )}

      {showSold ? (
        <div className="bg-white rounded-2xl border border-zinc-100 shadow-sm overflow-hidden">
          <div className="px-4 py-3 border-b border-zinc-100">
            <p className="text-sm font-semibold text-zinc-700">Equipamentos vendidos <span className="text-xs font-normal text-zinc-400">({soldList.length})</span></p>
            <p className="text-[11px] text-zinc-400">Toque pra abrir a venda e reenviar o documento (com a garantia) ao cliente</p>
          </div>
          {sold === null ? (
            <div className="p-4 space-y-2">{[...Array(2)].map((_, i) => <div key={i} className="h-12 bg-zinc-100 rounded-xl animate-pulse" />)}</div>
          ) : soldList.length === 0 ? (
            <p className="px-4 py-8 text-center text-sm text-zinc-400">{query ? 'Nada encontrado' : 'Nenhum equipamento vendido ainda'}</p>
          ) : (
            <div className="divide-y divide-zinc-50">
              {soldList.map(r => (
                <Link key={r.key} href={`/dashboard/pedidos/${r.orderId}`} className="flex items-center gap-3 px-4 py-3 hover:bg-zinc-50 transition">
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium text-zinc-800 break-words">{r.quantity > 1 ? `${r.quantity}x ` : ''}{r.description}</p>
                    {r.details && <p className="text-xs text-zinc-500 truncate">{r.details}</p>}
                    <p className="text-xs text-zinc-500 truncate">Vendido em {ptDate(ymdOf(r.date))} · {r.client || 'Cliente'}</p>
                    <p className="text-[11px] text-zinc-400 flex items-center gap-1"><FileText className="w-3 h-3" /> Venda n. {r.number}{r.guarantee ? ` · garantia ${r.guarantee}` : ''}</p>
                  </div>
                  <span className="text-sm font-bold text-emerald-600 flex-shrink-0">{fmt(r.price)}</span>
                  <ChevronRight className="w-4 h-4 text-zinc-300 flex-shrink-0" />
                </Link>
              ))}
            </div>
          )}
        </div>
      ) : items === null ? (
        <div className="space-y-2">{[...Array(3)].map((_, i) => <div key={i} className="h-16 bg-zinc-100 rounded-2xl animate-pulse" />)}</div>
      ) : (
        <div className="bg-white rounded-2xl border border-zinc-100 shadow-sm overflow-hidden">
          <div className="flex items-center justify-between px-4 py-3 border-b border-zinc-100">
            <p className="text-sm font-semibold text-zinc-700">
              {kind === 'maquina' ? 'Equipamentos disponíveis' : 'Peças'} <span className="text-xs font-normal text-zinc-400">({list.length})</span>
            </p>
            <button type="button" onClick={() => setForm({ item: null })}
              className="flex items-center gap-1.5 text-xs font-semibold px-2.5 py-1.5 rounded-lg transition"
              style={{ background: 'rgba(var(--primary-rgb),0.1)', color: 'var(--primary)' }}>
              <Plus className="w-3.5 h-3.5" /> Item
            </button>
          </div>
          {list.length === 0 ? (
            <p className="px-4 py-8 text-center text-sm text-zinc-400">{query ? 'Nada encontrado' : kind === 'maquina' ? 'Nenhum equipamento disponível' : 'Nenhuma peça cadastrada'}</p>
          ) : (
            <div className="divide-y divide-zinc-50">
              {list.map(i => {
                const sub = [i.equipment_type && i.equipment_type !== i.name ? i.equipment_type : null, i.brand, i.model, i.serial_number ? `Nº ${i.serial_number}` : null].filter(Boolean).join(' · ')
                return (
                  <div key={i.id} className="px-4 py-3">
                    <div className="flex items-center justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-medium text-zinc-800 break-words">{i.name}</p>
                        {sub && <p className="text-xs text-zinc-500 truncate">{sub}</p>}
                        <p className="text-xs text-zinc-400 mt-0.5">
                          Custo {fmt(itemCostTotal(i))} · Venda {fmt(i.sale_value)}
                          {i.sale_value > 0 && itemCostTotal(i) > 0 && <span className={i.sale_value - itemCostTotal(i) >= 0 ? 'text-emerald-600' : 'text-red-500'}> · lucro {fmt(i.sale_value - itemCostTotal(i))}</span>}
                        </p>
                        {i.created_at && <p className="text-[11px] text-zinc-400">Cadastrado em {ptDate(ymdOf(i.created_at))}</p>}
                      </div>
                      <div className="flex items-center gap-1.5 flex-shrink-0">
                        <span className={`px-2.5 py-1 rounded-full text-xs font-bold ${i.quantity <= 0 ? 'bg-red-50 text-red-600' : i.quantity <= 2 ? 'bg-amber-50 text-amber-600' : 'bg-emerald-50 text-emerald-700'}`}>
                          {i.quantity} un.
                        </span>
                        <button type="button" aria-label="Editar" onClick={() => setForm({ item: i })} className="p-1.5 text-zinc-400 hover:bg-zinc-100 rounded-lg transition"><Pencil className="w-3.5 h-3.5" /></button>
                        <button type="button" aria-label="Excluir" onClick={() => remove(i)} className="p-1.5 text-red-400 hover:bg-red-50 rounded-lg transition"><Trash2 className="w-3.5 h-3.5" /></button>
                      </div>
                    </div>
                    {/* Fotos e vídeos do item (toca pra ver grande) */}
                    {i.media.length > 0 && (
                      <button type="button" onClick={() => setMediaOf(i)} className="flex gap-1.5 mt-2" aria-label="Ver fotos e vídeos">
                        {i.media.slice(0, 4).map((m, idx) => (
                          <span key={m.path} className="relative block w-16 h-16 rounded-lg overflow-hidden border border-zinc-200 bg-zinc-100">
                            <MediaThumb src={mediaUrl(m.path)} video={m.video} />
                            {m.internal && <span className="absolute top-0.5 left-0.5 text-[10px] bg-zinc-900/75 text-white rounded px-1" title="Só a empresa vê">🔒</span>}
                            {idx === 3 && i.media.length > 4 && <span className="absolute inset-0 bg-black/55 text-white text-xs font-bold flex items-center justify-center">+{i.media.length - 4}</span>}
                          </span>
                        ))}
                      </button>
                    )}
                    {/* Vender / chegou mais, sem ocupar a linha toda */}
                    <div className="flex items-center gap-3 mt-1.5 text-xs font-semibold">
                      <Link href={`/dashboard/pedidos/novo?tipo=venda&item=${i.id}`} aria-disabled={i.quantity <= 0}
                        className={`flex items-center gap-1 text-emerald-600 ${i.quantity <= 0 ? 'opacity-40 pointer-events-none' : ''}`}>
                        <ShoppingCart className="w-3.5 h-3.5" /> {i.kind === 'maquina' ? 'Vendido' : 'Vendi'}
                      </Link>
                      <button type="button" onClick={() => setReceive(i)} className="flex items-center gap-1 text-orange-600">
                        <PackagePlus className="w-3.5 h-3.5" /> Chegou
                      </button>
                      {vitrineOn && tenant && i.quantity > 0 && (
                        <button type="button" onClick={() => shareLink(`/vitrine/${tenant.slug}/${i.id}`, i.name)} className="flex items-center gap-1 text-sky-600">
                          <Share2 className="w-3.5 h-3.5" /> Link
                        </button>
                      )}
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </div>
      )}

      {mediaOf && <MediaSheet item={mediaOf} onClose={() => setMediaOf(null)} />}
      {form && <ItemFormModal item={form.item} defaultKind={kind} knownTypes={customTypes} onClose={() => setForm(null)} onSaved={done(form.item ? 'Item atualizado!' : 'Item cadastrado!')} />}
      {receive && <ReceiveModal item={receive} onClose={() => setReceive(null)} onSaved={done('Estoque atualizado!')} />}
    </div>
  )
}
