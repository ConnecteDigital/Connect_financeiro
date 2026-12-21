'use client'

import { useRef } from 'react'
import { Plus, Trash2, Camera, Paperclip, X } from 'lucide-react'
import RodriguesApplianceSection from '@/components/RodriguesApplianceSection'
import { APPLIANCE_BRANDS } from '@/lib/service-config'
import { createClient } from '@/lib/supabase/client'
import type { ExtraApplianceData } from '@/lib/appliances'
import { usePhotoEditor } from '@/components/PhotoEditor'

export interface ExtraAppliance {
  key: string
  appliance: string
  brand: string
  brandOther: string
  model: string
  service: string
  photos: { id: string; file: File; preview: string }[]
}

let seq = 0
export const newExtraAppliance = (): ExtraAppliance => ({ key: `ap${++seq}`, appliance: '', brand: '', brandOther: '', model: '', service: '', photos: [] })

// Pro banco (calls.extra_appliances, migration_v64) e de volta
export function toExtraData(list: ExtraAppliance[]): ExtraApplianceData[] {
  return list.filter(a => a.appliance).map(a => {
    const brand = (a.brand === 'Outra' ? a.brandOther : a.brand).trim()
    return { appliance: a.appliance, brand: brand || null, model: a.model.trim() || null, service: a.service.trim() || null }
  })
}
export function fromExtraData(data: ExtraApplianceData[]): ExtraAppliance[] {
  return data.map(d => {
    const known = !d.brand || APPLIANCE_BRANDS.includes(d.brand)
    return { ...newExtraAppliance(), appliance: d.appliance, brand: known ? (d.brand ?? '') : 'Outra', brandOther: known ? '' : (d.brand ?? ''), model: d.model ?? '', service: d.service ?? '' }
  })
}
// Fotos dos outros aparelhos: vão pros anexos do mesmo chamado
export async function uploadExtraPhotos(callId: string, list: ExtraAppliance[]) {
  const storage = createClient().storage.from('chamados-anexos')
  const all = list.flatMap(a => a.photos.map(p => ({ a, p })))
  await Promise.all(all.map(({ a, p }, i) => {
    const tag = a.appliance.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-zA-Z0-9]+/g, '-').toLowerCase()
    const safe = p.file.name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-zA-Z0-9._-]/g, '_')
    return storage.upload(`${callId}/${Date.now() + i}_${tag}_${safe}`, p.file).catch(console.error)
  }))
}

// Outro(s) aparelho(s) no mesmo local (Rodrigues): cada um vira um chamado
// próprio, ligado ao principal (mesmo cliente, endereço, horário e técnico),
// pra poder aprovar um e o outro não. Na nota final saem juntos.
export default function ExtraAppliancesEditor({ value, onChange, servicesFor, inputCls, separate = false }: {
  value: ExtraAppliance[]
  onChange: (v: ExtraAppliance[]) => void
  servicesFor: (appliance: string) => string[]
  inputCls: string
  separate?: boolean   // retorno: o outro aparelho vira um chamado à parte
}) {
  const set = (key: string, patch: Partial<ExtraAppliance>) => onChange(value.map(a => a.key === key ? { ...a, ...patch } : a))
  const remove = (a: ExtraAppliance) => {
    a.photos.forEach(p => URL.revokeObjectURL(p.preview))
    onChange(value.filter(x => x.key !== a.key))
  }

  return (
    <div className="space-y-3">
      {value.map((a, i) => (
        <div key={a.key} className="rounded-2xl border-2 border-dashed border-orange-200 p-3 sm:p-4 space-y-3">
          <div className="flex items-center justify-between">
            <p className="text-sm font-bold text-slate-800">Aparelho {i + 2} <span className="text-xs font-normal text-slate-500">· mesmo local e horário</span></p>
            <button type="button" onClick={() => remove(a)} aria-label="Tirar este aparelho"
              className="flex items-center gap-1 text-xs font-semibold text-red-500 px-2 py-1 rounded-lg hover:bg-red-50">
              <Trash2 className="w-3.5 h-3.5" /> Tirar
            </button>
          </div>
          <RodriguesApplianceSection
            appliance={a.appliance}
            onApplianceChange={ap => set(a.key, { appliance: ap, service: ap && servicesFor(ap).includes(a.service) ? a.service : '' })}
            brand={a.brand} setBrand={v => set(a.key, { brand: v })}
            brandOther={a.brandOther} setBrandOther={v => set(a.key, { brandOther: v })}
            model={a.model} setModel={v => set(a.key, { model: v })}
            serviceNames={servicesFor(a.appliance)}
            service={a.service}
            onServiceChange={v => set(a.key, { service: v })}
            onLineChange={() => {}}
            showValues={false}
            inputCls={inputCls} />
          <PhotoPicker photos={a.photos} onChange={photos => set(a.key, { photos })} />
        </div>
      ))}
      <button type="button" onClick={() => onChange([...value, newExtraAppliance()])}
        className="w-full flex items-center justify-center gap-2 py-3 rounded-xl border-2 border-dashed border-orange-300 text-sm font-semibold text-orange-600 bg-orange-50/50 hover:bg-orange-50 transition">
        <Plus className="w-4 h-4" /> Adicionar outro aparelho
      </button>
      {value.length > 0 && (
        <p className="text-xs text-slate-500 px-1">
          {separate
            ? 'Cada aparelho fica com o seu atendimento (pode aprovar um e o outro não). Na nota final saem juntos; o que não for aprovado entra como orçamento.'
            : 'Todos os aparelhos ficam no mesmo atendimento e na mesma OS. No fechamento o técnico marca em cada um se aprovou (o que foi feito e o valor) ou não (o orçamento).'}
        </p>
      )}
    </div>
  )
}

function PhotoPicker({ photos, onChange }: { photos: ExtraAppliance['photos']; onChange: (p: ExtraAppliance['photos']) => void }) {
  const cameraRef = useRef<HTMLInputElement>(null)
  const galleryRef = useRef<HTMLInputElement>(null)
  // Zoom, enquadrar e cortar a foto antes de usar
  const photoEd = usePhotoEditor()
  const add = (list: FileList | File[] | null) => {
    if (!list?.length) return
    onChange([...photos, ...Array.from(list).map(file => ({ id: `${Date.now()}${Math.random()}`, file, preview: URL.createObjectURL(file) }))])
  }
  return (
    <div>
      <label className="block text-xs font-medium text-slate-600 mb-1.5">Foto do aparelho <span className="text-slate-400 font-normal">(opcional)</span></label>
      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={() => cameraRef.current?.click()}
          className="flex items-center gap-1.5 px-3 py-2 rounded-xl text-sm font-medium bg-orange-50 border border-orange-200 text-orange-600"><Camera className="w-4 h-4" /> Tirar foto</button>
        <button type="button" onClick={() => galleryRef.current?.click()}
          className="flex items-center gap-1.5 px-3 py-2 rounded-xl text-sm font-medium bg-slate-50 border border-slate-200 text-slate-600"><Paperclip className="w-4 h-4" /> Galeria</button>
      </div>
      <input ref={cameraRef} type="file" accept="image/*" capture="environment" className="hidden" onChange={photoEd.onChange(add)} />
      <input ref={galleryRef} type="file" accept="image/*,video/*" multiple className="hidden" onChange={photoEd.onChange(add)} />
      {photoEd.element}
      {photos.length > 0 && (
        <div className="grid grid-cols-4 gap-2 mt-2">
          {photos.map(p => (
            <div key={p.id} className="relative rounded-lg overflow-hidden border border-slate-200 bg-slate-50">
              {p.file.type.startsWith('video/')
                ? <video src={p.preview} className="w-full h-16 object-cover" muted />
                // eslint-disable-next-line @next/next/no-img-element
                : <img src={p.preview} alt="" className="w-full h-16 object-cover" />}
              <button type="button" aria-label="Tirar foto" onClick={() => { URL.revokeObjectURL(p.preview); onChange(photos.filter(x => x.id !== p.id)) }}
                className="absolute top-1 right-1 bg-black/60 text-white rounded-full p-1"><X className="w-3 h-3" /></button>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
