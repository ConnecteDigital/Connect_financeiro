'use client'

import { useRef, useState } from 'react'
import { usePhotoEditor } from '@/components/PhotoEditor'
import { Edit, Camera, Paperclip, Loader2, X } from 'lucide-react'
import { createClient } from '@/lib/supabase/client'
import { toastSuccess } from '@/components/Toast'

const PAY_OPTIONS = ['PIX', 'Dinheiro', 'Cartão'] as const
const safeName = (n: string) => n.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-zA-Z0-9._-]/g, '_')

// Técnico: editar um atendimento já encerrado que não virou OS (retorno
// resolvido, orçamento, não aprovou, pagou só a taxa...). Troca a
// descrição, acrescenta fotos e, na taxa de visita, a forma de pagamento.
// O que tem OS continua no "Corrigir".
export default function EditAttendance({ callId, notes, label, feePayment, askFeePayment, onSaved }: {
  callId: string
  notes: string | null
  label: string                 // "Descrição do que foi feito" / "Observação"
  feePayment?: string | null    // pagou só a taxa: forma de pagamento atual
  askFeePayment?: boolean
  onSaved: () => void
}) {
  const [open, setOpen] = useState(false)
  const [text, setText] = useState('')
  const [pay, setPay] = useState('')
  const [photos, setPhotos] = useState<{ id: string; file: File; preview: string }[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const cameraRef = useRef<HTMLInputElement>(null)
  const galleryRef = useRef<HTMLInputElement>(null)
  // Zoom, enquadrar e cortar a foto antes de usar
  const photoEd = usePhotoEditor()

  function start() {
    setText(notes ?? ''); setPay(feePayment ?? ''); setPhotos([]); setError('')
    setOpen(true)
  }

  function addPhotos(list: FileList | File[] | null) {
    const files = Array.from(list ?? [])
    if (!files.length) return
    setPhotos(prev => [...prev, ...files.map(file => ({ id: `${Date.now()}${Math.random()}`, file, preview: URL.createObjectURL(file) }))])
  }

  async function save() {
    setBusy(true); setError('')
    const sb = createClient()
    try {
      if (text.trim() !== (notes ?? '').trim()) {
        const { error: e } = await sb.rpc('tecnico_update_visit_notes', { p_call_id: callId, p_notes: text.trim() })
        if (e) throw e
      }
      if (askFeePayment && pay && pay !== (feePayment ?? '')) {
        const { error: e } = await sb.rpc('set_visit_fee_payment', { p_call_id: callId, p_method: pay })
        if (e) throw e
      }
      if (photos.length) {
        const storage = sb.storage.from('chamados-anexos')
        const results = await Promise.all(photos.map(({ file }, i) =>
          storage.upload(`${callId}/${Date.now() + i}_${safeName(file.name)}`, file, { contentType: file.type || undefined })))
        if (results.some(r => r.error)) throw new Error('Não foi possível enviar uma das fotos. Confira a internet e tente de novo.')
        photos.forEach(p => URL.revokeObjectURL(p.preview))
      }
      toastSuccess('Atendimento atualizado!')
      setOpen(false); setPhotos([])
      onSaved()
    } catch (e: any) {
      console.error(e)
      const m = String(e?.message ?? '')
      setError(/tecnico_update_visit_notes|schema cache/i.test(m) ? 'Falta atualizar o sistema (migration_v56). Avise o suporte.' : m || 'Não foi possível salvar.')
    } finally { setBusy(false) }
  }

  if (!open) {
    return (
      <button type="button" onClick={start}
        className="w-full flex items-center justify-center gap-1.5 py-2.5 rounded-xl text-sm font-semibold border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 transition">
        <Edit className="w-4 h-4" /> Editar atendimento
      </button>
    )
  }

  return (
    <div className="bg-white rounded-xl border border-slate-100 shadow-sm p-5 space-y-3">
      <p className="font-semibold text-slate-800 text-sm flex items-center gap-2"><Edit className="w-4 h-4" /> Editar atendimento</p>
      <div>
        <label className="block text-xs font-medium text-slate-600 mb-1">{label}</label>
        <textarea rows={3} value={text} onChange={e => setText(e.target.value)}
          className="w-full px-3 py-2.5 border border-slate-200 rounded-lg text-sm bg-white resize-none focus:outline-none focus:ring-2 focus:ring-orange-400" />
      </div>
      {askFeePayment && (
        <div>
          <label className="block text-xs font-medium text-slate-600 mb-1">Como o cliente pagou a taxa</label>
          <div className="grid grid-cols-3 gap-2">
            {PAY_OPTIONS.map(p => (
              <button key={p} type="button" onClick={() => setPay(p)}
                className={`py-2 rounded-xl text-sm font-semibold border ${pay === p ? 'bg-orange-500 border-orange-500 text-white' : 'bg-white border-slate-200 text-slate-600'}`}>{p}</button>
            ))}
          </div>
        </div>
      )}
      <div>
        <label className="block text-xs font-medium text-slate-600 mb-1">Acrescentar fotos</label>
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={() => cameraRef.current?.click()} className="flex items-center gap-1.5 px-3 py-2 rounded-xl text-sm font-medium bg-orange-50 border border-orange-200 text-orange-600"><Camera className="w-4 h-4" /> Tirar foto</button>
          <button type="button" onClick={() => galleryRef.current?.click()} className="flex items-center gap-1.5 px-3 py-2 rounded-xl text-sm font-medium bg-slate-50 border border-slate-200 text-slate-600"><Paperclip className="w-4 h-4" /> Galeria</button>
        </div>
        <input ref={cameraRef} type="file" accept="image/*" capture="environment" className="hidden" onChange={photoEd.onChange(addPhotos)} />
        <input ref={galleryRef} type="file" accept="image/*,video/*" multiple className="hidden" onChange={photoEd.onChange(addPhotos)} />
        {photoEd.element}
        {photos.length > 0 && (
          <div className="grid grid-cols-4 gap-2 mt-2">
            {photos.map(p => (
              <div key={p.id} className="relative rounded-lg overflow-hidden border border-slate-200 bg-slate-50">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={p.preview} alt="" className="w-full h-16 object-cover" />
                <button type="button" onClick={() => setPhotos(prev => prev.filter(x => x.id !== p.id))} className="absolute top-1 right-1 bg-black/60 text-white rounded-full p-0.5"><X className="w-3 h-3" /></button>
              </div>
            ))}
          </div>
        )}
      </div>
      {error && <p className="text-sm text-red-600">{error}</p>}
      <div className="grid grid-cols-2 gap-2">
        <button type="button" onClick={() => setOpen(false)} disabled={busy} className="py-2.5 rounded-xl text-sm font-semibold bg-slate-100 text-slate-600">Cancelar</button>
        <button type="button" onClick={save} disabled={busy} className="py-2.5 rounded-xl text-sm font-bold text-white flex items-center justify-center gap-2 disabled:opacity-60" style={{ background: 'var(--primary)' }}>
          {busy && <Loader2 className="w-4 h-4 animate-spin" />} Salvar
        </button>
      </div>
    </div>
  )
}
