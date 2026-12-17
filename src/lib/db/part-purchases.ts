import { createClient } from '@/lib/supabase/client'
import { getMyTenantId } from './tenant'

// Compras de peças (migration_v60): cada compra com a loja, a nota, o código
// da peça e a garantia do fornecedor — pra achar a nota rápido quando a peça
// dá defeito na garantia.

export interface PurchaseFile { path: string; name: string; pdf: boolean }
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
  created_at: string
}
export type PurchaseInput = Omit<PartPurchase, 'id' | 'created_at' | 'files'>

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
  return (data ?? []).map((p: any) => ({ ...p, quantity: Number(p.quantity), unit_cost: Number(p.unit_cost), files: Array.isArray(p.files) ? p.files : [] }))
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

// Sobe a foto/PDF da nota e grava a lista de arquivos da compra
export async function savePurchaseFiles(id: string, keep: PurchaseFile[], removed: PurchaseFile[], files: File[]) {
  const sb = createClient()
  const storage = sb.storage.from(BUCKET)
  if (removed.length) await storage.remove(removed.map(f => f.path)).catch(() => null)
  const added: PurchaseFile[] = []
  for (const [i, f] of files.entries()) {
    const path = `compras-${id}/${Date.now() + i}_${safeName(f.name)}`
    const { error } = await storage.upload(path, f, { contentType: f.type || undefined })
    if (error) throw error
    added.push({ path, name: f.name, pdf: /pdf/i.test(f.type) || /\.pdf$/i.test(f.name) })
  }
  const { error } = await sb.from('part_purchases').update({ files: [...keep, ...added] }).eq('id', id)
  if (error) throw error
}

export async function deletePurchase(p: PartPurchase) {
  const sb = createClient()
  if (p.files.length) await sb.storage.from(BUCKET).remove(p.files.map(f => f.path)).catch(() => null)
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
