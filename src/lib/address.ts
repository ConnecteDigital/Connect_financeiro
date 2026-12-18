export interface AddressParts {
  address?: string | null
  number?: string | null
  complement?: string | null
  neighborhood?: string | null
  city?: string | null
  state?: string | null   // UF (MG)
  cep?: string | null
}

// "Belo Horizonte" + "MG" → "Belo Horizonte - MG" (sem repetir quando a cidade já tem a UF)
function cityUf(p: AddressParts) {
  const c = (p.city ?? '').trim()
  const uf = (p.state ?? '').trim().toUpperCase()
  if (!uf || new RegExp(`[-/,]\\s*${uf}$`, 'i').test(c)) return c
  return c ? `${c} - ${uf}` : uf
}
const cepOf = (p: AddressParts) => { const d = (p.cep ?? '').replace(/\D/g, ''); return d.length === 8 ? `${d.slice(0, 5)}-${d.slice(5)}` : '' }

function street(p: AddressParts) {
  const s = (p.address ?? '').trim()
  const n = (p.number ?? '').trim()
  if (!n) return s
  return s ? `${s}, ${n}` : n
}

// "Rua X, 25 - Bloco 2, Bairro, Cidade"
export function formatAddress(p: AddressParts): string {
  const head = [street(p), (p.complement ?? '').trim()].filter(Boolean).join(' - ')
  return [head, p.neighborhood, p.city].map(v => (v ?? '').trim()).filter(Boolean).join(', ')
}

// Pro Waze: rua + número + bairro + cidade - UF (complemento/referência
// atrapalham a busca; a UF evita cair numa rua de mesmo nome em outro lugar)
export function navigationAddress(p: AddressParts): string {
  return [street(p), p.neighborhood, cityUf(p)].map(v => (v ?? '').trim()).filter(Boolean).join(', ')
}

// Pro Google Maps: o endereço completo com CEP (acha o número certo)
export function geoAddress(p: AddressParts): string {
  return [street(p), p.neighborhood, cityUf(p), cepOf(p), 'Brasil'].map(v => (v ?? '').trim()).filter(Boolean).join(', ')
}
