'use client'

import { useState } from 'react'
import { Power, Trash2, Loader2 } from 'lucide-react'
import { matchApplianceOption } from '@/lib/service-config'

interface ServiceType { id: string; name: string; category: string | null; active: boolean }

// Tipos de serviço separados por aparelho (Rodrigues/Eletromark). O aparelho
// fica em service_types.category; no chamado aparecem só os serviços do
// aparelho escolhido + os de "Todos os aparelhos".
export default function ServiceTypesByAppliance({ serviceTypes, options, onToggle, onDelete, onMove }: {
  serviceTypes: ServiceType[]
  options: string[]
  onToggle: (id: string, active: boolean) => void | Promise<void>
  onDelete: (id: string) => void | Promise<void>
  onMove: (id: string, category: string) => Promise<void>
}) {
  const [moving, setMoving] = useState<string | null>(null)

  const keyOf = (st: ServiceType) => matchApplianceOption(st.category, options) ?? (st.category?.trim() || '')
  const extra = [...new Set(serviceTypes.map(keyOf).filter(k => k && !options.includes(k)))]
  const sections = [...options, ...extra, '']
    .map(k => ({ key: k, items: serviceTypes.filter(st => keyOf(st) === k).sort((a, b) => a.name.localeCompare(b.name, 'pt-BR')) }))
    .filter(s => s.items.length > 0)

  async function move(st: ServiceType, category: string) {
    setMoving(st.id)
    try { await onMove(st.id, category) } catch (e) { console.error(e); alert('Não foi possível mudar o aparelho.') }
    setMoving(null)
  }

  if (serviceTypes.length === 0) {
    return <p className="text-sm text-center py-4" style={{ color: 'var(--text-tertiary)' }}>Nenhum tipo de serviço cadastrado</p>
  }

  return (
    <div className="space-y-4">
      <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
        Escolha o aparelho de cada serviço. No chamado aparecem só os serviços do aparelho escolhido (e os de &quot;Todos os aparelhos&quot;).
      </p>
      {sections.map(sec => (
        <div key={sec.key || '_todos'} className="space-y-2">
          <p className="text-xs font-semibold uppercase tracking-wide" style={{ color: 'var(--primary)' }}>
            {sec.key || 'Todos os aparelhos'} <span style={{ color: 'var(--text-tertiary)' }}>· {sec.items.length}</span>
          </p>
          {sec.items.map(st => (
            <div key={st.id} className="flex items-center gap-2 p-3 rounded-lg" style={{ background: 'var(--surface-secondary)' }}>
              <span className={`text-sm font-medium flex-1 min-w-0 ${!st.active ? 'line-through opacity-40' : ''}`} style={{ color: 'var(--text-primary)' }}>{st.name}</span>
              {moving === st.id ? <Loader2 className="w-4 h-4 animate-spin flex-shrink-0" style={{ color: 'var(--text-tertiary)' }} /> : (
                <select value={keyOf(st)} onChange={e => move(st, e.target.value)} aria-label={`Aparelho de ${st.name}`}
                  className="text-xs rounded-lg px-2 py-1.5 max-w-[42%] flex-shrink-0"
                  style={{ background: 'var(--surface)', border: '1px solid var(--border)', color: 'var(--text-secondary)' }}>
                  <option value="">Todos os aparelhos</option>
                  {[...options, ...extra].map(o => <option key={o} value={o}>{o}</option>)}
                </select>
              )}
              <button onClick={() => onToggle(st.id, st.active)}
                className={`p-1.5 rounded-lg transition flex-shrink-0 ${st.active ? 'text-emerald-500 hover:bg-emerald-50' : 'hover:bg-slate-100'}`}
                style={!st.active ? { color: 'var(--text-tertiary)' } : {}}
                title={st.active ? 'Desativar' : 'Ativar'}>
                <Power className="w-4 h-4" />
              </button>
              <button onClick={() => onDelete(st.id)} aria-label="Remover"
                className="p-1.5 text-red-400 hover:text-red-600 hover:bg-red-50 rounded-lg transition flex-shrink-0">
                <Trash2 className="w-4 h-4" />
              </button>
            </div>
          ))}
        </div>
      ))}
    </div>
  )
}
