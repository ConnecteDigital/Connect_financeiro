'use client'

import { useState, useEffect, useMemo } from 'react'
import Link from 'next/link'
import { createClient } from '@/lib/supabase/client'
import { FileText, Plus, Loader2, ChevronLeft, ChevronRight, Search, X, Trash2 } from 'lucide-react'
import { useTenant } from '@/lib/tenant-context'
import { toastSuccess, toastError } from '@/components/Toast'

interface Quote {
  id: string
  quote_number: string | null
  client_name: string
  total: number
  status: string
  created_at: string
  valid_until: string | null
}

const STATUS: Record<string, { label: string; bg: string; color: string }> = {
  pendente: { label: 'Pendente', bg: 'rgba(245,158,11,0.12)', color: '#d97706' },
  aprovado: { label: 'Aprovado', bg: 'rgba(16,185,129,0.12)', color: '#059669' },
  recusado: { label: 'Recusado', bg: 'rgba(239,68,68,0.1)', color: '#dc2626' },
  expirado: { label: 'Expirado', bg: 'rgba(113,113,122,0.12)', color: '#71717a' },
}
const statusOf = (s: string) => STATUS[s] ?? STATUS.pendente

const fmt = (n: number) => new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(n)
const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

// Orçamentos do mês (o atual por padrão; os anteriores pela seta ‹)
export default function OrcamentosPage() {
  const { tenant } = useTenant()
  const [quotes, setQuotes] = useState<Quote[] | null>(null)
  const [filter, setFilter] = useState('todos')
  const [offset, setOffset] = useState(0)
  const [query, setQuery] = useState('')
  const [deleting, setDeleting] = useState<string | null>(null)

  const month = useMemo(() => {
    const now = new Date()
    const first = new Date(now.getFullYear(), now.getMonth() + offset, 1)
    const next = new Date(now.getFullYear(), now.getMonth() + offset + 1, 1)
    return { start: ymd(first), end: ymd(next), label: first.toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' }) }
  }, [offset])

  useEffect(() => {
    if (!tenant?.id) return
    setQuotes(null)
    createClient().from('quotes').select('id, quote_number, client_name, total, status, created_at, valid_until')
      .eq('tenant_id', tenant.id)
      .gte('created_at', `${month.start}T00:00:00-03:00`)
      .lt('created_at', `${month.end}T00:00:00-03:00`)
      .order('created_at', { ascending: false })
      .then(({ data, error }) => {
        if (error) console.error(error)
        setQuotes(data ?? [])
      })
  }, [tenant?.id, month.start, month.end])

  async function remove(q: Quote) {
    if (!confirm(`Apagar o orçamento ${q.quote_number ?? ''} de ${q.client_name}? Isso não pode ser desfeito.`)) return
    setDeleting(q.id)
    const { error } = await createClient().from('quotes').delete().eq('id', q.id)
    setDeleting(null)
    if (error) { console.error(error); toastError('Não foi possível apagar o orçamento.'); return }
    setQuotes(prev => (prev ?? []).filter(x => x.id !== q.id))
    toastSuccess('Orçamento apagado')
  }

  const all = quotes ?? []
  const counts = ['todos', 'pendente', 'aprovado', 'recusado'].map(f => {
    const list = f === 'todos' ? all : all.filter(q => q.status === f)
    return { f, n: list.length, total: list.reduce((s, q) => s + Number(q.total || 0), 0) }
  })
  const q = norm(query.trim())
  const filtered = all.filter(x =>
    (filter === 'todos' || x.status === filter) &&
    (!q || norm(`${x.client_name} ${x.quote_number ?? ''}`).includes(q)))

  return (
    <div className="max-w-3xl mx-auto space-y-4">
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-2xl font-bold" style={{ color: 'var(--text-primary)' }}>Orçamentos</h1>
          <p className="text-sm" style={{ color: 'var(--text-secondary)' }}>Propostas enviadas aos clientes</p>
        </div>
        <Link href="/dashboard/orcamentos/novo" className="btn-primary text-sm px-4 py-2.5 flex items-center gap-2 flex-shrink-0">
          <Plus className="w-4 h-4" /> Novo
        </Link>
      </div>

      {/* Mês */}
      <div className="flex items-center justify-between rounded-2xl px-3 py-2" style={{ background: 'var(--surface)', border: '1px solid var(--border)' }}>
        <button type="button" aria-label="Mês anterior" onClick={() => setOffset(o => o - 1)} className="p-1.5 rounded-lg" style={{ color: 'var(--text-secondary)' }}><ChevronLeft className="w-5 h-5" /></button>
        <p className="text-sm font-semibold capitalize" style={{ color: 'var(--text-primary)' }}>{offset === 0 ? `Este mês · ${month.label}` : month.label}</p>
        <button type="button" aria-label="Próximo mês" onClick={() => setOffset(o => Math.min(0, o + 1))} disabled={offset === 0} className="p-1.5 rounded-lg disabled:opacity-30" style={{ color: 'var(--text-secondary)' }}><ChevronRight className="w-5 h-5" /></button>
      </div>

      {/* Situação: toca pra filtrar */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
        {counts.map(({ f, n, total }) => {
          const active = filter === f
          const st = f === 'todos' ? null : statusOf(f)
          return (
            <button key={f} type="button" onClick={() => setFilter(active && f !== 'todos' ? 'todos' : f)}
              className="text-left rounded-2xl px-3 py-2.5 transition"
              style={{ background: 'var(--surface)', border: `1px solid ${active ? 'var(--primary)' : 'var(--border)'}`, boxShadow: active ? '0 0 0 1px var(--primary)' : undefined }}>
              <p className="text-xs font-semibold flex items-center gap-1.5" style={{ color: st?.color ?? 'var(--text-secondary)' }}>
                <span className="w-2 h-2 rounded-full" style={{ background: st?.color ?? 'var(--text-tertiary)' }} />
                {f === 'todos' ? 'Todos' : st!.label}
              </p>
              <p className="text-xl font-bold" style={{ color: 'var(--text-primary)' }}>{quotes === null ? '—' : n}</p>
              <p className="text-[11px]" style={{ color: 'var(--text-tertiary)' }}>{fmt(total)}</p>
            </button>
          )
        })}
      </div>

      <div className="relative">
        <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4" style={{ color: 'var(--text-tertiary)' }} />
        <input type="search" value={query} onChange={e => setQuery(e.target.value)} placeholder="Buscar cliente ou número..."
          className="w-full pl-9 pr-9 py-2.5 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-[var(--primary)]"
          style={{ background: 'var(--surface)', border: '1px solid var(--border)', color: 'var(--text-primary)' }} />
        {query && <button type="button" aria-label="Limpar busca" onClick={() => setQuery('')} className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5" style={{ color: 'var(--text-tertiary)' }}><X className="w-4 h-4" /></button>}
      </div>

      {quotes === null ? (
        <div className="flex items-center justify-center py-16">
          <Loader2 className="w-7 h-7 animate-spin" style={{ color: 'var(--primary)' }} />
        </div>
      ) : filtered.length === 0 ? (
        <div className="text-center py-14 rounded-2xl" style={{ background: 'var(--surface)', border: '1px solid var(--border)', color: 'var(--text-tertiary)' }}>
          <FileText className="w-10 h-10 mx-auto mb-2 opacity-30" />
          <p className="text-sm">{query || filter !== 'todos' ? 'Nenhum orçamento encontrado' : 'Nenhum orçamento neste mês'}</p>
          {offset === 0 && !query && filter === 'todos' && (
            <Link href="/dashboard/orcamentos/novo" className="mt-2 inline-flex items-center gap-1.5 text-sm font-semibold" style={{ color: 'var(--primary)' }}>
              <Plus className="w-4 h-4" /> Criar orçamento
            </Link>
          )}
        </div>
      ) : (
        <div className="rounded-2xl overflow-hidden divide-y" style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderColor: 'var(--border)' }}>
          {filtered.map(x => {
            const st = statusOf(x.status)
            return (
              <div key={x.id} className="flex items-center gap-2 pr-2" style={{ borderColor: 'var(--border)' }}>
                <Link href={`/dashboard/orcamentos/${x.id}`} className="flex-1 min-w-0 flex items-center justify-between gap-3 pl-4 py-3">
                  <div className="min-w-0">
                    <p className="text-sm font-semibold truncate" style={{ color: 'var(--text-primary)' }}>{x.client_name}</p>
                    <p className="text-xs mt-0.5 flex items-center gap-1.5 flex-wrap" style={{ color: 'var(--text-secondary)' }}>
                      <span className="font-mono font-semibold" style={{ color: 'var(--primary)' }}>{x.quote_number ?? 'Rascunho'}</span>
                      <span>· {new Date(x.created_at).toLocaleDateString('pt-BR')}</span>
                      <span className="px-1.5 py-0.5 rounded-full text-[10px] font-semibold" style={{ background: st.bg, color: st.color }}>{st.label}</span>
                    </p>
                  </div>
                  <p className="text-sm font-bold flex-shrink-0" style={{ color: 'var(--text-primary)' }}>{fmt(Number(x.total))}</p>
                </Link>
                <button type="button" aria-label="Apagar orçamento" onClick={() => remove(x)} disabled={deleting === x.id}
                  className="p-2 rounded-lg text-red-400 hover:bg-red-50 flex-shrink-0 disabled:opacity-40">
                  {deleting === x.id ? <Loader2 className="w-4 h-4 animate-spin" /> : <Trash2 className="w-4 h-4" />}
                </button>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
