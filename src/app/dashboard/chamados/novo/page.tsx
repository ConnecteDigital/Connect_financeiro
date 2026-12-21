'use client'

import { servicesForAppliance } from '@/lib/service-config'
import { usePhotoEditor } from '@/components/PhotoEditor'
import MoneyInput from '@/components/MoneyInput'
import { useState, useEffect, useRef } from 'react'
import { ArrowLeft, Save, Loader2, CalendarDays, Camera, Paperclip, FileText, X, Plus, Trash2, Navigation } from 'lucide-react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { createCall, searchCallContacts } from '@/lib/db/calls'
import { createServiceOrder, createServiceOrderAuxiliaries, syncOsAutoExpenses } from '@/lib/db/service-orders'
import { createExpense } from '@/lib/db/expenses'
import { getClients, createClient_ } from '@/lib/db/clients'
import { getTeams } from '@/lib/db/teams'
import { getAuxiliaries, createAuxiliary } from '@/lib/db/auxiliaries'
import { getServiceTypes } from '@/lib/db/service-types'
import { getServiceConfig, rodriguesServiceLabel } from '@/lib/service-config'
import RodriguesApplianceSection from '@/components/RodriguesApplianceSection'
import ExtraAppliancesEditor, { type ExtraAppliance } from '@/components/ExtraAppliancesEditor'
import ScheduleFields from '@/components/ScheduleFields'
import { channelsFor } from '@/lib/channels'
import { toastSuccess } from '@/components/Toast'
import { useCallOrigins } from '@/lib/use-call-origins'
import { useTenant } from '@/lib/tenant-context'
import { createClient } from '@/lib/supabase/client'
import { mapsUrl } from '@/lib/maps'
import MapButtons from '@/components/MapButtons'
import { lookupCep } from '@/lib/cep'
import { getRecentVisitFees, addRecentVisitFee } from '@/lib/recent-visit-fees'
import { getStockItems, addServiceOrderParts, adjustStockQuantity } from '@/lib/db/stock'
import { navigationAddress } from '@/lib/address'
import StockPartPicker from '@/components/StockPartPicker'
import AddressExtraFields from '@/components/AddressExtraFields'
import PaymentLinesEditor from '@/components/PaymentLinesEditor'
import { PaymentLine, paymentSummaryFields, hasCard } from '@/lib/payments'
import AfterHoursToggle, { commissionPctFor } from '@/components/AfterHoursToggle'
import { isAfterHours } from '@/lib/business-hours'

type ServiceType = 'proprio' | 'terceirizado_saida' | 'terceirizado_entrada'
type PaymentStatus = 'pago' | 'pago_parcial' | 'pendente'

interface ServiceLine {
  category: string
  sub: string | null
  quantity: number
  unitPrice: number
  notes: string
  flatPrice?: boolean   // true = valor fechado (sem quantidade/litros)
  flatValue?: number    // valor total quando flatPrice = true
}

interface SelectedAuxiliary {
  auxiliary_id: string
  name: string
  type: string
  percentage: number
}

const CALL_STATUSES = [
  { value: 'agendado', label: 'Agendado' },
  { value: 'aprovado', label: 'Aprovado' },
  { value: 'nao_aprovou', label: 'Não aprovou' },
  { value: 'nao_quis_visita', label: 'Não quis visita' },
  { value: 'cancelado', label: 'Cancelado' },
]

// Rodrigues Refrigeração cobra pela visita — "não quis visita"/"cancelado"
// saem e entra "pagou somente a visita" no lugar.
const CALL_STATUSES_RODRIGUES = [
  { value: 'agendado', label: 'Agendado' },
  { value: 'aprovado', label: 'Aprovado' },
  { value: 'nao_aprovou', label: 'Não aprovou' },
  { value: 'pagou_somente_visita', label: 'Pagou somente a visita' },
]

// "Agendado / orçamento aprovado": vai como agendado, já marcado como serviço
// aprovado (o técnico vê o selo "Serviço" em vez de "Orçamento")
const CALL_STATUSES_SIMPLE = [
  { value: 'agendado', label: 'Agendado' },
  { value: 'agendado_aprovado', label: 'Agendado / orçamento aprovado' },
]

const PAYMENT_METHODS = ['Dinheiro', 'Cartão', 'PIX', 'Boleto']
const AUX_TYPE_LABEL: Record<string, string> = { dono: 'Dono', tecnico: 'Técnico', auxiliar: 'Auxiliar' }
const AUX_TYPE_STYLE: Record<string, { background: string; color: string }> = {
  dono: { background: 'rgba(139,92,246,0.15)', color: '#7c3aed' },
  tecnico: { background: 'rgba(249,115,22,0.15)', color: '#f97316' },
  auxiliar: { background: 'rgba(8,145,178,0.15)', color: '#0891b2' },
}

const emptyNewClient = { address: '', state: '' }

interface PendingFile { id: string; file: File; preview?: string }

export default function NovoChamadoPage() {
  const router = useRouter()
  const { tenant } = useTenant()
  const commissionsEnabled = tenant?.enable_commissions ?? false
  const isSimplified = tenant?.call_form_config?.simplified === true
  const isMillenium = tenant?.call_form_config?.millenium_custom_os === true
  const isRodrigues = tenant?.call_form_config?.rodrigues_custom === true
  // Eletromark: no agendamento só "Agendado" ou "Agendado / orçamento aprovado"
  const simpleStatus = isRodrigues && tenant?.call_form_config?.simple_status === true
  const callStatusOptions = simpleStatus ? CALL_STATUSES_SIMPLE : isRodrigues ? CALL_STATUSES_RODRIGUES : CALL_STATUSES
  const [selectedCategory, setSelectedCategory] = useState('')
  const serviceCategory = selectedCategory
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [teams, setTeams] = useState<any[]>([])
  const [auxiliaries, setAuxiliaries] = useState<any[]>([])
  const [categoryNames, setCategoryNames] = useState<string[]>([])
  // Grupo de cada serviço (Geladeira/Freezer, Máquina de Lavar/Lava e Seca)
  const [serviceCats, setServiceCats] = useState<Record<string, string | null>>({})
  const { origins: callOrigins } = useCallOrigins()
  const [pendingFiles, setPendingFiles] = useState<PendingFile[]>([])
  const fileInputRef = useRef<HTMLInputElement>(null)
  const cameraInputRef = useRef<HTMLInputElement>(null)
  // Zoom, enquadrar e cortar a foto antes de usar
  const photoEd = usePhotoEditor()

  // Data local (toISOString retorna UTC — em horário tardio do Brasil mostraria amanhã)
  const localToday = () => {
    const d = new Date()
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  }

  // Chamado básico
  const [callDate, setCallDate] = useState(localToday)
  const [callTime, setCallTime] = useState('')
  const [callChannel, setCallChannel] = useState('')
  const [origins, setOrigins] = useState<string[]>([])
  const [callStatus, setCallStatus] = useState('agendado')
  const [callNotes, setCallNotes] = useState('')
  const [clientId, setClientId] = useState('')
  const [contactName, setContactName] = useState('')
  const [contactPhone, setContactPhone] = useState('')
  const [contactCpf, setContactCpf] = useState('')
  const [solicitante, setSolicitante] = useState('')
  const [callCity, setCallCity] = useState('')
  const [callNeighborhood, setCallNeighborhood] = useState('')
  const [newClient, setNewClient] = useState(emptyNewClient)
  const [scheduledDate, setScheduledDate] = useState(localToday)
  // Rodrigues não vê "Data do Chamado": ela acompanha a data do agendamento
  useEffect(() => {
    if (isRodrigues) setCallDate(scheduledDate || localToday())
  }, [isRodrigues, scheduledDate])
  const [scheduledTime, setScheduledTime] = useState('')
  const [callAddress, setCallAddress] = useState('')
  const [addressExtra, setAddressExtra] = useState({ number: '', complement: '', reference: '' })
  const [callCep, setCallCep] = useState('')
  const [cepLoading, setCepLoading] = useState(false)
  const [cepError, setCepError] = useState(false)
  const [visitFee, setVisitFee] = useState(0)
  const [recentVisitFees, setRecentVisitFees] = useState<number[]>([])
  // Eletromark: valores fixos da visita (50, 80, 100, 120, 150) no lugar dos últimos usados
  const fixedFees = tenant?.call_form_config?.visit_fee_options
  const visitFeeOptions: number[] | null = Array.isArray(fixedFees) && fixedFees.length ? fixedFees.map(Number) : null

  useEffect(() => {
    if (isRodrigues) setRecentVisitFees(getRecentVisitFees())
  }, [isRodrigues])
  const [scheduledDriver, setScheduledDriver] = useState('')
  const [technicianId, setTechnicianId] = useState('')
  const [durationMin, setDurationMin] = useState(60)
  const [applianceType, setApplianceType] = useState('')
  const [deviceBrand, setDeviceBrand] = useState('')
  const [deviceBrandOther, setDeviceBrandOther] = useState('')
  const [deviceModel, setDeviceModel] = useState('')
  const [partsCost, setPartsCost] = useState(0)
  const [stockItems, setStockItems] = useState<any[]>([])
  const [stockLines, setStockLines] = useState<{ stock_item_id: string; item_name: string; quantity: number; unit_value: number; total_value: number }[]>([])

  useEffect(() => {
    if (isRodrigues) getStockItems().then(setStockItems).catch(console.error)
  }, [isRodrigues])


  function addStockLine(item: { id: string; name: string; unit_value: number | string }, quantity: number) {
    setStockLines(prev => [...prev, {
      stock_item_id: item.id,
      item_name: item.name,
      quantity,
      unit_value: Number(item.unit_value),
      total_value: quantity * Number(item.unit_value),
    }])
  }

  function removeStockLine(idx: number) {
    setStockLines(prev => prev.filter((_, i) => i !== idx))
  }

  const isApproved = callStatus === 'aprovado'
  const isScheduled = callStatus === 'agendado' || callStatus === 'agendado_aprovado'

  // Serviços
  const [selectedCategories, setSelectedCategories] = useState<string[]>([])
  const [serviceLines, setServiceLines] = useState<ServiceLine[]>([])

  const isRepasse = selectedCategories.length === 1 && selectedCategories[0] === 'Reclamação'

  // OS
  const [serviceType, setServiceType] = useState<ServiceType>('proprio')
  const [paymentStatus, setPaymentStatus] = useState<PaymentStatus>('pendente')
  const [partnerPct, setPartnerPct] = useState(50)

  // Single auxiliary (commissions disabled)
  const [auxiliaryId, setAuxiliaryId] = useState('')

  // Rodrigues: o técnico da OS é escolhido em "Técnico" (auxiliaryId); vem
  // pré-preenchido com o técnico responsável do agendamento.
  const osTecnicoId = auxiliaryId || technicianId
  const availableStockItems = stockItems.filter(i => (i.auxiliary_id ?? null) === (osTecnicoId || null))
  const stockPartsTotal = stockLines.reduce((s, l) => s + l.total_value, 0)
  const partsCostTotal = stockPartsTotal + partsCost

  useEffect(() => {
    if (isRodrigues && technicianId) setAuxiliaryId(technicianId)
  }, [isRodrigues, technicianId])

  // Rodrigues: "fora do horário comercial" sugerido pela data/hora do
  // serviço (agendada, ou agora se o chamado é de hoje); o dono pode mudar.
  const [afterHours, setAfterHours] = useState(false)
  const [afterHoursTouched, setAfterHoursTouched] = useState(false)
  useEffect(() => {
    if (!isRodrigues || afterHoursTouched) return
    const now = new Date()
    const nowTime = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`
    const date = isScheduled ? scheduledDate : callDate
    const time = isScheduled ? (scheduledTime || null) : (callDate === localToday() ? nowTime : null)
    setAfterHours(isAfterHours(date, time, tenant?.call_form_config?.business_hours))
  }, [isRodrigues, afterHoursTouched, isScheduled, scheduledDate, scheduledTime, callDate, tenant])

  // Multiple auxiliaries (commissions enabled)
  const [selectedAuxiliaries, setSelectedAuxiliaries] = useState<SelectedAuxiliary[]>([])
  const [addingAuxId, setAddingAuxId] = useState('')

  const [discount, setDiscount] = useState(0)
  const [taxes, setTaxes] = useState(0)
  const [equipmentRentalValue, setEquipmentRentalValue] = useState(0)
  const [hasFloorPlan, setHasFloorPlan] = useState(false)
  const [hasNoFloorPlan, setHasNoFloorPlan] = useState(false)
  const [hasNoKnowledge, setHasNoKnowledge] = useState(false)
  const [hasHydraulicPlan, setHasHydraulicPlan] = useState(false)
  const [hasNoHydraulicPlan, setHasNoHydraulicPlan] = useState(false)
  const [hasGuarantee, setHasGuarantee] = useState(false)
  const [hasGuarantee60, setHasGuarantee60] = useState(false)
  const [hasGuarantee90, setHasGuarantee90] = useState(false)
  const [hasGuarantee6m, setHasGuarantee6m] = useState(false)
  const [hasGuarantee1y, setHasGuarantee1y] = useState(false)
  const [hasNoGuarantee, setHasNoGuarantee] = useState(false)
  const [teamId, setTeamId] = useState('')
  const [teamName, setTeamName] = useState('')
  const [driver, setDriver] = useState('')
  const [nfNumber, setNfNumber] = useState('')
  const [vehicle, setVehicle] = useState('')
  const [dueDate, setDueDate] = useState('')
  const [paymentMethods, setPaymentMethods] = useState<string[]>([])
  const [cardType, setCardType] = useState('')
  const [cardNetValue, setCardNetValue] = useState<number | null>(null)
  const [paymentLines, setPaymentLines] = useState<PaymentLine[]>([])
  const [cardFeePct, setCardFeePct] = useState(0)
  const [partnerName, setPartnerName] = useState('')
  const [amountPaid, setAmountPaid] = useState(0)
  const [remainingAmount, setRemainingAmount] = useState(0)
  const [remainingDueDate, setRemainingDueDate] = useState('')
  const [conditions, setConditions] = useState('')
  const [observations, setObservations] = useState('')
  const [materialCost, setMaterialCost] = useState(0)
  const [ownFuelCost, setOwnFuelCost] = useState(0)
  const [ownOtherCost, setOwnOtherCost] = useState(0)
  const [otherServiceValue, setOtherServiceValue] = useState(0)

  useEffect(() => {
    Promise.all([getTeams(), getAuxiliaries(), getServiceTypes()])
      .then(([t, aux, sts]) => {
        setTeams(t)
        setAuxiliaries(aux)
        setCategoryNames(sts.map((s: any) => s.name))
        setServiceCats(Object.fromEntries(sts.map((s: any) => [s.name, s.category ?? null])))
        // Auto-add default dono when commissions enabled
        if (commissionsEnabled) {
          const defaultDono = aux.find((a: any) => a.type === 'dono' && a.is_default)
          if (defaultDono) {
            setSelectedAuxiliaries([{
              auxiliary_id: defaultDono.id,
              name: defaultDono.name,
              type: 'dono',
              percentage: Number(defaultDono.percentage),
            }])
          }
        }
      })
      .catch(console.error)
  }, [commissionsEnabled])

  // ── Value calculations ──
  const lineTotal = (l: ServiceLine) => l.flatPrice ? (l.flatValue ?? 0) : l.quantity * l.unitPrice
  const subtotal = serviceLines.reduce((sum, l) => sum + lineTotal(l), 0)
  const bruto = subtotal + equipmentRentalValue - discount + taxes
  const isOutsourced = serviceType !== 'proprio'
  const liquidoParceria = isOutsourced ? bruto * partnerPct / 100 : bruto

  // Rodrigues sempre usa um técnico só por OS (comissão calculada no banco)
  const useMultiAux = !isRodrigues && (commissionsEnabled || isMillenium)

  // Single aux (commissions disabled)
  const selectedAux = auxiliaries.find(a => a.id === auxiliaryId)
  const auxPct = isRodrigues ? (commissionPctFor(selectedAux, afterHours) ?? 0) : Number(selectedAux?.percentage ?? 0)
  const auxValue = selectedAux ? bruto * auxPct / 100 : 0

  // Multi aux (commissions enabled)
  const totalAuxValue = selectedAuxiliaries.reduce((s, a) => s + bruto * a.percentage / 100, 0)

  const liquidoFinal = useMultiAux
    ? liquidoParceria - totalAuxValue
    : liquidoParceria - auxValue

  const availableAuxToAdd = auxiliaries.filter(a => !selectedAuxiliaries.some(s => s.auxiliary_id === a.id))

  function addAuxiliary() {
    if (!addingAuxId) return
    const aux = auxiliaries.find(a => a.id === addingAuxId)
    if (!aux) return
    setSelectedAuxiliaries(prev => [...prev, {
      auxiliary_id: aux.id,
      name: aux.name,
      type: aux.type ?? 'tecnico',
      percentage: Number(aux.percentage),
    }])
    setAddingAuxId('')
  }

  // Millenium: digita o nome livremente em vez de escolher de uma lista —
  // reaproveita um auxiliar já cadastrado com esse nome, ou cadastra um novo.
  const [freeAuxName, setFreeAuxName] = useState('')
  const [freeAuxPct, setFreeAuxPct] = useState('')
  const [addingFreeAux, setAddingFreeAux] = useState(false)

  async function addFreeTextAuxiliary() {
    const name = freeAuxName.trim()
    const pct = Number(freeAuxPct) || 0
    if (!name) return
    setAddingFreeAux(true)
    try {
      const existing = auxiliaries.find(a => a.name.trim().toLowerCase() === name.toLowerCase())
      if (existing) {
        setSelectedAuxiliaries(prev => {
          const already = prev.some(s => s.auxiliary_id === existing.id)
          if (already) {
            return prev.map(s => s.auxiliary_id === existing.id ? { ...s, percentage: pct } : s)
          }
          return [...prev, { auxiliary_id: existing.id, name: existing.name, type: existing.type ?? 'tecnico', percentage: pct }]
        })
      } else {
        const created = await createAuxiliary(name, pct, 'tecnico')
        setAuxiliaries(prev => [...prev, created])
        setSelectedAuxiliaries(prev => [...prev, { auxiliary_id: created.id, name: created.name, type: created.type ?? 'tecnico', percentage: pct }])
      }
      setFreeAuxName('')
      setFreeAuxPct('')
    } finally {
      setAddingFreeAux(false)
    }
  }

  function removeAuxiliary(auxId: string) {
    setSelectedAuxiliaries(prev => prev.filter(a => a.auxiliary_id !== auxId))
  }

  function updateAuxPercentage(auxId: string, pct: number) {
    setSelectedAuxiliaries(prev => prev.map(a => a.auxiliary_id === auxId ? { ...a, percentage: pct } : a))
  }

  // ── Services ──
  function toggleCategory(name: string) {
    const cfg = getServiceConfig(name, isMillenium)
    if (selectedCategories.includes(name)) {
      setSelectedCategories(prev => prev.filter(c => c !== name))
      setServiceLines(prev => prev.filter(l => l.category !== name))
    } else {
      setSelectedCategories(prev => [...prev, name])
      if (isRodrigues || !cfg?.subOptions) {
        setServiceLines(prev => [...prev, { category: name, sub: null, quantity: 0, unitPrice: 0, notes: '', flatPrice: isRodrigues || undefined }])
      }
    }
  }

  function toggleSub(category: string, sub: string) {
    setServiceLines(prev => {
      const exists = prev.some(l => l.category === category && l.sub === sub)
      return exists
        ? prev.filter(l => !(l.category === category && l.sub === sub))
        : [...prev, { category, sub, quantity: 0, unitPrice: 0, notes: '', flatPrice: isRodrigues || undefined }]
    })
  }

  const updateLine = (category: string, sub: string | null, patch: Partial<ServiceLine>) =>
    setServiceLines(prev => prev.map(l => l.category === category && l.sub === sub ? { ...l, ...patch } : l))

  // Rodrigues: um aparelho por chamado, com serviço opcional — por baixo,
  // uma única linha de serviço (categoria = serviço, ou o próprio aparelho)
  const [rodService, setRodService] = useState('')
  // Outro(s) aparelho(s) no mesmo local: um chamado por aparelho, ligados pelo group_id (migration_v63)
  const [extraAppliances, setExtraAppliances] = useState<ExtraAppliance[]>([])

  function setRodriguesSelection(appliance: string, service: string) {
    setApplianceType(appliance)
    setRodService(service)
    if (!appliance) {
      setSelectedCategories([])
      setServiceLines([])
      return
    }
    setSelectedCategories([appliance])
    setServiceLines(prev => [{
      ...(prev[0] ?? { quantity: 0, unitPrice: 0, notes: '' }),
      category: service || appliance, sub: null, flatPrice: true,
    }])
  }

  const serviceCategoryText = isRodrigues
    ? rodriguesServiceLabel(applianceType, deviceBrand === 'Outra' ? deviceBrandOther : deviceBrand, rodService)
    : selectedCategories.map(cat => {
        const subs = serviceLines.filter(l => l.category === cat && l.sub).map(l => l.sub)
        return subs.length ? `${cat} (${subs.join(', ')})` : cat
      }).join(', ')

  const [clientSearch, setClientSearch] = useState('')
  const [clientSuggestions, setClientSuggestions] = useState<any[]>([])
  const [callSuggestions, setCallSuggestions] = useState<any[]>([])
  const [selectedClientName, setSelectedClientName] = useState('')

  useEffect(() => {
    if (clientId || clientSearch.trim().length < 2) {
      setClientSuggestions([])
      setCallSuggestions([])
      return
    }
    const term = clientSearch.trim()
    const t = setTimeout(() => {
      getClients(term)
        .then(res => setClientSuggestions((res ?? []).slice(0, 6)))
        .catch(console.error)
      searchCallContacts(term)
        .then(res => setCallSuggestions(res ?? []))
        .catch(console.error)
    }, 300)
    return () => clearTimeout(t)
  }, [clientSearch, clientId])

  function addFiles(fileList: FileList | File[] | null) {
    if (!fileList) return
    const newFiles: PendingFile[] = Array.from(fileList).map(file => {
      const id = Date.now().toString() + Math.random()
      const preview = file.type.startsWith('image/') ? URL.createObjectURL(file) : undefined
      return { id, file, preview }
    })
    setPendingFiles(prev => [...prev, ...newFiles])
  }

  function removePendingFile(id: string) {
    setPendingFiles(prev => {
      const f = prev.find(f => f.id === id)
      if (f?.preview) URL.revokeObjectURL(f.preview)
      return prev.filter(f => f.id !== id)
    })
  }

  async function uploadPendingFiles(callId: string) {
    if (pendingFiles.length === 0) return
    const supabase = createClient()
    await Promise.all(pendingFiles.map(({ file }) => {
      const safeName = file.name.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-zA-Z0-9._-]/g, '_')
      const path = `${callId}/${Date.now()}_${safeName}`
      return supabase.storage.from('chamados-anexos').upload(path, file)
    }))
  }

  async function handleCepChange(value: string) {
    setCallCep(value)
    setCepError(false)
    const digits = value.replace(/\D/g, '')
    if (!isRodrigues || digits.length !== 8) return
    setCepLoading(true)
    try {
      const result = await lookupCep(digits)
      if (result) {
        setCallAddress(result.address)
        setCallNeighborhood(result.neighborhood)
        setCallCity(result.city)
        setNewClient(p => ({ ...p, state: result.state }))
      } else {
        setCepError(true)
      }
    } catch {
      setCepError(true)
    } finally {
      setCepLoading(false)
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (!contactName.trim() && !clientId) {
      setError('Informe o nome do contato ou selecione um cliente cadastrado.')
      return
    }
    if (!isRodrigues && origins.length === 0) {
      setError('Selecione a origem do chamado.')
      return
    }
    const multiAppliance = isRodrigues && tenant?.call_form_config?.multi_appliance === true && isScheduled
    const extras = multiAppliance ? extraAppliances : []
    const missingAppliance = extras.findIndex(a => !a.appliance)
    if (missingAppliance >= 0) {
      setError(`Escolha qual é o aparelho ${missingAppliance + 2} (ou toque em "Tirar").`)
      return
    }
    setSaving(true)
    setError('')
    try {
      let finalClientId = clientId
      if (!clientId && contactName.trim() && (callStatus === 'aprovado' || isScheduled)) {
        try {
          const created = await createClient_({
            name: contactName.trim(),
            phone: contactPhone || null,
            cpf_cnpj: contactCpf || null,
            address: newClient.address || callAddress || null,
            neighborhood: callNeighborhood || null,
            city: callCity || null,
            state: newClient.state || null,
            ...(isRodrigues ? {
              cep: callCep || null,
              address_number: addressExtra.number || null,
              address_complement: addressExtra.complement || null,
              address_reference: addressExtra.reference || null,
            } : {}),
          })
          finalClientId = created.id
        } catch (clientErr) {
          console.warn('Não foi possível criar cliente automaticamente:', clientErr)
        }
      }

      const callPayload: Record<string, unknown> = {
        date: callDate,
        call_time: callTime || null,
        call_channel: callChannel || null,
        client_id: finalClientId || null,
        contact_name: contactName || null,
        contact_phone: contactPhone || null,
        origin: isRodrigues ? 'Direto' : origins.join(', '),
        status: callStatus === 'agendado_aprovado' ? 'agendado' : callStatus,
        notes: callNotes || null,
        service_category: serviceCategoryText || null,
        scheduled_date: isScheduled ? scheduledDate || null : null,
        scheduled_time: isScheduled ? scheduledTime || null : null,
        call_address: callAddress || null,
        call_city: callCity || null,
        call_neighborhood: callNeighborhood || null,
        // CEP e estado: o mapa acha o endereço certo (migration_v62)
        ...(isRodrigues ? { call_cep: callCep.replace(/\D/g, '') || null, call_state: newClient.state || null } : {}),
        contact_cpf: contactCpf || null,
        solicitante: solicitante || null,
        driver: scheduledDriver || null,
        device_brand: isRodrigues ? ((deviceBrand === 'Outra' ? deviceBrandOther : deviceBrand) || null) : null,
        appliance_type: isRodrigues ? (applianceType || null) : null,
        ...(isRodrigues && deviceModel.trim() ? { device_model: deviceModel.trim() } : {}),
        visit_fee: isRodrigues && isScheduled && visitFee > 0 ? visitFee : null,
        technician_id: isRodrigues ? (technicianId || auxiliaryId || null) : null,
        ...(simpleStatus ? { pre_approved: callStatus === 'agendado_aprovado' } : {}),
        ...(isRodrigues && isScheduled ? { duration_minutes: durationMin } : {}),
        ...(isRodrigues ? {
          address_number: addressExtra.number || null,
          address_complement: addressExtra.complement || null,
          address_reference: addressExtra.reference || null,
        } : {}),
      }
      const groupId = extras.length > 0 ? crypto.randomUUID() : null
      const call = await createCall({ ...callPayload, ...(groupId ? { group_id: groupId } : {}) })
      if (isRodrigues && isScheduled && visitFee > 0) addRecentVisitFee(visitFee)

      // Outros aparelhos: mesmo cliente, local, horário e técnico; a taxa de visita fica só no primeiro
      for (const a of extras) {
        const brand = (a.brand === 'Outra' ? a.brandOther : a.brand).trim()
        const { device_model: _m, ...rest } = callPayload
        void _m
        const extra = await createCall({
          ...rest,
          group_id: groupId,
          service_category: rodriguesServiceLabel(a.appliance, brand, a.service) || null,
          appliance_type: a.appliance,
          device_brand: brand || null,
          ...(a.model.trim() ? { device_model: a.model.trim() } : {}),
          visit_fee: null,
        })
        if (a.photos.length > 0) {
          const storage = createClient().storage.from('chamados-anexos')
          await Promise.all(a.photos.map(({ file }, i) => {
            const safe = file.name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-zA-Z0-9._-]/g, '_')
            return storage.upload(`${extra.id}/${Date.now() + i}_${safe}`, file).catch(console.error)
          }))
        }
      }

      if (isRodrigues && !isApproved) await uploadPendingFiles(call.id)

      if (isApproved) {
        await uploadPendingFiles(call.id)

        // Determine auxiliary_id / auxiliary_value for legacy column
        const primaryAuxId = useMultiAux
          ? (selectedAuxiliaries[0]?.auxiliary_id ?? null)
          : (auxiliaryId || null)
        const primaryAuxValue = useMultiAux
          ? (selectedAuxiliaries[0] ? bruto * selectedAuxiliaries[0].percentage / 100 : 0)
          : auxValue

        const orderData = {
          call_id: call.id,
          date: callDate,
          client_id: finalClientId || null,
          team_id: isMillenium ? null : (teamId || null),
          team_name: isMillenium ? (teamName || null) : null,
          auxiliary_id: primaryAuxId,
          auxiliary_value: primaryAuxValue,
          driver: driver || null,
          nf_number: nfNumber || null,
          vehicle: vehicle || null,
          due_date: dueDate || null,
          service_type: serviceType,
          has_floor_plan: hasFloorPlan,
          has_no_floor_plan: hasNoFloorPlan,
          has_no_knowledge: hasNoKnowledge,
          has_hydraulic_plan: hasHydraulicPlan,
          has_no_hydraulic_plan: hasNoHydraulicPlan,
          has_guarantee: hasGuarantee,
          has_guarantee_60: hasGuarantee60,
          has_guarantee_90: hasGuarantee90,
          has_guarantee_6m: hasGuarantee6m,
          has_guarantee_1y: hasGuarantee1y,
          has_no_guarantee: hasNoGuarantee,
          equipment_rental_value: equipmentRentalValue,
          subtotal,
          discount,
          parts_cost: isRodrigues ? partsCostTotal : 0,
          taxes,
          total_value: bruto,
          outsource_profit_pct: partnerPct,
          own_material_cost: materialCost,
          own_fuel_cost: ownFuelCost,
          own_other_cost: ownOtherCost,
          other_service_value: otherServiceValue,
          payment_method: paymentMethods.length > 0 ? paymentMethods.join(', ') : null,
          card_type: isMillenium ? (cardType || null) : null,
          card_fee_pct: isMillenium ? cardFeePct : 0,
          ...(isRodrigues ? {
            ...paymentSummaryFields(paymentLines),
            card_net_value: hasCard(paymentLines) ? cardNetValue : null,
            after_hours: afterHours,
          } : {}),
          partner_name: isMillenium ? (partnerName || null) : null,
          payment_status: paymentStatus,
          amount_paid: amountPaid,
          remaining_amount: remainingAmount,
          remaining_due_date: remainingDueDate || null,
          conditions: conditions || null,
          observations: observations || null,
        }
        const validItems = serviceLines.map(l => ({
          quantity: l.flatPrice ? 1 : (l.quantity || 1),
          description: l.category + (l.sub ? ` — ${l.sub}` : '') + (l.flatPrice ? ' (valor fechado)' : ''),
          unit_price: l.flatPrice ? (l.flatValue ?? 0) : l.unitPrice,
          category: l.category,
          sub_options: l.sub,
          notes: l.notes || null,
        }))
        const order = await createServiceOrder(orderData, validItems)

        if (isRodrigues && stockLines.length > 0) {
          await addServiceOrderParts(order.id, stockLines)
          await Promise.all(stockLines.map(l => adjustStockQuantity(l.stock_item_id, -l.quantity)))
        }
        if (isRodrigues) await syncOsAutoExpenses(order.id)

        // Save multiple auxiliaries when commissions enabled
        if (useMultiAux && selectedAuxiliaries.length > 0) {
          await createServiceOrderAuxiliaries(
            order.id,
            selectedAuxiliaries.map(a => ({
              auxiliary_id: a.auxiliary_id,
              percentage: a.percentage,
              amount: bruto * a.percentage / 100,
            }))
          )
        }

        // Auto-generate expenses when commissions enabled
        if (useMultiAux) {
          const expenseDate = callDate

          // Commission expense for each auxiliary (tecnico + dono)
          for (const aux of selectedAuxiliaries) {
            const amount = bruto * aux.percentage / 100
            if (amount > 0) {
              await createExpense({
                description: `Comissão — ${aux.name}`,
                category: 'Pessoal',
                amount,
                type: 'avulso',
                status: 'pendente',
                due_date: expenseDate,
                notes: `Auto: comissão de ${aux.percentage}% sobre R$ ${bruto.toFixed(2)} (OS automática)`,
                source_service_order_id: order.id,
                auxiliary_id: aux.auxiliary_id,
              })
            }
          }

          // Outsourced partner cost (what we pay to partner)
          if (serviceType === 'terceirizado_saida' && bruto > 0) {
            const partnerCost = bruto * (100 - partnerPct) / 100
            if (partnerCost > 0) {
              await createExpense({
                description: 'Custo Terceirizado',
                category: 'Operacional',
                amount: partnerCost,
                type: 'avulso',
                status: 'pendente',
                due_date: expenseDate,
                notes: `Auto: ${100 - partnerPct}% do bruto R$ ${bruto.toFixed(2)} pago ao parceiro`,
                source_service_order_id: order.id,
              })
            }
          }
        }
      }

      if (isRodrigues) toastSuccess('Chamado salvo!')
      if (isScheduled) {
        router.push(`/dashboard/chamados/${call.id}`)
      } else {
        router.push('/dashboard/chamados')
      }
    } catch (err: any) {
      console.error(err)
      setError('Erro ao salvar chamado. Tente novamente.')
    } finally {
      setSaving(false)
    }
  }

  const inputCls = 'w-full px-3 py-2.5 border border-slate-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-[var(--primary)]'

  async function handleSimplifiedSubmit(targetStatus: 'agendado' | 'aprovado') {
    if (!isRodrigues && origins.length === 0) { setError('Selecione a origem do chamado.'); return }
    if (!contactName.trim()) { setError('Informe o nome do contato.'); return }
    setSaving(true); setError('')
    try {
      let simplifiedClientId: string | null = null
      if (contactName.trim()) {
        try {
          const created = await createClient_({
            name: contactName.trim(),
            phone: contactPhone || null,
            address: callAddress || null,
          })
          simplifiedClientId = created.id
        } catch (clientErr) {
          console.warn('Não foi possível criar cliente automaticamente:', clientErr)
        }
      }
      const call = await createCall({
        date: callDate,
        call_time: callTime || null,
        call_channel: callChannel || null,
        client_id: simplifiedClientId,
        contact_name: contactName || null,
        contact_phone: contactPhone || null,
        origin: isRodrigues ? 'Direto' : origins.join(', '),
        status: targetStatus,
        notes: null,
        service_category: serviceCategory || null,
        scheduled_date: null,
        scheduled_time: null,
        call_address: callAddress || null,
        call_city: null,
        call_neighborhood: null,
        contact_cpf: null,
        solicitante: solicitante || null,
        driver: null,
      })
      if (isRodrigues) toastSuccess('Chamado salvo!')
      if (targetStatus === 'aprovado') {
        router.push(`/dashboard/chamados/${call.id}/nova-os`)
      } else {
        router.push(`/dashboard/chamados/${call.id}`)
      }
    } catch (err: any) {
      console.error(err)
      setError('Erro ao salvar chamado. Tente novamente.')
    } finally {
      setSaving(false)
    }
  }

  if (isSimplified) {
    return (
      <div className="max-w-lg mx-auto space-y-6">
        <div className="flex items-center gap-3">
          <Link href="/dashboard/chamados" className="p-2 hover:bg-slate-100 rounded-lg transition text-slate-500">
            <ArrowLeft className="w-5 h-5" />
          </Link>
          <div>
            <h1 className="text-2xl font-bold text-slate-800">Novo Chamado</h1>
            <p className="text-slate-500 text-sm">Registre um novo chamado recebido</p>
          </div>
        </div>

        <div className="bg-white rounded-xl border border-slate-100 shadow-sm p-6 space-y-5">
          {/* Origem */}
          {!isRodrigues && <div>
            <label className="block text-sm font-medium text-slate-700 mb-2">Origem *</label>
            <div className="flex flex-wrap gap-2">
              {callOrigins.map(o => (
                <button key={o.value} type="button"
                  onClick={() => setOrigins(prev => prev.includes(o.value) ? prev.filter(x => x !== o.value) : [...prev, o.value])}
                  className={`px-4 py-2 rounded-lg text-sm font-medium transition ${origins.includes(o.value) ? 'text-white shadow-sm' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'}`}
                  style={origins.includes(o.value) ? { background: 'var(--primary)' } : {}}>
                  {o.label}
                </button>
              ))}
            </div>
          </div>}

          {/* Canal */}
          <div>
            <label className="block text-sm font-medium text-slate-700 mb-2">Canal</label>
            <div className="flex flex-wrap gap-2">
              {channelsFor(tenant).map(ch => (
                <button key={ch.value} type="button" onClick={() => setCallChannel(prev => prev === ch.value ? '' : ch.value)}
                  className={`px-4 py-2 rounded-lg text-sm font-medium transition ${callChannel === ch.value ? 'text-white shadow-sm' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'}`}
                  style={callChannel === ch.value ? { background: 'var(--primary)' } : {}}>
                  {ch.label}
                </button>
              ))}
            </div>
          </div>

          {/* Data (Rodrigues: a data do chamado é a do agendamento) */}
          {!isRodrigues && (
          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1.5">Data do Chamado *</label>
            <input type="date" required value={callDate} onChange={e => setCallDate(e.target.value)} className={inputCls} />
          </div>
          )}

          {/* Contato */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="sm:col-span-2">
              <label className="block text-sm font-medium text-slate-700 mb-1.5">Nome do Contato *</label>
              <input type="text" value={contactName} onChange={e => setContactName(e.target.value)}
                placeholder="Ex: João Silva" className={inputCls} />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-sm font-medium text-slate-700 mb-1.5">Telefone</label>
              <input type="tel" value={contactPhone} onChange={e => setContactPhone(e.target.value)}
                placeholder="(51) 99999-9999" className={inputCls} />
            </div>
          </div>

          {/* Solicitante */}
          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1.5">
              Solicitante
              <span className="text-slate-400 font-normal ml-1">(quem ligou para pedir o serviço)</span>
            </label>
            <input type="text" value={solicitante} onChange={e => setSolicitante(e.target.value)}
              placeholder="Ex: Maria (esposa do João), síndico..." className={inputCls} />
          </div>

          {/* Endereço */}
          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1.5">Endereço</label>
            <input type="text" value={callAddress} onChange={e => setCallAddress(e.target.value)}
              placeholder="Rua, número, bairro, cidade..." className={inputCls} />
          </div>

          {/* Tipo de Serviço */}
          <div>
            <label className="block text-sm font-medium text-slate-700 mb-2">Tipo de Serviço</label>
            <div className="flex flex-wrap gap-2">
              {categoryNames.map(cat => (
                <button key={cat} type="button" onClick={() => setSelectedCategory(prev => prev === cat ? '' : cat)}
                  className={`px-3 py-1.5 rounded-lg text-sm font-medium transition ${selectedCategory === cat ? 'bg-orange-500 text-white shadow-sm' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'}`}>
                  {cat}
                </button>
              ))}
            </div>
          </div>

          {error && <p className="text-sm text-red-500">{error}</p>}

          {/* Action buttons */}
          <div className="flex flex-col gap-3 pt-2">
            <button
              type="button"
              disabled={saving}
              onClick={() => handleSimplifiedSubmit('agendado')}
              className="w-full py-3 rounded-xl text-sm font-semibold bg-slate-700 text-white hover:bg-slate-800 transition disabled:opacity-60 flex items-center justify-center gap-2"
            >
              {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : null}
              Salvar Chamado
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={() => handleSimplifiedSubmit('aprovado')}
              className="w-full py-3 rounded-xl text-sm font-semibold bg-orange-500 text-white hover:bg-orange-600 transition disabled:opacity-60 flex items-center justify-center gap-2"
            >
              {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : null}
              Criar OS
            </button>
          </div>
        </div>
      </div>
    )
  }

  // Fotos e documentos — na Rodrigues aparece já ao criar o chamado
  const photosSection = (
    <div className="bg-white rounded-xl border border-slate-100 shadow-sm p-6 space-y-4">
        <h2 className="font-semibold text-slate-800 text-base border-b border-slate-100 pb-3">Fotos e Documentos</h2>
        <p className="text-xs text-slate-500">Anexe fotos do local ou documentos relacionados ao serviço. Ficam salvos na OS.</p>

        <div className="flex gap-3">
          <button type="button" onClick={() => cameraInputRef.current?.click()}
            className="flex items-center gap-2 px-4 py-2.5 bg-orange-50 border border-orange-200 text-orange-600 rounded-xl text-sm font-medium hover:bg-orange-100 transition active:scale-95">
            <Camera className="w-4 h-4" /> Tirar Foto
          </button>
          <button type="button" onClick={() => fileInputRef.current?.click()}
            className="flex items-center gap-2 px-4 py-2.5 bg-slate-50 border border-slate-200 text-slate-600 rounded-xl text-sm font-medium hover:bg-slate-100 transition active:scale-95">
            <Paperclip className="w-4 h-4" /> Anexar Arquivo
          </button>
          <input ref={cameraInputRef} type="file" accept="image/*" capture="environment" multiple className="hidden"
            onChange={photoEd.onChange(f => addFiles(f))} />
          <input ref={fileInputRef} type="file" multiple className="hidden"
            onChange={photoEd.onChange(f => addFiles(f))} />
          {photoEd.element}
        </div>

        {pendingFiles.length > 0 && (
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            {pendingFiles.map(f => (
              <div key={f.id} className="relative rounded-xl overflow-hidden border border-slate-200 bg-slate-50">
                {f.preview ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={f.preview} alt={f.file.name} className="w-full h-24 object-cover" />
                ) : (
                  <div className="w-full h-24 flex flex-col items-center justify-center gap-1 text-slate-400 px-2">
                    <FileText className="w-7 h-7" />
                    <span className="text-xs truncate w-full text-center">{f.file.name}</span>
                  </div>
                )}
                <button type="button" onClick={() => removePendingFile(f.id)}
                  className="absolute top-1 right-1 bg-black/60 text-white rounded-full p-1">
                  <X className="w-3 h-3" />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
  )

  return (
    <form onSubmit={handleSubmit} className="max-w-4xl mx-auto space-y-6">
      <div className="flex items-center gap-3">
        <Link href="/dashboard/chamados" className="p-2 hover:bg-slate-100 rounded-lg transition text-slate-500">
          <ArrowLeft className="w-5 h-5" />
        </Link>
        <div>
          <h1 className="text-2xl font-bold text-slate-800">Novo Chamado</h1>
          <p className="text-slate-500 text-sm">Registre um novo chamado recebido</p>
        </div>
      </div>

      {/* Informações básicas */}
      <div className="bg-white rounded-xl border border-slate-100 shadow-sm p-6 space-y-4">
        <h2 className="font-semibold text-slate-800 text-base border-b border-slate-100 pb-3">Informações do Chamado</h2>

        {/* Origem */}
        {!isRodrigues && <div>
          <label className="block text-sm font-medium text-slate-700 mb-2">Origem *</label>
          <div className="flex flex-wrap gap-2">
            {callOrigins.map(o => (
              <button key={o.value} type="button"
                onClick={() => setOrigins(prev => prev.includes(o.value) ? prev.filter(x => x !== o.value) : [...prev, o.value])}
                className={`px-4 py-2 rounded-lg text-sm font-medium transition ${origins.includes(o.value) ? 'text-white shadow-sm' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'}`}
                style={origins.includes(o.value) ? { background: 'var(--primary)' } : {}}>
                {o.label}
              </button>
            ))}
            {origins.length > 1 && (
              <span className="text-xs self-center px-2 py-1 rounded-full font-medium" style={{ background: 'rgba(var(--primary-rgb),0.12)', color: 'var(--primary)' }}>
                {origins.length} selecionadas
              </span>
            )}
          </div>
        </div>}

        {/* Canal */}
        <div>
          <label className="block text-sm font-medium text-slate-700 mb-2">Canal</label>
          <div className="flex flex-wrap gap-2">
            {channelsFor(tenant).map(ch => (
              <button key={ch.value} type="button" onClick={() => setCallChannel(prev => prev === ch.value ? '' : ch.value)}
                className={`px-4 py-2 rounded-lg text-sm font-medium transition ${callChannel === ch.value ? 'text-white shadow-sm' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'}`}
                style={callChannel === ch.value ? { background: 'var(--primary)' } : {}}>
                {ch.label}
              </button>
            ))}
          </div>
        </div>

        {/* Status */}
        <div>
          <label className="block text-sm font-medium text-slate-700 mb-2">Status *</label>
          <div className="flex flex-wrap gap-2">
            {callStatusOptions.map(s => (
              <button key={s.value} type="button" onClick={() => setCallStatus(s.value)}
                className={`px-4 py-2 rounded-lg text-sm font-medium transition ${callStatus === s.value ? 'bg-orange-500 text-white shadow-sm' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'}`}>
                {s.label}
              </button>
            ))}
          </div>
        </div>

        {/* Data + horário do chamado */}
        <div className={`grid grid-cols-2 sm:grid-cols-4 gap-3 ${isRodrigues ? 'hidden' : ''}`}>
          <div className="col-span-2 sm:col-span-2">
            <label className="block text-sm font-medium text-slate-700 mb-1.5">Data do Chamado *</label>
            <input type="date" required value={callDate} onChange={e => setCallDate(e.target.value)} className={inputCls} />
          </div>
          {!isRodrigues && (
            <div className="col-span-2 sm:col-span-2">
              <label className="block text-sm font-medium text-slate-700 mb-1.5">Horário do Chamado</label>
              <input type="time" value={callTime} onChange={e => setCallTime(e.target.value)} className={inputCls} />
            </div>
          )}
        </div>

        {/* Buscar cliente existente */}
        <div className="relative">
          <label className="block text-sm font-medium text-slate-700 mb-1.5">
            Buscar Cliente Existente
            <span className="text-slate-400 font-normal ml-1">(por nome, telefone ou endereço)</span>
          </label>
          <input type="text" value={clientSearch}
            onChange={e => setClientSearch(e.target.value)}
            placeholder="Digite nome, telefone ou endereço..."
            className={inputCls} />
          {(clientSuggestions.length > 0 || callSuggestions.length > 0) && (
            <div className="absolute z-20 left-0 right-0 top-full mt-1 bg-white border border-slate-200 rounded-lg shadow-lg overflow-hidden max-h-72 overflow-y-auto">
              {clientSuggestions.map(c => (
                <button key={`client-${c.id}`} type="button"
                  onClick={() => {
                    setClientId(c.id)
                    setSelectedClientName(c.name)
                    setContactName(c.name)
                    if (c.phone) setContactPhone(c.phone)
                    if (c.cpf_cnpj) setContactCpf(c.cpf_cnpj)
                    if (c.city) setCallCity(c.city)
                    if (c.neighborhood) setCallNeighborhood(c.neighborhood)
                    if (c.address) setCallAddress(c.address)
                    if (c.state) setNewClient(p => ({ ...p, state: c.state }))
                    if (c.cep) setCallCep(c.cep)
                    setAddressExtra({ number: c.address_number ?? '', complement: c.address_complement ?? '', reference: c.address_reference ?? '' })
                    setClientSearch('')
                  }}
                  className="w-full text-left px-3 py-2.5 text-sm text-slate-700 hover:bg-slate-50 border-b border-slate-50 last:border-0 transition">
                  <div className="flex items-center gap-1.5">
                    <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-700">Cliente cadastrado</span>
                  </div>
                  <p className="font-medium mt-0.5">{c.name}</p>
                  <p className="text-xs text-slate-400 mt-0.5">{[c.phone, c.city, c.address].filter(Boolean).join(' · ')}</p>
                </button>
              ))}
              {callSuggestions.map(c => (
                <button key={`call-${c.id}`} type="button"
                  onClick={() => {
                    setSelectedClientName(c.contact_name)
                    setContactName(c.contact_name ?? '')
                    if (c.contact_phone) setContactPhone(c.contact_phone)
                    if (c.contact_cpf) setContactCpf(c.contact_cpf)
                    if (c.call_city) setCallCity(c.call_city)
                    if (c.call_neighborhood) setCallNeighborhood(c.call_neighborhood)
                    if (c.call_address) setCallAddress(c.call_address)
                    setClientSearch('')
                  }}
                  className="w-full text-left px-3 py-2.5 text-sm text-slate-700 hover:bg-slate-50 border-b border-slate-50 last:border-0 transition">
                  <div className="flex items-center gap-1.5">
                    <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-orange-100 text-orange-700">Chamado anterior · sem cadastro</span>
                  </div>
                  <p className="font-medium mt-0.5">{c.contact_name}</p>
                  <p className="text-xs text-slate-400 mt-0.5">{[c.contact_phone, c.call_city, c.call_address].filter(Boolean).join(' · ')}</p>
                </button>
              ))}
            </div>
          )}
          {clientId && (
            <div className="mt-2 flex items-center justify-between bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2">
              <p className="text-sm text-emerald-700">✓ Vinculado: <span className="font-semibold">{selectedClientName}</span></p>
              <button type="button" onClick={() => { setClientId(''); setClientSearch(''); setSelectedClientName('') }}
                className="text-xs text-emerald-600 hover:text-emerald-800 font-medium underline">Desvincular</button>
            </div>
          )}
        </div>

        {/* Contato + telefone + CPF + solicitante */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="relative sm:col-span-2">
            <label className="block text-sm font-medium text-slate-700 mb-1.5">
              Nome do Contato *
              <span className="text-slate-400 font-normal ml-1">(quem vai ser atendido)</span>
            </label>
            <input type="text" value={contactName}
              onChange={e => { setContactName(e.target.value); if (clientId) setClientId('') }}
              placeholder="Ex: João Silva"
              className={inputCls} />
          </div>
          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1.5">Telefone</label>
            <input type="tel" value={contactPhone} onChange={e => setContactPhone(e.target.value)}
              placeholder="(51) 99999-9999" className={inputCls} />
          </div>
          {!isRodrigues && (
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1.5">CPF / CNPJ</label>
              <input type="text" value={contactCpf}
                onChange={e => { setContactCpf(e.target.value); if (clientId) setClientId('') }}
                placeholder="000.000.000-00" className={inputCls} />
            </div>
          )}
          <div className="sm:col-span-2">
            <label className="block text-sm font-medium text-slate-700 mb-1.5">
              Solicitante
              <span className="text-slate-400 font-normal ml-1">(quem ligou para pedir o serviço)</span>
            </label>
            <input type="text" value={solicitante} onChange={e => setSolicitante(e.target.value)}
              placeholder="Ex: Maria (esposa do João), síndico..."
              className={inputCls} />
          </div>
        </div>

        {!isRodrigues && !clientId && contactName.trim().length >= 2 && clientSuggestions.length === 0 && (
          <div className="border border-orange-100 bg-orange-50/50 rounded-lg p-4 space-y-3">
            <p className="text-xs font-semibold text-orange-600">Cliente novo — será cadastrado automaticamente:</p>
            <div className="grid grid-cols-2 gap-3">
              <div className="col-span-2">
                <label className="block text-xs font-medium text-slate-600 mb-1">Endereço (Rua, número)</label>
                <input type="text" value={newClient.address} onChange={e => setNewClient(p => ({ ...p, address: e.target.value }))}
                  placeholder="Rua, número"
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg text-sm bg-white focus:outline-none focus:ring-2 focus:ring-orange-400" />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">UF</label>
                <input type="text" maxLength={2} value={newClient.state} onChange={e => setNewClient(p => ({ ...p, state: e.target.value.toUpperCase() }))}
                  placeholder="RS"
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg text-sm bg-white focus:outline-none focus:ring-2 focus:ring-orange-400" />
              </div>
            </div>
          </div>
        )}

        {!isScheduled && (
          <div className="space-y-3">
            {isRodrigues && (
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1.5">CEP</label>
                <div className="relative">
                  <input type="text" value={callCep} onChange={e => handleCepChange(e.target.value)}
                    placeholder="00000-000" maxLength={9} className={inputCls} />
                  {cepLoading && <Loader2 className="w-4 h-4 animate-spin absolute right-3 top-1/2 -translate-y-1/2 text-orange-400" />}
                </div>
                {cepError && <p className="text-xs text-red-500 mt-1">CEP não encontrado — preencha o endereço manualmente.</p>}
                {!cepError && <p className="text-xs text-slate-400 mt-1">Digite o CEP e o endereço é preenchido automaticamente.</p>}
              </div>
            )}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1.5">Cidade</label>
                <input type="text" value={callCity} onChange={e => setCallCity(e.target.value)} placeholder="Ex: Porto Alegre" className={inputCls} />
              </div>
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1.5">Bairro</label>
                <input type="text" value={callNeighborhood} onChange={e => setCallNeighborhood(e.target.value)} placeholder="Ex: Centro" className={inputCls} />
              </div>
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1.5">Endereço do Serviço</label>
              <input type="text" value={callAddress} onChange={e => setCallAddress(e.target.value)}
                placeholder={isRodrigues ? 'Rua' : 'Rua, número, bairro, cidade'}
                className={inputCls} />
              {isRodrigues && (
                <div className="mt-3">
                  <AddressExtraFields {...addressExtra} inputClassName={inputCls}
                    onChange={(f, v) => setAddressExtra(p => ({ ...p, [f]: v }))} />
                </div>
              )}
              {isRodrigues && callAddress && (
                <MapButtons verify parts={{ address: callAddress, number: addressExtra.number, neighborhood: callNeighborhood, city: callCity, state: newClient.state, cep: callCep }} />
              )}
            </div>
          </div>
        )}

        {isScheduled && (
          <div className="border border-orange-100 bg-orange-50/50 rounded-lg p-4 space-y-3">
            <p className="text-sm font-semibold text-orange-600 flex items-center gap-1.5">
              <CalendarDays className="w-4 h-4" />
              Detalhes do Agendamento
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1.5">Data do Serviço</label>
                <input type="date" value={scheduledDate} onChange={e => setScheduledDate(e.target.value)}
                  className="w-full px-3 py-2.5 border border-slate-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-orange-400 bg-white" />
              </div>
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1.5">Horário</label>
                <input type="time" value={scheduledTime} onChange={e => setScheduledTime(e.target.value)}
                  className="w-full px-3 py-2.5 border border-slate-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-orange-400 bg-white" />
              </div>
              {isRodrigues && (
                <ScheduleFields auxiliaryId={technicianId || auxiliaryId} day={scheduledDate} time={scheduledTime}
                  duration={durationMin} onDuration={setDurationMin} />
              )}
              {isRodrigues && (
                <div className="sm:col-span-2">
                  <label className="block text-sm font-medium text-slate-700 mb-1.5">CEP</label>
                  <div className="relative">
                    <input type="text" value={callCep} onChange={e => handleCepChange(e.target.value)}
                      placeholder="00000-000" maxLength={9}
                      className="w-full px-3 py-2.5 border border-slate-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-orange-400 bg-white" />
                    {cepLoading && <Loader2 className="w-4 h-4 animate-spin absolute right-3 top-1/2 -translate-y-1/2 text-orange-400" />}
                  </div>
                  {cepError && <p className="text-xs text-red-500 mt-1">CEP não encontrado — preencha o endereço manualmente.</p>}
                  {!cepError && <p className="text-xs text-slate-400 mt-1">Digite o CEP e o endereço é preenchido automaticamente.</p>}
                </div>
              )}
              {isRodrigues && (
                <>
                  <div>
                    <label className="block text-sm font-medium text-slate-700 mb-1.5">Bairro</label>
                    <input type="text" value={callNeighborhood} onChange={e => setCallNeighborhood(e.target.value)}
                      placeholder="Preenchido pelo CEP"
                      className="w-full px-3 py-2.5 border border-slate-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-orange-400 bg-white" />
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-slate-700 mb-1.5">Cidade</label>
                    <input type="text" value={callCity} onChange={e => setCallCity(e.target.value)}
                      placeholder="Preenchido pelo CEP"
                      className="w-full px-3 py-2.5 border border-slate-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-orange-400 bg-white" />
                  </div>
                </>
              )}
              <div className="sm:col-span-2">
                <label className="block text-sm font-medium text-slate-700 mb-1.5">Endereço do Serviço</label>
                <input type="text" value={callAddress} onChange={e => setCallAddress(e.target.value)}
                  placeholder={isRodrigues ? 'Rua' : 'Rua, número, bairro, cidade'}
                  className="w-full px-3 py-2.5 border border-slate-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-orange-400 bg-white" />
                {isRodrigues && (
                  <div className="mt-3">
                    <AddressExtraFields {...addressExtra}
                      inputClassName="w-full px-3 py-2.5 border border-slate-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-orange-400 bg-white"
                      onChange={(f, v) => setAddressExtra(p => ({ ...p, [f]: v }))} />
                  </div>
                )}
                {isRodrigues && callAddress && (
                  <MapButtons verify parts={{ address: callAddress, number: addressExtra.number, neighborhood: callNeighborhood, city: callCity, state: newClient.state, cep: callCep }} />
                )}
              </div>
              <div className="sm:col-span-2">
                <label className="block text-sm font-medium text-slate-700 mb-1.5">Técnico Responsável</label>
                {isRodrigues ? (
                  <select value={technicianId} onChange={e => {
                    const aux = auxiliaries.find(a => a.id === e.target.value)
                    setTechnicianId(e.target.value)
                    setScheduledDriver(aux?.name ?? '')
                  }}
                    className="w-full px-3 py-2.5 border border-slate-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-orange-400 bg-white">
                    <option value="">Técnico a confirmar</option>
                    {auxiliaries.filter(a => a.type === 'tecnico').map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
                  </select>
                ) : (
                  <input type="text" value={scheduledDriver} onChange={e => setScheduledDriver(e.target.value)}
                    placeholder="Nome do técnico que vai atender"
                    className="w-full px-3 py-2.5 border border-slate-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-orange-400 bg-white" />
                )}
              </div>
              {isRodrigues && (
                <div className="sm:col-span-2">
                  <label className="block text-sm font-medium text-slate-700 mb-1.5">Valor da Visita (R$)</label>
                  <MoneyInput min="0" step="0.01" value={visitFee || ''} onChange={e => setVisitFee(Number(e.target.value))}
                    placeholder="0,00"
                    className="w-full px-3 py-2.5 border border-slate-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-orange-400 bg-white" />
                  {(visitFeeOptions ?? recentVisitFees).length > 0 && (
                    <div className="flex flex-wrap gap-2 mt-2">
                      {(visitFeeOptions ?? recentVisitFees).map(v => (
                        <button key={v} type="button" onClick={() => setVisitFee(v)}
                          className={`px-3 py-1.5 rounded-full text-xs font-semibold border transition ${visitFee === v ? 'bg-orange-500 border-orange-500 text-white' : 'bg-white border-slate-200 text-slate-600 hover:border-orange-300'}`}>
                          R$ {v.toFixed(2)}
                        </button>
                      ))}
                    </div>
                  )}
                  <p className="text-xs text-slate-400 mt-1">Cobrado mesmo que o cliente não aprove o serviço.</p>
                </div>
              )}
            </div>
          </div>
        )}

        {/* Tipo(s) de serviço */}
        {isRodrigues ? (
          <>
          <RodriguesApplianceSection
            appliance={applianceType}
            onApplianceChange={a => setRodriguesSelection(a, a && servicesForAppliance(categoryNames, serviceCats, a, tenant).includes(rodService) ? rodService : '')}
            brand={deviceBrand} setBrand={setDeviceBrand}
            brandOther={deviceBrandOther} setBrandOther={setDeviceBrandOther}
            model={deviceModel} setModel={setDeviceModel}
            serviceNames={servicesForAppliance(categoryNames, serviceCats, applianceType, tenant)}
            service={rodService}
            onServiceChange={sv => setRodriguesSelection(applianceType, sv)}
            line={serviceLines[0]}
            onLineChange={patch => setServiceLines(prev => prev.map((l, i) => i === 0 ? { ...l, ...patch } : l))}
            showValues={isApproved}
            inputCls={inputCls} />
          {tenant?.call_form_config?.multi_appliance === true && isScheduled && applianceType && (
            <ExtraAppliancesEditor value={extraAppliances} onChange={setExtraAppliances}
              servicesFor={a => servicesForAppliance(categoryNames, serviceCats, a, tenant)} inputCls={inputCls} />
          )}
          </>
        ) : (
        <div>
          <label className="block text-sm font-medium text-slate-700 mb-2">Tipo(s) de Serviço</label>
          <div className="flex flex-wrap gap-2 mb-2">
            {categoryNames.map(name => (
              <button key={name} type="button" onClick={() => toggleCategory(name)}
                className={`px-3 py-2 rounded-xl text-sm font-medium border transition ${selectedCategories.includes(name) ? 'bg-orange-500 border-orange-500 text-white shadow-sm' : 'border-slate-200 text-slate-600 hover:border-orange-300 bg-white'}`}>
                {name}
              </button>
            ))}
          </div>
          {isRepasse && isScheduled && (
            <div className="rounded-lg px-4 py-2.5 text-xs text-blue-700 bg-blue-50 border border-blue-100">
              📋 Chamado de reclamação — não é necessário preencher detalhes de serviço agora.
            </div>
          )}

          {selectedCategories.map(cat => {
            const cfg = getServiceConfig(cat, isMillenium)
            const catLines = serviceLines.filter(l => l.category === cat)
            return (
              <div key={cat} className="border border-orange-200 bg-orange-50/40 rounded-xl p-4 mt-3 space-y-3">
                <p className="text-sm font-bold text-orange-600">{cat}</p>
                {!isRodrigues && cfg?.subOptions && (
                  <div className="flex flex-wrap gap-2">
                    {cfg.subOptions.map(sub => {
                      const active = catLines.some(l => l.sub === sub)
                      return (
                        <button key={sub} type="button" onClick={() => toggleSub(cat, sub)}
                          className={`px-3 py-2 rounded-xl text-sm font-medium border transition ${active ? 'bg-orange-500 border-orange-500 text-white' : 'border-slate-200 bg-white text-slate-600 hover:border-orange-300'}`}>
                          {sub}
                        </button>
                      )
                    })}
                  </div>
                )}
                {/* Pra Rodrigues, valor/descrição do serviço só aparece quando o chamado é aprovado — enquanto só agendado, não tem o que cobrar ainda */}
                {(isApproved || (isScheduled && !isRodrigues)) && catLines.map(l => (
                  <div key={l.sub ?? cat} className="bg-white border border-orange-100 rounded-xl p-3 space-y-3">
                    {l.sub && <p className="text-xs font-bold text-orange-500 uppercase tracking-wide">{l.sub}</p>}

                    {/* Toggle valor fechado / por quantidade */}
                    {!isRodrigues && cfg?.allowFlatPrice && (
                      <div className="flex gap-2">
                        <button type="button"
                          onClick={() => updateLine(l.category, l.sub, { flatPrice: false })}
                          className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition ${!l.flatPrice ? 'text-white border-transparent' : 'bg-white text-slate-500 border-slate-200'}`}
                          style={!l.flatPrice ? { background: 'var(--primary)' } : {}}>
                          Por {cfg.qtyLabel.toLowerCase().includes('litro') ? 'litro' : 'quantidade'}
                        </button>
                        <button type="button"
                          onClick={() => updateLine(l.category, l.sub, { flatPrice: true })}
                          className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition ${l.flatPrice ? 'text-white border-transparent' : 'bg-white text-slate-500 border-slate-200'}`}
                          style={l.flatPrice ? { background: 'var(--primary)' } : {}}>
                          Valor fechado
                        </button>
                      </div>
                    )}

                    {l.flatPrice ? (
                      <div>
                        <label className="block text-xs font-medium text-slate-600 mb-1">Valor Total do Serviço (R$)</label>
                        <MoneyInput min="0" step="0.01" value={l.flatValue || ''}
                          onChange={e => updateLine(l.category, l.sub, { flatValue: Number(e.target.value) })}
                          className={inputCls} />
                        {(l.flatValue ?? 0) > 0 && (
                          <p className="text-sm font-bold mt-1" style={{ color: 'var(--primary)' }}>Total: R$ {(l.flatValue ?? 0).toFixed(2)}</p>
                        )}
                      </div>
                    ) : (
                      <>
                        <div className="grid grid-cols-2 gap-3">
                          <div>
                            <label className="block text-xs font-medium text-slate-600 mb-1">{cfg?.qtyLabel ?? 'Quantidade'}</label>
                            <input type="number" min="0" step="0.01" value={l.quantity || ''}
                              onChange={e => updateLine(l.category, l.sub, { quantity: Number(e.target.value) })}
                              className={inputCls} />
                          </div>
                          <div>
                            <label className="block text-xs font-medium text-slate-600 mb-1">{cfg?.priceLabel ?? 'Valor (R$)'}</label>
                            <MoneyInput min="0" step="0.01" value={l.unitPrice || ''}
                              onChange={e => updateLine(l.category, l.sub, { unitPrice: Number(e.target.value) })}
                              className={inputCls} />
                          </div>
                        </div>
                        {l.quantity > 0 && l.unitPrice > 0 && (
                          <p className="text-sm font-bold" style={{ color: 'var(--primary)' }}>Total: R$ {lineTotal(l).toFixed(2)}</p>
                        )}
                      </>
                    )}

                    <input type="text" value={l.notes}
                      onChange={e => updateLine(l.category, l.sub, { notes: e.target.value })}
                      placeholder={isMillenium && (cat === 'Sucção' || cat === 'Hidrojateamento') ? 'O que foi feito (ex: caixa de passagem, coluna, tubular)...' : 'Descrição do serviço...'}
                      className={inputCls} />
                  </div>
                ))}
              </div>
            )
          })}
        </div>
        )}

        <div>
          <label className="block text-sm font-medium text-slate-700 mb-1.5">Observações</label>
          <textarea rows={2} value={callNotes} onChange={e => setCallNotes(e.target.value)}
            placeholder="Anotações sobre o chamado..."
            className="w-full px-3 py-2.5 border border-slate-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-orange-400 resize-none" />
        </div>
      </div>

      {isRodrigues && !isApproved && photosSection}

      {/* OS — só quando aprovado */}
      {isApproved && (
        <>
          <div className="bg-white rounded-xl border border-slate-100 shadow-sm p-6 space-y-4">
            <h2 className="font-semibold text-slate-800 text-base border-b border-slate-100 pb-3">Ordem de Serviço</h2>
            {isRodrigues ? (
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1.5">Técnico</label>
                <select value={auxiliaryId} onChange={e => setAuxiliaryId(e.target.value)} className={inputCls}>
                  <option value="">Selecione o técnico...</option>
                  {auxiliaries.filter(a => a.type === 'tecnico').map(a => (
                    <option key={a.id} value={a.id}>{a.name} ({Number(a.percentage)}% de comissão)</option>
                  ))}
                </select>
                <AfterHoursToggle checked={afterHours} tecnico={selectedAux}
                  onChange={v => { setAfterHours(v); setAfterHoursTouched(true) }} />
                <p className="text-xs text-slate-400 mt-1">O número da OS é gerado automaticamente ao salvar.</p>
              </div>
            ) : (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1.5">Equipe</label>
                {isMillenium ? (
                  <input type="text" value={teamName} onChange={e => setTeamName(e.target.value)}
                    placeholder="Digite o nome da equipe..." className={inputCls} />
                ) : (
                  <select value={teamId} onChange={e => setTeamId(e.target.value)} className={inputCls}>
                    <option value="">Selecione...</option>
                    {teams.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
                  </select>
                )}
              </div>

              {/* Single auxiliary (commissions disabled, não-Millenium) */}
              {!useMultiAux && (
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1.5">Auxiliar</label>
                  <select value={auxiliaryId} onChange={e => setAuxiliaryId(e.target.value)} className={inputCls}>
                    <option value="">Sem auxiliar</option>
                    {auxiliaries.map(a => <option key={a.id} value={a.id}>{a.name} ({Number(a.percentage)}%)</option>)}
                  </select>
                </div>
              )}

              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1.5">Motorista</label>
                <input type="text" value={driver} onChange={e => setDriver(e.target.value)} className={inputCls} />
              </div>
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1.5">Nº da NF</label>
                <input type="text" value={nfNumber} onChange={e => setNfNumber(e.target.value)} className={inputCls} />
              </div>
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1.5">Veículo</label>
                <input type="text" value={vehicle} onChange={e => setVehicle(e.target.value)} className={inputCls} />
              </div>
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1.5">Vencimento</label>
                <input type="date" value={dueDate} onChange={e => setDueDate(e.target.value)} className={inputCls} />
              </div>
            </div>
            )}

            {/* Multiple auxiliaries (commissions enabled, ou Millenium) */}
            {useMultiAux && (
              <div className="space-y-3">
                <label className="block text-sm font-medium text-slate-700">Auxiliares / Comissões</label>

                {selectedAuxiliaries.length > 0 && (
                  <div className="space-y-2">
                    {selectedAuxiliaries.map(a => {
                      const amount = bruto * a.percentage / 100
                      return (
                        <div key={a.auxiliary_id} className="flex items-center gap-3 p-3 rounded-lg bg-orange-50 border border-orange-100">
                          <div className="flex-1">
                            <div className="flex items-center gap-2">
                              <span className="text-sm font-medium text-slate-800">{a.name}</span>
                              <span className="text-xs px-2 py-0.5 rounded-full font-medium"
                                style={AUX_TYPE_STYLE[a.type] ?? AUX_TYPE_STYLE.tecnico}>
                                {AUX_TYPE_LABEL[a.type] ?? 'Técnico'}
                              </span>
                            </div>
                          </div>
                          <div className="flex items-center gap-2">
                            <input type="number" min="0" max="100" step="0.1"
                              value={a.percentage}
                              onChange={e => updateAuxPercentage(a.auxiliary_id, Number(e.target.value))}
                              className="w-16 px-2 py-1 border border-slate-200 rounded-lg text-sm text-center focus:outline-none focus:ring-2 focus:ring-orange-400 bg-white" />
                            <span className="text-xs text-slate-500">%</span>
                            <span className="text-sm font-semibold text-orange-600 w-24 text-right">
                              R$ {amount.toFixed(2)}
                            </span>
                            <button type="button" onClick={() => removeAuxiliary(a.auxiliary_id)}
                              className="p-1.5 text-red-400 hover:text-red-600 hover:bg-red-50 rounded-lg transition">
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      )
                    })}
                  </div>
                )}

                {isMillenium ? (
                  <div className="flex items-center gap-2">
                    <input type="text" value={freeAuxName} onChange={e => setFreeAuxName(e.target.value)}
                      placeholder="Nome do técnico/auxiliar..."
                      className="flex-1 px-3 py-2 border border-slate-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-orange-400" />
                    <input type="number" min="0" max="100" step="0.1" value={freeAuxPct}
                      onChange={e => setFreeAuxPct(e.target.value)}
                      placeholder="%"
                      className="w-20 px-2 py-2 border border-slate-200 rounded-lg text-sm text-center focus:outline-none focus:ring-2 focus:ring-orange-400" />
                    <button type="button" onClick={addFreeTextAuxiliary} disabled={!freeAuxName.trim() || addingFreeAux}
                      className="flex items-center gap-1.5 px-3 py-2 bg-orange-500 hover:bg-orange-600 disabled:opacity-40 text-white text-sm font-medium rounded-lg transition">
                      <Plus className="w-4 h-4" />
                      Adicionar
                    </button>
                  </div>
                ) : availableAuxToAdd.length > 0 && (
                  <div className="flex items-center gap-2">
                    <select value={addingAuxId} onChange={e => setAddingAuxId(e.target.value)}
                      className="flex-1 px-3 py-2 border border-slate-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-orange-400">
                      <option value="">Selecionar auxiliar...</option>
                      {availableAuxToAdd.map(a => (
                        <option key={a.id} value={a.id}>
                          {a.name} — {AUX_TYPE_LABEL[a.type] ?? 'Técnico'} ({Number(a.percentage)}%)
                        </option>
                      ))}
                    </select>
                    <button type="button" onClick={addAuxiliary} disabled={!addingAuxId}
                      className="flex items-center gap-1.5 px-3 py-2 bg-orange-500 hover:bg-orange-600 disabled:opacity-40 text-white text-sm font-medium rounded-lg transition">
                      <Plus className="w-4 h-4" />
                      Adicionar
                    </button>
                  </div>
                )}

                {selectedAuxiliaries.length === 0 && (
                  <p className="text-xs text-slate-400">Nenhum auxiliar adicionado</p>
                )}
              </div>
            )}

            <div>
              <label className="block text-sm font-medium text-slate-700 mb-2">Forma de Pagamento</label>
              {isRodrigues ? (
                <PaymentLinesEditor lines={paymentLines} onChange={setPaymentLines} total={bruto}
                  showNet netValue={cardNetValue} setNetValue={setCardNetValue} />
              ) : (<>
              <div className="flex flex-wrap gap-2">
                {PAYMENT_METHODS.map(m => (
                  <button key={m} type="button" onClick={() => setPaymentMethods(prev => prev.includes(m) ? prev.filter(x => x !== m) : [...prev, m])}
                    className={`px-4 py-2 rounded-lg text-sm font-medium transition ${paymentMethods.includes(m) ? 'bg-orange-500 text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'}`}>
                    {m}
                  </button>
                ))}
              </div>
              {paymentMethods.length > 1 && (
                <p className="text-xs mt-1.5 text-orange-600 font-medium">{paymentMethods.join(' + ')}</p>
              )}
              {isMillenium && paymentMethods.includes('Cartão') && (
                <div className="mt-3 p-3 rounded-lg border border-orange-100 bg-orange-50/50 space-y-2">
                  <label className="block text-xs font-semibold text-slate-700">Cartão: débito ou crédito?</label>
                  <div className="flex gap-2">
                    {[{ v: 'debito', l: 'Débito' }, { v: 'credito', l: 'Crédito' }].map(opt => (
                      <button key={opt.v} type="button" onClick={() => setCardType(opt.v)}
                        className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition ${cardType === opt.v ? 'text-white border-transparent bg-orange-500' : 'bg-white text-slate-500 border-slate-200'}`}>
                        {opt.l}
                      </button>
                    ))}
                  </div>
                  {cardType === 'credito' && (
                    <div>
                      <label className="block text-xs font-medium text-slate-600 mb-1">% de desconto da maquininha</label>
                      <input type="number" min="0" max="100" step="0.01" value={cardFeePct || ''}
                        onChange={e => setCardFeePct(Number(e.target.value))}
                        className="w-28 px-3 py-2 border border-slate-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-orange-400" />
                    </div>
                  )}
                </div>
              )}
              </>)}
            </div>
          </div>

          {/* Tipo execução + custos */}
          <div className="bg-white rounded-xl border border-slate-100 shadow-sm p-6 space-y-4">
            <h2 className="font-semibold text-slate-800 text-base border-b border-slate-100 pb-3">Tipo de Execução</h2>
            <div className="flex flex-wrap gap-2">
              {[
                { value: 'proprio', label: 'Serviço Próprio' },
                { value: 'terceirizado_saida', label: 'Terceirizado (passamos)' },
                { value: 'terceirizado_entrada', label: 'Recebido de parceiro' },
              ].map(s => (
                <button key={s.value} type="button" onClick={() => setServiceType(s.value as ServiceType)}
                  className={`px-4 py-2 rounded-lg text-sm font-medium transition ${serviceType === s.value ? 'bg-orange-500 text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'}`}>
                  {s.label}
                </button>
              ))}
            </div>
            {isMillenium && serviceType !== 'proprio' && (
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1.5">
                  {serviceType === 'terceirizado_entrada' ? 'Recebido de quem?' : 'Passado para quem?'}
                </label>
                <input type="text" value={partnerName} onChange={e => setPartnerName(e.target.value)}
                  placeholder="Ex: Alan..." className={inputCls} />
              </div>
            )}
            {serviceType === 'proprio' && isRodrigues ? (
              <>
                <div className="sm:max-w-xs">
                  <label className="block text-sm font-medium text-slate-700 mb-1.5">Material (R$)</label>
                  <MoneyInput min="0" step="0.01" value={materialCost || ''} onChange={e => setMaterialCost(Number(e.target.value))} className={inputCls} />
                </div>
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1.5">Descrição do serviço</label>
                  <textarea rows={3} value={observations} onChange={e => setObservations(e.target.value)}
                    placeholder="O que foi feito no aparelho... (aparece na OS)"
                    className="w-full px-3 py-2.5 border border-slate-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-orange-400 resize-none" />
                </div>
              </>
            ) : serviceType === 'proprio' ? (
              <>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  {[
                    { label: 'Material (R$)', val: materialCost, set: setMaterialCost },
                    { label: 'Combustível (R$)', val: ownFuelCost, set: setOwnFuelCost },
                    { label: 'Outros Custos (R$)', val: ownOtherCost, set: setOwnOtherCost },
                  ].map(f => (
                    <div key={f.label}>
                      <label className="block text-sm font-medium text-slate-700 mb-1.5">{f.label}</label>
                      <MoneyInput min="0" step="0.01" value={f.val || ''} onChange={e => f.set(Number(e.target.value))} className={inputCls} />
                    </div>
                  ))}
                </div>
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1.5">
                    Contratou algum outro serviço?
                    <span className="text-slate-400 font-normal ml-1">(valor pago a terceiro)</span>
                  </label>
                  <div className="flex items-center gap-2">
                    <span className="text-sm text-slate-500">R$</span>
                    <MoneyInput min="0" step="0.01" value={otherServiceValue || ''} onChange={e => setOtherServiceValue(Number(e.target.value))}
                      className="w-36 px-3 py-2.5 border border-slate-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-orange-400" />
                  </div>
                </div>
              </>
            ) : (
              <div className="border border-orange-100 bg-orange-50/50 rounded-lg p-4">
                <label className="block text-sm font-medium text-slate-700 mb-1.5">
                  Porcentagem do serviço (%)
                  <span className="text-slate-400 font-normal ml-1">(normalmente 50%)</span>
                </label>
                <div className="flex items-center gap-3 flex-wrap">
                  <input type="number" min="0" max="100" step="0.5" value={partnerPct || ''} onChange={e => setPartnerPct(Number(e.target.value))}
                    className="w-28 px-3 py-2.5 border border-slate-200 rounded-lg text-sm bg-white focus:outline-none focus:ring-2 focus:ring-orange-400" />
                  <p className="text-sm text-slate-600">
                    Valor bruto <span className="font-semibold">R$ {bruto.toFixed(2)}</span>
                    {' → '}líquido ({partnerPct}%): <span className="font-bold text-emerald-600">R$ {liquidoParceria.toFixed(2)}</span>
                  </p>
                </div>
                {useMultiAux && serviceType === 'terceirizado_saida' && (
                  <p className="text-xs text-orange-600 mt-2">
                    Uma saída de R$ {(bruto * (100 - partnerPct) / 100).toFixed(2)} será gerada automaticamente para o custo do parceiro.
                  </p>
                )}
              </div>
            )}
          </div>

          {/* Resumo de valores */}
          <div className="bg-white rounded-xl border border-slate-100 shadow-sm p-6 space-y-2">
            <h2 className="font-semibold text-slate-800 text-base border-b border-slate-100 pb-3 mb-2">Resumo de Valores</h2>
            <div className="flex justify-between text-sm"><span className="text-slate-600">Subtotal (serviços)</span><span className="font-medium">R$ {subtotal.toFixed(2)}</span></div>
            <div className="flex justify-between text-sm items-center">
              <span className="text-slate-600">Locação Equip. e M.O. (R$)</span>
              <MoneyInput min="0" step="0.01" value={equipmentRentalValue || ''} onChange={e => setEquipmentRentalValue(Number(e.target.value))}
                className="w-24 px-2 py-1 border border-slate-200 rounded text-sm text-right focus:outline-none focus:ring-2 focus:ring-orange-400" />
            </div>
            <div className="flex justify-between text-sm items-center">
              <span className="text-slate-600">Descontos (R$)</span>
              <MoneyInput min="0" step="0.01" value={discount || ''} onChange={e => setDiscount(Number(e.target.value))}
                className="w-24 px-2 py-1 border border-slate-200 rounded text-sm text-right focus:outline-none focus:ring-2 focus:ring-orange-400" />
            </div>
            {isRodrigues && (
              <div className="border border-orange-100 bg-orange-50/40 rounded-xl p-3 space-y-2 my-1">
                <p className="text-xs font-bold text-orange-600">Peças Utilizadas</p>
                {stockLines.length > 0 && (
                  <div className="space-y-1.5">
                    {stockLines.map((l, idx) => (
                      <div key={idx} className="flex items-center justify-between bg-white border border-orange-100 rounded-lg px-2.5 py-1.5 text-xs">
                        <span className="text-slate-700">{l.quantity}x {l.item_name}</span>
                        <div className="flex items-center gap-2">
                          <span className="font-semibold text-slate-700">R$ {l.total_value.toFixed(2)}</span>
                          <button type="button" onClick={() => removeStockLine(idx)} className="text-red-400 hover:text-red-600">
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
                {availableStockItems.length > 0 ? (
                  <StockPartPicker items={availableStockItems} onAdd={addStockLine} />
                ) : (
                  <p className="text-xs text-slate-400">
                    {osTecnicoId ? 'Esse técnico não tem peças cadastradas no estoque.' : 'A loja não tem peças cadastradas no estoque.'}
                  </p>
                )}
                <div className="flex justify-between text-sm items-center pt-1 border-t border-orange-100">
                  <span className="text-slate-600">Outro custo de peça não cadastrada (R$)</span>
                  <MoneyInput min="0" step="0.01" value={partsCost || ''} onChange={e => setPartsCost(Number(e.target.value))}
                    className="w-24 px-2 py-1 border border-slate-200 rounded text-sm text-right focus:outline-none focus:ring-2 focus:ring-orange-400" />
                </div>
              </div>
            )}
            <div className="flex justify-between text-sm items-center">
              <span className="text-slate-600">Impostos (R$)</span>
              <MoneyInput min="0" step="0.01" value={taxes || ''} onChange={e => setTaxes(Number(e.target.value))}
                className="w-24 px-2 py-1 border border-slate-200 rounded text-sm text-right focus:outline-none focus:ring-2 focus:ring-orange-400" />
            </div>
            <div className="flex justify-between text-base font-bold border-t border-slate-100 pt-2">
              <span className="text-slate-800">Valor Total (bruto)</span>
              <span className="text-orange-500">R$ {bruto.toFixed(2)}</span>
            </div>
            {isOutsourced && (
              <div className="flex justify-between text-sm">
                <span className="text-slate-600">Líquido da parceria ({partnerPct}%)</span>
                <span className="font-semibold text-emerald-600">R$ {liquidoParceria.toFixed(2)}</span>
              </div>
            )}

            {/* Single aux (commissions disabled, não-Millenium) */}
            {!useMultiAux && selectedAux && (
              <div className="flex justify-between text-sm">
                <span className="text-slate-600">Auxiliar {selectedAux.name} ({Number(selectedAux.percentage)}%)</span>
                <span className="font-semibold text-red-500">− R$ {auxValue.toFixed(2)}</span>
              </div>
            )}

            {/* Multi aux (commissions enabled, ou Millenium) */}
            {useMultiAux && selectedAuxiliaries.map(a => {
              const amt = bruto * a.percentage / 100
              return (
                <div key={a.auxiliary_id} className="flex justify-between text-sm">
                  <span className="text-slate-600">
                    {AUX_TYPE_LABEL[a.type] ?? 'Técnico'} {a.name} ({a.percentage}%)
                  </span>
                  <span className="font-semibold text-red-500">− R$ {amt.toFixed(2)}</span>
                </div>
              )
            })}

            {(isOutsourced || (useMultiAux ? selectedAuxiliaries.length > 0 : selectedAux)) && (
              <div className="flex justify-between text-base font-bold border-t border-slate-100 pt-2">
                <span className="text-slate-800">Valor Líquido</span>
                <span className="text-emerald-600">R$ {liquidoFinal.toFixed(2)}</span>
              </div>
            )}

            {useMultiAux && selectedAuxiliaries.length > 0 && (
              <p className="text-xs text-orange-500 mt-1">
                {selectedAuxiliaries.length} saída{selectedAuxiliaries.length > 1 ? 's' : ''} de comissão serão geradas automaticamente.
              </p>
            )}
          </div>

          {/* Levantamento */}
          <div className="bg-white rounded-xl border border-slate-100 shadow-sm p-6 space-y-4">
            <h2 className="font-semibold text-slate-800 text-base border-b border-slate-100 pb-3">{isRodrigues ? 'Garantia' : 'Levantamento'}</h2>
            {isRodrigues ? (
              <div className="flex flex-wrap gap-2">
                {[
                  { label: '90 dias', val: hasGuarantee90, set: setHasGuarantee90 },
                  { label: '6 meses', val: hasGuarantee6m, set: setHasGuarantee6m },
                  { label: '1 ano', val: hasGuarantee1y, set: setHasGuarantee1y },
                  { label: 'Sem garantia', val: hasNoGuarantee, set: setHasNoGuarantee },
                ].map(opt => (
                  <button key={opt.label} type="button"
                    onClick={() => {
                      setHasGuarantee90(false); setHasGuarantee6m(false); setHasGuarantee1y(false); setHasNoGuarantee(false)
                      opt.set(true)
                    }}
                    className={`px-3 py-2 rounded-xl text-sm font-medium border transition ${opt.val ? 'bg-orange-500 border-orange-500 text-white' : 'border-slate-200 bg-white text-slate-600 hover:border-orange-300'}`}>
                    {opt.label}
                  </button>
                ))}
              </div>
            ) : (
              <div className="space-y-3">
                {[
                  { title: 'Planta baixa', options: [
                    { label: 'Com planta baixa', val: hasFloorPlan, set: setHasFloorPlan },
                    { label: 'Sem planta baixa', val: hasNoFloorPlan, set: setHasNoFloorPlan },
                    { label: 'Sem conhecimento', val: hasNoKnowledge, set: setHasNoKnowledge },
                  ]},
                  { title: 'Planta hidráulica', options: [
                    { label: 'Com planta hidráulica', val: hasHydraulicPlan, set: setHasHydraulicPlan },
                    { label: 'Sem planta hidráulica', val: hasNoHydraulicPlan, set: setHasNoHydraulicPlan },
                  ]},
                  { title: 'Garantia', options: [
                    { label: 'Garantia 30 dias', val: hasGuarantee, set: setHasGuarantee },
                    { label: 'Garantia 60 dias', val: hasGuarantee60, set: setHasGuarantee60 },
                    { label: 'Garantia 90 dias', val: hasGuarantee90, set: setHasGuarantee90 },
                    { label: 'Sem garantia', val: hasNoGuarantee, set: setHasNoGuarantee },
                  ]},
                ].map(group => (
                  <div key={group.title}>
                    <p className="text-xs text-slate-400 font-medium uppercase tracking-wide mb-1.5">{group.title}</p>
                    <div className="flex flex-wrap gap-4">
                      {group.options.map(({ label, val, set }) => (
                        <label key={label} className="flex items-center gap-2 cursor-pointer">
                          <input type="checkbox" checked={val} onChange={e => set(e.target.checked)} className="w-4 h-4 rounded text-orange-500" />
                          <span className="text-sm text-slate-700">{label}</span>
                        </label>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )}
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1.5">Condições de Pagamento</label>
              <input type="text" value={conditions} onChange={e => setConditions(e.target.value)} className={inputCls} />
            </div>
            {!isRodrigues && (
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1.5">Observações da OS</label>
                <textarea rows={2} value={observations} onChange={e => setObservations(e.target.value)}
                  className="w-full px-3 py-2.5 border border-slate-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-orange-400 resize-none" />
              </div>
            )}
          </div>

          {/* Pagamento */}
          <div className="bg-white rounded-xl border border-slate-100 shadow-sm p-6 space-y-4">
            <h2 className="font-semibold text-slate-800 text-base border-b border-slate-100 pb-3">Status de Pagamento</h2>
            <div className="flex gap-2 flex-wrap">
              {[
                { value: 'pago', label: 'Pago' },
                { value: 'pago_parcial', label: 'Pago parcialmente' },
                { value: 'pendente', label: 'Pendente' },
              ].map(s => (
                <button key={s.value} type="button" onClick={() => setPaymentStatus(s.value as PaymentStatus)}
                  className={`px-4 py-2 rounded-lg text-sm font-medium transition ${paymentStatus === s.value ? 'bg-orange-500 text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'}`}>
                  {s.label}
                </button>
              ))}
            </div>
            {paymentStatus === 'pago_parcial' && (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1.5">Valor Pago (R$)</label>
                  <MoneyInput min="0" step="0.01" value={amountPaid || ''} onChange={e => setAmountPaid(Number(e.target.value))} className={inputCls} />
                </div>
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1.5">Valor Restante (R$)</label>
                  <MoneyInput min="0" step="0.01" value={remainingAmount || ''} onChange={e => setRemainingAmount(Number(e.target.value))} className={inputCls} />
                </div>
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1.5">Data do Restante</label>
                  <input type="date" value={remainingDueDate} onChange={e => setRemainingDueDate(e.target.value)} className={inputCls} />
                </div>
              </div>
            )}
          </div>

          {photosSection}
        </>
      )}

      {error && <div className="bg-red-50 border border-red-200 text-red-700 text-sm rounded-lg px-4 py-3">{error}</div>}

      <div className="flex gap-3 justify-end pb-6">
        <Link href="/dashboard/chamados"
          className="px-6 py-2.5 border border-slate-200 rounded-lg text-sm font-medium text-slate-700 hover:bg-slate-50 transition">
          Cancelar
        </Link>
        <button type="submit" disabled={saving}
          className="flex items-center gap-2 bg-orange-500 hover:bg-orange-600 disabled:bg-orange-300 text-white text-sm font-semibold px-6 py-2.5 rounded-lg transition">
          {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
          {saving ? 'Salvando...' : 'Salvar Chamado'}
        </button>
      </div>
    </form>
  )
}
