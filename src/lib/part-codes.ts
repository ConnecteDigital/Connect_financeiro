// Peças que o técnico precisa informar o código ao instalar (Rodrigues):
// motor, compressor, placa, resistência, peça eletrônica. Liga com
// call_form_config.part_codes; as palavras podem ser trocadas em
// call_form_config.part_code_keywords.
const DEFAULT_KEYWORDS = ['motor', 'compressor', 'placa', 'resist', 'eletronic', 'modulo', 'inverter']
const norm = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()

type TenantLike = { call_form_config?: any } | null | undefined

export const partCodesOn = (tenant: TenantLike) => tenant?.call_form_config?.part_codes === true

export function needsPartCode(itemName: string, tenant: TenantLike): boolean {
  if (!partCodesOn(tenant)) return false
  const list = tenant?.call_form_config?.part_code_keywords
  const keywords: string[] = Array.isArray(list) && list.length ? list.map(String) : DEFAULT_KEYWORDS
  const n = norm(itemName)
  return keywords.some(k => n.includes(norm(k)))
}

// "ABC123, XYZ9" → ["ABC123", "XYZ9"] (quando foi mais de uma peça)
export const splitCodes = (s: string | null | undefined) => String(s ?? '').split(/[,;\n]+/).map(c => c.trim()).filter(Boolean)
