'use client'

import { useEffect, useMemo, useState } from 'react'
import { BookOpen, Plus, Trash2, Loader2 } from 'lucide-react'
import MoneyInput from '@/components/MoneyInput'
import { getCatalog, addToCatalog, removeFromCatalog, updateCatalog, type CatalogService } from '@/lib/db/shop-orders'
import { EQUIPMENT_TYPES } from '@/lib/db/loja'
import { toastSuccess, toastError } from '@/components/Toast'

const fmt = (v: number) => `R$ ${Number(v || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}`
const ALL = '' // sem aparelho = vale pra todos

// Ajustes da Loja: serviços do catálogo separados por aparelho (ex.:
// "Centrifugação" só em Máquina de lavar, não aparece no pedido de geladeira)
export default function LojaCatalogSettings() {
  const [list, setList] = useState<CatalogService[] | null>(null)
  const [name, setName] = useState('')
  const [price, setPrice] = useState('')
  const [appliance, setAppliance] = useState(ALL)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const load = () => getCatalog().then(setList).catch(e => { console.error(e); setList([]) })
  useEffect(() => { load() }, [])

  const appliances = useMemo(() => Array.from(new Set([
    ...EQUIPMENT_TYPES, ...(list ?? []).map(c => c.appliance ?? '').filter(Boolean),
  ])), [list])

  const groups = useMemo(() => {
    const m = new Map<string, CatalogService[]>()
    for (const c of list ?? []) {
      const k = c.appliance || ALL
      if (!m.has(k)) m.set(k, [])
      m.get(k)!.push(c)
    }
    return Array.from(m.entries()).sort(([a], [b]) => (a === ALL ? 1 : b === ALL ? -1 : a.localeCompare(b)))
  }, [list])

  async function add() {
    if (!name.trim()) { setError('Digite o nome do serviço.'); return }
    setBusy(true); setError('')
    try {
      await addToCatalog({ description: name.trim(), unit: 'un.', unit_price: Number(price) || 0, quantity: 1 } as any, appliance || null)
      setName(''); setPrice('')
      toastSuccess('Serviço cadastrado')
      load()
    } catch (e: any) {
      console.error(e)
      setError(/appliance/.test(e?.message ?? '') ? 'Falta rodar a migration_v52.sql no Supabase.' : 'Não foi possível cadastrar.')
    } finally { setBusy(false) }
  }

  async function move(c: CatalogService, to: string) {
    try {
      await updateCatalog(c.id, { appliance: to || null })
      setList(prev => (prev ?? []).map(x => x.id === c.id ? { ...x, appliance: to || null } : x))
    } catch (e) { console.error(e); toastError('Não foi possível mudar o aparelho.') }
  }

  async function remove(c: CatalogService) {
    if (!confirm(`Apagar o serviço "${c.name}" do catálogo?`)) return
    await removeFromCatalog(c.id).catch(console.error)
    load()
  }

  const selectCls = 'input-field py-2 text-sm'

  return (
    <div className="rounded-xl border p-6 space-y-4" style={{ background: 'var(--surface)', borderColor: 'var(--border)', boxShadow: 'var(--shadow-sm)' }}>
      <div className="flex items-center gap-2 border-b pb-3" style={{ borderColor: 'var(--border)' }}>
        <BookOpen className="w-5 h-5" style={{ color: 'var(--primary)' }} />
        <div>
          <h2 className="font-semibold" style={{ color: 'var(--text-primary)' }}>Serviços por aparelho</h2>
          <p className="text-xs" style={{ color: 'var(--text-tertiary)' }}>No pedido aparecem só os serviços do aparelho escolhido (e os de &quot;Todos os aparelhos&quot;).</p>
        </div>
      </div>

      {/* Cadastrar */}
      <div className="space-y-2">
        <input value={name} onChange={e => setName(e.target.value)} placeholder="Nome do serviço (ex: Troca de rolamento)" className={selectCls} />
        <div className="grid grid-cols-2 gap-2">
          <MoneyInput inputMode="decimal" min="0" step="0.01" value={price} onChange={e => setPrice(e.target.value)} placeholder="Valor (R$)" className={selectCls} />
          <select value={appliance} onChange={e => setAppliance(e.target.value)} className={selectCls}>
            <option value={ALL}>Todos os aparelhos</option>
            {appliances.map(a => <option key={a} value={a}>{a}</option>)}
          </select>
        </div>
        {error && <p className="text-sm text-red-500">{error}</p>}
        <button type="button" onClick={add} disabled={busy} className="btn-primary text-sm px-4 py-2.5 w-full flex items-center justify-center gap-2">
          {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />} Cadastrar serviço
        </button>
      </div>

      {/* Lista por aparelho */}
      {list === null ? (
        <div className="flex justify-center py-6"><Loader2 className="w-5 h-5 animate-spin" style={{ color: 'var(--text-tertiary)' }} /></div>
      ) : list.length === 0 ? (
        <p className="text-sm text-center py-4" style={{ color: 'var(--text-tertiary)' }}>Nenhum serviço no catálogo ainda.</p>
      ) : groups.map(([group, items]) => (
        <div key={group || 'todos'} className="space-y-1.5">
          <p className="text-xs font-semibold uppercase tracking-wide" style={{ color: 'var(--text-secondary)' }}>{group || 'Todos os aparelhos'} ({items.length})</p>
          {items.map(c => (
            <div key={c.id} className="flex items-center gap-2 rounded-xl px-3 py-2" style={{ background: 'var(--surface-secondary)' }}>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium truncate" style={{ color: 'var(--text-primary)' }}>{c.name}</p>
                <p className="text-xs" style={{ color: 'var(--text-tertiary)' }}>{fmt(c.unit_price)}</p>
              </div>
              <select value={c.appliance ?? ALL} onChange={e => move(c, e.target.value)} aria-label="Aparelho do serviço"
                className="text-xs rounded-lg px-2 py-1.5 max-w-[9.5rem]" style={{ background: 'var(--surface)', border: '1px solid var(--border)', color: 'var(--text-primary)' }}>
                <option value={ALL}>Todos</option>
                {appliances.map(a => <option key={a} value={a}>{a}</option>)}
              </select>
              <button type="button" aria-label="Apagar serviço" onClick={() => remove(c)} className="p-1.5 text-red-400"><Trash2 className="w-4 h-4" /></button>
            </div>
          ))}
        </div>
      ))}
    </div>
  )
}
