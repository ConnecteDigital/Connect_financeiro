'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { UserRound, Timer, Lock } from 'lucide-react'
import type { BlockOnDay } from '@/lib/db/schedule-blocks'
import { createClient } from '@/lib/supabase/client'
import { getAuxiliaries } from '@/lib/db/auxiliaries'
import { localYmd } from '@/lib/tecnico-queue'

// Aba Chamados do GERENTE da Rodrigues: em vez da lista de chamados, um
// painel do dia — cada técnico com sua linha do tempo (00h a 24h) e o
// resumo do dia dele. Quem aprova/recusa é o técnico; aqui é só acompanhar.

const HOUR_PX = 120
const DAY_PX = HOUR_PX * 24
const NAME_COL = 'w-44'
const ROW_H = 46
const DEFAULT_MIN = 60 // duração presumida de um serviço que ainda não começou

type Phase = 'a_fazer' | 'andamento' | 'aprovado' | 'orcamento' | 'recusado' | 'retorno' | 'outro'

const PHASE: Record<Phase, { label: string; block: string; dot: string }> = {
  a_fazer:   { label: 'A fazer',      block: 'bg-blue-50 border-blue-300 text-blue-900',          dot: 'bg-blue-400' },
  andamento: { label: 'Em andamento', block: 'bg-emerald-500 border-emerald-600 text-white',      dot: 'bg-emerald-500' },
  aprovado:  { label: 'Aprovado',     block: 'bg-emerald-50 border-emerald-300 text-emerald-900', dot: 'bg-emerald-300' },
  orcamento: { label: 'Orçamento',    block: 'bg-sky-50 border-sky-300 text-sky-900',             dot: 'bg-sky-400' },
  recusado:  { label: 'Recusado',     block: 'bg-amber-50 border-amber-300 text-amber-900',       dot: 'bg-amber-400' },
  retorno:   { label: 'Retorno',      block: 'bg-violet-50 border-violet-300 text-violet-900',    dot: 'bg-violet-400' },
  outro:     { label: 'Outro',        block: 'bg-zinc-100 border-zinc-300 text-zinc-700',         dot: 'bg-zinc-400' },
}

function phaseOf(c: any, open: boolean): Phase {
  if (open) return 'andamento'
  switch (c.status) {
    case 'agendado': return 'a_fazer'
    case 'aprovado': return 'aprovado'
    case 'orcamento': return 'orcamento'
    case 'retorno': return 'retorno'
    case 'nao_aprovou': case 'pagou_somente_visita': case 'nao_quis_visita': case 'cancelado': return 'recusado'
    default: return 'outro'
  }
}

const fmtMoney = (v: number) => `R$ ${v.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}`
const hhmm = (min: number) => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(Math.round(min % 60)).padStart(2, '0')}`

interface Block {
  call: any
  phase: Phase
  start: number // minutos desde 00:00
  end: number
  timed: boolean
  row: number
}

interface Lane {
  id: string
  name: string
  blocks: Block[]
  untimed: Block[]
  rows: number
  total: number
  revenue: number
  counts: Record<Phase, number>
  locks: BlockOnDay[]   // bloqueios de agenda do técnico neste dia
}

export default function RodriguesDayBoard({ calls, day, blocks = [], onEditBlock }: {
  calls: any[]
  day: string
  blocks?: BlockOnDay[]
  onEditBlock?: (b: BlockOnDay) => void
}) {
  const [tecnicos, setTecnicos] = useState<any[]>([])
  const [visits, setVisits] = useState<any[]>([])
  const [now, setNow] = useState(() => new Date())
  const scrollRef = useRef<HTMLDivElement>(null)
  // Computador: linha do tempo na horizontal, todos os técnicos.
  // Celular: escolhe o técnico e vê o dia dele na vertical.
  const [isMobile, setIsMobile] = useState(false)
  useEffect(() => {
    const fit = () => setIsMobile(window.innerWidth < 640)
    fit()
    window.addEventListener('resize', fit)
    return () => window.removeEventListener('resize', fit)
  }, [])
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const isToday = day === localYmd(now)

  useEffect(() => {
    getAuxiliaries().then(a => setTecnicos(a.filter((x: any) => x.type === 'tecnico'))).catch(console.error)
  }, [])

  // Visitas (Iniciar/Encerrar do técnico) dos chamados do dia — atualiza
  // a cada minuto pra acompanhar quem está em atendimento
  const callIds = useMemo(() => calls.map(c => c.id).sort().join(','), [calls])
  useEffect(() => {
    const ids = callIds ? callIds.split(',') : []
    const load = () => {
      if (!ids.length) { setVisits([]); return }
      createClient().from('service_visits').select('call_id, started_at, finished_at, outcome').in('call_id', ids)
        .then(({ data }) => setVisits(data ?? []))
    }
    load()
    const t = setInterval(() => { load(); setNow(new Date()) }, 60_000)
    return () => clearInterval(t)
  }, [callIds])

  // Começa mostrando a partir das 07h (ou 1h antes de agora, se for hoje)
  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    const n = new Date()
    const startHour = day === localYmd(n) ? Math.max(0, Math.min(n.getHours() - 1, 7)) : 7
    el.scrollLeft = startHour * HOUR_PX
  }, [day, isMobile])

  const dayStart = useMemo(() => new Date(day + 'T00:00:00').getTime(), [day])
  const toMin = (iso: string) => Math.min(1440, Math.max(0, (new Date(iso).getTime() - dayStart) / 60_000))

  const lanes: Lane[] = useMemo(() => {
    const byCall = new Map<string, any[]>()
    for (const v of visits) {
      if (!byCall.has(v.call_id)) byCall.set(v.call_id, [])
      byCall.get(v.call_id)!.push(v)
    }
    const nowMin = (now.getTime() - dayStart) / 60_000
    const blocks_ = blocks

    const build = (id: string, name: string, list: any[]): Lane => {
      const blocks: Block[] = []
      const untimed: Block[] = []
      const counts = Object.fromEntries(Object.keys(PHASE).map(k => [k, 0])) as Record<Phase, number>
      let revenue = 0
      for (const c of list) {
        // Só as visitas DESTE dia (ou a que está em andamento): chamado
        // reagendado tem a visita do dia anterior, que não pode puxar o
        // horário de hoje pra 00:00 — nesse caso vale o horário agendado
        const vs = (byCall.get(c.id) ?? [])
          .filter(v => !v.finished_at || localYmd(new Date(v.started_at)) === day)
          .sort((a, b) => a.started_at.localeCompare(b.started_at))
        const open = vs.some(v => !v.finished_at)
        const phase = phaseOf(c, open)
        counts[phase]++
        revenue += Number(c.service_orders?.[0]?.total_value ?? 0)
        // Horário: o que aconteceu de verdade (visitas) ou o agendado
        let start: number | null = null
        let end: number | null = null
        if (vs.length) {
          start = toMin(vs[0].started_at)
          const last = vs[vs.length - 1]
          end = last.finished_at ? toMin(last.finished_at) : Math.min(1440, Math.max(nowMin, start + 15))
        } else if (c.scheduled_time) {
          const [h, m] = String(c.scheduled_time).split(':').map(Number)
          start = h * 60 + (m || 0)
          end = start + (Number(c.duration_minutes) || DEFAULT_MIN)
        }
        const b: Block = { call: c, phase, start: start ?? 0, end: Math.min(1440, Math.max(end ?? 0, (start ?? 0) + 30)), timed: start !== null, row: 0 }
        ;(b.timed ? blocks : untimed).push(b)
      }
      // Empilha os que se sobrepõem em linhas
      // Mesmo horário: o chamado criado primeiro vem antes
      blocks.sort((a, b) => a.start - b.start || String(a.call.created_at ?? '').localeCompare(String(b.call.created_at ?? '')))
      const rowEnds: number[] = []
      for (const b of blocks) {
        let r = rowEnds.findIndex(e => e <= b.start)
        if (r === -1) { r = rowEnds.length; rowEnds.push(0) }
        rowEnds[r] = b.end
        b.row = r
      }
      const locks = blocks_.filter(b => b.auxiliary_id === id || (b.auxiliary_id === null && id !== 'none'))
      untimed.sort((a, b) => String(a.call.created_at ?? '').localeCompare(String(b.call.created_at ?? '')))
      return { id, name, blocks, untimed, rows: Math.max(1, rowEnds.length), total: list.length, revenue, counts, locks }
    }

    const byTec = new Map<string, any[]>()
    const noTec: any[] = []
    for (const c of calls) {
      if (c.technician_id) {
        if (!byTec.has(c.technician_id)) byTec.set(c.technician_id, [])
        byTec.get(c.technician_id)!.push(c)
      } else noTec.push(c)
    }
    const out = tecnicos.map(t => build(t.id, t.name, byTec.get(t.id) ?? []))
    // Chamado com técnico que não está mais na lista (ex.: excluído)
    for (const [tid, list] of byTec) {
      if (!tecnicos.some(t => t.id === tid)) out.push(build(tid, 'Técnico removido', list))
    }
    out.sort((a, b) => b.total - a.total || a.name.localeCompare(b.name))
    if (noTec.length) out.push(build('none', 'Técnico a confirmar', noTec))
    return out
  }, [calls, tecnicos, visits, now, dayStart, blocks])

  const dayCounts = useMemo(() => {
    const c = Object.fromEntries(Object.keys(PHASE).map(k => [k, 0])) as Record<Phase, number>
    for (const l of lanes) for (const k of Object.keys(c) as Phase[]) c[k] += l.counts[k]
    return c
  }, [lanes])
  const dayRevenue = lanes.reduce((s, l) => s + l.revenue, 0)
  const nowMin = (now.getTime() - dayStart) / 60_000

  // Celular: técnico escolhido (por padrão o que tem mais serviços)
  const selected = lanes.find(l => l.id === selectedId) ?? lanes[0] ?? null

  const summary: { label: string; value: number | string; cls: string }[] = [
    { label: 'Chamados', value: calls.length, cls: 'text-zinc-900' },
    { label: 'A fazer', value: dayCounts.a_fazer, cls: 'text-blue-600' },
    { label: 'Em andamento', value: dayCounts.andamento, cls: 'text-emerald-600' },
    { label: 'Aprovados', value: dayCounts.aprovado + dayCounts.retorno, cls: 'text-emerald-700' },
    { label: 'Orçamentos', value: dayCounts.orcamento, cls: 'text-sky-600' },
    { label: 'Recusados', value: dayCounts.recusado, cls: 'text-amber-600' },
  ]

  return (
    <div className="space-y-4">
      {/* Resumo do dia */}
      <div className="grid grid-cols-3 sm:grid-cols-6 gap-2">
        {summary.map(s => (
          <div key={s.label} className="bg-white rounded-2xl border border-zinc-100 shadow-sm px-3 py-2.5">
            <p className={`text-xl font-bold ${s.cls}`}>{s.value}</p>
            <p className="text-[11px] font-medium text-zinc-500 leading-tight">{s.label}</p>
          </div>
        ))}
      </div>
      {dayRevenue > 0 && (
        <p className="text-xs text-zinc-500 -mt-2">Faturado no dia: <span className="font-semibold text-zinc-700">{fmtMoney(dayRevenue)}</span></p>
      )}

      {isMobile ? (
        <>
          {/* Técnicos: resumo de cada um; toque pra ver o dia dele */}
          <div className="grid grid-cols-2 gap-2">
            {lanes.map(l => {
              const active = selected?.id === l.id
              return (
                <button key={l.id} type="button" onClick={() => setSelectedId(l.id)}
                  className={`text-left rounded-2xl border px-3 py-2.5 transition ${active ? 'bg-white shadow-sm' : 'bg-white/60 border-zinc-100'}`}
                  style={active ? { borderColor: 'var(--primary)', boxShadow: '0 0 0 1px var(--primary)' } : {}}>
                  <p className={`text-sm font-semibold truncate ${l.id === 'none' ? 'text-red-600' : 'text-zinc-800'}`}>{l.name}</p>
                  <p className="text-xs text-zinc-500">{l.total === 0 ? 'Livre' : `${l.total} serviço${l.total > 1 ? 's' : ''}`}</p>
                  {l.locks.length > 0 && (
                    <p className="text-[10px] font-semibold text-zinc-500 mt-1 flex items-center gap-1"><Lock className="w-3 h-3" /> {l.locks.some(b => b.all_day) ? 'Dia bloqueado' : `${l.locks.length} bloqueio${l.locks.length > 1 ? 's' : ''}`}</p>
                  )}
                  {l.total > 0 && (
                    <div className="flex flex-wrap gap-1.5 mt-1">
                      {(Object.keys(PHASE) as Phase[]).filter(k => l.counts[k] > 0).map(k => (
                        <span key={k} title={PHASE[k].label} className="inline-flex items-center gap-0.5 text-[10px] font-semibold text-zinc-600">
                          <span className={`w-1.5 h-1.5 rounded-full ${PHASE[k].dot}`} />{l.counts[k]}
                        </span>
                      ))}
                    </div>
                  )}
                </button>
              )
            })}
          </div>

          {/* Dia do técnico escolhido: linha do tempo vertical, na ordem do horário */}
          {selected && (
            <div className="bg-white rounded-2xl border border-zinc-100 shadow-sm overflow-hidden">
              <p className="px-4 py-2.5 border-b border-zinc-100 text-sm font-semibold text-zinc-700">
                Dia de {selected.name}
              </p>
              {selected.blocks.length === 0 && selected.locks.length === 0 ? (
                <p className="px-4 py-8 text-center text-sm text-zinc-400">Nenhum serviço com horário neste dia.</p>
              ) : (
                <div className="px-4 py-3">
                  {(() => {
                    // Serviços e bloqueios juntos, na ordem do horário
                    const rows: { start: number; end: number; b?: Block; lock?: BlockOnDay }[] = [
                      ...selected.blocks.map(b => ({ start: b.start, end: b.end, b })),
                      ...selected.locks.map(lock => ({ start: lock.startMin, end: lock.endMin, lock })),
                    ].sort((a, b) => a.start - b.start || String('b' in a ? a.b.call.created_at ?? '' : '').localeCompare(String('b' in b ? b.b.call.created_at ?? '' : '')))
                    return rows.map((row, i) => {
                    const prev = rows[i - 1]
                    const showNow = isToday && nowMin < row.start && (!prev || nowMin >= prev.start)
                    const last = i === rows.length - 1
                    if (row.lock) {
                      const lock = row.lock
                      return (
                        <div key={`lock-${lock.id}-${i}`}>
                          {showNow && <NowMark min={nowMin} />}
                          <div className="flex gap-3">
                            <div className="w-11 flex-shrink-0 text-right pt-2.5">
                              <p className="text-sm font-bold text-zinc-500 tabular-nums">{lock.all_day ? 'Dia' : hhmm(lock.startMin)}</p>
                              {!lock.all_day && <p className="text-[10px] text-zinc-400 tabular-nums">até {hhmm(lock.endMin)}</p>}
                            </div>
                            <div className="relative flex flex-col items-center flex-shrink-0">
                              <span className="mt-3.5 w-3 h-3 rounded-full ring-4 ring-white bg-zinc-400" />
                              {!last && <span className="flex-1 w-px bg-zinc-200 mt-1" />}
                            </div>
                            <button type="button" onClick={() => onEditBlock?.(lock)}
                              className="flex-1 min-w-0 mb-3 rounded-xl border border-zinc-300 bg-zinc-100 px-3 py-2 text-left active:scale-[0.99] transition"
                              style={{ backgroundImage: 'repeating-linear-gradient(135deg, transparent 0 8px, rgba(0,0,0,0.04) 8px 16px)' }}>
                              <p className="text-sm font-bold text-zinc-700 truncate flex items-center gap-1.5"><Lock className="w-3.5 h-3.5" /> Bloqueio{lock.reason ? ` · ${lock.reason}` : ''}</p>
                              <p className="text-xs text-zinc-500">{lock.all_day ? 'Dia inteiro' : `${hhmm(lock.startMin)} – ${hhmm(lock.endMin)}`}{lock.repeat_weekly ? ' · toda semana' : ''}{lock.auxiliary_id === null ? ' · todos' : ''}</p>
                            </button>
                          </div>
                        </div>
                      )
                    }
                    const b = row.b!
                    const name = b.call.client?.name ?? b.call.contact_name ?? 'Sem nome'
                    const started = b.phase !== 'a_fazer' && visits.some(v => v.call_id === b.call.id)
                    return (
                      <div key={b.call.id}>
                        {showNow && <NowMark min={nowMin} />}
                        <div className="flex gap-3">
                          <div className="w-11 flex-shrink-0 text-right pt-2.5">
                            <p className="text-sm font-bold text-zinc-800 tabular-nums">{hhmm(b.start)}</p>
                            <p className="text-[10px] text-zinc-400 tabular-nums">até {started && b.phase === 'andamento' ? 'agora' : hhmm(b.end)}</p>
                          </div>
                          <div className="relative flex flex-col items-center flex-shrink-0">
                            <span className={`mt-3.5 w-3 h-3 rounded-full ring-4 ring-white ${PHASE[b.phase].dot} ${b.phase === 'andamento' ? 'animate-pulse' : ''}`} />
                            {!last && <span className="flex-1 w-px bg-zinc-200 mt-1" />}
                          </div>
                          <Link href={`/dashboard/chamados/${b.call.id}`}
                            className={`flex-1 min-w-0 mb-3 rounded-xl border px-3 py-2 active:scale-[0.99] transition ${PHASE[b.phase].block}`}>
                            <p className="text-sm font-bold truncate">{name}</p>
                            <p className="text-xs opacity-90 truncate">
                              {b.phase === 'andamento' ? <><Timer className="inline w-3 h-3 -mt-0.5" /> Em andamento</> : PHASE[b.phase].label}
                              {b.call.call_neighborhood ? ` · ${b.call.call_neighborhood}` : ''}
                            </p>
                            {b.call.service_category && <p className="text-xs opacity-75 truncate">{b.call.service_category}</p>}
                          </Link>
                        </div>
                      </div>
                    )
                  })
                  })()}
                  {isToday && selected.blocks.every(b => nowMin >= b.start) && selected.locks.every(b => nowMin >= b.startMin) && <NowMark min={nowMin} />}
                </div>
              )}
            </div>
          )}
        </>
      ) : (
      /* Linha do tempo por técnico */
      <div className="bg-white rounded-2xl border border-zinc-100 shadow-sm overflow-hidden">
        <div ref={scrollRef} className="overflow-x-auto">
          <div className="relative" style={{ width: 'max-content' }}>
            {/* Régua de horas */}
            <div className="flex border-b border-zinc-100 sticky top-0 bg-white z-20">
              <div className={`${NAME_COL} flex-shrink-0 sticky left-0 bg-white z-30 border-r border-zinc-100 px-3 py-2 text-[11px] font-semibold text-zinc-400 uppercase`}>
                Técnico
              </div>
              <div className="relative h-8" style={{ width: DAY_PX }}>
                {Array.from({ length: 24 }).map((_, h) => (
                  <span key={h} className="absolute top-2 text-[11px] text-zinc-400 tabular-nums -translate-x-1/2"
                    style={{ left: h * HOUR_PX + (h === 0 ? 14 : 0) }}>
                    {String(h).padStart(2, '0')}h
                  </span>
                ))}
              </div>
            </div>

            {lanes.length === 0 && (
              <p className="px-4 py-10 text-sm text-zinc-400 sticky left-0">Nenhum técnico cadastrado.</p>
            )}

            {lanes.map(l => (
              <div key={l.id} className="flex border-b border-zinc-50 last:border-b-0">
                {/* Nome + resumo do técnico */}
                <div className={`${NAME_COL} flex-shrink-0 sticky left-0 bg-white z-10 border-r border-zinc-100 px-3 py-2`}>
                  <div className="flex items-center gap-1.5 min-w-0">
                    <UserRound className="w-3.5 h-3.5 flex-shrink-0 text-zinc-400" />
                    <p className={`text-sm font-semibold truncate ${l.id === 'none' ? 'text-red-600' : 'text-zinc-800'}`}>{l.name}</p>
                  </div>
                  <p className="text-xs text-zinc-500 mt-0.5">
                    {l.total === 0 ? 'Livre' : `${l.total} serviço${l.total > 1 ? 's' : ''}`}
                  </p>
                  {l.total > 0 && (
                    <div className="flex flex-wrap gap-1 mt-1">
                      {(Object.keys(PHASE) as Phase[]).filter(k => l.counts[k] > 0).map(k => (
                        <span key={k} title={PHASE[k].label} className="inline-flex items-center gap-0.5 text-[10px] font-semibold text-zinc-600">
                          <span className={`w-1.5 h-1.5 rounded-full ${PHASE[k].dot}`} />{l.counts[k]}
                        </span>
                      ))}
                    </div>
                  )}
                  {l.revenue > 0 && <p className="text-[10px] text-zinc-400 mt-0.5 hidden sm:block">{fmtMoney(l.revenue)}</p>}
                </div>

                {/* Faixa do dia */}
                <div className="relative" style={{ width: DAY_PX, height: Math.max(l.rows * ROW_H + 12, 64) }}>
                  {Array.from({ length: 24 }).map((_, h) => (
                    <div key={h} className={`absolute top-0 bottom-0 border-l ${h % 6 === 0 ? 'border-zinc-200' : 'border-zinc-100'}`} style={{ left: h * HOUR_PX }} />
                  ))}
                  {l.locks.map((lock, i) => (
                    <button key={`lock-${lock.id}-${i}`} type="button" onClick={() => onEditBlock?.(lock)}
                      title={`Bloqueio${lock.reason ? ` · ${lock.reason}` : ''} · ${lock.all_day ? 'dia inteiro' : `${hhmm(lock.startMin)} – ${hhmm(lock.endMin)}`}`}
                      className="absolute top-0 bottom-0 bg-zinc-200/70 border-x border-zinc-300 text-left px-1.5 py-1 overflow-hidden hover:bg-zinc-300/70 transition"
                      style={{ left: lock.startMin / 60 * HOUR_PX, width: Math.max((lock.endMin - lock.startMin) / 60 * HOUR_PX, 40), backgroundImage: 'repeating-linear-gradient(135deg, transparent 0 8px, rgba(0,0,0,0.05) 8px 16px)' }}>
                      <p className="text-[11px] font-bold text-zinc-600 truncate flex items-center gap-1"><Lock className="w-3 h-3" /> {lock.reason || 'Bloqueio'}</p>
                      <p className="text-[10px] text-zinc-500 truncate">{lock.all_day ? 'Dia inteiro' : `${hhmm(lock.startMin)} – ${hhmm(lock.endMin)}`}</p>
                    </button>
                  ))}
                  {l.blocks.map(b => {
                    const w = Math.max((b.end - b.start) / 60 * HOUR_PX, 70)
                    const name = b.call.client?.name ?? b.call.contact_name ?? 'Sem nome'
                    return (
                      <Link key={b.call.id} href={`/dashboard/chamados/${b.call.id}`}
                        title={`${hhmm(b.start)} · ${name} · ${PHASE[b.phase].label}${b.call.service_category ? ` · ${b.call.service_category}` : ''}`}
                        className={`absolute rounded-lg border px-1.5 py-1 overflow-hidden hover:shadow-md hover:z-10 transition ${PHASE[b.phase].block}`}
                        style={{ left: b.start / 60 * HOUR_PX + 1, width: w - 2, top: 6 + b.row * ROW_H, height: ROW_H - 6 }}>
                        <p className="text-[11px] font-bold leading-tight truncate">
                          {hhmm(b.start)}–{hhmm(b.end)} {name}
                        </p>
                        <p className="text-[10px] leading-tight truncate opacity-80">
                          {b.phase === 'andamento' ? <><span className="inline-block w-1.5 h-1.5 rounded-full bg-white animate-pulse mr-1 align-middle" /><Timer className="inline w-2.5 h-2.5 -mt-0.5" /> em andamento</> : [b.call.call_neighborhood, b.call.service_category].filter(Boolean).join(' · ') || PHASE[b.phase].label}
                        </p>
                      </Link>
                    )
                  })}
                  {isToday && (
                    <div className="absolute top-0 bottom-0 w-0.5 bg-red-500 z-[5] pointer-events-none" style={{ left: nowMin / 60 * HOUR_PX }} />
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      )}

      {/* Legenda */}
      <div className="flex flex-wrap gap-x-3 gap-y-1">
        {(['a_fazer', 'andamento', 'aprovado', 'orcamento', 'recusado', 'retorno'] as Phase[]).map(k => (
          <span key={k} className="inline-flex items-center gap-1 text-[11px] text-zinc-500">
            <span className={`w-2.5 h-2.5 rounded-sm ${PHASE[k].dot}`} />{PHASE[k].label}
          </span>
        ))}
        <span className="inline-flex items-center gap-1 text-[11px] text-zinc-500">
          <span className="w-2.5 h-2.5 rounded-sm bg-zinc-300" />Bloqueio
        </span>
        {isToday && (
          <span className="inline-flex items-center gap-1 text-[11px] text-zinc-500">
            <span className="w-0.5 h-3 bg-red-500" />Agora
          </span>
        )}
      </div>

      {/* Sem horário marcado */}
      {lanes.some(l => l.untimed.length > 0) && (
        <div className="bg-white rounded-2xl border border-zinc-100 shadow-sm overflow-hidden">
          <p className="px-4 py-3 border-b border-zinc-100 text-sm font-semibold text-zinc-700">Sem horário marcado</p>
          <div className="divide-y divide-zinc-50">
            {lanes.flatMap(l => l.untimed.map(b => (
              <Link key={b.call.id} href={`/dashboard/chamados/${b.call.id}`}
                className="flex items-center justify-between gap-2 px-4 py-2.5 hover:bg-zinc-50 transition">
                <div className="min-w-0">
                  <p className="text-sm font-medium text-zinc-800 truncate">{b.call.client?.name ?? b.call.contact_name ?? 'Sem nome'}</p>
                  <p className="text-xs text-zinc-500 truncate">{[l.name, b.call.service_category].filter(Boolean).join(' · ')}</p>
                </div>
                <span className={`flex-shrink-0 px-2 py-0.5 rounded-md text-[11px] font-semibold border ${PHASE[b.phase].block}`}>{PHASE[b.phase].label}</span>
              </Link>
            )))}
          </div>
        </div>
      )}
    </div>
  )
}

function NowMark({ min }: { min: number }) {
  return (
    <div className="flex items-center gap-2 mb-3">
      <span className="w-11 text-right text-[11px] font-bold text-red-500 tabular-nums">{hhmm(min)}</span>
      <span className="w-2 h-2 rounded-full bg-red-500 flex-shrink-0 ml-0.5" />
      <span className="flex-1 h-px bg-red-400" />
      <span className="text-[10px] font-semibold text-red-500 uppercase">Agora</span>
    </div>
  )
}
