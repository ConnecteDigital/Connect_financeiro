'use client'

import { useState, useEffect, useCallback, useRef, useMemo } from 'react'
import { Plus, Search, CheckCircle, XCircle, Clock, ChevronRight, ChevronLeft, List, CalendarDays, FileText, Wallet, SlidersHorizontal, RotateCcw, Lock } from 'lucide-react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { getCalls, updateCall } from '@/lib/db/calls'
import { getOriginLabel } from '@/lib/use-call-origins'
import { useTenant } from '@/lib/tenant-context'
import RetornoModal from '@/components/RetornoModal'
import { useTecnicoQueue, compareQueue, callDay, callKind, finishedDay, outcomeTag, CALL_KIND_STYLE, FINISHED_TABS } from '@/lib/tecnico-queue'
import { formatAddress } from '@/lib/address'
import RodriguesDayBoard from '@/components/RodriguesDayBoard'
import { ALL_CHANNELS, channelsFor } from '@/lib/channels'
import ScheduleBlockModal from '@/components/ScheduleBlockModal'
import DayPicker from '@/components/DayPicker'
import { getBlocksForRange, type BlockOnDay } from '@/lib/db/schedule-blocks'

type Status = 'todos' | 'agendado' | 'aprovado' | 'nao_quis_visita' | 'nao_aprovou' | 'cancelado' | 'pagou_somente_visita' | 'retorno' | 'orcamento'

const statusConfig: Record<string, { label: string; color: string; icon: React.ElementType }> = {
  agendado:        { label: 'Agendado',    color: 'bg-blue-50 text-blue-700 border-blue-200',        icon: Clock },
  aprovado:        { label: 'Aprovado',    color: 'bg-emerald-50 text-emerald-700 border-emerald-200', icon: CheckCircle },
  nao_quis_visita: { label: 'Não quis',   color: 'bg-zinc-100 text-zinc-600 border-zinc-200',        icon: XCircle },
  nao_aprovou:     { label: 'Não aprovou', color: 'bg-amber-50 text-amber-700 border-amber-200',      icon: XCircle },
  cancelado:       { label: 'Cancelado',  color: 'bg-red-50 text-red-600 border-red-200',            icon: XCircle },
  pagou_somente_visita: { label: 'Pagou a visita', color: 'bg-cyan-50 text-cyan-700 border-cyan-200', icon: Wallet },
  retorno:         { label: 'Retorno',     color: 'bg-violet-50 text-violet-700 border-violet-200',  icon: RotateCcw },
  orcamento:       { label: 'Orçamento',   color: 'bg-sky-50 text-sky-700 border-sky-200',           icon: FileText },
}

const paymentConfig: Record<string, { label: string; color: string }> = {
  pago:        { label: 'Pago',    color: 'text-emerald-600' },
  pago_parcial:{ label: 'Parcial', color: 'text-amber-600' },
  pendente:    { label: 'Pendente',color: 'text-red-500' },
}


const filters: { value: Status; label: string }[] = [
  { value: 'todos', label: 'Todos' },
  { value: 'agendado', label: 'Agendado' },
  { value: 'aprovado', label: 'Aprovado' },
  { value: 'nao_quis_visita', label: 'Não quis' },
  { value: 'nao_aprovou', label: 'Não aprovou' },
  { value: 'cancelado', label: 'Cancelado' },
]

const filtersRodrigues: { value: Status; label: string }[] = [
  { value: 'todos', label: 'Todos' },
  { value: 'agendado', label: 'Agendado' },
  { value: 'aprovado', label: 'Aprovado' },
  { value: 'orcamento', label: 'Orçamento' },
  { value: 'nao_aprovou', label: 'Não aprovou' },
  { value: 'pagou_somente_visita', label: 'Pagou a visita' },
  { value: 'retorno', label: 'Retorno' },
]

function localToday() {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

const DAY_KEY = 'chamados_dia'
const TAB_KEY = 'chamados_aba'
const DAY_TTL = 3 * 60 * 60 * 1000

export default function ChamadosPage() {
  const router = useRouter()
  const { tenant, isTecnico } = useTenant()
  const isRodrigues = tenant?.call_form_config?.rodrigues_custom === true
  // Gerente da Rodrigues: painel do dia por técnico, sem lista nem aprovar/recusar
  const isRodriguesOwner = isRodrigues && !isTecnico
  // Lembra o dia que estava aberto: abrir um chamado e voltar não pula pra hoje.
  // Vale por algumas horas (no dia seguinte o app abre de novo no dia de hoje).
  const [dayFilter, setDayFilter] = useState(localToday)
  const restored = useRef(false)
  useEffect(() => {
    if (!restored.current) {
      restored.current = true
      try {
        const saved = JSON.parse(sessionStorage.getItem(DAY_KEY) ?? 'null')
        const tab = sessionStorage.getItem(TAB_KEY)
        if (tab && FINISHED_TABS.some(x => x.key === tab)) setFinishedTab(tab)
        if (saved?.day && Date.now() - saved.at < DAY_TTL && saved.day !== dayFilter) { setDayFilter(String(saved.day)); return }
      } catch { /* sem sessionStorage */ }
    }
    try { sessionStorage.setItem(DAY_KEY, JSON.stringify({ day: dayFilter, at: Date.now() })) } catch { /* ignora */ }
  }, [dayFilter]) // eslint-disable-line react-hooks/exhaustive-deps
  const [filtersOpen, setFiltersOpen] = useState(false)
  const [retornoOpen, setRetornoOpen] = useState(false)
  // Bloqueios de agenda + calendário pra pular de dia (dono da Rodrigues)
  const [blocks, setBlocks] = useState<BlockOnDay[]>([])
  const [blockModal, setBlockModal] = useState<{ block?: BlockOnDay | null } | null>(null)
  const [pickerOpen, setPickerOpen] = useState(false)
  const [monthBlocks, setMonthBlocks] = useState<BlockOnDay[]>([])
  const [blocksVersion, setBlocksVersion] = useState(0)
  useEffect(() => {
    if (!isRodriguesOwner) return
    getBlocksForRange(dayFilter, dayFilter).then(setBlocks).catch(() => setBlocks([]))
  }, [isRodriguesOwner, dayFilter, blocksVersion])
  const loadMonthBlocks = useCallback((y: number, m: number) => {
    const s = `${y}-${String(m + 1).padStart(2, '0')}-01`
    const e = `${y}-${String(m + 1).padStart(2, '0')}-${String(new Date(y, m + 1, 0).getDate()).padStart(2, '0')}`
    getBlocksForRange(s, e).then(setMonthBlocks).catch(() => setMonthBlocks([]))
  }, [])
  useEffect(() => {
    if (!pickerOpen) return
    const d = new Date(dayFilter + 'T12:00:00')
    loadMonthBlocks(d.getFullYear(), d.getMonth())
  }, [pickerOpen, dayFilter, loadMonthBlocks])
  const [search, setSearch] = useState('')
  const [debouncedSearch, setDebouncedSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState<Status>('todos')
  const [originFilter, setOriginFilter] = useState('todos')
  const [channelFilter, setChannelFilter] = useState('todos')
  const [calls, setCalls] = useState<any[]>([])
  const [loading, setLoading] = useState(true)
  const [updatingId, setUpdatingId] = useState<string | null>(null)
  const [view, setView] = useState<'lista' | 'calendario'>('lista')
  const [calMonth, setCalMonth] = useState(() => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), 1) })
  const [selectedDay, setSelectedDay] = useState<string | null>(null)
  const [actionModal, setActionModal] = useState<{ callId: string; type: 'approve' | 'refuse' } | null>(null)
  const [actionNotes, setActionNotes] = useState('')
  const [actionRefuseReason, setActionRefuseReason] = useState('nao_aprovou')
  const [actionRefuseNotes, setActionRefuseNotes] = useState('')
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const { lockOf, visitsOf, reload: reloadQueue, preApproved } = useTecnicoQueue(isTecnico)
  const [finishedTab, setFinishedTab] = useState(FINISHED_TABS[0].key)
  useEffect(() => { if (restored.current) { try { sessionStorage.setItem(TAB_KEY, finishedTab) } catch { /* ignora */ } } }, [finishedTab])

  // Agrupa os chamados por dia do serviço (usa a data agendada; sem ela, a data do chamado)
  const callsByDay = useMemo(() => {
    const map: Record<string, any[]> = {}
    for (const c of calls) {
      const day = c.scheduled_date ?? c.date
      if (!map[day]) map[day] = []
      map[day].push(c)
    }
    return map
  }, [calls])

  const handleSearchChange = (value: string) => {
    setSearch(value)
    if (debounceRef.current) clearTimeout(debounceRef.current)
    debounceRef.current = setTimeout(() => setDebouncedSearch(value), 350)
  }

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const data = await getCalls({ status: statusFilter, search: debouncedSearch })
      setCalls(data)
    } catch (e) { console.error(e) }
    finally { setLoading(false) }
  }, [statusFilter, debouncedSearch])

  // Contagem por origem (sobre todos os chamados carregados, antes do filtro de origem)
  const originCounts = useMemo(() => {
    const map: Record<string, number> = {}
    for (const c of calls) {
      const o = c.origin ?? 'sem_origem'
      map[o] = (map[o] || 0) + 1
    }
    return map
  }, [calls])

  // Origens presentes nos chamados atuais
  // (Rodrigues não usa origem: sem filtro de origem)
  const presentOrigins = useMemo(() => {
    if (isRodrigues) return []
    return Object.keys(originCounts).filter(o => o !== 'sem_origem')
  }, [originCounts, isRodrigues])

  // Contagem por canal
  const channelCounts = useMemo(() => {
    const map: Record<string, number> = Object.fromEntries(ALL_CHANNELS.map(c => [c.value, 0]))
    for (const c of calls) {
      const ch = c.call_channel
      if (ch) map[ch] = (map[ch] ?? 0) + 1
    }
    return map
  }, [calls])

  // Filtro de origem + canal aplicado client-side
  const filteredCalls = useMemo(() => {
    const list = calls.filter(c => {
      if (originFilter !== 'todos' && (c.origin ?? '') !== originFilter) return false
      if (channelFilter !== 'todos' && (c.call_channel ?? '') !== channelFilter) return false
      if (isRodrigues) {
        const day = c.scheduled_date ?? c.date
        if (day !== dayFilter) return false
      }
      return true
    })
    // Técnico: na ordem do agendamento (horário), que é a ordem da fila dele
    return isTecnico ? list.sort(compareQueue) : list
  }, [calls, originFilter, channelFilter, isRodrigues, isTecnico, dayFilter])

  // Técnico: a fila tem só os agendados do dia; os concluídos vão pras abas
  // (pelo dia em que a última visita terminou)
  const tecnicoQueue = useMemo(
    () => isTecnico ? calls.filter(c => c.status === 'agendado' && callDay(c) === dayFilter).sort(compareQueue) : [],
    [calls, isTecnico, dayFilter])
  const tecnicoFinished = useMemo(() => {
    const out: Record<string, any[]> = {}
    for (const t of FINISHED_TABS) out[t.key] = []
    if (!isTecnico) return out
    for (const c of calls) {
      const tab = FINISHED_TABS.find(t => t.statuses.includes(c.status))
      if (tab && finishedDay(c, visitsOf(c.id)) === dayFilter) out[tab.key].push(c)
    }
    return out
  }, [calls, isTecnico, dayFilter, visitsOf])

  useEffect(() => { load() }, [load])
  useEffect(() => { if (isTecnico) reloadQueue().catch(console.error) }, [isTecnico, calls, reloadQueue])

  async function handleQuickApprove(callId: string, notes?: string) {
    setUpdatingId(callId)
    try {
      await updateCall(callId, { status: 'aprovado', ...(notes ? { notes } : {}) })
      router.push(`/dashboard/chamados/${callId}/editar`)
    } catch (e) {
      console.error(e)
      setUpdatingId(null)
    }
  }

  async function handleQuickRefuse(callId: string, reason: string, notes?: string) {
    setUpdatingId(callId)
    try {
      await updateCall(callId, { status: reason, ...(notes ? { notes } : {}) })
      setActionModal(null)
      await load()
    } catch (e) {
      console.error(e)
    } finally {
      setUpdatingId(null)
    }
  }

  return (
    <div className="space-y-4 max-w-7xl mx-auto">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-zinc-900">Chamados</h1>
          <p className="text-zinc-500 text-sm mt-0.5 hidden sm:block">Gerencie chamados e ordens de serviço</p>
        </div>
        <div className="flex items-center gap-2">
          {!isRodrigues && (
            <div className="flex bg-white border border-zinc-200 rounded-xl shadow-sm overflow-hidden">
              <button onClick={() => setView('lista')} title="Lista"
                className={`p-2.5 transition ${view === 'lista' ? 'text-white' : 'text-zinc-500 hover:bg-zinc-50'}`}
                style={view === 'lista' ? { background: 'var(--primary)' } : {}}>
                <List className="w-4 h-4" />
              </button>
              <button onClick={() => setView('calendario')} title="Calendário"
                className={`p-2.5 transition ${view === 'calendario' ? 'text-white' : 'text-zinc-500 hover:bg-zinc-50'}`}
                style={view === 'calendario' ? { background: 'var(--primary)' } : {}}>
                <CalendarDays className="w-4 h-4" />
              </button>
            </div>
          )}
          {!isTecnico && (
            <>
              <button
                onClick={() => {
                  const today = new Date()
                  const d = `${today.getFullYear()}-${String(today.getMonth()+1).padStart(2,'0')}-${String(today.getDate()).padStart(2,'0')}`
                  sessionStorage.setItem('resumo_dia_date', d)
                  window.open('/resumo-dia', '_blank')
                }}
                className="flex items-center gap-2 text-sm px-4 py-2.5 rounded-xl border font-semibold transition"
                style={{ borderColor: 'var(--border)', color: 'var(--text-secondary)', background: 'var(--surface)' }}>
                <FileText className="w-4 h-4" />
                <span className="hidden sm:inline">Resumo do Dia</span>
              </button>
              {isRodrigues && (
                <button onClick={() => setBlockModal({ block: null })} title="Bloquear agenda"
                  className="flex items-center gap-2 text-sm px-3 py-2.5 rounded-xl border font-semibold transition text-zinc-700 border-zinc-200 bg-white hover:bg-zinc-50">
                  <Lock className="w-4 h-4" />
                  <span className="hidden sm:inline">Bloqueio</span>
                </button>
              )}
              {isRodrigues && (
                <button onClick={() => setRetornoOpen(true)}
                  className="flex items-center gap-2 text-sm px-4 py-2.5 rounded-xl border font-semibold transition text-violet-700 border-violet-200 bg-violet-50 hover:bg-violet-100">
                  <RotateCcw className="w-4 h-4" />
                  <span className="hidden sm:inline">Retorno</span>
                </button>
              )}
              <Link href="/dashboard/chamados/novo"
                className="flex items-center gap-2 btn-primary text-sm px-4 py-2.5 rounded-xl">
                <Plus className="w-4 h-4" />
                <span className="hidden sm:inline">Novo Chamado</span>
                <span className="sm:hidden">Novo</span>
              </Link>
            </>
          )}
        </div>
      </div>

      {/* Navegação por dia — só Rodrigues */}
      {isRodrigues && (
        <div className="flex items-center justify-between bg-white rounded-2xl border border-zinc-100 px-4 py-3 shadow-sm">
          <button onClick={() => setDayFilter(d => { const nd = new Date(d + 'T12:00:00'); nd.setDate(nd.getDate() - 1); return `${nd.getFullYear()}-${String(nd.getMonth() + 1).padStart(2, '0')}-${String(nd.getDate()).padStart(2, '0')}` })}
            className="p-1.5 hover:bg-zinc-100 rounded-lg transition text-zinc-500">
            <ChevronLeft className="w-5 h-5" />
          </button>
          <div className="text-center">
            <button type="button" onClick={() => { if (isRodriguesOwner) setPickerOpen(true) }}
              className="font-semibold text-zinc-800 capitalize text-sm flex items-center gap-1.5 mx-auto">
              {isRodriguesOwner && <CalendarDays className="w-4 h-4" style={{ color: 'var(--primary)' }} />}
              {new Date(dayFilter + 'T12:00:00').toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' })}
            </button>
            {dayFilter !== localToday() && (
              <button onClick={() => setDayFilter(localToday())} className="text-xs font-medium" style={{ color: 'var(--primary)' }}>Voltar para hoje</button>
            )}
          </div>
          <button onClick={() => setDayFilter(d => { const nd = new Date(d + 'T12:00:00'); nd.setDate(nd.getDate() + 1); return `${nd.getFullYear()}-${String(nd.getMonth() + 1).padStart(2, '0')}-${String(nd.getDate()).padStart(2, '0')}` })}
            className="p-1.5 hover:bg-zinc-100 rounded-lg transition text-zinc-500">
            <ChevronRight className="w-5 h-5" />
          </button>
        </div>
      )}

      {isRodrigues ? (
        <>
          {/* Busca + status (dropdown) + botão de filtros extras — tudo compacto */}
          <div className="flex items-center gap-2">
            <div className="relative flex-1">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-zinc-400" />
              <input type="text" placeholder="Buscar cliente, contato ou OS..."
                value={search} onChange={e => handleSearchChange(e.target.value)}
                className="w-full pl-9 pr-4 py-2.5 bg-white border border-zinc-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-[var(--primary)] shadow-sm" />
            </div>
            {!isTecnico && !isRodriguesOwner && (
              <>
                <select value={statusFilter} onChange={e => setStatusFilter(e.target.value as Status)}
                  className="flex-shrink-0 px-3 py-2.5 bg-white border border-zinc-200 rounded-xl text-xs font-semibold text-zinc-600 shadow-sm focus:outline-none focus:ring-2 focus:ring-[var(--primary)]">
                  {filtersRodrigues.map(f => <option key={f.value} value={f.value}>{f.label}</option>)}
                </select>
                <button onClick={() => setFiltersOpen(o => !o)}
                  className={`flex-shrink-0 p-2.5 rounded-xl border shadow-sm transition ${filtersOpen ? 'text-white border-transparent' : 'bg-white text-zinc-500 border-zinc-200'}`}
                  style={filtersOpen ? { background: 'var(--primary)' } : {}}>
                  <SlidersHorizontal className="w-4 h-4" />
                </button>
              </>
            )}
          </div>

          {filtersOpen && !isTecnico && !isRodriguesOwner && (
            <div className="space-y-2">
              {presentOrigins.length > 0 && (
                <div className="flex gap-2 overflow-x-auto pb-1 -mx-4 px-4 sm:mx-0 sm:px-0 no-scrollbar">
                  <button onClick={() => setOriginFilter('todos')}
                    className={`flex-shrink-0 flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold border transition ${
                      originFilter === 'todos' ? 'bg-zinc-800 text-white border-zinc-800' : 'bg-white text-zinc-600 border-zinc-200 hover:border-zinc-400'
                    }`}>
                    Todas origens
                    <span className="text-[10px] opacity-70">({calls.length})</span>
                  </button>
                  {presentOrigins.map(origin => (
                    <button key={origin} onClick={() => setOriginFilter(origin)}
                      className={`flex-shrink-0 flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold border transition ${
                        originFilter === origin ? 'bg-zinc-800 text-white border-zinc-800' : 'bg-white text-zinc-600 border-zinc-200 hover:border-zinc-400'
                      }`}>
                      {getOriginLabel(origin)}
                      <span className="text-[10px] opacity-70">({originCounts[origin]})</span>
                    </button>
                  ))}
                </div>
              )}
              <div className="flex gap-2 overflow-x-auto pb-1 -mx-4 px-4 sm:mx-0 sm:px-0 no-scrollbar">
                {([
                  { value: 'todos', label: 'Todos canais', count: calls.length },
                  ...channelsFor(tenant).map(c => ({ ...c, count: channelCounts[c.value] ?? 0 })),
                ] as { value: string; label: string; count: number }[]).map(ch => (
                  <button key={ch.value} onClick={() => setChannelFilter(ch.value)}
                    className={`flex-shrink-0 flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold border transition ${
                      channelFilter === ch.value ? 'text-white border-transparent shadow-sm' : 'bg-white text-zinc-600 border-zinc-200 hover:border-zinc-400'
                    }`}
                    style={channelFilter === ch.value ? { background: 'var(--primary)' } : {}}>
                    {ch.label}
                    <span className="text-[10px] opacity-70">({ch.count})</span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </>
      ) : (
        <>
          {/* Search */}
          <div className="relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-zinc-400" />
            <input type="text" placeholder="Buscar cliente, contato ou código OS..."
              value={search} onChange={e => handleSearchChange(e.target.value)}
              className="w-full pl-9 pr-4 py-2.5 bg-white border border-zinc-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-[var(--primary)] shadow-sm" />
          </div>

          {/* Status filters */}
          <div className="flex gap-2 overflow-x-auto pb-1 -mx-4 px-4 sm:mx-0 sm:px-0 no-scrollbar">
            {filters.map(f => (
              <button key={f.value} onClick={() => setStatusFilter(f.value)}
                className={`flex-shrink-0 px-4 py-2 rounded-full text-xs font-semibold border transition ${
                  statusFilter === f.value
                    ? 'text-white border-transparent shadow-sm'
                    : 'bg-white text-zinc-600 border-zinc-200 hover:border-zinc-400'
                }`}
                style={statusFilter === f.value ? { background: 'var(--primary)' } : {}}>
                {f.label}
              </button>
            ))}
          </div>

          {/* Origin + Canal filters */}
          <div className="space-y-2">
            {presentOrigins.length > 0 && (
              <div className="flex gap-2 overflow-x-auto pb-1 -mx-4 px-4 sm:mx-0 sm:px-0 no-scrollbar">
                <button onClick={() => setOriginFilter('todos')}
                  className={`flex-shrink-0 flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold border transition ${
                    originFilter === 'todos'
                      ? 'bg-zinc-800 text-white border-zinc-800'
                      : 'bg-white text-zinc-600 border-zinc-200 hover:border-zinc-400'
                  }`}>
                  Todas origens
                  <span className="text-[10px] opacity-70">({calls.length})</span>
                </button>
                {presentOrigins.map(origin => (
                  <button key={origin} onClick={() => setOriginFilter(origin)}
                    className={`flex-shrink-0 flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold border transition ${
                      originFilter === origin
                        ? 'bg-zinc-800 text-white border-zinc-800'
                        : 'bg-white text-zinc-600 border-zinc-200 hover:border-zinc-400'
                    }`}>
                    {getOriginLabel(origin)}
                    <span className="text-[10px] opacity-70">({originCounts[origin]})</span>
                  </button>
                ))}
              </div>
            )}

            {/* Canal filter */}
            <div className="flex gap-2 overflow-x-auto pb-1 -mx-4 px-4 sm:mx-0 sm:px-0 no-scrollbar">
              {([
                { value: 'todos', label: 'Todos canais', count: calls.length },
                ...channelsFor(tenant).map(c => ({ ...c, count: channelCounts[c.value] ?? 0 })),
              ] as { value: string; label: string; count: number }[]).map(ch => (
                <button key={ch.value} onClick={() => setChannelFilter(ch.value)}
                  className={`flex-shrink-0 flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold border transition ${
                    channelFilter === ch.value
                      ? 'text-white border-transparent shadow-sm'
                      : 'bg-white text-zinc-600 border-zinc-200 hover:border-zinc-400'
                  }`}
                  style={channelFilter === ch.value ? { background: 'var(--primary)' } : {}}>
                  {ch.label}
                  <span className="text-[10px] opacity-70">({ch.count})</span>
                </button>
              ))}
            </div>
          </div>
        </>
      )}

      {/* Cards */}
      {loading ? (
        <div className="space-y-3">
          {[...Array(4)].map((_, i) => (
            <div key={i} className="bg-white rounded-2xl border border-zinc-100 p-4 animate-pulse h-20" />
          ))}
        </div>
      ) : view === 'calendario' ? (
        <div className="space-y-3">
          {/* Navegação do mês */}
          <div className="flex items-center justify-between bg-white rounded-2xl border border-zinc-100 px-4 py-3 shadow-sm">
            <button onClick={() => { setCalMonth(m => new Date(m.getFullYear(), m.getMonth() - 1, 1)); setSelectedDay(null) }}
              className="p-1.5 hover:bg-zinc-100 rounded-lg transition text-zinc-500">
              <ChevronLeft className="w-5 h-5" />
            </button>
            <p className="font-semibold text-zinc-800 capitalize">
              {calMonth.toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' })}
            </p>
            <button onClick={() => { setCalMonth(m => new Date(m.getFullYear(), m.getMonth() + 1, 1)); setSelectedDay(null) }}
              className="p-1.5 hover:bg-zinc-100 rounded-lg transition text-zinc-500">
              <ChevronRight className="w-5 h-5" />
            </button>
          </div>

          {/* Grade do mês */}
          <div className="bg-white rounded-2xl border border-zinc-100 p-3 shadow-sm">
            <div className="grid grid-cols-7 text-center text-xs font-semibold text-zinc-400 uppercase mb-2">
              {['Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb', 'Dom'].map(d => <div key={d} className="py-1">{d}</div>)}
            </div>
            <div className="grid grid-cols-7 gap-1">
              {(() => {
                const year = calMonth.getFullYear()
                const month = calMonth.getMonth()
                const firstDow = (new Date(year, month, 1).getDay() + 6) % 7
                const daysInMonth = new Date(year, month + 1, 0).getDate()
                const todayKey = `${new Date().getFullYear()}-${String(new Date().getMonth() + 1).padStart(2, '0')}-${String(new Date().getDate()).padStart(2, '0')}`
                const cells: (number | null)[] = [...Array(firstDow).fill(null), ...Array.from({ length: daysInMonth }, (_, i) => i + 1)]
                return cells.map((day, idx) => {
                  if (day === null) return <div key={`e${idx}`} />
                  const key = `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`
                  const dayCalls = callsByDay[key] ?? []
                  const isToday = key === todayKey
                  const isSelected = key === selectedDay
                  return (
                    <button key={key} onClick={() => setSelectedDay(isSelected ? null : key)}
                      className="min-h-[52px] sm:min-h-[64px] rounded-lg border p-1 text-left transition flex flex-col"
                      style={isSelected ? { borderColor: 'var(--primary)', background: 'rgba(var(--primary-rgb),0.06)' } :
                             isToday ? { borderColor: 'var(--primary)', background: 'rgba(var(--primary-rgb),0.03)' } :
                             {}}>
                      <span className="text-xs font-semibold" style={isToday ? { color: 'var(--primary)' } : { color: '#52525b' }}>{day}</span>
                      {dayCalls.length > 0 && (
                        <span className="mt-auto self-center text-white text-[10px] font-bold rounded-full px-1.5 py-0.5 leading-none" style={{ background: 'var(--primary)' }}>
                          {dayCalls.length}
                        </span>
                      )}
                    </button>
                  )
                })
              })()}
            </div>
          </div>

          {/* Chamados do dia selecionado */}
          {selectedDay && (
            <div className="bg-white rounded-2xl border border-zinc-100 shadow-sm overflow-hidden">
              <p className="px-4 py-3 border-b border-zinc-100 text-sm font-semibold text-zinc-700">
                Chamados de {new Date(selectedDay + 'T12:00:00').toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' })}
              </p>
              {(callsByDay[selectedDay] ?? []).length === 0 ? (
                <p className="px-4 py-6 text-center text-sm text-zinc-400">Nenhum chamado neste dia</p>
              ) : (
                <div className="divide-y divide-zinc-50">
                  {(callsByDay[selectedDay] ?? []).map(c => {
                    const cfg = statusConfig[c.status]
                    return (
                      <Link key={c.id} href={`/dashboard/chamados/${c.id}`}
                        className="flex items-center justify-between px-4 py-3 hover:bg-zinc-50 transition">
                        <div className="min-w-0">
                          <p className="text-sm font-semibold text-zinc-800 truncate">
                            {c.client?.name ?? c.contact_name ?? 'Sem identificação'}
                          </p>
                          <div className="flex items-center gap-2 mt-0.5 flex-wrap">
                            {c.scheduled_time && <span className="text-xs font-semibold" style={{ color: 'var(--primary)' }}>🕐 {String(c.scheduled_time).slice(0, 5)}</span>}
                            {c.service_category && <span className="text-xs text-zinc-500 truncate">{c.service_category}</span>}
                          </div>
                        </div>
                        <span className={`flex-shrink-0 px-2 py-0.5 rounded-full text-xs font-medium border ${cfg?.color}`}>{cfg?.label}</span>
                      </Link>
                    )
                  })}
                </div>
              )}
            </div>
          )}
        </div>
      ) : isRodriguesOwner ? (
        debouncedSearch.trim() ? (
          <div className="bg-white rounded-2xl border border-zinc-100 shadow-sm overflow-hidden">
            <p className="px-4 py-3 border-b border-zinc-100 text-sm font-semibold text-zinc-700">Resultado da busca ({calls.length})</p>
            {calls.length === 0 ? (
              <p className="px-4 py-8 text-center text-sm text-zinc-400">Nenhum chamado encontrado</p>
            ) : (
              <div className="divide-y divide-zinc-50">
                {calls.slice(0, 100).map(c => {
                  const cfg = statusConfig[c.status]
                  const day = c.scheduled_date ?? c.date
                  return (
                    <Link key={c.id} href={`/dashboard/chamados/${c.id}`}
                      className="flex items-center justify-between gap-2 px-4 py-3 hover:bg-zinc-50 transition">
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-zinc-800 truncate">{c.client?.name ?? c.contact_name ?? 'Sem identificação'}</p>
                        <p className="text-xs text-zinc-500 truncate mt-0.5">
                          {[new Date(day + 'T12:00:00').toLocaleDateString('pt-BR'), c.scheduled_time ? String(c.scheduled_time).slice(0, 5) : null, c.service_category].filter(Boolean).join(' · ')}
                        </p>
                      </div>
                      {cfg && <span className={`flex-shrink-0 px-2 py-0.5 rounded-full text-xs font-medium border ${cfg.color}`}>{cfg.label}</span>}
                    </Link>
                  )
                })}
              </div>
            )}
          </div>
        ) : (
          <RodriguesDayBoard calls={filteredCalls} day={dayFilter} blocks={blocks} onEditBlock={b => setBlockModal({ block: b })} />
        )
      ) : isTecnico ? (
        <div className="space-y-4">
          {tecnicoQueue.length === 0 ? (
            <div className="bg-white rounded-2xl border border-zinc-100 p-10 text-center">
              <p className="text-zinc-400 text-sm">Nenhum chamado agendado neste dia</p>
            </div>
          ) : (
            <div className="space-y-2.5">
              {tecnicoQueue.map(c => {
                const lock = lockOf(c)
                const time = c.scheduled_time ? String(c.scheduled_time).slice(0, 5) : null
                const name = c.client?.name ?? c.contact_name ?? 'Sem identificação'
                const kind = callKind(c, visitsOf(c.id), preApproved)
                const head = (
                  <div className="flex items-center gap-1.5 flex-wrap min-w-0">
                    <p className={`font-semibold text-sm truncate ${lock.locked ? 'text-zinc-700' : 'text-zinc-900'}`}>
                      {time && <span style={lock.locked ? undefined : { color: 'var(--primary)' }} className={lock.locked ? 'text-zinc-500' : ''}>{time} · </span>}{name}
                    </p>
                    <span className={`px-1.5 py-0.5 rounded-md text-[11px] font-semibold border ${CALL_KIND_STYLE[kind]}`}>{kind}</span>
                    {c.call_neighborhood && <span className="text-xs text-zinc-500">{c.call_neighborhood}</span>}
                  </div>
                )
                if (lock.locked) {
                  return (
                    <Link key={c.id} href={`/dashboard/chamados/${c.id}`} className="bg-zinc-50 rounded-2xl border border-zinc-100 p-4 flex items-start gap-3 active:scale-[0.99] transition">
                      <div className="w-10 h-10 rounded-full flex items-center justify-center flex-shrink-0 bg-zinc-100">
                        <Lock className="w-5 h-5 text-zinc-400" />
                      </div>
                      <div className="flex-1 min-w-0">
                        {head}
                        {c.service_category && <p className="text-xs text-zinc-500 mt-0.5">{c.service_category}</p>}
                        <p className="text-xs text-zinc-400 mt-1.5">{lock.message}</p>
                      </div>
                    </Link>
                  )
                }
                const address = formatAddress({
                  address: c.call_address, number: c.address_number, complement: c.address_complement,
                  neighborhood: c.call_neighborhood, city: c.call_city,
                })
                return (
                  <Link key={c.id} href={`/dashboard/chamados/${c.id}`}
                    className="block bg-white rounded-2xl border border-zinc-100 p-4 hover:shadow-sm transition active:scale-[0.99]">
                    <div className="flex items-start justify-between gap-2">
                      {head}
                      <ChevronRight className="w-4 h-4 text-zinc-300 flex-shrink-0" />
                    </div>
                    {c.service_category && <p className="text-xs text-zinc-500 mt-0.5">{c.service_category}</p>}
                    {address && <p className="text-xs text-zinc-500 mt-1">📍 {address}</p>}
                  </Link>
                )
              })}
            </div>
          )}

          {/* Concluídos do dia */}
          <div className="bg-white rounded-2xl border border-zinc-100 shadow-sm overflow-hidden">
            <div className="flex border-b border-zinc-100">
              {FINISHED_TABS.map(t => (
                <button key={t.key} onClick={() => setFinishedTab(t.key)}
                  className={`flex-1 px-2 py-2.5 text-xs sm:text-sm font-semibold transition border-b-2 ${finishedTab === t.key ? 'text-zinc-900' : 'text-zinc-400 border-transparent'}`}
                  style={finishedTab === t.key ? { borderColor: 'var(--primary)' } : {}}>
                  {t.label} ({tecnicoFinished[t.key].length})
                </button>
              ))}
            </div>
            {tecnicoFinished[finishedTab].length === 0 ? (
              <p className="px-4 py-6 text-center text-sm text-zinc-400">Nada por aqui neste dia</p>
            ) : (
              <div className="divide-y divide-zinc-50">
                {tecnicoFinished[finishedTab].map(c => {
                  const cfg = statusConfig[c.status]
                  const tag = outcomeTag(c, visitsOf(c.id))
                  return (
                    <Link key={c.id} href={`/dashboard/chamados/${c.id}`}
                      className="flex items-center justify-between gap-2 px-4 py-3 hover:bg-zinc-50 transition">
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-zinc-800 truncate">{c.client?.name ?? c.contact_name ?? 'Sem identificação'}</p>
                        <p className="text-xs text-zinc-500 truncate mt-0.5">{[c.service_category, c.call_neighborhood].filter(Boolean).join(' · ')}</p>
                      </div>
                      {cfg && <span className={`flex-shrink-0 px-2 py-0.5 rounded-full text-xs font-medium border ${cfg.color}`}>{tag ?? cfg.label}</span>}
                    </Link>
                  )
                })}
              </div>
            )}
          </div>
        </div>
      ) : filteredCalls.length === 0 ? (
        <div className="bg-white rounded-2xl border border-zinc-100 p-12 text-center">
          <p className="text-zinc-400 text-sm">Nenhum chamado encontrado</p>
          {!isTecnico && (
            <Link href="/dashboard/chamados/novo" className="text-sm font-medium mt-2 inline-block" style={{ color: 'var(--primary)' }}>
              Registrar novo chamado
            </Link>
          )}
        </div>
      ) : (
        <div className="space-y-2.5">
          {filteredCalls.map(c => {
            const so = c.service_orders?.[0]
            const cfg = statusConfig[c.status]
            const StatusIcon = cfg?.icon || Clock
            const pay = so ? paymentConfig[so.payment_status] : null
            const iconBg = c.status === 'aprovado' ? 'bg-emerald-50' : c.status === 'agendado' ? 'bg-blue-50' : c.status === 'cancelado' ? 'bg-red-50' : c.status === 'retorno' ? 'bg-violet-50' : c.status === 'orcamento' ? 'bg-sky-50' : 'bg-zinc-50'
            const iconColor = c.status === 'aprovado' ? 'text-emerald-500' : c.status === 'agendado' ? 'text-blue-500' : c.status === 'cancelado' ? 'text-red-500' : c.status === 'retorno' ? 'text-violet-500' : c.status === 'orcamento' ? 'text-sky-500' : 'text-zinc-400'

            return (
              <div key={c.id} className="bg-white rounded-2xl border border-zinc-100 hover:shadow-sm transition" style={{ ['--tw-border-opacity' as any]: 1 }} onMouseEnter={e => (e.currentTarget.style.borderColor = 'rgba(var(--primary-rgb),0.35)')} onMouseLeave={e => (e.currentTarget.style.borderColor = '')}>
                <Link href={`/dashboard/chamados/${c.id}`}
                  className="flex items-start gap-3 p-4 active:scale-[0.99] transition">
                  <div className={`w-10 h-10 rounded-full flex items-center justify-center flex-shrink-0 ${iconBg}`}>
                    <StatusIcon className={`w-5 h-5 ${iconColor}`} />
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-start justify-between gap-2">
                      <p className="font-semibold text-zinc-900 text-sm truncate">
                        {c.client?.name ?? c.contact_name ?? 'Sem identificação'}
                      </p>
                      <ChevronRight className="w-4 h-4 text-zinc-300 flex-shrink-0" />
                    </div>
                    {c.service_category && <p className="text-xs text-zinc-500 mt-0.5">{c.service_category}</p>}
                    <div className="flex items-center gap-2 mt-2 flex-wrap">
                      <span className={`px-2 py-0.5 rounded-full text-xs font-medium border ${cfg?.color}`}>{cfg?.label}</span>
                      <span className="text-xs text-zinc-400">{new Date(c.date + 'T12:00:00').toLocaleDateString('pt-BR')}</span>
                      {!isRodrigues && <span className="text-xs text-zinc-400">{getOriginLabel(c.origin)}</span>}
                    </div>
                    {so && (
                      <div className="flex items-center justify-between mt-2 pt-2 border-t border-zinc-50">
                        <span className={`text-xs font-semibold ${pay?.color}`}>{pay?.label}</span>
                        <span className="text-sm font-bold text-zinc-800">
                          R$ {Number(so.total_value).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}
                        </span>
                      </div>
                    )}
                  </div>
                </Link>
                {c.status === 'agendado' && (
                  <div className="grid grid-cols-2 gap-2 px-4 pb-4">
                    <button onClick={() => { setActionModal({ callId: c.id, type: 'approve' }); setActionNotes('') }} disabled={updatingId === c.id}
                      className="py-2 rounded-lg text-xs font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200 hover:bg-emerald-100 disabled:opacity-50 transition">
                      ✓ Aprovado?
                    </button>
                    <button onClick={() => { setActionModal({ callId: c.id, type: 'refuse' }); setActionRefuseReason('nao_aprovou'); setActionRefuseNotes('') }} disabled={updatingId === c.id}
                      className="py-2 rounded-lg text-xs font-semibold bg-red-50 text-red-600 border border-red-200 hover:bg-red-100 disabled:opacity-50 transition">
                      ✗ Recusado?
                    </button>
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}

      {/* Action Modal */}
      {actionModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4" style={{ backdropFilter: 'blur(4px)', background: 'rgba(0,0,0,0.4)' }}>
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-sm p-6 space-y-4">
            {actionModal.type === 'approve' ? (
              <>
                <h2 className="text-lg font-bold text-zinc-900">Chamado Aprovado</h2>
                <div>
                  <label className="block text-xs font-medium text-zinc-500 mb-1.5">Observação (opcional)</label>
                  <textarea
                    value={actionNotes}
                    onChange={e => setActionNotes(e.target.value)}
                    rows={3}
                    className="w-full border border-zinc-200 rounded-xl px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-400 resize-none"
                    placeholder="Adicione uma observação..."
                  />
                </div>
                <div className="flex gap-3">
                  <button onClick={() => setActionModal(null)}
                    className="flex-1 py-2.5 rounded-xl text-sm font-medium bg-zinc-100 text-zinc-600 hover:bg-zinc-200 transition">
                    Cancelar
                  </button>
                  <button onClick={() => { setActionModal(null); handleQuickApprove(actionModal.callId, actionNotes || undefined) }}
                    disabled={updatingId === actionModal.callId}
                    className="flex-1 py-2.5 rounded-xl text-sm font-semibold bg-emerald-500 text-white hover:bg-emerald-600 disabled:opacity-50 transition">
                    Confirmar Aprovação
                  </button>
                </div>
              </>
            ) : (
              <>
                <h2 className="text-lg font-bold text-zinc-900">Chamado Recusado</h2>
                <div className="space-y-2">
                  <label className="block text-xs font-medium text-zinc-500 mb-1">Motivo</label>
                  {(isRodrigues ? [
                    { value: 'nao_aprovou', label: 'Não aprovou' },
                    { value: 'pagou_somente_visita', label: 'Pagou somente a visita' },
                  ] : [
                    { value: 'nao_aprovou', label: 'Não aprovou' },
                    { value: 'nao_quis_visita', label: 'Não quis visita' },
                  ]).map(opt => (
                    <label key={opt.value} className="flex items-center gap-3 p-3 border rounded-xl cursor-pointer transition hover:bg-zinc-50"
                      style={{ borderColor: actionRefuseReason === opt.value ? '#f97316' : '#e4e4e7' }}>
                      <input type="radio" name="refuseReason" value={opt.value}
                        checked={actionRefuseReason === opt.value}
                        onChange={() => setActionRefuseReason(opt.value)}
                        className="accent-orange-500" />
                      <span className="text-sm font-medium text-zinc-700">{opt.label}</span>
                    </label>
                  ))}
                </div>
                <div>
                  <label className="block text-xs font-medium text-zinc-500 mb-1.5">Descrição / Motivo (opcional)</label>
                  <textarea
                    value={actionRefuseNotes}
                    onChange={e => setActionRefuseNotes(e.target.value)}
                    rows={3}
                    className="w-full border border-zinc-200 rounded-xl px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-red-300 resize-none"
                    placeholder="Ex: cliente achou o valor alto, já tem outro orçamento..."
                  />
                </div>
                <div className="flex gap-3">
                  <button onClick={() => setActionModal(null)}
                    className="flex-1 py-2.5 rounded-xl text-sm font-medium bg-zinc-100 text-zinc-600 hover:bg-zinc-200 transition">
                    Cancelar
                  </button>
                  <button onClick={() => handleQuickRefuse(actionModal.callId, actionRefuseReason, actionRefuseNotes || undefined)}
                    disabled={updatingId === actionModal.callId}
                    className="flex-1 py-2.5 rounded-xl text-sm font-semibold bg-red-500 text-white hover:bg-red-600 disabled:opacity-50 transition">
                    Confirmar
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}
      {retornoOpen && <RetornoModal onClose={() => setRetornoOpen(false)} />}
      {blockModal && (
        <ScheduleBlockModal day={dayFilter} block={blockModal.block} onClose={() => setBlockModal(null)}
          onSaved={() => { setBlockModal(null); setBlocksVersion(v => v + 1) }} />
      )}
      {pickerOpen && (
        <DayPicker value={dayFilter} onPick={setDayFilter} onClose={() => setPickerOpen(false)} onMonthChange={loadMonthBlocks}
          marks={{
            ...Object.fromEntries(monthBlocks.map(b => [b.day, '#a1a1aa'])),
            ...Object.fromEntries(Object.keys(callsByDay).map(d => [d, 'var(--primary)'])),
          }} />
      )}
    </div>
  )
}
