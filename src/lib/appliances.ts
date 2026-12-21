import { serviceWithoutAppliance } from '@/lib/service-config'

// Vários aparelhos na mesma OS (Rodrigues, migration_v64)
// calls.extra_appliances: os outros aparelhos do atendimento (o 1º fica nas colunas de sempre)
export interface ExtraApplianceData { appliance: string; brand?: string | null; model?: string | null; service?: string | null }

// service_orders.appliances: o resultado de cada aparelho no fechamento
export interface ApplianceResult {
  appliance: string
  brand?: string | null
  model?: string | null
  defect?: string | null
  approved: boolean | null     // null = técnico ainda não marcou
  description: string          // aprovado: o que foi feito · não aprovado: o orçamento
  value: number                // aprovado: valor cobrado · não aprovado: valor do orçamento
}

export const extraAppliancesOf = (call: any): ExtraApplianceData[] =>
  Array.isArray(call?.extra_appliances) ? call.extra_appliances.filter((a: any) => a && a.appliance) : []

export const hasExtraAppliances = (call: any) => extraAppliancesOf(call).length > 0

// Todos os aparelhos do chamado: o principal + os extras
export function callAppliances(call: any): Omit<ApplianceResult, 'approved' | 'description' | 'value'>[] {
  const main = {
    appliance: call?.appliance_type || 'Aparelho',
    brand: call?.device_brand ?? null,
    model: call?.device_model ?? null,
    defect: serviceWithoutAppliance(call?.service_category, call?.appliance_type, call?.device_brand) || null,
  }
  return [main, ...extraAppliancesOf(call).map(a => ({ appliance: a.appliance, brand: a.brand ?? null, model: a.model ?? null, defect: a.service ?? null }))]
}

export const applianceLabel = (a: { appliance: string; brand?: string | null }) => `${a.appliance}${a.brand ? ` ${a.brand}` : ''}`

export const BRL = (v: number) => `R$ ${Number(v || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
