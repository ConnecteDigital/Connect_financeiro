import { splitCodes } from '@/lib/part-codes'
import type { PartPurchase, InstalledPart, ManualUse } from '@/lib/db/part-purchases'

// Liga cada peça instalada (código digitado pelo técnico) à compra/nota de
// onde ela saiu:
//  • nº de série (um código por unidade, ex.: "A / B / C" numa compra de 3):
//    liga exatamente na compra que tem aquele número
//  • código do modelo (igual em todas as unidades): na ordem em que as peças
//    saem do estoque — as primeiras instaladas ficam com a nota mais antiga,
//    respeitando a quantidade de cada nota e nunca numa nota comprada depois
//    da instalação
export const codeKey = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/\s+/g, '')

export interface UnitUse { code: string; install: InstalledPart }
export interface PurchaseUnits {
  total: number
  used: UnitUse[]
  available: string[]   // código de cada unidade que ainda não foi instalada
}
export interface Allocation {
  byPurchase: Map<string, PurchaseUnits>
  notasOfInstall: Map<string, PartPurchase[]>   // instalação → nota(s) de onde saiu
}

// Peça usada por fora vista como uma "instalação" (sem OS)
export function manualInstall(p: PartPurchase, m: ManualUse): InstalledPart {
  return {
    id: `manual-${m.id}`, part_code: m.code ?? p.part_code ?? '', item_name: p.item_name, quantity: Math.max(1, Number(m.quantity) || 1),
    osNumber: null, date: m.date, callId: null, client: m.client, tecnico: null,
    manual: { purchaseId: p.id, useId: m.id, reason: m.reason, notes: m.notes },
  }
}

export function allocate(purchases: PartPurchase[], installs: InstalledPart[]): Allocation {
  type Slot = { p: PartPurchase; code: string; used?: UnitUse }
  const slots: Slot[] = []
  const byPurchase = new Map<string, PurchaseUnits>()
  for (const p of purchases) {
    const codes = splitCodes(p.part_code)
    const qty = Math.max(1, Math.round(Number(p.quantity) || 1))
    const unitCodes = codes.length > 1 ? codes : codes.length === 1 ? Array(qty).fill(codes[0]) : []
    unitCodes.forEach(code => slots.push({ p, code }))
    byPurchase.set(p.id, { total: Math.max(qty, codes.length), used: [], available: [] })
  }
  const index = new Map<string, Slot[]>()
  for (const s of slots) {
    const k = codeKey(s.code)
    if (!index.has(k)) index.set(k, [])
    index.get(k)!.push(s)
  }
  for (const list of index.values()) {
    list.sort((a, b) => a.p.purchase_date.localeCompare(b.p.purchase_date) || String(a.p.created_at).localeCompare(String(b.p.created_at)))
  }

  const units: { install: InstalledPart; code: string }[] = []
  for (const i of installs) {
    const codes = splitCodes(i.part_code)
    const qty = Math.max(1, Math.round(Number(i.quantity) || 1))
    const list = codes.length > 1 ? codes : codes.length === 1 ? Array(qty).fill(codes[0]) : []
    list.forEach(code => units.push({ install: i, code }))
  }
  units.sort((a, b) => String(a.install.date ?? '9999').localeCompare(String(b.install.date ?? '9999')))

  const notasOfInstall = new Map<string, PartPurchase[]>()

  // Usadas por fora (troca em garantia, outro cliente): saem da própria compra
  // primeiro — pelo nº de série, se foi escolhido, senão a próxima livre
  const coded = new Set(purchases.filter(p => splitCodes(p.part_code).length > 0).map(p => p.id))
  for (const p of purchases) {
    if (!coded.has(p.id)) continue
    const mine = slots.filter(s => s.p.id === p.id)
    for (const m of p.manual_uses ?? []) {
      const install = manualInstall(p, m)
      for (let n = 0; n < Math.max(1, Math.round(Number(m.quantity) || 1)); n++) {
        const slot = (m.code && n === 0 ? mine.find(s => !s.used && codeKey(s.code) === codeKey(m.code!)) : null) ?? mine.find(s => !s.used)
        if (!slot) break
        slot.used = { code: slot.code, install }
      }
      notasOfInstall.set(install.id, [p])
    }
  }

  for (const u of units) {
    const list = index.get(codeKey(u.code)) ?? []
    const slot = list.find(s => !s.used && (!u.install.date || s.p.purchase_date <= u.install.date))
    if (!slot) continue
    slot.used = { code: u.code, install: u.install }
    const arr = notasOfInstall.get(u.install.id) ?? []
    if (!arr.some(p => p.id === slot.p.id)) arr.push(slot.p)
    notasOfInstall.set(u.install.id, arr)
  }

  for (const s of slots) {
    const pu = byPurchase.get(s.p.id)!
    if (s.used) pu.used.push(s.used)
    else pu.available.push(s.code)
  }
  // Compra sem código: as unidades contam como disponíveis (sem como ligar à
  // instalação), menos as usadas por fora
  for (const p of purchases) {
    const pu = byPurchase.get(p.id)!
    if (splitCodes(p.part_code).length) continue
    let left = pu.total
    for (const m of p.manual_uses ?? []) {
      const q = Math.min(left, Math.max(1, Math.round(Number(m.quantity) || 1)))
      const install = manualInstall(p, m)
      for (let n = 0; n < q; n++) pu.used.push({ code: '', install })
      left -= q
      notasOfInstall.set(install.id, [p])
    }
    pu.available = Array(Math.max(0, left)).fill('')
  }
  return { byPurchase, notasOfInstall }
}
