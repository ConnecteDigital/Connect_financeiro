import { createClient } from '@/lib/supabase/client'
import { getMyTenantId } from './tenant'

// Compras de peças (migration_v60): cada compra com a loja, a nota, o código
// da peça e a garantia do fornecedor — pra achar a nota rápido quando a peça
// dá defeito na garantia.

export interface PurchaseFile { path: string; name: string; pdf: boolean }
// Peça usada fora de uma OS (troca em garantia, outro cliente…) — migration_v65
export interface ManualUse {
  id: string
  code: string | null        // nº de série (quando a compra tem um por unidade)
  quantity: number
  client: string
  date: string
  reason: string             // ex.: "Troca em garantia (sem cobrança)"
  notes: string | null
  stock_taken: number        // quanto saiu do estoque junto (volta se desfizer)
}
export interface PartPurchase {
  id: string
  stock_item_id: string | null
  item_name: string
  part_code: string | null
  quantity: number
  unit_cost: number
  purchase_date: string
  supplier: string | null
  invoice_number: string | null
  guarantee_days: number
  notes: string | null
  files: PurchaseFile[]
  manual_uses: ManualUse[]
  created_at: string
}
export type PurchaseInput = Omit<PartPurchase, 'id' | 'created_at' | 'files' | 'manual_uses'>

const BUCKET = 'chamados-anexos'
const safeName = (n: string) => n.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-zA-Z0-9._-]/g, '_')

export function purchaseErrorMessage(e: any, fallback: string) {
  const m = String(e?.message ?? '')
  if (/part_purchases|schema cache|does not exist/i.test(m)) return 'Falta atualizar o sistema (migration_v60). Avise o suporte.'
  return m ? `${fallback} (${m})` : fallback
}

export async function getPurchases(): Promise<PartPurchase[]> {
  const { data, error } = await createClient().from('part_purchases').select('*')
    .order('purchase_date', { ascending: false }).order('created_at', { ascending: false }).limit(3000)
  if (error) throw error
  return (data ?? []).map((p: any) => ({ ...p, quantity: Number(p.quantity), unit_cost: Number(p.unit_cost), files: Array.isArray(p.files) ? p.files : [], manual_uses: Array.isArray(p.manual_uses) ? p.manual_uses : [] }))
}

export async function savePurchase(values: PurchaseInput, id?: string): Promise<string> {
  const sb = createClient()
  const row = {
    ...values,
    item_name: values.item_name.trim(),
    part_code: values.part_code?.trim() || null,
    supplier: values.supplier?.trim() || null,
    invoice_number: values.invoice_number?.trim() || null,
    notes: values.notes?.trim() || null,
  }
  if (id) {
    const { error } = await sb.from('part_purchases').update(row).eq('id', id)
    if (error) throw error
    return id
  }
  const tenant_id = await getMyTenantId()
  const { data, error } = await sb.from('part_purchases').insert({ ...row, tenant_id }).select('id').single()
  if (error) throw error
  return data.id
}

// Sobe a foto/PDF da nota e grava a lista de arquivos da compra. `shared`:
// arquivos usados também por outras peças da mesma nota (não apaga do armazenamento)
export async function savePurchaseFiles(id: string, keep: PurchaseFile[], removed: PurchaseFile[], files: File[], shared: Set<string> = new Set()): Promise<PurchaseFile[]> {
  const sb = createClient()
  const storage = sb.storage.from(BUCKET)
  const toRemove = removed.filter(f => !shared.has(f.path))
  if (toRemove.length) await storage.remove(toRemove.map(f => f.path)).catch(() => null)
  const added: PurchaseFile[] = []
  for (const [i, f] of files.entries()) {
    const path = `compras-${id}/${Date.now() + i}_${safeName(f.name)}`
    const { error } = await storage.upload(path, f, { contentType: f.type || undefined })
    if (error) throw error
    added.push({ path, name: f.name, pdf: /pdf/i.test(f.type) || /\.pdf$/i.test(f.name) })
  }
  const all = [...keep, ...added]
  const { error } = await sb.from('part_purchases').update({ files: all }).eq('id', id)
  if (error) throw error
  return all
}

// As outras peças da mesma nota usam os mesmos arquivos
export async function setPurchaseFiles(ids: string[], files: PurchaseFile[]) {
  if (!ids.length) return
  const { error } = await createClient().from('part_purchases').update({ files }).in('id', ids)
  if (error) throw error
}

export async function deletePurchase(p: PartPurchase, shared: Set<string> = new Set()) {
  const sb = createClient()
  const own = p.files.filter(f => !shared.has(f.path))
  if (own.length) await sb.storage.from(BUCKET).remove(own.map(f => f.path)).catch(() => null)
  const { error } = await sb.from('part_purchases').delete().eq('id', p.id)
  if (error) throw error
}

export const purchaseFileUrl = (path: string) => createClient().storage.from(BUCKET).getPublicUrl(path).data.publicUrl

// Garantia do fornecedor: até quando vale e se ainda está valendo
export function warrantyOf(p: Pick<PartPurchase, 'purchase_date' | 'guarantee_days'>, today = new Date()) {
  const d = new Date(`${p.purchase_date}T12:00:00`)
  d.setDate(d.getDate() + (Number(p.guarantee_days) || 0))
  const until = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  const t = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`
  const daysLeft = Math.round((new Date(`${until}T12:00:00`).getTime() - new Date(`${t}T12:00:00`).getTime()) / 86400_000)
  return { until, active: daysLeft >= 0, daysLeft }
}

// Peças instaladas nos serviços com o código digitado pelo técnico (migration_v61)
export interface InstalledPart {
  id: string
  part_code: string
  item_name: string
  quantity: number
  osNumber: string | null
  date: string | null
  callId: string | null
  client: string
  tecnico: string | null
  manual?: { purchaseId: string; useId: string; reason: string; notes: string | null }   // usada por fora (sem OS)
}

// Grava a lista de peças usadas por fora de uma compra
export async function setManualUses(id: string, uses: ManualUse[]) {
  const { error } = await createClient().from('part_purchases').update({ manual_uses: uses }).eq('id', id)
  if (error) {
    if (/manual_uses/i.test(error.message ?? '')) throw new Error('Falta atualizar o sistema (migration_v65). Avise o suporte.')
    throw error
  }
}

export async function getInstalledParts(): Promise<InstalledPart[]> {
  const one = (v: any) => Array.isArray(v) ? v[0] : v
  const { data, error } = await createClient().from('service_order_parts')
    .select('id, part_code, item_name, quantity, service_order:service_orders(os_number, date, call_id, auxiliary:auxiliaries(name), call:calls(contact_name, client:clients(name)))')
    .not('part_code', 'is', null).limit(5000)
  if (error) { console.error(error); return [] }   // sem a v61 ainda: só não mostra
  return (data ?? []).map((p: any) => {
    const so = one(p.service_order)
    const call = one(so?.call)
    return {
      id: p.id, part_code: p.part_code, item_name: p.item_name, quantity: Number(p.quantity),
      osNumber: so?.os_number ?? null, date: so?.date ?? null, callId: so?.call_id ?? null,
      client: one(call?.client)?.name ?? call?.contact_name ?? 'Cliente', tecnico: one(so?.auxiliary)?.name ?? null,
    }
  }).sort((a, b) => String(b.date ?? '').localeCompare(String(a.date ?? '')))
}
