import type { RodriguesDocProps } from '@/components/RodriguesDocument'
import { docHeaderOf } from '@/lib/rodrigues-doc'
import { paymentsFromOs } from '@/lib/payments'
import { serviceWithoutAppliance } from '@/lib/service-config'
import { cleanPartsGuarantee } from '@/lib/parts-guarantee'
import { callAppliances, hasExtraAppliances, type ApplianceResult } from '@/lib/appliances'

const BRL = (v: number) => `R$ ${Number(v || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

export type OsDocKind = 'os' | 'orcamento' | 'laudo'
export const OS_DOC_KINDS: { key: OsDocKind; label: string }[] = [
  { key: 'os', label: 'Ordem de serviço' },
  { key: 'orcamento', label: 'Orçamento' },
  { key: 'laudo', label: 'Laudo técnico' },
]

// Cliente e aparelho do chamado, iguais em todo documento
function callDocBase(tenant: any, call: any) {
  const header = docHeaderOf(tenant)
  const client = call.client ?? {}
  const clientName = client.name ?? call.contact_name ?? ''
  const useCall = !!call.call_address
  const street = [
    useCall ? call.call_address : client.address,
    useCall ? call.address_number : client.address_number,
    useCall ? call.address_complement : client.address_complement,
  ].filter(Boolean).join(', ')
  const neighborhood = (useCall ? call.call_neighborhood : client.neighborhood) || call.call_neighborhood || client.neighborhood
  const city = (useCall ? call.call_city : client.city) || call.call_city || client.city
  const cityLine = [neighborhood, city ? `${city}${/-[A-Z]{2}$/.test(city) ? '' : '-MG'}` : null].filter(Boolean).join(', ')
  return {
    header,
    clientName,
    client: {
      name: clientName,
      addressLines: [street, cityLine, client.cep ? `CEP ${client.cep}` : ''],
      phone: client.phone ?? call.contact_phone,
    },
    info: [
      ['Marca', call.device_brand],
      ['Modelo', call.device_model],
      ['Aparelho', call.appliance_type],
      ['Defeito', serviceWithoutAppliance(call.service_category, call.appliance_type, call.device_brand)],
    ] as [string, string | null | undefined][],
  }
}

const REPORT_TITLE: Record<string, string> = {
  nao_aprovou: 'Relatório de serviço não aprovado',
  pagou_somente_visita: 'Relatório de visita técnica',
  orcamento: 'Relatório de atendimento — orçamento',
}
const REPORT_RESULT: Record<string, string> = {
  nao_aprovou: 'Serviço não aprovado pelo cliente',
  sem_conserto: 'Aparelho sem conserto',
  sem_defeito: 'Aparelho sem defeito',
  pagou_somente_visita: 'Serviço não realizado — paga somente a taxa de visita',
  orcamento: 'Orçamento passado — aguardando a decisão do cliente',
}
const REPORT_TEXT: Record<string, string> = {
  nao_aprovou: 'O técnico compareceu ao endereço, avaliou o aparelho e informou o diagnóstico e o valor do serviço. O cliente não aprovou a execução, e o serviço não foi realizado.',
  sem_conserto: 'O técnico compareceu ao endereço e avaliou o aparelho. Foi constatado que o aparelho não tem conserto, e o serviço não foi realizado.',
  sem_defeito: 'O técnico compareceu ao endereço e avaliou o aparelho. Não foi constatado defeito, e nenhum serviço foi necessário.',
  pagou_somente_visita: 'O técnico compareceu ao endereço e avaliou o aparelho. O serviço não foi realizado; foi cobrada somente a taxa de visita.',
  orcamento: 'O técnico compareceu ao endereço, avaliou o aparelho e passou o orçamento do serviço. O cliente ficou de decidir sobre a execução.',
}

// Relatório do atendimento que NÃO virou serviço (não aprovado, sem
// conserto, só a taxa, orçamento em aberto) — mesmo modelo da OS, sem
// valores, pro cliente guardar ou pra prestar conta.
export function rodriguesVisitReportDoc(tenant: any, call: any, visits: any[], tecnicoName: string): RodriguesDocProps {
  const base = callDocBase(tenant, call)
  const done = visits.filter(v => v.finished_at).sort((a, b) => String(a.finished_at).localeCompare(String(b.finished_at)))
  const last = done[done.length - 1]
  // Motivo: o que o técnico marcou ao encerrar (ex.: "sem conserto"); senão, o status do chamado
  const reason = last?.outcome && REPORT_RESULT[last.outcome] ? last.outcome : call.status
  const when = last ? new Date(last.finished_at) : new Date((call.scheduled_date ?? call.date) + 'T12:00:00')
  const hm = (iso: string) => new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
  const notes = done.map(v => String(v.notes ?? '').trim()).filter(Boolean)
  const fee = Number(call.visit_fee || 0)
  // Vários aparelhos no mesmo chamado: um quadro por aparelho
  const multiApps = hasExtraAppliances(call) ? callAppliances(call) : null
  return {
    header: base.header,
    title: `${REPORT_TITLE[call.status] ?? 'Relatório de atendimento'}${call.call_number ? ` ${call.call_number}` : ''}`,
    date: when.toLocaleDateString('pt-BR'),
    client: base.client,
    info: multiApps ? [] : base.info,
    hideItems: true,
    items: [],
    blocks: [
      ...(multiApps ?? []).map((a, i) => ({
        title: `Aparelho ${i + 1}: ${a.appliance}`,
        fields: [['Marca', a.brand], ['Modelo', a.model], ['Defeito', a.defect]] as [string, string | null | undefined][],
      })),
      {
        title: 'Atendimento',
        fields: [
          ['Data da visita', when.toLocaleDateString('pt-BR')],
          ['Horário', last ? `${hm(last.started_at)} às ${hm(last.finished_at)}` : null],
          ['Técnico', tecnicoName || null],
          ['Visitas realizadas', done.length > 1 ? String(done.length) : null],
          ['Resultado', REPORT_RESULT[reason] ?? 'Serviço não realizado'],
          ['Taxa de visita', call.status === 'pagou_somente_visita' && fee > 0 ? BRL(fee) : null],
        ],
      },
      {
        title: 'Descrição',
        text: [REPORT_TEXT[reason] ?? 'O serviço não foi realizado.', ...notes.map(n => `Observação do técnico: ${n}`)].join('\n\n'),
      },
      // Orçamento que o técnico passou (migration_v63)
      ...(String(call.quote_description ?? '').trim() || Number(call.quote_value) > 0 ? [{
        title: 'Orçamento',
        fields: [['Valor', Number(call.quote_value) > 0 ? BRL(Number(call.quote_value)) : null]] as [string, string | null][],
        text: String(call.quote_description ?? '').trim() || null,
      }] : []),
    ],
    signatures: [base.header.name, base.clientName],
  }
}

// Itens da OS: na Rodrigues a OS tem uma linha de valor fechado; a descrição
// do que foi feito (preenchida pelo técnico) vira o texto da linha.
function osItems(call: any, so: any, prefix = '') {
  const rawItems: any[] = so.items ?? []
  const desc = (so.observations ?? '').trim()
  const items = rawItems.map((it: any) => ({
    description: prefix + (rawItems.length === 1 && desc
      ? desc
      : String(it.description ?? '').replace(/\s*\(valor fechado\)\s*$/i, '')),
    quantity: Number(it.quantity || 1),
    unit_price: Number(it.unit_price ?? 0),
  }))
  const discount = Number(so.discount || 0)
  if (items.length === 0) items.push({ description: prefix + (desc || call.service_category || 'Serviço'), quantity: 1, unit_price: Number(so.total_value || 0) + discount })
  return items
}

function osGuarantee(so: any): string | null {
  return so.has_no_guarantee ? 'Sem garantia'
    : so.has_guarantee_1y ? '1 ano'
    : so.has_guarantee_6m ? '6 meses'
    : so.has_guarantee_90 ? '90 dias'
    : so.has_guarantee_60 ? '60 dias'
    : null
}

// Condições de pagamento; com várias OS (vários aparelhos), soma por forma de pagamento
function paymentConditions(sos: any[]): string | null {
  const merged: { key: string; label: string; amount: number }[] = []
  for (const so of sos) for (const l of paymentsFromOs(so)) {
    const card = l.method === 'Cartão' && l.card_type
      ? ` ${l.card_type === 'credito' ? 'crédito' : 'débito'}${l.card_type === 'credito' && (l.installments ?? 1) > 1 ? ` em ${l.installments}x` : ''}`
      : ''
    const label = `${l.method}${card}`
    const found = merged.find(m => m.key === label)
    if (found) found.amount += Number(l.amount || 0)
    else merged.push({ key: label, label, amount: Number(l.amount || 0) })
  }
  if (merged.length === 0) return null
  return merged.length === 1 ? `${merged[0].label}.` : merged.map(m => `${m.label}: ${BRL(m.amount)}`).join('\n')
}

// Outro aparelho do mesmo atendimento (group_id): com OS (aprovado) ou sem (orçamento)
export interface GroupEntry { call: any; so: any | null; notes?: string | null }   // notes: o que o técnico escreveu ao resolver um retorno

const defectOf = (call: any) => serviceWithoutAppliance(call.service_category, call.appliance_type, call.device_brand)
const applianceName = (call: any) => call.appliance_type || 'Aparelho'

// Ordem de serviço da Rodrigues no modelo de documento deles. O mesmo
// serviço também sai como Orçamento ou Laudo técnico (muda o título e,
// no laudo, entra o parecer do técnico).
// Vários aparelhos no mesmo local (group): os aprovados saem juntos, cada um
// com a sua parte, e os valores somam; o que não foi aprovado entra como
// orçamento (o que precisa fazer e o valor), sem somar no total.
// Retorno: as peças lançadas na OS e o chamado original (pra nota dizer de qual serviço é o retorno)
export interface ReturnInfo { parts?: any[]; original?: { date?: string | null; os_number?: string | null } | null }

const ptDay = (d?: string | null) => d ? new Date(String(d).slice(0, 10) + 'T12:00:00').toLocaleDateString('pt-BR') : ''

// Nota do retorno: diz que é retorno, de qual serviço, e separa a peça
// cobrada do serviço (o total é sempre o que o técnico recebeu)
function returnParts(call: any, so: any, ret: ReturnInfo | undefined) {
  const total = Number(so.total_value || 0)
  const desc = (so.observations ?? '').trim()
  const parts = (ret?.parts ?? []).map((p: any) => ({ name: String(p.item_name ?? 'Peça'), quantity: Number(p.quantity || 1), unit_price: Number(p.unit_value ?? 0) }))
  const partsSum = parts.reduce((t, p) => t + p.quantity * p.unit_price, 0)
  const paid = call.return_parts_paid === true && parts.length > 0 && total > 0
  const preSystem = call.return_of_call_id === call.id
  const original = ret?.original
  const block = {
    title: 'Retorno',
    fields: [
      ['Referente ao serviço', preSystem ? 'Atendido antes do sistema' : [original?.os_number, original?.date ? `feito em ${ptDay(original.date)}` : ''].filter(Boolean).join(' · ') || null],
    ] as [string, string | null][],
    text: total <= 0 ? 'Retorno em garantia, sem cobrança.'
      : paid ? (total - partsSum > 0.009 ? 'Retorno em garantia. O cliente pagou a peça trocada e o serviço.' : 'Retorno em garantia. O cliente pagou somente a peça trocada.')
      : 'Retorno em garantia, com serviço cobrado.',
  }
  let items: { description: string; quantity: number; unit_price: number }[] | null = null
  if (paid && partsSum <= total + 0.009) {
    // Peça cobrada numa linha, serviço (o resto do total) em outra
    items = parts.map(p => ({ description: `Peça: ${p.name}`, quantity: p.quantity, unit_price: p.unit_price }))
    const service = Math.round((total - partsSum) * 100) / 100
    if (service > 0) items.push({ description: desc || 'Serviço', quantity: 1, unit_price: service })
    else if (desc) items[0] = { ...items[0], description: `${items[0].description} (${desc})` }
  } else if (total <= 0) {
    // Garantia: o que foi feito, sem valor, e as peças trocadas sem custo pro cliente
    items = [{ description: desc || 'Retorno em garantia', quantity: 1, unit_price: 0 },
      ...parts.map(p => ({ description: `Peça em garantia: ${p.name}`, quantity: p.quantity, unit_price: 0 }))]
  }
  return { block, items }
}

export function rodriguesOsDoc(tenant: any, call: any, so: any, kind: OsDocKind = 'os', group: GroupEntry[] = [], ret?: ReturnInfo): RodriguesDocProps {
  const base = callDocBase(tenant, call)
  const header = base.header
  const clientName = base.clientName
  const approved: { call: any; so: any }[] = [{ call, so }, ...group.filter(g => g.so).map(g => ({ call: g.call, so: g.so }))]
  // Retorno resolvido sem cobrança (sem OS): sai como "retorno em garantia"
  const returns = group.filter(g => !g.so && g.call.status === 'retorno')
  const refused = group.filter(g => !g.so && !['agendado', 'cancelado', 'retorno'].includes(g.call.status))
  const multi = approved.length + refused.length + returns.length > 1
  const desc = (so.observations ?? '').trim()

  // Vários aparelhos na MESMA OS (migration_v64): resultado de cada aparelho
  const results: ApplianceResult[] | null = Array.isArray(so.appliances) && so.appliances.length > 1 ? so.appliances : null
  if (results && group.length === 0) {
    const anyRefused = results.some(r => !r.approved)
    const blocks: NonNullable<RodriguesDocProps['blocks']> = results.map((r, i) => r.approved ? {
      title: `Aparelho ${i + 1}: ${r.appliance}${anyRefused ? ' (aprovado)' : ''}`,
      fields: [['Marca', r.brand], ['Modelo', r.model], ['Defeito', r.defect]] as [string, string | null | undefined][],
      text: kind === 'laudo' && r.description ? `Serviço realizado: ${r.description}` : null,
    } : {
      title: `Aparelho ${i + 1}: ${r.appliance} (orçamento, não aprovado)`,
      fields: [['Marca', r.brand], ['Modelo', r.model], ['Defeito', r.defect], ['Valor do orçamento', Number(r.value) > 0 ? BRL(Number(r.value)) : null]] as [string, string | null | undefined][],
      text: r.description ? `Orçamento: ${r.description}` : 'Orçamento passado ao cliente, que não aprovou o serviço deste aparelho.',
    })
    const rawItems: any[] = so.items ?? []
    const items = rawItems.length
      ? rawItems.map((it: any) => ({ description: String(it.description ?? '').replace(/\s*\(valor fechado\)\s*$/i, ''), quantity: Number(it.quantity || 1), unit_price: Number(it.unit_price ?? 0) }))
      : results.filter(r => r.approved).map(r => ({ description: `${r.appliance}: ${r.description}`, quantity: 1, unit_price: Number(r.value) || 0 }))
    const conditions = paymentConditions([so])
    const extra = [
      so.has_no_guarantee ? (String(so.no_guarantee_reason ?? '').trim() || 'Serviço sem garantia.') : '',
      desc,
    ].filter(Boolean).join('\n\n')
    return {
      header,
      title: `${OS_DOC_KINDS.find(k => k.key === kind)!.label} ${so.os_number ?? ''}`.trim(),
      date: so.date ? new Date(so.date + 'T12:00:00').toLocaleDateString('pt-BR') : '',
      client: base.client,
      info: [],
      blocks,
      items,
      discount: Number(so.discount || 0),
      payment: conditions ? { conditions } : null,
      guarantee: osGuarantee(so),
      partsGuarantee: cleanPartsGuarantee(so.parts_guarantee),
      extraInfo: extra || null,
      extraTitle: 'Observações',
      signatures: kind === 'os' ? [header.name, clientName] : [header.name],
    }
  }

  if (!multi) {
    const guarantee = osGuarantee(so)
    const conditions = paymentConditions([so])
    const isReturn = !!call.return_of_call_id
    const r = isReturn ? returnParts(call, so, ret) : null
    const blocks: NonNullable<RodriguesDocProps['blocks']> = [
      ...(r ? [r.block] : []),
      // Laudo: o parecer do técnico (o que foi encontrado e feito) em destaque
      ...(kind === 'laudo' ? [{
        title: 'Parecer técnico',
        text: [
          call.service_category ? `Defeito apresentado: ${defectOf(call) || call.service_category}` : '',
          desc ? `Serviço realizado: ${desc}` : 'Serviço realizado conforme descrito abaixo.',
        ].filter(Boolean).join('\n\n'),
      }] : []),
    ]
    return {
      header,
      title: `${OS_DOC_KINDS.find(k => k.key === kind)!.label} ${so.os_number ?? ''}${isReturn ? ' · Retorno' : ''}`.trim(),
      date: so.date ? new Date(so.date + 'T12:00:00').toLocaleDateString('pt-BR') : '',
      client: base.client,
      info: isReturn ? base.info.map(([l, v]) => (l === 'Defeito' ? ['Serviço anterior', v] : [l, v]) as [string, string | null | undefined]) : base.info,
      items: r?.items ?? osItems(call, so),
      blocks: blocks.length ? blocks : undefined,
      discount: Number(so.discount || 0),
      payment: conditions ? { conditions } : null,
      guarantee,
      partsGuarantee: cleanPartsGuarantee(so.parts_guarantee),
      // Sem garantia: o motivo que o técnico escreveu sai em Observações
      extraInfo: so.has_no_guarantee ? (String(so.no_guarantee_reason ?? '').trim() || 'Serviço sem garantia.') : null,
      extraTitle: 'Observações',
      signatures: kind === 'os' ? [header.name, clientName] : [header.name],
    }
  }

  // ── Vários aparelhos ──
  const blocks: NonNullable<RodriguesDocProps['blocks']> = []
  approved.forEach((a, i) => {
    const d = (a.so.observations ?? '').trim()
    blocks.push({
      title: `Aparelho ${i + 1}: ${applianceName(a.call)}${a.call.return_of_call_id ? ' (retorno em garantia)' : refused.length ? ' (aprovado)' : ''}`,
      fields: [['Marca', a.call.device_brand], ['Modelo', a.call.device_model], ['Defeito', defectOf(a.call)]],
      text: kind === 'laudo' ? (d ? `Serviço realizado: ${d}` : 'Serviço realizado conforme descrito abaixo.') : null,
    })
  })
  returns.forEach((r, i) => {
    blocks.push({
      title: `Aparelho ${approved.length + i + 1}: ${applianceName(r.call)} (retorno em garantia)`,
      fields: [['Marca', r.call.device_brand], ['Modelo', r.call.device_model], ['Serviço anterior', defectOf(r.call)]],
      text: [`Retorno em garantia, sem cobrança.`, String(r.notes ?? '').trim() ? `Resolvido: ${String(r.notes).trim()}` : ''].filter(Boolean).join('\n'),
    })
  })
  refused.forEach((r, i) => {
    const value = Number(r.call.quote_value || 0)
    blocks.push({
      title: `Aparelho ${approved.length + returns.length + i + 1}: ${applianceName(r.call)} (orçamento, não aprovado)`,
      fields: [['Marca', r.call.device_brand], ['Modelo', r.call.device_model], ['Defeito', defectOf(r.call)], ['Valor do orçamento', value > 0 ? BRL(value) : null]],
      text: String(r.call.quote_description ?? '').trim()
        ? `Orçamento: ${String(r.call.quote_description).trim()}`
        : 'Orçamento passado ao cliente, que não aprovou o serviço deste aparelho.',
    })
  })

  const items = approved.flatMap(a => osItems(a.call, a.so, approved.length > 1 ? `${applianceName(a.call)}: ` : ''))
  const discount = approved.reduce((t, a) => t + Number(a.so.discount || 0), 0)
  const conditions = paymentConditions(approved.map(a => a.so))
  const gs = approved.map(a => osGuarantee(a.so))
  const guarantee = gs.every(g => g === gs[0]) ? gs[0]
    : approved.map((a, i) => `${applianceName(a.call)}: ${gs[i] ?? '—'}`).join('\n')
  const partsGuarantee = approved.flatMap(a => cleanPartsGuarantee(a.so.parts_guarantee)
    .map(g => approved.length > 1 ? { ...g, part: `${applianceName(a.call)} — ${g.part}` } : g))
  const noGuarantee = approved.filter(a => a.so.has_no_guarantee)
    .map(a => `${approved.length > 1 ? `${applianceName(a.call)}: ` : ''}${String(a.so.no_guarantee_reason ?? '').trim() || 'Serviço sem garantia.'}`)
  const numbers = approved.map(a => a.so.os_number).filter(Boolean).join(' / ')

  return {
    header,
    title: `${OS_DOC_KINDS.find(k => k.key === kind)!.label} ${numbers}`.trim(),
    date: so.date ? new Date(so.date + 'T12:00:00').toLocaleDateString('pt-BR') : '',
    client: base.client,
    info: [],
    blocks,
    items,
    discount,
    payment: conditions ? { conditions } : null,
    guarantee,
    partsGuarantee,
    extraInfo: noGuarantee.length ? noGuarantee.join('\n') : null,
    extraTitle: 'Observações',
    signatures: kind === 'os' ? [header.name, clientName] : [header.name],
  }
}
