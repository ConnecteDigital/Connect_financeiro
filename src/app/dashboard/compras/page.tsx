'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { usePhotoEditor } from '@/components/PhotoEditor'
import Link from 'next/link'
import { ArrowLeft, Plus, Search, X, Pencil, Trash2, FileText, Camera, Paperclip, ShieldCheck, ShieldOff, Loader2, Receipt, Wrench, FileUp, PackageCheck } from 'lucide-react'
import { useTenant } from '@/lib/tenant-context'
import { ptDate } from '@/lib/period'
import { getStockItems, adjustStockQuantity } from '@/lib/db/stock'
import { getAuxiliaries } from '@/lib/db/auxiliaries'
import MoneyInput from '@/components/MoneyInput'
import { Sheet, Field, input } from '@/components/LojaModals'
import { toastSuccess, toastError } from '@/components/Toast'
import {
  getPurchases, savePurchase, savePurchaseFiles, setPurchaseFiles, deletePurchase, purchaseFileUrl, purchaseErrorMessage, warrantyOf, getInstalledParts, setManualUses,
  type PartPurchase, type PurchaseFile, type InstalledPart, type ManualUse,
} from '@/lib/db/part-purchases'
import { getClients } from '@/lib/db/clients'
import { splitCodes } from '@/lib/part-codes'
import { allocate, codeKey, manualInstall } from '@/lib/purchase-allocation'
import { parseNfeXml } from '@/lib/nfe-xml'

const fmt = (v: number) => `R$ ${Number(v || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}`
const norm = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` }
const GUARANTEES = [[30, '30 dias'], [60, '60 dias'], [90, '90 dias'], [180, '6 meses'], [365, '1 ano']] as const

interface StockOption { id: string; name: string; owner: string; unit_value: number }

function WarrantyBadge({ p, small = false }: { p: Pick<PartPurchase, 'purchase_date' | 'guarantee_days'>; small?: boolean }) {
  const w = warrantyOf(p)
  return (
    <span className={`font-semibold inline-flex items-center gap-1 rounded-lg ${small ? 'text-[11px] px-1.5 py-0.5' : 'text-xs px-2 py-1'} ${w.active ? 'bg-emerald-50 text-emerald-700' : 'bg-zinc-100 text-zinc-500'}`}>
      {w.active ? <ShieldCheck className="w-3.5 h-3.5" /> : <ShieldOff className="w-3.5 h-3.5" />}
      {w.active
        ? `Na garantia até ${ptDate(w.until)}${small ? '' : ` (${w.daysLeft === 0 ? 'último dia' : `faltam ${w.daysLeft} dia${w.daysLeft !== 1 ? 's' : ''}`})`}`
        : `Saiu da garantia em ${ptDate(w.until)}`}
    </span>
  )
}

// Compras de peças: onde e quando comprou, a nota e até quando vale a
// garantia do fornecedor. Cada compra mostra as peças disponíveis e as já
// instaladas (cliente, data, OS). Busca pelo código, nome, loja ou nota.
export default function ComprasPage() {
  const { tenant, isTecnico, loading: tenantLoading } = useTenant()
  const enabled = tenant?.call_form_config?.part_purchases === true && !isTecnico
  const [list, setList] = useState<PartPurchase[] | null>(null)
  const [error, setError] = useState('')
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<'todas' | 'garantia' | 'vencidas'>('todas')
  // Compras com todas as peças já instaladas vão pra aba "Usadas" (não acumula na lista)
  const [tab, setTab] = useState<'mao' | 'usadas'>('mao')
  const [form, setForm] = useState<{ purchase: PartPurchase | null } | null>(null)
  // "Usei por fora / em outro cliente": peça da nota trocada fora de uma OS
  const [useFor, setUseFor] = useState<PartPurchase | null>(null)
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

  const all = useMemo(() => list ?? [], [list])
  const suppliers = useMemo(() => Array.from(new Set(all.map(p => p.supplier?.trim()).filter(Boolean) as string[])).sort(), [all])
  // Código → nome da peça (pra preencher sozinho quando o código já foi usado)
  const knownNames = useMemo(() => {
    const m = new Map<string, string>()
    for (const p of [...all].reverse()) for (const c of splitCodes(p.part_code)) m.set(codeKey(c), p.item_name)
    return m
  }, [all])
  // Qual nota é de cada peça instalada, e o que ainda está disponível em cada compra
  const alloc = useMemo(() => allocate(all, installed), [all, installed])
  // Arquivos usados por mais de uma compra (mesma nota): não apaga do armazenamento
  const sharedPaths = (except: string) => new Set(all.filter(p => p.id !== except).flatMap(p => p.files.map(f => f.path)))

  const usedUp = (p: PartPurchase) => { const u = alloc.byPurchase.get(p.id); return !!u && u.available.length === 0 && u.used.length > 0 }
  const usedList = all.filter(usedUp)
  const handList = all.filter(p => !usedUp(p))
  const tabList = tab === 'usadas' ? usedList : handList

  const q = norm(query.trim())
  const matches = (p: PartPurchase) => !q || norm([p.item_name, p.part_code, p.supplier, p.invoice_number, p.notes].filter(Boolean).join(' ')).includes(q)
  const inFilter = (p: PartPurchase) => {
    const w = warrantyOf(p)
    if (filter === 'garantia' && !w.active) return false
    if (filter === 'vencidas' && w.active) return false
    return true
  }
  const shown = tabList.filter(p => inFilter(p) && matches(p))
  // Na busca: avisa se tem resultado na outra aba
  const otherHits = q ? (tab === 'usadas' ? handList : usedList).filter(p => inFilter(p) && matches(p)).length : 0
  const activeCount = tabList.filter(p => warrantyOf(p).active).length
  // Busca: as instaladas pelo técnico e as usadas por fora
  const manualInstalls = all.flatMap(p => (p.manual_uses ?? []).map(m => manualInstall(p, m)))
  const installedShown = q ? [...installed, ...manualInstalls].filter(i => norm(`${i.part_code} ${i.item_name} ${i.client} ${i.manual?.reason ?? ''} ${i.manual?.notes ?? ''}`).includes(q)) : []
  const totals = shown.reduce((t, p) => { const u = alloc.byPurchase.get(p.id); return { avail: t.avail + (u?.available.length ?? 0), used: t.used + (u?.used.length ?? 0) } }, { avail: 0, used: 0 })

  async function undoManual(p: PartPurchase, useId: string) {
    const m = (p.manual_uses ?? []).find(x => x.id === useId)
    if (!m || !confirm(`Desfazer "${m.reason}" — ${m.client}? A peça volta pra Disponíveis${m.stock_taken > 0 ? ' e pro estoque' : ''}.`)) return
    try {
      await setManualUses(p.id, (p.manual_uses ?? []).filter(x => x.id !== useId))
      if (m.stock_taken > 0 && p.stock_item_id) await adjustStockQuantity(p.stock_item_id, m.stock_taken)
      toastSuccess('Desfeito: a peça voltou pra Disponíveis')
      load()
    } catch (e) { console.error(e); toastError(purchaseErrorMessage(e, 'Não foi possível desfazer.')) }
  }

  async function remove(p: PartPurchase) {
    if (!confirm(`Apagar a compra de "${p.item_name}"${p.invoice_number ? ` (nota ${p.invoice_number})` : ''}?`)) return
    try { await deletePurchase(p, sharedPaths(p.id)); toastSuccess('Compra apagada'); load() }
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
          <Plus className="w-4 h-4" /> Nota
        </button>
      </div>

      {error && <p className="text-sm text-red-600 bg-red-50 border border-red-200 rounded-xl px-4 py-3">{error}</p>}

      <div className="relative">
        <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-zinc-400" />
        <input type="search" value={query} onChange={e => setQuery(e.target.value)} placeholder="Código da peça, nome, loja ou nº da nota..."
          className="w-full pl-9 pr-9 py-3 bg-white border border-zinc-200 rounded-xl text-sm shadow-sm focus:outline-none focus:ring-2 focus:ring-[var(--primary)]" />
        {query && <button type="button" aria-label="Limpar busca" onClick={() => setQuery('')} className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5 text-zinc-400"><X className="w-4 h-4" /></button>}
      </div>

      <div className="grid grid-cols-2 gap-2">
        {([['mao', `Na mão (${handList.length})`, PackageCheck, 'emerald'], ['usadas', `Usadas (${usedList.length})`, Wrench, 'violet']] as const).map(([v, l, Icon, c]) => (
          <button key={v} type="button" onClick={() => setTab(v)}
            className={`flex items-center justify-center gap-1.5 py-2.5 rounded-xl text-sm font-semibold border transition ${tab === v
              ? (c === 'emerald' ? 'bg-emerald-600 border-emerald-600 text-white shadow-sm' : 'bg-violet-600 border-violet-600 text-white shadow-sm')
              : 'bg-white border-zinc-200 text-zinc-600'}`}>
            <Icon className="w-4 h-4" /> {l}
          </button>
        ))}
      </div>

      <div className="flex bg-zinc-100 rounded-xl p-1">
        {([['todas', `Todas (${tabList.length})`], ['garantia', `Na garantia (${activeCount})`], ['vencidas', `Vencidas (${tabList.length - activeCount})`]] as const).map(([v, l]) => (
          <button key={v} type="button" onClick={() => setFilter(v)}
            className={`flex-1 py-2 rounded-lg text-xs sm:text-sm font-semibold transition ${filter === v ? 'bg-white text-zinc-900 shadow-sm' : 'text-zinc-500'}`}>{l}</button>
        ))}
      </div>

      {otherHits > 0 && (
        <button type="button" onClick={() => setTab(tab === 'usadas' ? 'mao' : 'usadas')}
          className="w-full text-left text-xs font-semibold px-3 py-2.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-800">
          Mais {otherHits} compra{otherHits === 1 ? '' : 's'} com essa busca na aba {tab === 'usadas' ? '"Na mão"' : '"Usadas"'} · ver
        </button>
      )}

      {q && shown.length > 0 && (
        <p className="text-xs text-zinc-600 px-1"><b className="text-emerald-700">{totals.avail} disponíve{totals.avail === 1 ? 'l' : 'is'}</b> · <b className="text-violet-700">{totals.used} já usada{totals.used === 1 ? '' : 's'}</b></p>
      )}

      {/* Busca: a peça instalada no cliente (código digitado pelo técnico) e a nota dela */}
      {installedShown.length > 0 && (
        <div className="bg-white rounded-2xl border border-violet-100 shadow-sm overflow-hidden">
          <p className="px-4 py-2.5 text-sm font-semibold text-violet-800 bg-violet-50 border-b border-violet-100 flex items-center gap-1.5">
            <Wrench className="w-4 h-4" /> Instalada no cliente ({installedShown.length})
          </p>
          <div className="divide-y divide-zinc-50">
            {installedShown.slice(0, 30).map(i => <InstallRow key={i.id} i={i} notas={alloc.notasOfInstall.get(i.id) ?? []} showNota />)}
          </div>
        </div>
      )}

      {list === null ? (
        <div className="space-y-2">{[...Array(3)].map((_, i) => <div key={i} className="h-24 bg-zinc-100 rounded-2xl animate-pulse" />)}</div>
      ) : shown.length === 0 ? (
        <div className="text-center py-12 bg-white rounded-2xl border border-zinc-100 text-zinc-400">
          <Receipt className="w-10 h-10 mx-auto mb-2 opacity-30" />
          <p className="text-sm">{query || filter !== 'todas' ? 'Nenhuma compra encontrada'
            : tab === 'usadas' ? 'Nenhuma compra com todas as peças usadas ainda'
            : all.length ? 'Nenhuma peça na mão: todas já foram usadas' : 'Nenhuma nota registrada ainda'}</p>
          {!query && filter === 'todas' && tab === 'mao' && !all.length && (
            <button type="button" onClick={() => setForm({ purchase: null })} className="mt-2 text-sm font-semibold" style={{ color: 'var(--primary)' }}>Registrar a primeira nota</button>
          )}
        </div>
      ) : (
        <div className="space-y-2.5">
          {shown.map(p => {
            const units = alloc.byPurchase.get(p.id)
            const serials = splitCodes(p.part_code).length > 1
            return (
              <div key={p.id} className="bg-white rounded-2xl border border-zinc-100 shadow-sm p-4 space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-zinc-900 break-words">{p.quantity > 1 ? `${p.quantity}x ` : ''}{p.item_name}</p>
                    {p.part_code && !serials && <p className="text-xs font-mono font-semibold text-zinc-700 mt-0.5">Código: {p.part_code}</p>}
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
                <WarrantyBadge p={p} />
                {p.notes && <p className="text-xs text-zinc-500 whitespace-pre-line">{p.notes}</p>}

                {/* Disponíveis e já usadas */}
                {units && (
                  <div className={`grid gap-2 ${tab === 'usadas' ? '' : 'sm:grid-cols-2'}`}>
                    {tab !== 'usadas' && <div className="rounded-xl bg-emerald-50/60 border border-emerald-100 px-3 py-2">
                      <p className="text-[11px] font-semibold text-emerald-800 uppercase tracking-wide flex items-center gap-1"><PackageCheck className="w-3.5 h-3.5" /> Disponíveis ({units.available.length})</p>
                      {serials && units.available.length > 0 ? (
                        <div className="flex flex-wrap gap-1 mt-1">
                          {units.available.map((c, i) => <span key={`${c}-${i}`} className="text-[11px] font-mono font-semibold px-1.5 py-0.5 rounded bg-white border border-emerald-200 text-emerald-800">{c}</span>)}
                        </div>
                      ) : (
                        <p className="text-xs text-emerald-800 mt-0.5">{units.available.length ? `${units.available.length} de ${units.total} na mão` : 'Nenhuma: todas já foram usadas'}</p>
                      )}
                      {units.available.length > 0 && (
                        <button type="button" onClick={() => setUseFor(p)}
                          className="mt-2 w-full flex items-center justify-center gap-1.5 text-xs font-semibold px-2.5 py-2 rounded-lg bg-white border border-emerald-200 text-emerald-800 hover:bg-emerald-50">
                          <Wrench className="w-3.5 h-3.5" /> Usei por fora / em outro cliente
                        </button>
                      )}
                    </div>}
                    <div className="rounded-xl bg-violet-50/60 border border-violet-100 overflow-hidden">
                      <p className="px-3 pt-2 text-[11px] font-semibold text-violet-800 uppercase tracking-wide flex items-center gap-1"><Wrench className="w-3.5 h-3.5" /> {tab === 'usadas' ? `Todas usadas (${units.used.length} de ${units.total})` : `Já usadas (${units.used.length})`}</p>
                      {units.used.length === 0
                        ? <p className="px-3 pb-2 text-xs text-violet-700">Nenhuma instalada ainda</p>
                        : units.used
                          // usada por fora com quantidade: uma linha só ("2x")
                          .filter((u, idx, arr) => !u.install.manual || arr.findIndex(x => x.install.id === u.install.id) === idx)
                          .map((u, i) => <InstallRow key={`${u.install.id}-${i}`} i={u.install} code={u.code} compact
                            onUndo={u.install.manual ? () => undoManual(p, u.install.manual!.useId) : undefined} />)}
                    </div>
                  </div>
                )}

                {p.files.length > 0 ? (
                  <div className="flex flex-wrap gap-2 pt-0.5">
                    {p.files.map(f => (
                      <a key={f.path} href={purchaseFileUrl(f.path)} target="_blank" rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 text-xs font-semibold px-3 py-2 rounded-xl bg-sky-50 text-sky-700 border border-sky-100">
                        <FileText className="w-3.5 h-3.5" /> {f.pdf ? 'Nota (PDF)' : /\.xml$/i.test(f.name) ? 'Nota (XML)' : 'Foto da nota'}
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

      {useFor && <ManualUseForm purchase={useFor} available={alloc.byPurchase.get(useFor.id)?.available ?? []}
        serials={splitCodes(useFor.part_code).length > 1} stockOwner={stock.find(s => s.id === useFor.stock_item_id)?.owner ?? null}
        onClose={() => setUseFor(null)} onSaved={msg => { setUseFor(null); toastSuccess(msg); load() }} />}

      {form && <PurchaseForm purchase={form.purchase} stock={stock} suppliers={suppliers} knownNames={knownNames}
        shared={form.purchase ? sharedPaths(form.purchase.id) : new Set()}
        onClose={() => setForm(null)} onSaved={msg => { setForm(null); toastSuccess(msg); load() }} />}
    </div>
  )
}

function InstallRow({ i, code, notas = [], compact = false, showNota = false, onUndo }: { i: InstalledPart; code?: string; notas?: PartPurchase[]; compact?: boolean; showNota?: boolean; onUndo?: () => void }) {
  const shownCode = code ?? i.part_code
  const body = (
    <>
      <p className={`${compact ? 'text-xs' : 'text-sm'} font-medium text-zinc-800`}>
        {i.manual && i.quantity > 1 ? `${i.quantity}x · ` : ''}{i.client}{i.osNumber ? <span className="text-zinc-500 font-normal"> · {i.osNumber}</span> : null}
        {i.manual && <span className="ml-1.5 px-1.5 py-0.5 rounded text-[10px] font-semibold bg-amber-100 text-amber-800 align-middle">por fora</span>}
      </p>
      <p className="text-xs text-zinc-500">
        {!compact && `${i.quantity > 1 ? `${i.quantity}x ` : ''}${i.item_name} · `}{shownCode ? <span className="font-mono">cód. {shownCode}</span> : null}
        {i.date ? `${shownCode ? ' · ' : ''}${i.manual ? 'usada' : 'instalada'} ${ptDate(i.date)}` : ''}{i.tecnico ? ` · ${i.tecnico}` : ''}
      </p>
      {i.manual && <p className="text-xs text-amber-800">{i.manual.reason}{i.manual.notes ? ` · ${i.manual.notes}` : ''}</p>}
      {showNota && (notas.length > 0 ? notas.map(n => (
        <p key={n.id} className="text-xs text-zinc-700 mt-1 flex flex-wrap items-center gap-1.5">
          <span><b>Nota {n.invoice_number || 's/ nº'}</b>{n.supplier ? ` · ${n.supplier}` : ''} · comprada {ptDate(n.purchase_date)}</span>
          <WarrantyBadge p={n} small />
        </p>
      )) : <p className="text-xs text-amber-700 mt-1">Nota não encontrada: nenhuma compra registrada com esse código antes da instalação</p>)}
    </>
  )
  if (i.callId) return <Link href={`/dashboard/chamados/${i.callId}`} className={`block ${compact ? 'px-3 py-2' : 'px-4 py-3'} hover:bg-violet-50/60`}>{body}</Link>
  return (
    <div className={`${compact ? 'px-3 py-2' : 'px-4 py-3'} flex items-start gap-2`}>
      <div className="min-w-0 flex-1">{body}</div>
      {onUndo && <button type="button" onClick={onUndo} className="text-[11px] font-semibold text-zinc-500 px-2 py-1 rounded-lg border border-zinc-200 bg-white flex-shrink-0">Desfazer</button>}
    </div>
  )
}

// "Usei por fora / em outro cliente": peça da nota trocada sem OS (ex.: troca
// em garantia sem cobrança). Registra o cliente, a data e o motivo; a peça
// sai de Disponíveis e entra em Já usadas (com "Desfazer").
const USE_REASONS = ['Troca em garantia (sem cobrança)', 'Usei em outro cliente', 'Outro motivo'] as const

function ManualUseForm({ purchase, available, serials, stockOwner, onClose, onSaved }: {
  purchase: PartPurchase
  available: string[]
  serials: boolean
  stockOwner: string | null
  onClose: () => void
  onSaved: (msg: string) => void
}) {
  const [client, setClient] = useState('')
  const [clients, setClients] = useState<string[]>([])
  const [date, setDate] = useState(today())
  const [reason, setReason] = useState<string>(USE_REASONS[0])
  const [notes, setNotes] = useState('')
  const [qty, setQty] = useState('1')
  const [codes, setCodes] = useState<string[]>(serials && available.length === 1 ? [available[0]] : [])
  const [takeStock, setTakeStock] = useState(!!purchase.stock_item_id)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    getClients().then((l: any[]) => setClients(Array.from(new Set(l.map(c => String(c.name ?? '').trim()).filter(Boolean))))).catch(() => {})
  }, [])
  const matches = client.trim().length >= 2 ? clients.filter(n => norm(n).includes(norm(client.trim()))).slice(0, 6) : []
  const count = serials ? codes.length : Math.min(Math.max(1, Math.round(Number(qty) || 1)), available.length)

  async function save() {
    if (!client.trim()) { setError('Diga em qual cliente usou a peça.'); return }
    if (serials && codes.length === 0) { setError('Escolha qual peça (nº de série) foi usada.'); return }
    if (reason === 'Outro motivo' && !notes.trim()) { setError('Escreva o motivo.'); return }
    setBusy(true); setError('')
    try {
      const stamp = Date.now().toString(36)
      const base = { client: client.trim(), date, reason, notes: notes.trim() || null }
      const added: ManualUse[] = serials
        ? codes.map((c, i) => ({ id: `${stamp}${i}`, code: c, quantity: 1, ...base, stock_taken: takeStock && purchase.stock_item_id ? 1 : 0 }))
        : [{ id: stamp, code: null, quantity: count, ...base, stock_taken: takeStock && purchase.stock_item_id ? count : 0 }]
      await setManualUses(purchase.id, [...(purchase.manual_uses ?? []), ...added])
      if (takeStock && purchase.stock_item_id) await adjustStockQuantity(purchase.stock_item_id, -count)
      onSaved(`Registrado: ${count} peça${count !== 1 ? 's' : ''} usada${count !== 1 ? 's' : ''} em ${client.trim()}`)
    } catch (e) {
      console.error(e)
      setError(purchaseErrorMessage(e, 'Não foi possível salvar.'))
    } finally { setBusy(false) }
  }

  return (
    <Sheet title="Usei por fora / em outro cliente" onClose={onClose}>
      <div className="rounded-xl bg-zinc-50 border border-zinc-100 px-3 py-2.5">
        <p className="text-sm font-semibold text-zinc-800">{purchase.item_name}</p>
        <p className="text-xs text-zinc-500">Nota {purchase.invoice_number || 's/ nº'}{purchase.supplier ? ` · ${purchase.supplier}` : ''} · {available.length} disponíve{available.length === 1 ? 'l' : 'is'}</p>
      </div>
      {serials ? (
        <Field label="Qual peça? (nº de série) *">
          <div className="flex flex-wrap gap-1.5">
            {available.map((c, i) => {
              const on = codes.includes(c)
              return (
                <button key={`${c}-${i}`} type="button" onClick={() => setCodes(prev => on ? prev.filter(x => x !== c) : [...prev, c])}
                  className={`text-xs font-mono font-semibold px-2.5 py-1.5 rounded-lg border ${on ? 'bg-emerald-600 border-emerald-600 text-white' : 'bg-white border-zinc-200 text-zinc-700'}`}>
                  {on ? '✓ ' : ''}{c}
                </button>
              )
            })}
          </div>
        </Field>
      ) : available.length > 1 && (
        <Field label="Quantidade"><input type="number" min="1" max={available.length} value={qty} onChange={e => setQty(e.target.value)} className={input} /></Field>
      )}
      <Field label="Cliente *">
        <input value={client} onChange={e => setClient(e.target.value)} className={input} placeholder="Nome do cliente" />
        {matches.length > 0 && !matches.some(n => n === client.trim()) && (
          <div className="flex flex-wrap gap-1.5 mt-1.5">
            {matches.map(n => <button key={n} type="button" onClick={() => setClient(n)} className="text-xs font-medium px-2.5 py-1 rounded-lg bg-zinc-100 text-zinc-700">{n}</button>)}
          </div>
        )}
      </Field>
      <Field label="Data"><input type="date" value={date} onChange={e => setDate(e.target.value)} className={input} /></Field>
      <Field label="Motivo">
        <div className="flex flex-wrap gap-1.5">
          {USE_REASONS.map(r => (
            <button key={r} type="button" onClick={() => setReason(r)}
              className={`text-xs font-semibold px-3 py-2 rounded-xl border ${reason === r ? 'text-white border-transparent' : 'bg-white text-zinc-600 border-zinc-200'}`}
              style={reason === r ? { background: 'var(--primary)' } : {}}>{r}</button>
          ))}
        </div>
      </Field>
      <Field label={reason === 'Outro motivo' ? 'Qual motivo? *' : 'Observação'}>
        <textarea rows={2} value={notes} onChange={e => setNotes(e.target.value)} className={`${input} resize-none`} placeholder="Ex: compressor que instalei em março deu defeito, troquei sem cobrar" />
      </Field>
      {purchase.stock_item_id && (
        <label className="flex items-center gap-2.5 cursor-pointer">
          <input type="checkbox" checked={takeStock} onChange={e => setTakeStock(e.target.checked)} className="w-4 h-4 accent-orange-500" />
          <span className="text-xs text-zinc-700">Tirar do estoque{stockOwner ? ` (${stockOwner})` : ''}</span>
        </label>
      )}
      {error && <p className="text-sm text-red-600">{error}</p>}
      <button type="button" onClick={save} disabled={busy}
        className="w-full flex items-center justify-center gap-2 py-3 rounded-xl text-sm font-bold text-white disabled:opacity-60" style={{ background: 'var(--primary)' }}>
        {busy && <Loader2 className="w-4 h-4 animate-spin" />} Registrar{count > 1 ? ` ${count} peças` : ''}
      </button>
    </Sheet>
  )
}

interface Line { key: string; stockId: string; name: string; code: string; quantity: string; cost: string; addToStock: boolean; storeCode?: string }
let lineSeq = 0
const newLine = (l: Partial<Line> = {}): Line => ({ key: `l${++lineSeq}`, stockId: '', name: '', code: '', quantity: '1', cost: '', addToStock: false, ...l })

// Busca da peça no estoque (a lista é grande: digita parte do nome)
function StockSearch({ stock, value, onPick }: { stock: StockOption[]; value: string; onPick: (id: string) => void }) {
  const [q, setQ] = useState('')
  const matches = q.trim() ? stock.filter(x => norm(`${x.name} ${x.owner}`).includes(norm(q.trim()))) : []
  const picked = stock.find(x => x.id === value)
  if (picked) {
    return (
      <div className="flex items-center justify-between gap-2 rounded-xl bg-zinc-50 border border-zinc-200 px-3 py-2">
        <div className="min-w-0">
          <p className="text-sm font-semibold text-zinc-800 truncate">{picked.name}</p>
          <p className="text-[11px] text-zinc-500">{picked.owner}</p>
        </div>
        <button type="button" onClick={() => { onPick(''); setQ('') }} className="text-xs font-semibold flex-shrink-0" style={{ color: 'var(--primary)' }}>Trocar</button>
      </div>
    )
  }
  return (
    <>
      <div className="relative">
        <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-zinc-400" />
        <input type="search" value={q} onChange={e => setQ(e.target.value)} placeholder="Buscar peça do estoque (opcional)..." className={`${input} pl-9`} />
      </div>
      {q.trim() && (
        <div className="mt-1.5 max-h-48 overflow-y-auto rounded-xl border border-zinc-200 bg-white divide-y divide-zinc-50">
          {matches.length === 0 ? (
            <p className="px-3 py-3 text-xs text-zinc-400 text-center">Nenhuma peça com esse nome no estoque.</p>
          ) : matches.slice(0, 40).map(x => (
            <button key={x.id} type="button" onClick={() => { onPick(x.id); setQ('') }} className="w-full text-left px-3 py-2 hover:bg-zinc-50">
              <p className="text-sm text-zinc-800">{x.name}</p>
              <p className="text-[11px] text-zinc-500">{x.owner}</p>
            </button>
          ))}
        </div>
      )}
    </>
  )
}

// Lançar a nota inteira de uma vez: número, data, loja, garantia e o PDF uma
// vez só, e cada peça só com código (ou nº de série) e quantidade. Ou importa
// o XML da nota e vem tudo preenchido. Editando uma compra, dá pra acrescentar
// a peça que faltou: ela entra com a mesma nota, data, loja, garantia e arquivos.
function PurchaseForm({ purchase, stock, suppliers, knownNames, shared, onClose, onSaved }: {
  purchase: PartPurchase | null
  stock: StockOption[]
  suppliers: string[]
  knownNames: Map<string, string>
  shared: Set<string>
  onClose: () => void
  onSaved: (msg: string) => void
}) {
  const [lines, setLines] = useState<Line[]>(() => [newLine(purchase ? {
    stockId: purchase.stock_item_id ?? '', name: purchase.item_name, code: purchase.part_code ?? '',
    quantity: String(purchase.quantity), cost: purchase.unit_cost ? String(purchase.unit_cost) : '',
  } : {})])
  // Editando: a 1ª linha é a compra que está sendo editada; as outras são peças novas da mesma nota
  const [editKey] = useState(() => lines[0].key)
  const isEditLine = (l: Line) => !!purchase && l.key === editKey
  const [date, setDate] = useState(purchase?.purchase_date ?? today())
  const [days, setDays] = useState<number>(purchase?.guarantee_days ?? 90)
  const [supplier, setSupplier] = useState(purchase?.supplier ?? '')
  const [invoice, setInvoice] = useState(purchase?.invoice_number ?? '')
  const [notes, setNotes] = useState(purchase?.notes ?? '')
  const [keep, setKeep] = useState<PurchaseFile[]>(purchase?.files ?? [])
  const [removed, setRemoved] = useState<PurchaseFile[]>([])
  const [newFiles, setNewFiles] = useState<File[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [xmlInfo, setXmlInfo] = useState('')
  const cameraRef = useRef<HTMLInputElement>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const xmlRef = useRef<HTMLInputElement>(null)
  // Zoom, enquadrar e cortar a foto antes de usar
  const photoEd = usePhotoEditor()

  const setLine = (key: string, patch: Partial<Line>) => setLines(prev => prev.map(l => l.key === key ? { ...l, ...patch } : l))

  function pickStock(key: string, id: string) {
    const it = stock.find(s => s.id === id)
    setLines(prev => prev.map(l => l.key !== key ? l : {
      ...l, stockId: id, addToStock: id ? l.addToStock : false,
      name: it ? it.name : l.name, cost: it && !l.cost && it.unit_value > 0 ? String(it.unit_value) : l.cost,
    }))
  }

  // Código já usado antes: o nome da peça vem sozinho
  function codeChanged(key: string, code: string) {
    setLines(prev => prev.map(l => {
      if (l.key !== key) return l
      const first = splitCodes(code)[0]
      const known = first ? knownNames.get(codeKey(first)) : undefined
      return { ...l, code, name: l.name.trim() ? l.name : (known ?? l.name) }
    }))
  }

  async function importXml(file: File) {
    setError(''); setXmlInfo('')
    try {
      const nfe = parseNfeXml(await file.text())
      if (nfe.invoice) setInvoice(nfe.invoice)
      if (nfe.date) setDate(nfe.date)
      if (nfe.supplier) setSupplier(nfe.supplier)
      setLines(nfe.lines.map(l => newLine({
        name: knownNames.get(codeKey(splitCodes(l.code)[0] ?? '')) ?? l.name,
        code: l.code, quantity: String(l.quantity), cost: l.unitCost ? String(l.unitCost) : '',
        storeCode: l.codeFrom === 'loja' ? l.code : undefined,
      })))
      setNewFiles(prev => prev.some(f => f.name === file.name) ? prev : [...prev, file])
      setXmlInfo(`Nota ${nfe.invoice} importada: ${nfe.lines.length} peça${nfe.lines.length !== 1 ? 's' : ''}. Confira os códigos e salve.`)
    } catch (e: any) {
      console.error(e)
      setError(e?.message || 'Não foi possível ler o XML da nota.')
    }
  }

  async function save() {
    if (!date) { setError('Informe a data da compra.'); return }
    const filled = lines.filter(l => l.name.trim() || l.code.trim())
    if (!filled.length) { setError('Coloque pelo menos uma peça.'); return }
    const noName = filled.findIndex(l => !l.name.trim())
    if (noName >= 0) { setError(`Diga qual é a peça ${filled.length > 1 ? `da linha ${noName + 1}` : ''}.`.replace(' .', '.')); return }
    if (purchase && filled[0]?.key !== editKey) { setError('Diga qual é a peça (a primeira).'); return }
    setBusy(true); setError('')
    try {
      const ids: string[] = []
      for (const l of filled) {
        const qty = Math.max(1, Number(l.quantity) || 1, splitCodes(l.code).length > 1 ? splitCodes(l.code).length : 1)
        ids.push(await savePurchase({
          stock_item_id: l.stockId || null, item_name: l.name, part_code: l.code, quantity: qty, unit_cost: Number(l.cost) || 0,
          purchase_date: date, supplier, invoice_number: invoice, guarantee_days: days, notes,
        }, isEditLine(l) ? purchase!.id : undefined))
        if (!isEditLine(l) && l.addToStock && l.stockId) await adjustStockQuantity(l.stockId, qty)
      }
      if (newFiles.length || removed.length) {
        const files = await savePurchaseFiles(ids[0], keep, removed, newFiles, shared)
        await setPurchaseFiles(ids.slice(1), files)
      } else if (keep.length) {
        // Peças novas da nota ficam com os mesmos arquivos
        const targets = purchase ? ids.slice(1) : ids
        if (targets.length) await setPurchaseFiles(targets, keep)
      }
      const added = purchase ? ids.length - 1 : 0
      onSaved(purchase ? `Compra atualizada!${added ? ` +${added} peça${added !== 1 ? 's' : ''} nesta nota` : ''}` : `Nota registrada: ${ids.length} peça${ids.length !== 1 ? 's' : ''}!`)
    } catch (e) {
      console.error(e)
      setError(purchaseErrorMessage(e, 'Não foi possível salvar.'))
    } finally { setBusy(false) }
  }

  const w = warrantyOf({ purchase_date: date || today(), guarantee_days: days })

  return (
    <Sheet title={purchase ? 'Editar compra' : 'Lançar nota'} onClose={onClose}>
      {!purchase && (
        <div className="rounded-xl border border-sky-100 bg-sky-50/60 p-3 space-y-1.5">
          <button type="button" onClick={() => xmlRef.current?.click()}
            className="w-full flex items-center justify-center gap-2 py-2.5 rounded-xl text-sm font-bold bg-sky-500 text-white">
            <FileUp className="w-4 h-4" /> Importar XML da nota (preenche tudo)
          </button>
          <p className="text-[11px] text-sky-800 text-center">O arquivo .xml que o fornecedor manda no e-mail junto com o PDF</p>
          <input ref={xmlRef} type="file" accept=".xml,text/xml,application/xml" className="hidden"
            onChange={e => { const f = e.target.files?.[0]; if (f) importXml(f); e.target.value = '' }} />
          {xmlInfo && <p className="text-xs font-semibold text-emerald-700 text-center">{xmlInfo}</p>}
        </div>
      )}

      <div className="grid grid-cols-2 gap-3">
        <Field label="Nº da nota"><input value={invoice} onChange={e => setInvoice(e.target.value)} className={input} inputMode="numeric" /></Field>
        <Field label="Data da compra *"><input type="date" value={date} onChange={e => setDate(e.target.value)} className={input} /></Field>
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
        <p className="text-xs text-zinc-500 mt-1.5">Vale até <b>{ptDate(w.until)}</b>{lines.length > 1 ? (purchase ? ' (esta peça e as novas)' : ' (todas as peças desta nota)') : ''}</p>
      </Field>

      {/* Peças da nota */}
      <div className="space-y-3">
        {lines.map((l, idx) => {
          const serials = splitCodes(l.code).length
          return (
            <div key={l.key} className="rounded-xl border border-zinc-200 p-3 space-y-2.5">
              <div className="flex items-center justify-between">
                <p className="text-xs font-bold text-zinc-700 uppercase tracking-wide">{purchase ? (isEditLine(l) ? 'Peça' : 'Peça nova desta nota') : `Peça ${idx + 1}`}</p>
                {!isEditLine(l) && lines.length > 1 && (
                  <button type="button" aria-label="Tirar peça" onClick={() => setLines(prev => prev.filter(x => x.key !== l.key))} className="p-1 text-red-400"><Trash2 className="w-4 h-4" /></button>
                )}
              </div>
              <Field label="Código ou nº de série">
                <input value={l.code} onChange={e => codeChanged(l.key, e.target.value)} className={`${input} font-mono`}
                  placeholder="O código da peça (o mesmo da nota)" autoCapitalize="characters" autoCorrect="off" spellCheck={false} />
                {l.storeCode && l.code === l.storeCode && (
                  <p className="text-[11px] font-semibold text-amber-700 mt-1">A nota não trouxe o código original desta peça: esse é o código da loja. Troque pelo código da caixa/peça (o que o técnico vai digitar).</p>
                )}
                <p className="text-[11px] text-zinc-500 mt-1">
                  {serials > 1 ? `${serials} números de série: uma peça cada.` : 'Peças com nº de série (ex.: compressor): coloque os números separados por "/", como vem na nota.'}
                </p>
              </Field>
              <div className="grid grid-cols-2 gap-2.5">
                <Field label="Quantidade"><input type="number" min="1" value={serials > 1 ? String(serials) : l.quantity} disabled={serials > 1}
                  onChange={e => setLine(l.key, { quantity: e.target.value })} className={`${input} disabled:bg-zinc-50`} /></Field>
                <Field label="Custo unit. (R$)"><MoneyInput min="0" step="0.01" value={l.cost} onChange={e => setLine(l.key, { cost: e.target.value })} className={input} placeholder="0,00" /></Field>
              </div>
              <Field label="Peça *"><input value={l.name} onChange={e => setLine(l.key, { name: e.target.value })} className={input} placeholder="Ex: Compressor Embraco 1/4" /></Field>
              {stock.length > 0 && <StockSearch stock={stock} value={l.stockId} onPick={id => pickStock(l.key, id)} />}
              {!isEditLine(l) && l.stockId && (
                <label className="flex items-center gap-2.5 cursor-pointer">
                  <input type="checkbox" checked={l.addToStock} onChange={e => setLine(l.key, { addToStock: e.target.checked })} className="w-4 h-4 accent-orange-500" />
                  <span className="text-xs text-zinc-700">Somar no estoque ({stock.find(s => s.id === l.stockId)?.owner})</span>
                </label>
              )}
            </div>
          )
        })}
        <button type="button" onClick={() => setLines(prev => [...prev, newLine()])}
          className="w-full flex items-center justify-center gap-1.5 py-2.5 rounded-xl text-sm font-semibold border border-dashed border-zinc-300 text-zinc-600">
          <Plus className="w-4 h-4" /> {purchase ? 'Esqueceu uma peça? Adicionar outra desta nota' : 'Outra peça desta nota'}
        </button>
      </div>

      <Field label="Nota fiscal (foto ou PDF do e-mail)">
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={() => cameraRef.current?.click()} className="flex items-center gap-1.5 px-3 py-2 rounded-xl text-sm font-medium bg-orange-50 border border-orange-200 text-orange-600"><Camera className="w-4 h-4" /> Fotografar nota</button>
          <button type="button" onClick={() => fileRef.current?.click()} className="flex items-center gap-1.5 px-3 py-2 rounded-xl text-sm font-medium bg-zinc-50 border border-zinc-200 text-zinc-600"><Paperclip className="w-4 h-4" /> Anexar PDF / foto</button>
        </div>
        <input ref={cameraRef} type="file" accept="image/*" capture="environment" className="hidden" onChange={photoEd.onChange(l => setNewFiles(p => [...p, ...l]))} />
        <input ref={fileRef} type="file" accept="image/*,application/pdf,.pdf" multiple className="hidden" onChange={photoEd.onChange(l => setNewFiles(p => [...p, ...l]))} />
        {photoEd.element}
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
      {error && <p className="text-sm text-red-500">{error}</p>}
      <div className="grid grid-cols-2 gap-2 pt-1">
        <button type="button" onClick={onClose} disabled={busy} className="py-3 rounded-xl text-sm font-semibold bg-zinc-100 text-zinc-600">Cancelar</button>
        <button type="button" onClick={save} disabled={busy} className="py-3 rounded-xl text-sm font-bold text-white flex items-center justify-center gap-2 disabled:opacity-60" style={{ background: 'var(--primary)' }}>
          {busy && <Loader2 className="w-4 h-4 animate-spin" />} Salvar{!purchase && lines.length > 1 ? ` ${lines.length} peças` : ''}
        </button>
      </div>
    </Sheet>
  )
}
