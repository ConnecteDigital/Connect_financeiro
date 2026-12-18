'use client'

import MoneyInput from '@/components/MoneyInput'
import { useEffect, useState } from 'react'
import { Package, Plus, Trash2, Pencil, X, Check, Search, Receipt } from 'lucide-react'
import Link from 'next/link'
import { useTenant } from '@/lib/tenant-context'
import { getStockItems, createStockItem, updateStockItem, deleteStockItem } from '@/lib/db/stock'
import { getAuxiliaries } from '@/lib/db/auxiliaries'
import LojaEstoque from '@/components/LojaEstoque'
import PartsUsedReport from '@/components/PartsUsedReport'
import { isLojaMode } from '@/lib/loja'
import { needsPartCode, partCodesOn } from '@/lib/part-codes'
import { createClient } from '@/lib/supabase/client'

const norm = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()

const fmt = (v: number) => `R$ ${Number(v).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}`
const stockTotal = (list: { quantity: number; unit_value: number }[]) => list.reduce((s, i) => s + Math.max(0, Number(i.quantity || 0)) * Number(i.unit_value || 0), 0)

interface StockItem {
  id: string
  auxiliary_id: string | null
  name: string
  quantity: number
  unit_value: number
  requires_code?: boolean | null   // peça eletrônica: pede o código na instalação (migration_v61)
}

function StockSection({ title, items: allItems, auxiliaryId, onChanged, query = '', readOnly = false, codeTenant, onToggleCode }: {
  title: string
  items: StockItem[]
  auxiliaryId: string | null
  onChanged: () => void
  query?: string
  readOnly?: boolean   // só visualizar (técnico da Eletromark)
  codeTenant?: any     // Rodrigues: peça eletrônica pede o código na instalação
  onToggleCode?: (item: StockItem) => void
}) {
  const codeOn = partCodesOn(codeTenant)
  const [newCode, setNewCode] = useState<boolean | null>(null)   // null = pelo nome
  const q = norm(query.trim())
  const items = q ? allItems.filter(i => norm(i.name).includes(q)) : allItems
  const [adding, setAdding] = useState(false)
  const [name, setName] = useState('')
  const [quantity, setQuantity] = useState(0)
  const [unitValue, setUnitValue] = useState(0)
  const [saving, setSaving] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editName, setEditName] = useState('')
  const [editQty, setEditQty] = useState(0)
  const [editValue, setEditValue] = useState(0)

  async function handleAdd() {
    if (!name.trim()) return
    setSaving(true)
    try {
      await createStockItem(name.trim(), quantity, unitValue, auxiliaryId, codeOn && newCode !== null ? { requires_code: newCode } : {})
      setName(''); setQuantity(0); setUnitValue(0); setAdding(false); setNewCode(null)
      onChanged()
    } finally {
      setSaving(false)
    }
  }

  function startEdit(item: StockItem) {
    setEditingId(item.id)
    setEditName(item.name)
    setEditQty(item.quantity)
    setEditValue(item.unit_value)
  }

  async function saveEdit(id: string) {
    if (!editName.trim()) return
    setSaving(true)
    try {
      await updateStockItem(id, { name: editName.trim(), quantity: editQty, unit_value: editValue })
      setEditingId(null)
      onChanged()
    } finally {
      setSaving(false)
    }
  }

  async function handleDelete(id: string) {
    if (!confirm('Excluir este item do estoque?')) return
    await deleteStockItem(id)
    onChanged()
  }

  return (
    <div className="bg-white rounded-2xl border border-zinc-100 shadow-sm overflow-hidden">
      <div className="flex items-center justify-between px-4 py-3 border-b border-zinc-100">
        <div className="min-w-0">
          <p className="text-sm font-semibold text-zinc-700">
            {title} <span className="text-xs font-normal text-zinc-400">({q ? `${items.length} de ${allItems.length}` : allItems.length})</span>
          </p>
          {/* Quanto vale o que tem nesse estoque (quantidade × valor) */}
          <p className="text-xs text-zinc-500 mt-0.5">Total em estoque: <b className="text-zinc-800">{fmt(stockTotal(allItems))}</b></p>
        </div>
        {!readOnly && (
          <button onClick={() => setAdding(a => !a)}
            className="flex items-center gap-1.5 text-xs font-semibold px-2.5 py-1.5 rounded-lg transition"
            style={{ background: 'rgba(var(--primary-rgb),0.1)', color: 'var(--primary)' }}>
            <Plus className="w-3.5 h-3.5" /> Item
          </button>
        )}
      </div>

      {adding && !readOnly && (
        <div className="px-4 py-3 bg-zinc-50 border-b border-zinc-100 space-y-2">
          <input type="text" value={name} onChange={e => setName(e.target.value)} placeholder="Nome da peça"
            className="w-full px-3 py-2 border border-zinc-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-[var(--primary)]" />
          <div className="flex gap-2">
            <input type="number" min="0" value={quantity || ''} onChange={e => setQuantity(Number(e.target.value))} placeholder="Quantidade"
              className="flex-1 px-3 py-2 border border-zinc-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-[var(--primary)]" />
            <MoneyInput min="0" step="0.01" value={unitValue || ''} onChange={e => setUnitValue(Number(e.target.value))} placeholder="Valor unit. (R$)"
              className="flex-1 px-3 py-2 border border-zinc-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-[var(--primary)]" />
          </div>
          {codeOn && (
            <label className="flex items-center gap-2.5 px-3 py-2.5 bg-white border border-zinc-200 rounded-lg cursor-pointer">
              <input type="checkbox" checked={newCode ?? needsPartCode(name, codeTenant)} onChange={e => setNewCode(e.target.checked)} className="w-4 h-4 accent-violet-600" />
              <span className="text-sm text-zinc-700">Peça eletrônica: o técnico digita o código ao instalar</span>
            </label>
          )}
          <button onClick={handleAdd} disabled={saving || !name.trim()}
            className="w-full py-2 rounded-lg text-sm font-semibold text-white disabled:opacity-50 transition"
            style={{ background: 'var(--primary)' }}>
            {saving ? 'Salvando...' : 'Adicionar ao estoque'}
          </button>
        </div>
      )}

      {items.length === 0 ? (
        <p className="px-4 py-8 text-center text-sm text-zinc-400">{q ? 'Nenhuma peça encontrada' : 'Nenhum item cadastrado'}</p>
      ) : (
        <div className="divide-y divide-zinc-50">
          {items.map(item => editingId === item.id ? (
            <div key={item.id} className="px-4 py-3 bg-zinc-50 space-y-2">
              <label className="block text-xs font-medium text-zinc-500">Nome da peça</label>
              <input type="text" value={editName} onChange={e => setEditName(e.target.value)}
                className="w-full px-3 py-2 border border-zinc-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-[var(--primary)]" />
              <div className="flex gap-2">
                <div className="flex-1">
                  <label className="block text-xs font-medium text-zinc-500 mb-1">Quantidade</label>
                  <input type="number" min="0" value={editQty} onChange={e => setEditQty(Number(e.target.value))}
                    className="w-full px-3 py-2 border border-zinc-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-[var(--primary)]" />
                </div>
                <div className="flex-1">
                  <label className="block text-xs font-medium text-zinc-500 mb-1">Valor unit. (R$)</label>
                  <MoneyInput min="0" step="0.01" value={editValue} onChange={e => setEditValue(Number(e.target.value))}
                    className="w-full px-3 py-2 border border-zinc-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-[var(--primary)]" />
                </div>
              </div>
              <div className="flex gap-2">
                <button onClick={() => setEditingId(null)}
                  className="flex-1 py-2 rounded-lg text-sm font-medium bg-white border border-zinc-200 text-zinc-600 hover:bg-zinc-100 transition">
                  <X className="w-4 h-4 inline mr-1" />Cancelar
                </button>
                <button onClick={() => saveEdit(item.id)} disabled={saving || !editName.trim()}
                  className="flex-1 py-2 rounded-lg text-sm font-semibold text-white disabled:opacity-50 transition"
                  style={{ background: 'var(--primary)' }}>
                  <Check className="w-4 h-4 inline mr-1" />{saving ? 'Salvando...' : 'Salvar'}
                </button>
              </div>
            </div>
          ) : (
            <div key={item.id} className="flex items-center justify-between px-4 py-3 gap-2">
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium text-zinc-800 truncate">{item.name}</p>
                <p className="text-xs text-zinc-400 mt-0.5">{fmt(item.unit_value)} / un.</p>
                {codeOn && (() => {
                  const on = needsPartCode(item.name, codeTenant, item.requires_code)
                  const cls = `mt-1 inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded-md border ${on ? 'bg-violet-50 text-violet-700 border-violet-200' : 'bg-white text-zinc-400 border-zinc-200'}`
                  return readOnly || !onToggleCode
                    ? (on ? <span className={cls}>🔖 Pede código</span> : null)
                    : <button type="button" onClick={() => onToggleCode(item)} className={cls} title="Peça eletrônica: o técnico digita o código ao instalar">
                        {on ? '🔖 Pede código' : '+ Pedir código'}
                      </button>
                })()}
              </div>
              {(
                <div className="flex items-center gap-1.5 flex-shrink-0">
                  <span className={`px-2.5 py-1 rounded-full text-xs font-bold ${item.quantity <= 0 ? 'bg-red-50 text-red-600' : item.quantity <= 2 ? 'bg-amber-50 text-amber-600' : 'bg-emerald-50 text-emerald-700'}`}>
                    {item.quantity} un.
                  </span>
                  {!readOnly && <>
                    <button onClick={() => startEdit(item)} className="p-1.5 text-zinc-400 hover:bg-zinc-100 rounded-lg transition">
                      <Pencil className="w-3.5 h-3.5" />
                    </button>
                    <button onClick={() => handleDelete(item.id)} className="p-1.5 text-red-400 hover:bg-red-50 rounded-lg transition">
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </>}
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

export default function EstoquePage() {
  const { tenant, isTecnico, loading: tenantLoading } = useTenant()
  const isRodrigues = tenant?.call_form_config?.rodrigues_custom === true
  const [loading, setLoading] = useState(true)
  const [items, setItems] = useState<StockItem[]>([])
  const [technicians, setTechnicians] = useState<any[]>([])
  const [query, setQuery] = useState('')
  // Gestor: o estoque ou as peças usadas no dia
  const [view, setView] = useState<'estoque' | 'usadas'>('estoque')
  // Qual estoque aparece: a loja ou o carro de um técnico (sem rolar tudo)
  const [who, setWho] = useState<string>('loja')

  const searchBox = (
    <div className="sticky top-0 z-10 -mx-1 px-1 py-1" style={{ background: 'var(--background, #f5f5f7)' }}>
      <div className="relative">
        <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-zinc-400" />
        <input type="search" value={query} onChange={e => setQuery(e.target.value)} placeholder="Buscar peça pelo nome..."
          className="w-full pl-9 pr-9 py-2.5 bg-white border border-zinc-200 rounded-xl text-sm shadow-sm focus:outline-none focus:ring-2 focus:ring-[var(--primary)]" />
        {query && (
          <button type="button" onClick={() => setQuery('')} className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5 text-zinc-400"><X className="w-4 h-4" /></button>
        )}
      </div>
    </div>
  )

  // silent = recarrega sem trocar a lista pelo "carregando": a tela fica
  // parada onde estava (editar/excluir uma peça lá embaixo não volta pro topo)
  async function load(silent = false) {
    if (!silent) setLoading(true)
    try {
      const [stockData, auxData] = await Promise.all([getStockItems(), getAuxiliaries()])
      setItems(stockData)
      setTechnicians(auxData.filter((a: any) => a.type === 'tecnico'))
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => { load() }, [])
  const reload = () => { load(true) }

  // Marca/desmarca "pede código" na peça — vale pra mesma peça em todos os estoques (loja e técnicos)
  async function toggleCode(item: StockItem) {
    const next = !needsPartCode(item.name, tenant, item.requires_code)
    const ids = items.filter(i => norm(i.name).trim() === norm(item.name).trim()).map(i => i.id)
    const { error } = await createClient().from('stock_items').update({ requires_code: next }).in('id', ids)
    if (error) { console.error(error); alert(/requires_code|schema cache/i.test(error.message) ? 'Falta atualizar o sistema (migration_v61). Avise o suporte.' : 'Não foi possível salvar.'); return }
    reload()
  }

  if (tenantLoading || loading) {
    return (
      <div className="max-w-2xl mx-auto space-y-4">
        <div className="h-8 bg-zinc-100 rounded w-48 animate-pulse" />
        {[...Array(2)].map((_, i) => <div key={i} className="h-32 bg-zinc-100 rounded-2xl animate-pulse" />)}
      </div>
    )
  }

  if (isLojaMode(tenant)) return <LojaEstoque />

  if (!isRodrigues) {
    return (
      <div className="max-w-2xl mx-auto text-center py-20">
        <Package className="w-10 h-10 text-zinc-300 mx-auto mb-3" />
        <p className="text-zinc-500 text-sm">Esta função não está disponível para esta conta.</p>
      </div>
    )
  }

  if (isTecnico) {
    const myItems = items.filter(i => i.auxiliary_id)
    return (
      <div className="max-w-2xl mx-auto space-y-5">
        <div>
          <h1 className="text-2xl font-bold text-zinc-900">Meu Estoque</h1>
          <p className="text-zinc-500 text-sm mt-0.5">Peças que você carrega para os serviços</p>
        </div>
        {searchBox}
        <StockSection title="Minhas Peças" items={myItems} auxiliaryId={myItems[0]?.auxiliary_id ?? null} onChanged={reload} query={query} codeTenant={tenant}
          readOnly={tenant?.call_form_config?.tecnico_stock_readonly === true} />
      </div>
    )
  }

  const storeItems = items.filter(i => !i.auxiliary_id)
  const byTechnician = technicians.map(t => ({
    technician: t,
    items: items.filter(i => i.auxiliary_id === t.id),
  }))

  return (
    <div className="max-w-2xl mx-auto space-y-5">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-zinc-900">Controle de Estoque</h1>
          <p className="text-zinc-500 text-sm mt-0.5">Peças da loja e de cada técnico</p>
        </div>
        {tenant?.call_form_config?.part_purchases === true && (
          <Link href="/dashboard/compras" className="flex items-center gap-1.5 text-sm font-semibold px-3 py-2.5 rounded-xl bg-sky-500 text-white flex-shrink-0">
            <Receipt className="w-4 h-4" /> Compras e notas
          </Link>
        )}
      </div>

      <div className="flex bg-zinc-100 rounded-xl p-1">
        {([['estoque', 'Estoque'], ['usadas', 'Usadas no dia']] as const).map(([v, l]) => (
          <button key={v} type="button" onClick={() => setView(v)}
            className={`flex-1 py-2 rounded-lg text-sm font-semibold transition ${view === v ? 'bg-white text-zinc-900 shadow-sm' : 'text-zinc-500'}`}>
            {l}
          </button>
        ))}
      </div>

      {view === 'usadas' ? <PartsUsedReport /> : <>
      {/* Valor de tudo: loja + carro de cada técnico */}
      <div className="rounded-2xl p-4 text-white shadow-sm" style={{ background: 'var(--primary)' }}>
        <p className="text-xs font-medium uppercase tracking-wide text-white/80">Valor total em estoque</p>
        <p className="text-2xl font-bold mt-0.5">{fmt(stockTotal(items))}</p>
        <p className="text-xs text-white/80 mt-0.5">Loja {fmt(stockTotal(storeItems))}{byTechnician.map(({ technician, items: ti }) => ` · ${technician.name} ${fmt(stockTotal(ti))}`).join('')}</p>
      </div>

      {/* Escolhe o estoque: loja ou o carro de cada técnico */}
      <div className="flex gap-2 overflow-x-auto -mx-1 px-1 pb-1" style={{ scrollbarWidth: 'none' }}>
        {[{ id: 'loja', name: 'Loja', list: storeItems }, ...byTechnician.map(({ technician, items: ti }) => ({ id: technician.id, name: technician.name, list: ti }))].map(o => {
          const active = who === o.id
          const hits = query.trim() ? o.list.filter(i => norm(i.name).includes(norm(query.trim()))).length : null
          return (
            <button key={o.id} type="button" onClick={() => setWho(o.id)}
              className={`flex-shrink-0 text-left rounded-2xl border px-3 py-2 transition ${active ? 'bg-white shadow-sm' : 'bg-white/70 border-zinc-100'}`}
              style={active ? { borderColor: 'var(--primary)', boxShadow: '0 0 0 1px var(--primary)' } : {}}>
              <p className="text-sm font-semibold text-zinc-800 whitespace-nowrap">{o.name}</p>
              <p className="text-[11px] text-zinc-500 whitespace-nowrap">{hits !== null ? `${hits} encontrada${hits !== 1 ? 's' : ''}` : `${o.list.length} peças · ${fmt(stockTotal(o.list))}`}</p>
            </button>
          )
        })}
      </div>

      {searchBox}

      {who === 'loja' || !byTechnician.some(b => b.technician.id === who) ? (
        <StockSection title="Estoque da Loja" items={storeItems} auxiliaryId={null} onChanged={reload} query={query} codeTenant={tenant} onToggleCode={toggleCode} />
      ) : byTechnician.filter(b => b.technician.id === who).map(({ technician, items: techItems }) => (
        <StockSection key={technician.id} title={`Estoque — ${technician.name}`} items={techItems} auxiliaryId={technician.id} onChanged={reload} query={query} codeTenant={tenant} onToggleCode={toggleCode} />
      ))}

      {technicians.length === 0 && (
        <p className="text-center text-xs text-zinc-400 px-4">
          Cadastre um técnico (com login próprio) pra acompanhar o estoque individual dele aqui também.
        </p>
      )}
      </>}
    </div>
  )
}
