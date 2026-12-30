'use client'

import Portal from '@/components/Portal'
import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { Search, X, Loader2, ArrowLeft, UserPlus } from 'lucide-react'
import { useTenant } from '@/lib/tenant-context'
import { APPLIANCE_BRANDS, applianceTypesFor, servicesForAppliance, rodriguesServiceLabel } from '@/lib/service-config'
import { lookupCep } from '@/lib/cep'
import { searchApprovedCalls, createCall } from '@/lib/db/calls'
import { createServiceOrder, syncOsAutoExpenses } from '@/lib/db/service-orders'
import { getAuxiliaries } from '@/lib/db/auxiliaries'
import { getStockItems, addServiceOrderParts, adjustStockQuantity } from '@/lib/db/stock'
import { formatAddress } from '@/lib/address'
import StockPartPicker from '@/components/StockPartPicker'
import { toastSuccess } from '@/components/Toast'
import { getServiceTypes } from '@/lib/db/service-types'
import { createClient } from '@/lib/supabase/client'
import MoneyInput from '@/components/MoneyInput'
import ExtraAppliancesEditor, { type ExtraAppliance } from '@/components/ExtraAppliancesEditor'

interface PartLine { stock_item_id: string; item_name: string; quantity: number; unit_value: number; total_value: number }

function localToday() {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

const inputCls = 'w-full px-3 py-2.5 border border-slate-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-orange-400 bg-white'

// Retorno (garantia) da Rodrigues: escolhe um chamado aprovado e agenda a
// volta do técnico (ele finaliza pelo login dele) ou registra um retorno já
// feito. Não cobra serviço; só a peça, se o cliente pagar.
export default function RetornoModal({ onClose }: { onClose: () => void }) {
  const router = useRouter()
  const [search, setSearch] = useState('')
  const [results, setResults] = useState<any[]>([])
  const [searching, setSearching] = useState(false)
  const [original, setOriginal] = useState<any>(null)

  const [auxiliaries, setAuxiliaries] = useState<any[]>([])
  const [stockItems, setStockItems] = useState<any[]>([])
  const [tecnicoId, setTecnicoId] = useState('')
  const [mode, setMode] = useState<'agendar' | 'registrar'>('agendar')
  const [date, setDate] = useState(localToday)
  const [time, setTime] = useState('')
  const [lines, setLines] = useState<PartLine[]>([])
  const [description, setDescription] = useState('')
  const [partsPaid, setPartsPaid] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  // Cliente atendido antes de usar o sistema: não tem chamado pra buscar,
  // então os dados dele são digitados aqui
  const { tenant } = useTenant()
  const [manual, setManual] = useState(false)
  const [m, setM] = useState({ name: '', phone: '', cep: '', address: '', number: '', neighborhood: '', city: '', appliance: '', brand: '', previous: '' })
  const [cepLoading, setCepLoading] = useState(false)
  // Outro aparelho no mesmo local (orçamento novo) junto com o retorno (migration_v63)
  const multiAppliance = tenant?.call_form_config?.multi_appliance === true
  const [extras, setExtras] = useState<ExtraAppliance[]>([])
  const [extraFee, setExtraFee] = useState(0)
  const [serviceNames, setServiceNames] = useState<string[]>([])
  const [serviceCats, setServiceCats] = useState<Record<string, string | null>>({})
  // CEP com 8 dígitos: completa rua, bairro e cidade
  async function onCep(value: string) {
    const digits = value.replace(/\D/g, '').slice(0, 8)
    const masked = digits.length > 5 ? `${digits.slice(0, 5)}-${digits.slice(5)}` : digits
    setM(prev => ({ ...prev, cep: masked }))
    if (digits.length !== 8) return
    setCepLoading(true)
    try {
      const r = await lookupCep(digits)
      if (r) setM(prev => ({ ...prev, address: r.address || prev.address, neighborhood: r.neighborhood || prev.neighborhood, city: r.city ? `${r.city}${r.state ? ` - ${r.state}` : ''}` : prev.city }))
    } catch { /* sem internet: preenche na mão */ } finally { setCepLoading(false) }
  }
  const setField = (k: keyof typeof m) => (e: { target: { value: string } }) => setM(prev => ({ ...prev, [k]: e.target.value }))

  function continueManual() {
    if (!m.name.trim()) { setError('Informe o nome do cliente.'); return }
    setError('')
    setOriginal({
      manual: true, id: null, client_id: null,
      contact_name: m.name.trim(), contact_phone: m.phone.trim() || null,
      origin: 'Retorno', service_category: m.previous.trim() || null,
      call_address: m.address.trim() || null, address_number: m.number.trim() || null,
      call_neighborhood: m.neighborhood.trim() || null, call_city: m.city.trim() || null,
      call_cep: m.cep.replace(/\D/g, '') || null,
      appliance_type: m.appliance || null, device_brand: m.brand || null,
    })
    setTecnicoId('')
    setLines([])
  }

  useEffect(() => {
    Promise.all([getAuxiliaries(), getStockItems()])
      .then(([aux, stock]) => { setAuxiliaries(aux); setStockItems(stock) })
      .catch(console.error)
    getServiceTypes().then((sts: any[]) => {
      setServiceNames(sts.map(s => s.name))
      setServiceCats(Object.fromEntries(sts.map(s => [s.name, s.category ?? null])))
    }).catch(() => {})
  }, [])

  useEffect(() => {
    const term = search.trim()
    if (term.length < 2) { setResults([]); return }
    const t = setTimeout(() => {
      setSearching(true)
      searchApprovedCalls(term)
        .then(setResults)
        .catch(console.error)
        .finally(() => setSearching(false))
    }, 350)
    return () => clearTimeout(t)
  }, [search])

  // Atendimento com vários aparelhos (group_id): escolhe qual deu problema
  // (um ou mais) — cada um vira um retorno separado, do chamado daquele aparelho
  const [groupCalls, setGroupCalls] = useState<any[]>([])
  const [chosen, setChosen] = useState<Set<string>>(new Set())
  function pick(c: any) {
    setOriginal(c)
    setTecnicoId(c.technician_id ?? c.service_orders?.[0]?.auxiliary_id ?? '')
    setLines([])
    setGroupCalls([]); setChosen(new Set([c.id]))
    if (c.group_id) {
      createClient().from('calls')
        .select('*, client:clients(id, name, phone), service_orders(id, auxiliary_id)')
        .eq('group_id', c.group_id).neq('id', c.id).in('status', ['aprovado', 'retorno']).order('created_at')
        .then(({ data }) => setGroupCalls(data ?? []))
    }
  }
  const toggleChosen = (id: string) => setChosen(prev => {
    const next = new Set(prev)
    if (next.has(id)) { if (next.size > 1) next.delete(id) } else next.add(id)
    return next
  })

  const tecnicos = auxiliaries.filter(a => a.type === 'tecnico')
  const availableStock = stockItems.filter(i => (i.auxiliary_id ?? null) === (tecnicoId || null))
  const partsTotal = lines.reduce((s, l) => s + l.total_value, 0)

  async function save() {
    if (!original) return
    setSaving(true)
    setError('')
    try {
      const tecnico = tecnicos.find(a => a.id === tecnicoId)
      const scheduled = mode === 'agendar'
      if (scheduled && !tecnicoId) { setError('Escolha o técnico.'); setSaving(false); return }
      const extraList = scheduled && multiAppliance ? extras : []
      const missing = extraList.findIndex(a => !a.appliance)
      if (missing >= 0) { setError(`Escolha qual é o aparelho ${missing + 2} (ou toque em "Tirar").`); setSaving(false); return }
      // Aparelhos do atendimento que voltaram a dar problema (no "Registrar" é só o escolhido)
      const originals = original.manual || !scheduled ? [original]
        : [original, ...groupCalls].filter(c => chosen.has(c.id))
      if (originals.length === 0) { setError('Escolha qual aparelho deu problema.'); setSaving(false); return }
      const groupId = extraList.length + originals.length > 1 ? crypto.randomUUID() : null
      const paid = !scheduled && lines.length > 0 ? partsPaid : null
      // Sem chamado original no sistema: o retorno aponta pra ele mesmo, e o
      // resto (fila, comissão, sem Google Ads) segue igual a qualquer retorno
      const selfId = original.manual ? crypto.randomUUID() : null
      const returnPayload = (original: any, selfId: string | null) => ({
        ...(selfId ? { id: selfId } : {}),
        date,
        scheduled_date: date,
        ...(scheduled ? { scheduled_time: time || null } : {}),
        status: scheduled ? 'agendado' : 'retorno',
        return_of_call_id: selfId ?? original.id,
        return_parts_paid: paid,
        client_id: original.client_id ?? null,
        contact_name: original.contact_name ?? original.client?.name ?? null,
        contact_phone: original.contact_phone ?? original.client?.phone ?? null,
        origin: original.origin,
        service_category: original.service_category ?? null,
        call_address: original.call_address ?? null,
        call_city: original.call_city ?? null,
        ...(original.call_cep ? { call_cep: original.call_cep } : {}),
        ...(original.call_state ? { call_state: original.call_state } : {}),
        ...(original.call_geo_confirmed && original.call_lat != null ? { call_lat: original.call_lat, call_lng: original.call_lng, call_geo_confirmed: true, call_geo_source: original.call_geo_source ?? null } : {}),
        call_neighborhood: original.call_neighborhood ?? null,
        address_number: original.address_number ?? null,
        address_complement: original.address_complement ?? null,
        address_reference: original.address_reference ?? null,
        appliance_type: original.appliance_type ?? null,
        device_brand: original.device_brand ?? null,
        technician_id: tecnicoId || null,
        driver: tecnico?.name ?? null,
        notes: description || null,
        ...(groupId ? { group_id: groupId } : {}),
      })
      const call = await createCall(returnPayload(originals[0], selfId))
      for (const o of originals.slice(1)) await createCall(returnPayload(o, null))

      // Outro(s) aparelho(s) no mesmo local: chamado novo (orçamento), mesmo horário e técnico
      for (const [i, a] of extraList.entries()) {
        const brand = (a.brand === 'Outra' ? a.brandOther : a.brand).trim()
        const extra = await createCall({
          date,
          scheduled_date: date,
          scheduled_time: time || null,
          status: 'agendado',
          group_id: groupId,
          client_id: original.client_id ?? null,
          contact_name: original.contact_name ?? original.client?.name ?? null,
          contact_phone: original.contact_phone ?? original.client?.phone ?? null,
          origin: 'Direto',
          call_channel: original.call_channel ?? null,
          service_category: rodriguesServiceLabel(a.appliance, brand, a.service) || null,
          appliance_type: a.appliance,
          device_brand: brand || null,
          ...(a.model.trim() ? { device_model: a.model.trim() } : {}),
          call_address: original.call_address ?? null,
          call_city: original.call_city ?? null,
          ...(original.call_cep ? { call_cep: original.call_cep } : {}),
          ...(original.call_state ? { call_state: original.call_state } : {}),
          ...(original.call_geo_confirmed && original.call_lat != null ? { call_lat: original.call_lat, call_lng: original.call_lng, call_geo_confirmed: true, call_geo_source: original.call_geo_source ?? null } : {}),
          call_neighborhood: original.call_neighborhood ?? null,
          address_number: original.address_number ?? null,
          address_complement: original.address_complement ?? null,
          address_reference: original.address_reference ?? null,
          technician_id: tecnicoId || null,
          driver: tecnico?.name ?? null,
          // Retorno não cobra taxa; o aparelho novo pode cobrar (só no primeiro)
          visit_fee: i === 0 && extraFee > 0 ? extraFee : null,
        })
        if (a.photos.length > 0) {
          const storage = createClient().storage.from('chamados-anexos')
          await Promise.all(a.photos.map(({ file }, j) => {
            const safe = file.name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-zA-Z0-9._-]/g, '_')
            return storage.upload(`${extra.id}/${Date.now() + j}_${safe}`, file).catch(console.error)
          }))
        }
      }

      // Agendado: o técnico completa peças e pagamento ao finalizar
      if (scheduled) {
        toastSuccess('Retorno agendado!')
        router.push(`/dashboard/chamados/${call.id}`)
        return
      }

      const total = paid ? partsTotal : 0
      const order = await createServiceOrder({
        call_id: call.id,
        date,
        client_id: original.client_id ?? null,
        auxiliary_id: tecnicoId || null,
        auxiliary_value: 0,
        service_type: 'proprio',
        subtotal: total,
        discount: 0,
        taxes: 0,
        total_value: total,
        parts_cost: partsTotal,
        payment_status: total === 0 || paid ? 'pago' : 'pendente',
        observations: description || null,
      }, [])

      if (lines.length > 0) {
        await addServiceOrderParts(order.id, lines)
        await Promise.all(lines.map(l => adjustStockQuantity(l.stock_item_id, -l.quantity)))
      }
      await syncOsAutoExpenses(order.id)
      toastSuccess('Retorno registrado!')
      router.push(`/dashboard/chamados/${call.id}`)
    } catch (err) {
      console.error(err)
      setError('Erro ao salvar o retorno. Tente novamente.')
      setSaving(false)
    }
  }

  return (
    // Pelo portal: fica por cima do menu de baixo e o dedo rola só a janela
    <Portal>
    <div className="fixed inset-0 z-[80] flex items-end sm:items-center justify-center p-0 sm:p-4" style={{ backdropFilter: 'blur(4px)', background: 'rgba(0,0,0,0.4)' }}>
      <div className="bg-white sm:rounded-2xl shadow-2xl w-full max-w-lg h-[100dvh] sm:h-auto sm:max-h-[90dvh] overflow-y-auto"
        style={{ paddingBottom: 'calc(env(safe-area-inset-bottom, 0px) + 16px)' }}>
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100 sticky top-0 bg-white">
          <div className="flex items-center gap-2">
            {original && (
              <button type="button" onClick={() => { setOriginal(null); setError('') }} className="p-1 text-slate-400 hover:text-slate-600">
                <ArrowLeft className="w-5 h-5" />
              </button>
            )}
            <h2 className="text-lg font-bold text-slate-900">Retorno</h2>
          </div>
          <button type="button" onClick={onClose} className="p-1 text-slate-400 hover:text-slate-600">
            <X className="w-5 h-5" />
          </button>
        </div>

        {!original && manual ? (
          <div className="p-5 space-y-3">
            <button type="button" onClick={() => { setManual(false); setError('') }} className="text-sm text-slate-500 flex items-center gap-1"><ArrowLeft className="w-4 h-4" /> Buscar chamado no sistema</button>
            <p className="text-sm text-slate-600">Cliente atendido <b>antes de usar o sistema</b>: preencha os dados dele.</p>
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1.5">Nome do cliente *</label>
              <input value={m.name} onChange={setField('name')} className={inputCls} placeholder="Ex: Maria Souza" />
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1.5">Telefone</label>
              <input type="tel" value={m.phone} onChange={setField('phone')} className={inputCls} placeholder="(31) 9...." />
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1.5">CEP</label>
              <div className="relative">
                <input inputMode="numeric" value={m.cep} onChange={e => onCep(e.target.value)} className={inputCls} placeholder="00000-000" />
                {cepLoading && <Loader2 className="w-4 h-4 animate-spin absolute right-3 top-1/2 -translate-y-1/2 text-orange-400" />}
              </div>
            </div>
            <div className="grid grid-cols-3 gap-2">
              <div className="col-span-2">
                <label className="block text-sm font-medium text-slate-700 mb-1.5">Endereço</label>
                <input value={m.address} onChange={setField('address')} className={inputCls} placeholder="Rua..." />
              </div>
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1.5">Número</label>
                <input value={m.number} onChange={setField('number')} className={inputCls} />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1.5">Bairro</label>
                <input value={m.neighborhood} onChange={setField('neighborhood')} className={inputCls} />
              </div>
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1.5">Cidade</label>
                <input value={m.city} onChange={setField('city')} className={inputCls} />
              </div>
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1.5">Aparelho</label>
              <div className="flex flex-wrap gap-2">
                {applianceTypesFor(tenant).map(t => (
                  <button key={t} type="button" onClick={() => setM(prev => ({ ...prev, appliance: prev.appliance === t ? '' : t }))}
                    className={`px-3 py-2 rounded-lg text-sm font-medium border transition ${m.appliance === t ? 'bg-orange-500 border-orange-500 text-white' : 'bg-white border-slate-200 text-slate-600'}`}>{t}</button>
                ))}
              </div>
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1.5">Marca</label>
              <select value={m.brand} onChange={setField('brand')} className={inputCls}>
                <option value="">Selecione...</option>
                {APPLIANCE_BRANDS.map(b => <option key={b} value={b}>{b}</option>)}
              </select>
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1.5">O que foi feito no serviço anterior</label>
              <input value={m.previous} onChange={setField('previous')} className={inputCls} placeholder="Ex: Troca de borracha" />
            </div>
            {error && <p className="text-sm text-red-500">{error}</p>}
            <button type="button" onClick={continueManual}
              className="w-full py-3 rounded-xl text-sm font-semibold bg-orange-500 text-white hover:bg-orange-600 transition">Continuar</button>
          </div>
        ) : !original ? (
          <div className="p-5 space-y-3">
            <p className="text-sm text-slate-500">Busque o chamado aprovado que o cliente está chamando de volta.</p>
            <button type="button" onClick={() => { setManual(true); setError('') }}
              className="w-full flex items-center justify-center gap-2 py-2.5 rounded-xl text-sm font-semibold border border-dashed border-orange-300 text-orange-600 bg-orange-50/50">
              <UserPlus className="w-4 h-4" /> Cliente atendido antes do sistema
            </button>
            <div className="relative">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
              <input type="text" autoFocus value={search} onChange={e => setSearch(e.target.value)}
                placeholder="Nome, telefone ou endereço..."
                className="w-full pl-9 pr-9 py-2.5 border border-slate-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-orange-400" />
              {searching && <Loader2 className="w-4 h-4 animate-spin absolute right-3 top-1/2 -translate-y-1/2 text-orange-400" />}
            </div>
            <div className="divide-y divide-slate-50">
              {search.trim().length >= 2 && !searching && results.length === 0 && (
                <p className="py-6 text-center text-sm text-slate-400">Nenhum chamado aprovado encontrado</p>
              )}
              {results.map(c => (
                <button key={c.id} type="button" onClick={() => pick(c)}
                  className="w-full text-left py-3 hover:bg-slate-50 transition px-1 rounded-lg">
                  <div className="flex justify-between gap-2">
                    <p className="text-sm font-semibold text-slate-800 truncate">
                      {c.client?.name ?? c.contact_name ?? 'Sem identificação'}
                      {c.appliance_type && <span className="ml-1.5 px-1.5 py-0.5 rounded-md text-[11px] font-semibold border align-middle bg-sky-50 text-sky-700 border-sky-200">{c.appliance_type}</span>}
                    </p>
                    <span className="text-xs text-slate-400 flex-shrink-0">{new Date(c.date + 'T12:00:00').toLocaleDateString('pt-BR')}</span>
                  </div>
                  <p className="text-xs text-slate-500 truncate mt-0.5">
                    {[formatAddress({ address: c.call_address, number: c.address_number, neighborhood: c.call_neighborhood }), c.service_category].filter(Boolean).join(' · ')}
                  </p>
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div className="p-5 space-y-4">
            <div className="rounded-xl bg-orange-50 border border-orange-100 px-3 py-2.5">
              <p className="text-sm font-semibold text-slate-800">{original.client?.name ?? original.contact_name}</p>
              <p className="text-xs text-slate-500 mt-0.5">
                {[original.service_category, original.manual ? 'atendido antes do sistema' : `atendido em ${new Date(original.date + 'T12:00:00').toLocaleDateString('pt-BR')}`].filter(Boolean).join(' · ')}
              </p>
            </div>

            {groupCalls.length > 0 && (
              <div className="rounded-xl border border-sky-200 bg-sky-50/60 p-3 space-y-2">
                <p className="text-sm font-semibold text-sky-900">Esse atendimento teve {groupCalls.length + 1} aparelhos. Qual deu problema?</p>
                <div className="flex flex-wrap gap-2">
                  {[original, ...groupCalls].map(c => {
                    const on = chosen.has(c.id)
                    const off = mode === 'registrar' && c.id !== original.id
                    return (
                      <button key={c.id} type="button" disabled={off} onClick={() => toggleChosen(c.id)}
                        className={`px-3 py-2 rounded-xl text-sm font-semibold border transition disabled:opacity-40 ${on && !off ? 'bg-sky-600 border-sky-600 text-white' : 'bg-white border-slate-200 text-slate-600'}`}>
                        {on && !off ? '✓ ' : ''}{c.appliance_type || 'Aparelho'}{c.device_brand ? ` ${c.device_brand}` : ''}
                      </button>
                    )
                  })}
                </div>
                <p className="text-[11px] text-sky-800">{mode === 'registrar' ? 'No retorno já feito é um aparelho por vez.' : 'Pode marcar mais de um: cada um vira um retorno, no mesmo horário.'}</p>
              </div>
            )}

            <div className="grid grid-cols-2 gap-2">
              {([['agendar', 'Agendar visita de retorno'], ['registrar', 'Registrar retorno já feito']] as const).map(([v, l]) => (
                <button key={v} type="button" onClick={() => setMode(v)}
                  className={`px-3 py-2.5 rounded-lg text-sm font-semibold transition ${mode === v ? 'bg-orange-500 text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'}`}>
                  {l}
                </button>
              ))}
            </div>

            <div className={`grid grid-cols-1 gap-3 ${mode === 'agendar' ? 'sm:grid-cols-3' : 'sm:grid-cols-2'}`}>
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1.5">Técnico</label>
                <select value={tecnicoId} onChange={e => { setTecnicoId(e.target.value); setLines([]) }} className={inputCls}>
                  <option value="">Selecione...</option>
                  {tecnicos.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
                </select>
              </div>
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1.5">Data</label>
                <input type="date" value={date} onChange={e => setDate(e.target.value)} className={inputCls} />
              </div>
              {mode === 'agendar' && (
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1.5">Horário</label>
                  <input type="time" value={time} onChange={e => setTime(e.target.value)} className={inputCls} />
                </div>
              )}
            </div>

            {mode === 'registrar' && (<>
            <div className="border border-orange-100 bg-orange-50/40 rounded-xl p-3 space-y-2">
              <p className="text-xs font-bold text-orange-600">Peças usadas</p>
              {lines.map((l, idx) => (
                <div key={idx} className="flex items-center justify-between bg-white border border-orange-100 rounded-lg px-2.5 py-1.5 text-xs">
                  <span className="text-slate-700">{l.quantity}x {l.item_name}</span>
                  <div className="flex items-center gap-2">
                    <span className="font-semibold text-slate-700">R$ {l.total_value.toFixed(2)}</span>
                    <button type="button" onClick={() => setLines(prev => prev.filter((_, i) => i !== idx))} className="text-red-400 hover:text-red-600">
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
              {availableStock.length > 0 ? (
                <StockPartPicker items={availableStock} onAdd={(item, quantity) => setLines(prev => [...prev, {
                  stock_item_id: item.id, item_name: item.name, quantity,
                  unit_value: Number(item.unit_value), total_value: quantity * Number(item.unit_value),
                }])} />
              ) : (
                <p className="text-xs text-slate-400">{tecnicoId ? 'Esse técnico não tem peças no estoque.' : 'A loja não tem peças no estoque.'}</p>
              )}
            </div>

            {lines.length > 0 && (
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1.5">O cliente pagou a peça? <span className="text-slate-400 font-normal">(R$ {partsTotal.toFixed(2)})</span></label>
                <div className="flex gap-2">
                  {[{ v: true, l: 'Sim' }, { v: false, l: 'Não' }].map(opt => (
                    <button key={opt.l} type="button" onClick={() => setPartsPaid(opt.v)}
                      className={`px-4 py-2 rounded-lg text-sm font-medium transition ${partsPaid === opt.v ? 'bg-orange-500 text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'}`}>
                      {opt.l}
                    </button>
                  ))}
                </div>
              </div>
            )}
            </>)}

            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1.5">{mode === 'agendar' ? 'Observações' : 'Descrição'}</label>
              <textarea rows={3} value={description} onChange={e => setDescription(e.target.value)}
                placeholder={mode === 'agendar' ? 'O que o cliente reclamou...' : 'O que o cliente reclamou e o que foi feito...'}
                className="w-full px-3 py-2.5 border border-slate-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-orange-400 resize-none" />
            </div>

            {mode === 'agendar' && multiAppliance && (
              <div className="space-y-2">
                <p className="text-sm font-medium text-slate-700">Outro aparelho no mesmo local? <span className="text-slate-400 font-normal">(orçamento novo, junto com o retorno)</span></p>
                <ExtraAppliancesEditor separate value={extras} onChange={setExtras}
                  servicesFor={a => servicesForAppliance(serviceNames, serviceCats, a, tenant)} inputCls={inputCls} />
                {extras.length > 0 && (
                  <div>
                    <label className="block text-sm font-medium text-slate-700 mb-1.5">Taxa de visita do outro aparelho (R$) <span className="text-slate-400 font-normal">(opcional; o retorno não cobra)</span></label>
                    <MoneyInput min="0" step="0.01" value={extraFee || ''} onChange={e => setExtraFee(Number(e.target.value))} className={inputCls} />
                  </div>
                )}
              </div>
            )}

            {error && <p className="text-sm text-red-500">{error}</p>}

            <button type="button" onClick={save} disabled={saving}
              className="w-full py-3 rounded-xl text-sm font-semibold bg-orange-500 text-white hover:bg-orange-600 disabled:opacity-60 transition flex items-center justify-center gap-2">
              {saving && <Loader2 className="w-4 h-4 animate-spin" />}
              {mode === 'agendar' ? 'Agendar retorno' : 'Salvar retorno'}
            </button>
          </div>
        )}
      </div>
    </div>
    </Portal>
  )
}
