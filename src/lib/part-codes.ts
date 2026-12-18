// Peças que o técnico precisa informar o código ao instalar (Rodrigues):
// motor, compressor, placa, resistência, peça eletrônica. Liga com
// call_form_config.part_codes; as palavras podem ser trocadas em
// call_form_config.part_code_keywords.
const DEFAULT_KEYWORDS = ['motor', 'compressor', 'placa', 'resist', 'eletronic', 'modulo', 'inverter']
const norm = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()

type TenantLike = { call_form_config?: any } | null | undefined

export const partCodesOn = (tenant: TenantLike) => tenant?.call_form_config?.part_codes === true

// requiresCode: o que o gestor marcou no estoque ("Peça eletrônica — pede
// código"). Sem marcação, vale o nome da peça (motor, placa, compressor...).
export function needsPartCode(itemName: string, tenant: TenantLike, requiresCode?: boolean | null): boolean {
  if (!partCodesOn(tenant)) return false
  if (requiresCode === true || requiresCode === false) return requiresCode
  const list = tenant?.call_form_config?.part_code_keywords
  const keywords: string[] = Array.isArray(list) && list.length ? list.map(String) : DEFAULT_KEYWORDS
  const n = norm(itemName)
  return keywords.some(k => n.includes(norm(k)))
}

// "ABC123, XYZ9" ou "ABC123 / XYZ9" (como vem na nota) → ["ABC123", "XYZ9"]
// — um código por peça quando foi mais de uma
export const splitCodes = (s: string | null | undefined) => String(s ?? '').split(/[,;\n/]+/).map(c => c.trim()).filter(Boolean)
