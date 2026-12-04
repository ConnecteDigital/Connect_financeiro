// Configuração das categorias de serviço e seus campos na OS
export interface ServiceCategoryConfig {
  subOptions?: string[]
  qtyLabel: string
  priceLabel: string
  allowFlatPrice?: boolean  // permite modo "valor fechado" sem quantidade
}

export const SERVICE_CONFIG: Record<string, ServiceCategoryConfig> = {
  'Desobstrução': {
    subOptions: ['Ralo', 'Pia', 'Vaso', 'Esgoto', 'Coluna', 'Caixa de Gordura'],
    qtyLabel: 'Quantidade de metros',
    priceLabel: 'Valor do metro (R$)',
    allowFlatPrice: true,
  },
  'Hidrojateamento': {
    qtyLabel: 'Metragem (m)',
    priceLabel: 'Valor do metro (R$)',
    allowFlatPrice: true,
  },
  'Limpeza': {
    subOptions: ['Caixa de Gordura', 'Fossa'],
    qtyLabel: 'Quantidade',
    priceLabel: 'Valor unitário (R$)',
    allowFlatPrice: true,
  },
  'Sucção': {
    subOptions: ['Fossa'],
    qtyLabel: 'Quantidade de litros',
    priceLabel: 'Valor do litro (R$)',
    allowFlatPrice: true,
  },
  'Aplicação de CO2': {
    qtyLabel: 'Quantidade',
    priceLabel: 'Valor unitário (R$)',
    allowFlatPrice: true,
  },
  'Outros': {
    qtyLabel: 'Quantidade',
    priceLabel: 'Valor (R$)',
    allowFlatPrice: true,
  },
  'Reclamação': {
    qtyLabel: 'Quantidade',
    priceLabel: 'Valor (R$)',
    allowFlatPrice: true,
  },
}

export const SERVICE_CATEGORIES = Object.keys(SERVICE_CONFIG)

// Sugestões prontas pro passo de onboarding de "Conserto de Geladeira e
// Eletrodomésticos" — apenas uma lista inicial pro usuário escolher/editar,
// não precisa de configuração especial (usa o padrão genérico abaixo).
export const GELADEIRA_PRESET_CATEGORIES = [
  'Troca de Compressor',
  'Recarga de Gás',
  'Troca de Termostato',
  'Não Está Gelando',
  'Troca de Borracha de Vedação',
  'Troca de Placa Eletrônica',
  'Outros',
]

// Marcas de geladeira/eletrodoméstico mais comuns no Brasil — usado no
// campo "Marca do Aparelho" exclusivo da Rodrigues Refrigeração.
export const APPLIANCE_BRANDS = [
  'Consul', 'Brastemp', 'Electrolux', 'Samsung', 'LG', 'Panasonic',
  'Philco', 'Midea', 'Springer', 'Continental', 'Esmaltec', 'Outra',
]

export const APPLIANCE_TYPES = [
  'Geladeira', 'Freezer', 'Máquina de Lavar', 'Bebedouro', 'Ar-Condicionado',
  'Câmara Fria', 'Cooler', 'Outro',
]

// Aparelhos que aparecem pra escolher no chamado e no orçamento. Cada
// empresa pode ter a própria lista em call_form_config.appliance_types
// (ex.: Eletromark só trabalha com geladeira, freezer e máquina de lavar).
export function applianceTypesFor(tenant: { call_form_config?: any } | null | undefined): string[] {
  const list = tenant?.call_form_config?.appliance_types
  return Array.isArray(list) && list.length > 0 ? list.map(String) : APPLIANCE_TYPES
}

const GENERIC_CATEGORY_CONFIG: ServiceCategoryConfig = {
  qtyLabel: 'Quantidade',
  priceLabel: 'Valor (R$)',
  allowFlatPrice: true,
}

// Nomes antigos de categoria que tenants/chamados podem ainda ter salvos
// (ex: "Desentupimento" era o nome de "Desobstrução" antes do rename).
// Mantém o comportamento correto (sub-opções, valor fechado) pra dados
// e tenants que não foram atualizados pro nome novo.
const CATEGORY_ALIASES: Record<string, string> = {
  'Desentupimento': 'Desobstrução',
}

export function resolveCategoryName(cat: string): string {
  return CATEGORY_ALIASES[cat] ?? cat
}

// Para o tenant Millenium: Sucção e Hidrojateamento não usam sub-opção fixa
// (o técnico digita livremente no campo de observações da linha).
//
// Categorias que a empresa cadastrou por conta própria (ex: tipos de
// serviço de conserto de geladeira, ou qualquer nome digitado em
// Configurações) não têm entrada no SERVICE_CONFIG — nesse caso cai no
// padrão genérico, que já permite quantidade/valor e valor fechado.
export function getServiceConfig(cat: string, milleniumCustomOS: boolean): ServiceCategoryConfig {
  const resolvedCat = resolveCategoryName(cat)
  const base = SERVICE_CONFIG[resolvedCat] ?? GENERIC_CATEGORY_CONFIG
  if (milleniumCustomOS && (resolvedCat === 'Sucção' || resolvedCat === 'Hidrojateamento') && base.subOptions) {
    return { ...base, subOptions: undefined }
  }
  return base
}

// Rodrigues: texto do chamado = "Geladeira Brastemp — Recarga de Gás"
export function rodriguesServiceLabel(appliance: string, brand: string, service: string): string {
  const head = [appliance, brand].map(s => s.trim()).filter(Boolean).join(' ')
  return [head, service.trim()].filter(Boolean).join(' — ')
}

// Tira "Geladeira Brastemp — " do começo do service_category, pra não
// mostrar o aparelho duas vezes onde ele já aparece separado.
export function serviceWithoutAppliance(serviceCategory: string | null | undefined, appliance?: string | null, brand?: string | null): string {
  const sc = (serviceCategory ?? '').trim()
  const head = [appliance, brand].map(s => (s ?? '').trim()).filter(Boolean).join(' ')
  if (!head || !sc.startsWith(head)) return sc
  return sc.slice(head.length).replace(/^\s*—\s*/, '').trim()
}

const normName = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase()

// Aparelhos (ou grupos de aparelhos) que a empresa usa pra separar os tipos
// de serviço em Configurações. null = empresa que não trabalha por aparelho.
//  • Com call_form_config.appliance_service_groups (Eletromark): os grupos
//  • Rodrigues (rodrigues_custom): a lista de aparelhos
export function serviceApplianceOptions(tenant: { call_form_config?: any } | null | undefined): string[] | null {
  const cfg = tenant?.call_form_config
  const groups = cfg?.appliance_service_groups
  if (groups && typeof groups === 'object') return [...new Set(Object.values(groups).map(String))]
  if (cfg?.rodrigues_custom === true) return applianceTypesFor(tenant)
  return null
}

// Acha a opção de aparelho que corresponde à categoria salva (sem ligar pra
// maiúscula/acento: "MÁQUINA DE LAVAR" = "Máquina de Lavar").
export function matchApplianceOption(category: string | null | undefined, options: string[]): string | null {
  if (!category) return null
  const c = normName(category)
  return options.find(o => normName(o) === c) ?? null
}

// Serviços que aparecem pra cada aparelho. Cada tipo de serviço tem o
// aparelho (ou grupo) em service_types.category; serviço sem aparelho
// aparece pra todos.
//  • Com call_form_config.appliance_service_groups = { "Geladeira": "Geladeira/Freezer", ... }
//    o aparelho escolhido vira o grupo.
//  • Sem grupos, a categoria é o próprio aparelho. Categoria que não é nome
//    de aparelho não filtra (aparece sempre).
export function servicesForAppliance(
  names: string[], cats: Record<string, string | null>, appliance: string | null | undefined,
  tenant: { call_form_config?: any } | null | undefined,
): string[] {
  if (!appliance) return names
  const groups = tenant?.call_form_config?.appliance_service_groups
  if (groups) {
    const group = groups[appliance]
    if (!group) return names
    return names.filter(n => !cats[n] || cats[n] === group)
  }
  const options = serviceApplianceOptions(tenant)
  if (!options) return names
  const a = normName(appliance)
  return names.filter(n => {
    const opt = matchApplianceOption(cats[n], options)
    return !opt || normName(opt) === a
  })
}
