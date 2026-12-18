'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { ArrowLeft, Plus, Search, X, Pencil, Trash2, FileText, Camera, Paperclip, ShieldCheck, ShieldOff, Loader2, Receipt, Wrench } from 'lucide-react'
import { useTenant } from '@/lib/tenant-context'
import { ptDate } from '@/lib/period'
import { getStockItems, adjustStockQuantity } from '@/lib/db/stock'
import { getAuxiliaries } from '@/lib/db/auxiliaries'
import MoneyInput from '@/components/MoneyInput'
import { Sheet, Field, input } from '@/components/LojaModals'
import { toastSuccess, toastError } from '@/components/Toast'
import {
  getPurchases, savePurchase, savePurchaseFiles, deletePurchase, purchaseFileUrl, purchaseErrorMessage, warrantyOf, getInstalledParts,
  type PartPurchase, type PurchaseFile, type InstalledPart,
} from '@/lib/db/part-purchases'
import { splitCodes } from '@/lib/part-codes'

const fmt = (v: number) => `R$ ${Number(v || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}`
const norm = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` }
const GUARANTEES = [[30, '30 dias'], [60, '60 dias'], [90, '90 dias'], [180, '6 meses'], [365, '1 ano']] as const

interface StockOption { id: string; name: string; owner: string; unit_value: number }

// Compras de peças: onde e quando comprou, a nota e até quando vale a
// garantia do fornecedor. Busca pelo código da peça, nome, loja ou nota.
export default function ComprasPage() {
  const { tenant, isTecnico, loading: tenantLoading } = useTenant()
  const enabled = tenant?.call_form_config?.part_purchases === true && !isTecnico
  const [list, setList] = useState<PartPurchase[] | null>(null)
  const [error, setError] = useState('')
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<'todas' | 'garantia' | 'vencidas'>('todas')
  const [form, setForm] = useState<{ purchase: PartPurchase | null } | null>(null)
  const [stock, setStock] = useState<StockOption[]>([])
  // Peças instaladas nos serviços com o código digitado pelo técnico
  const [installed, setInstalled] = useState<InstalledPart[]>([])

  const load = () => getPurchases().then(l => { setList(l); setError('') })
    .catch(e => { console.error(e); setList([]); setError(purchaseErrorMessage(e, 'Não foi possível carregar as compras.')) })

  useEffect(() => {
    if (!enabled) return
    load()
    getInstalledParts().then(setInstalled).catch(() => {})
    Promise.all([getStockItems(), getAuxiliaries().catch(() => [])]).then(([items, auxs]) => {
      const auxName = (id: string | null) => id ? ((auxs as any[]).find(a => a.id === id)?.name ?? 'Técnico') : 'Estoque da empresa'
      setStock((items as any[]).map(i => ({ id: i.id, name: i.name, owner: auxName(i.auxiliary_id), unit_value: Number(i.unit_value || 0) }))
        .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR')))
    }).catch(console.error)
  }, [enabled]) // eslint-disable-line react-hooks/exhaustive-deps

  const suppliers = useMemo(() => Array.from(new Set((list ?? []).map(p => p.supplier?.trim()).filter(Boolean) as string[])).sort(), [list])
  const q = norm(query.trim())
  const shown = (list ?? []).filter(p => {
    const w = warrantyOf(p)
    if (filter === 'garantia' && !w.active) return false
    if (filter === 'vencidas' && w.active) return false
    return !q || norm([p.item_name, p.part_code, p.supplier, p.invoice_number, p.notes].filter(Boolean).join(' ')).includes(q)
  })
  const activeCount = (list ?? []).filter(p => warrantyOf(p).active).length
  // Onde a peça com esse código foi instalada
  const installsOf = (code: string | null) => {
    const codes = splitCodes(code).map(norm)
    return codes.length ? installed.filter(i => splitCodes(i.part_code).some(c => codes.includes(norm(c)))) : []
  }
  const installedShown = q ? installed.filter(i => norm(`${i.part_code} ${i.item_name} ${i.client}`).includes(q)) : []

  async function remove(p: PartPurchase) {
    if (!confirm(`Apagar a compra de "${p.item_name}"${p.invoice_number ? ` (nota ${p.invoice_number})` : ''}? A nota anexada também é apagada.`)) return
    try { await deletePurchase(p); toastSuccess('Compra apagada'); load() }
    catch (e) { console.error(e); toastError(purchaseErrorMessage(e, 'Não foi possível apagar.')) }
  }

  if (!tenantLoading && !enabled) {
    return <p className="text-center text-zinc-500 py-16 text-sm">Esta função não está disponível para esta conta.</p>
  }

  return (
    <div className="max-w-3xl mx-auto space-y-4">
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-2 min-w-0">
          <Link href="/dashboard/estoque" aria-label="Voltar ao estoque" className="p-2 -ml-2 text-zinc-500"><ArrowLeft className="w-5 h-5" /></Link>
          <div className="min-w-0">
            <h1 className="text-2xl font-bold text-zinc-900">Compras e notas</h1>
            <p className="text-sm text-zinc-500">Onde e quando comprou cada peça, a nota e a garantia do fornecedor</p>
          </div>
        </div>
        <button type="button" onClick={() => setForm({ purchase: null })}
          className="flex items-center gap-1.5 text-sm font-semibold px-3 py-2.5 rounded-xl text-white flex-shrink-0" style={{ background: 'var(--primary)' }}>
          <Plus className="w-4 h-4" /> Compra
        </button>
      </div>

      {error && <p className="text-sm text-red-600 bg-red-50 border border-red-200 rounded-xl px-4 py-3">{error}</p>}

      <div className="relative">
        <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-zinc-400" />
        <input type="search" value={query} onChange={e => setQuery(e.target.value)} placeholder="Código da peça, nome, loja ou nº da nota..."
          className="w-full pl-9 pr-9 py-3 bg-white border border-zinc-200 rounded-xl text-sm shadow-sm focus:outline-none focus:ring-2 focus:ring-[var(--primary)]" />
        {query && <button type="button" aria-label="Limpar busca" onClick={() => setQuery('')} className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5 text-zinc-400"><X className="w-4 h-4" /></button>}
      </div>

      <div className="flex bg-zinc-100 rounded-xl p-1">
        {([['todas', `Todas (${list?.length ?? 0})`], ['garantia', `Na garantia (${activeCount})`], ['vencidas', `Vencidas (${(list?.length ?? 0) - activeCount})`]] as const).map(([v, l]) => (
          <button key={v} type="button" onClick={() => setFilter(v)}
            className={`flex-1 py-2 rounded-lg text-xs sm:text-sm font-semibold transition ${filter === v ? 'bg-white text-zinc-900 shadow-sm' : 'text-zinc-500'}`}>{l}</button>
        ))}
      </div>

      {/* Busca: a peça instalada no cliente (código digitado pelo técnico) */}
      {installedShown.length > 0 && (
        <div className="bg-white rounded-2xl border border-violet-100 shadow-sm overflow-hidden">
          <p className="px-4 py-2.5 text-sm font-semibold text-violet-800 bg-violet-50 border-b border-violet-100 flex items-center gap-1.5">
            <Wrench className="w-4 h-4" /> Instalada no cliente ({installedShown.length})
          </p>
          <div className="divide-y divide-zinc-50">
            {installedShown.slice(0, 30).map(i => <InstallRow key={i.id} i={i} />)}
          </div>
        </div>
      )}

      {list === null ? (
        <div className="space-y-2">{[...Array(3)].map((_, i) => <div key={i} className="h-24 bg-zinc-100 rounded-2xl animate-pulse" />)}</div>
      ) : shown.length === 0 ? (
        <div className="text-center py-12 bg-white rounded-2xl border border-zinc-100 text-zinc-400">
          <Receipt className="w-10 h-10 mx-auto mb-2 opacity-30" />
          <p className="text-sm">{query || filter !== 'todas' ? 'Nenhuma compra encontrada' : 'Nenhuma compra registrada ainda'}</p>
          {!query && filter === 'todas' && (
            <button type="button" onClick={() => setForm({ purchase: null })} className="mt-2 text-sm font-semibold" style={{ color: 'var(--primary)' }}>Registrar a primeira compra</button>
          )}
        </div>
      ) : (
        <div className="space-y-2.5">
          {shown.map(p => {
            const w = warrantyOf(p)
            return (
              <div key={p.id} className="bg-white rounded-2xl border border-zinc-100 shadow-sm p-4 space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-zinc-900 break-words">{p.quantity > 1 ? `${p.quantity}x ` : ''}{p.item_name}</p>
                    {p.part_code && <p className="text-xs font-mono font-semibold text-zinc-700 mt-0.5">Código: {p.part_code}</p>}
                  </div>
                  <div className="flex items-center gap-1 flex-shrink-0">
                    <button type="button" aria-label="Editar compra" onClick={() => setForm({ purchase: p })} className="p-1.5 text-zinc-400 hover:bg-zinc-100 rounded-lg"><Pencil className="w-4 h-4" /></button>
                    <button type="button" aria-label="Apagar compra" onClick={() => remove(p)} className="p-1.5 text-red-400 hover:bg-red-50 rounded-lg"><Trash2 className="w-4 h-4" /></button>
                  </div>
                </div>
                <p className="text-xs text-zinc-600">
                  Comprada em <b>{ptDate(p.purchase_date)}</b>{p.supplier ? <> · <b>{p.supplier}</b></> : null}{p.invoice_number ? ` · Nota ${p.invoice_number}` : ''}
                  {p.unit_cost > 0 ? ` · ${fmt(p.unit_cost * p.quantity)}` : ''}
                </p>
                <p className={`text-xs font-semibold inline-flex items-center gap-1 px-2 py-1 rounded-lg ${w.active ? 'bg-emerald-50 text-emerald-700' : 'bg-zinc-100 text-zinc-500'}`}>
                  {w.active ? <ShieldCheck className="w-3.5 h-3.5" /> : <ShieldOff className="w-3.5 h-3.5" />}
                  {w.active ? `Na garantia até ${ptDate(w.until)} (${w.daysLeft === 0 ? 'último dia' : `faltam ${w.daysLeft} dia${w.daysLeft !== 1 ? 's' : ''}`})` : `Garantia vencida em ${ptDate(w.until)}`}
                </p>
                {p.notes && <p className="text-xs text-zinc-500 whitespace-pre-line">{p.notes}</p>}
                {installsOf(p.part_code).length > 0 && (
                  <div className="rounded-xl bg-violet-50 border border-violet-100 overflow-hidden">
                    <p className="px-3 pt-2 text-[11px] font-semibold text-violet-800 uppercase tracking-wide">Instalada em</p>
                    {installsOf(p.part_code).map(i => <InstallRow key={i.id} i={i} compact />)}
                  </div>
                )}
                {p.files.length > 0 ? (
                  <div className="flex flex-wrap gap-2 pt-0.5">
                    {p.files.map(f => (
                      <a key={f.path} href={purchaseFileUrl(f.path)} target="_blank" rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 text-xs font-semibold px-3 py-2 rounded-xl bg-sky-50 text-sky-700 border border-sky-100">
                        <FileText className="w-3.5 h-3.5" /> {f.pdf ? 'Nota (PDF)' : 'Foto da nota'}
                      </a>
                    ))}
                  </div>
                ) : (
                  <button type="button" onClick={() => setForm({ purchase: p })} className="text-xs font-semibold text-amber-700">Sem nota anexada · anexar</button>
                )}
              </div>
            )
          })}
        </div>
      )}

      {form && <PurchaseForm purchase={form.purchase} stock={stock} suppliers={suppliers}
        onClose={() => setForm(null)} onSaved={msg => { setForm(null); toastSuccess(msg); load() }} />}
    </div>
  )
}

function InstallRow({ i, compact = false }: { i: InstalledPart; compact?: boolean }) {
  const body = (
    <>
      <p className={`${compact ? 'text-xs' : 'text-sm'} font-medium text-zinc-800`}>
        {i.client}{i.osNumber ? <span className="text-zinc-500 font-normal"> · {i.osNumber}</span> : null}
      </p>
      <p className="text-xs text-zinc-500">
        {i.quantity > 1 ? `${i.quantity}x ` : ''}{i.item_name} · <span className="font-mono">cód. {i.part_code}</span>
        {i.date ? ` · ${ptDate(i.date)}` : ''}{i.tecnico ? ` · ${i.tecnico}` : ''}
      </p>
    </>
  )
  return i.callId
    ? <Link href={`/dashboard/chamados/${i.callId}`} className={`block ${compact ? 'px-3 py-2' : 'px-4 py-3'} hover:bg-violet-50/60`}>{body}</Link>
    : <div className={compact ? 'px-3 py-2' : 'px-4 py-3'}>{body}</div>
}

function PurchaseForm({ purchase, stock, suppliers, onClose, onSaved }: {
  purchase: PartPurchase | null
  stock: StockOption[]
  suppliers: string[]
  onClose: () => void
  onSaved: (msg: string) => void
}) {
  const [stockId, setStockId] = useState(purchase?.stock_item_id ?? '')
  // Busca da peça no estoque (a lista é grande: digita parte do nome)
  const [stockQuery, setStockQuery] = useState('')
  const stockMatches = stockQuery.trim() ? stock.filter(x => norm(`${x.name} ${x.owner}`).includes(norm(stockQuery.trim()))) : []
  const [name, setName] = useState(purchase?.item_name ?? '')
  const [code, setCode] = useState(purchase?.part_code ?? '')
  const [quantity, setQuantity] = useState(String(purchase?.quantity ?? 1))
  const [cost, setCost] = useState(purchase?.unit_cost ? String(purchase.unit_cost) : '')
  const [date, setDate] = useState(purchase?.purchase_date ?? today())
  const [days, setDays] = useState<number>(purchase?.guarantee_days ?? 90)
  const [supplier, setSupplier] = useState(purchase?.supplier ?? '')
  const [invoice, setInvoice] = useState(purchase?.invoice_number ?? '')
  const [notes, setNotes] = useState(purchase?.notes ?? '')
  const [addToStock, setAddToStock] = useState(false)
  const [keep, setKeep] = useState<PurchaseFile[]>(purchase?.files ?? [])
  const [removed, setRemoved] = useState<PurchaseFile[]>([])
  const [newFiles, setNewFiles] = useState<File[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const cameraRef = useRef<HTMLInputElement>(null)
  const fileRef = useRef<HTMLInputElement>(null)

  function pickStock(id: string) {
    setStockId(id)
    const it = stock.find(s => s.id === id)
    if (it) { setName(it.name); if (!cost && it.unit_value > 0) setCost(String(it.unit_value)) }
    if (!id) setAddToStock(false)
  }

  async function save() {
    if (!name.trim()) { setError('Diga qual peça foi comprada.'); return }
    if (!date) { setError('Informe a data da compra.'); return }
    const qty = Math.max(1, Number(quantity) || 1)
    setBusy(true); setError('')
    try {
      const id = await savePurchase({
        stock_item_id: stockId || null, item_name: name, part_code: code, quantity: qty, unit_cost: Number(cost) || 0,
        purchase_date: date, supplier, invoice_number: invoice, guarantee_days: days, notes,
      }, purchase?.id)
      if (newFiles.length || removed.length) await savePurchaseFiles(id, keep, removed, newFiles)
      if (!purchase && addToStock && stockId) await adjustStockQuantity(stockId, qty)
      onSaved(purchase ? 'Compra atualizada!' : addToStock && stockId ? 'Compra registrada e somada ao estoque!' : 'Compra registrada!')
    } catch (e) {
      console.error(e)
      setError(purchaseErrorMessage(e, 'Não foi possível salvar.'))
    } finally { setBusy(false) }
  }

  const w = warrantyOf({ purchase_date: date || today(), guarantee_days: days })

  return (
    <Sheet title={purchase ? 'Editar compra' : 'Nova compra de peça'} onClose={onClose}>
      {stock.length > 0 && (
        <Field label="Peça do estoque (opcional)">
          {stockId ? (
            <div className="flex items-center justify-between gap-2 rounded-xl bg-zinc-50 border border-zinc-200 px-3 py-2.5">
              <div className="min-w-0">
                <p className="text-sm font-semibold text-zinc-800 truncate">{stock.find(x => x.id === stockId)?.name}</p>
                <p className="text-xs text-zinc-500">{stock.find(x => x.id === stockId)?.owner}</p>
              </div>
              <button type="button" onClick={() => { pickStock(''); setStockQuery('') }} className="text-xs font-semibold flex-shrink-0" style={{ color: 'var(--primary)' }}>Trocar</button>
            </div>
          ) : (
            <>
              <div className="relative">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-zinc-400" />
                <input type="search" value={stockQuery} onChange={e => setStockQuery(e.target.value)}
                  placeholder="Buscar peça do estoque..." className={`${input} pl-9`} />
              </div>
              {stockQuery.trim() && (
                <div className="mt-1.5 max-h-56 overflow-y-auto rounded-xl border border-zinc-200 bg-white divide-y divide-zinc-50">
                  {stockMatches.length === 0 ? (
                    <p className="px-3 py-3 text-xs text-zinc-400 text-center">Nenhuma peça com esse nome. Digite o nome no campo abaixo.</p>
                  ) : stockMatches.slice(0, 40).map(x => (
                    <button key={x.id} type="button" onClick={() => { pickStock(x.id); setStockQuery('') }}
                      className="w-full text-left px-3 py-2.5 hover:bg-zinc-50">
                      <p className="text-sm text-zinc-800">{x.name}</p>
                      <p className="text-[11px] text-zinc-500">{x.owner}</p>
                    </button>
                  ))}
                </div>
              )}
            </>
          )}
        </Field>
      )}
      <Field label="Peça *"><input value={name} onChange={e => setName(e.target.value)} className={input} placeholder="Ex: Motor ventilador Brastemp" /></Field>
      <Field label="Código ou nº de série da peça"><input value={code} onChange={e => setCode(e.target.value)} className={`${input} font-mono`} placeholder="O código que vem na peça ou na nota" autoCapitalize="characters" /></Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Quantidade"><input type="number" min="1" value={quantity} onChange={e => setQuantity(e.target.value)} className={input} /></Field>
        <Field label="Custo unitário (R$)"><MoneyInput min="0" step="0.01" value={cost} onChange={e => setCost(e.target.value)} className={input} placeholder="0,00" /></Field>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Data da compra *"><input type="date" value={date} onChange={e => setDate(e.target.value)} className={input} /></Field>
        <Field label="Nº da nota"><input value={invoice} onChange={e => setInvoice(e.target.value)} className={input} inputMode="numeric" /></Field>
      </div>
      <Field label="Loja / fornecedor">
        <input value={supplier} onChange={e => setSupplier(e.target.value)} className={input} list="part-suppliers" placeholder="Onde comprou" />
        <datalist id="part-suppliers">{suppliers.map(s => <option key={s} value={s} />)}</datalist>
      </Field>
      {suppliers.length > 0 && !supplier && (
        <div className="flex flex-wrap gap-1.5 -mt-1">
          {suppliers.slice(0, 6).map(s => (
            <button key={s} type="button" onClick={() => setSupplier(s)} className="text-xs font-medium px-2.5 py-1 rounded-lg bg-zinc-100 text-zinc-600">{s}</button>
          ))}
        </div>
      )}
      <Field label="Garantia do fornecedor">
        <div className="flex flex-wrap gap-1.5">
          {GUARANTEES.map(([d, l]) => (
            <button key={d} type="button" onClick={() => setDays(d)}
              className={`text-xs font-semibold px-3 py-2 rounded-xl border ${days === d ? 'text-white border-transparent' : 'bg-white text-zinc-600 border-zinc-200'}`}
              style={days === d ? { background: 'var(--primary)' } : {}}>{l}</button>
          ))}
        </div>
        <p className="text-xs text-zinc-500 mt-1.5">Vale até <b>{ptDate(w.until)}</b></p>
      </Field>
      <Field label="Nota fiscal (foto ou PDF do e-mail)">
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={() => cameraRef.current?.click()} className="flex items-center gap-1.5 px-3 py-2 rounded-xl text-sm font-medium bg-orange-50 border border-orange-200 text-orange-600"><Camera className="w-4 h-4" /> Fotografar nota</button>
          <button type="button" onClick={() => fileRef.current?.click()} className="flex items-center gap-1.5 px-3 py-2 rounded-xl text-sm font-medium bg-zinc-50 border border-zinc-200 text-zinc-600"><Paperclip className="w-4 h-4" /> Anexar PDF / foto</button>
        </div>
        <input ref={cameraRef} type="file" accept="image/*" capture="environment" className="hidden" onChange={e => { const l = Array.from(e.target.files ?? []); setNewFiles(p => [...p, ...l]); e.target.value = '' }} />
        <input ref={fileRef} type="file" accept="image/*,application/pdf,.pdf" multiple className="hidden" onChange={e => { const l = Array.from(e.target.files ?? []); setNewFiles(p => [...p, ...l]); e.target.value = '' }} />
        {(keep.length > 0 || newFiles.length > 0) && (
          <div className="mt-2 space-y-1.5">
            {keep.map(f => (
              <div key={f.path} className="flex items-center justify-between gap-2 text-xs bg-zinc-50 border border-zinc-100 rounded-lg px-3 py-2">
                <span className="truncate flex items-center gap-1.5"><FileText className="w-3.5 h-3.5 flex-shrink-0" /> {f.name}</span>
                <button type="button" aria-label="Tirar arquivo" onClick={() => { setKeep(k => k.filter(x => x.path !== f.path)); setRemoved(r => [...r, f]) }} className="text-red-400"><X className="w-4 h-4" /></button>
              </div>
            ))}
            {newFiles.map((f, i) => (
              <div key={`${f.name}-${i}`} className="flex items-center justify-between gap-2 text-xs bg-emerald-50 border border-emerald-100 rounded-lg px-3 py-2">
                <span className="truncate flex items-center gap-1.5"><FileText className="w-3.5 h-3.5 flex-shrink-0" /> {f.name} <span className="text-emerald-600">(nova)</span></span>
                <button type="button" aria-label="Tirar arquivo" onClick={() => setNewFiles(l => l.filter((_, j) => j !== i))} className="text-red-400"><X className="w-4 h-4" /></button>
              </div>
            ))}
          </div>
        )}
      </Field>
      <Field label="Observação"><textarea rows={2} value={notes} onChange={e => setNotes(e.target.value)} className={`${input} resize-none`} placeholder="Ex: vendedor João, pedido 4521..." /></Field>
      {!purchase && stockId && (
        <label className="flex items-center gap-3 p-3 border border-zinc-200 rounded-xl cursor-pointer">
          <input type="checkbox" checked={addToStock} onChange={e => setAddToStock(e.target.checked)} className="w-5 h-5 accent-orange-500" />
          <span className="text-sm text-zinc-700">Somar {Math.max(1, Number(quantity) || 1)} un. no estoque de &quot;{stock.find(s => s.id === stockId)?.name}&quot; ({stock.find(s => s.id === stockId)?.owner})</span>
        </label>
      )}
      {error && <p className="text-sm text-red-500">{error}</p>}
      <div className="grid grid-cols-2 gap-2 pt-1">
        <button type="button" onClick={onClose} disabled={busy} className="py-3 rounded-xl text-sm font-semibold bg-zinc-100 text-zinc-600">Cancelar</button>
        <button type="button" onClick={save} disabled={busy} className="py-3 rounded-xl text-sm font-bold text-white flex items-center justify-center gap-2 disabled:opacity-60" style={{ background: 'var(--primary)' }}>
          {busy && <Loader2 className="w-4 h-4 animate-spin" />} Salvar
        </button>
      </div>
    </Sheet>
  )
}
