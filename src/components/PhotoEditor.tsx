'use client'

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ChangeEvent } from 'react'
import { RotateCw, ZoomIn, ZoomOut, Check, X, Undo2, Loader2 } from 'lucide-react'
import Portal from '@/components/Portal'

// Editor de foto logo depois de tirar/escolher: zoom (pinça ou botões),
// enquadrar (arrastar a foto), cortar (puxar os cantos da moldura) e girar.
// Sem mexer em nada, "Usar foto" devolve o arquivo original.

const MAX_SIDE = 4096          // lado maior da foto editada (foto normal do celular não perde qualidade)
const HANDLE = 30              // área de toque dos cantos/lados da moldura
const MIN_RECT = 48

type Rect = { x: number; y: number; w: number; h: number }
type Drag =
  | { kind: 'pan'; x0: number; y0: number; pan0: { x: number; y: number } }
  | { kind: 'resize'; edges: { l: boolean; r: boolean; t: boolean; b: boolean }; x0: number; y0: number; rect0: Rect }
  | { kind: 'pinch'; d0: number; zoom0: number; mid0: { x: number; y: number }; pan0: { x: number; y: number } }

function PhotoEditor({ file, index, total, onDone, onSkipAll }: {
  file: File
  index: number
  total: number
  onDone: (result: File | null) => void   // null = cancelou esta foto
  onSkipAll?: () => void                  // várias fotos: usar todas sem editar
}) {
  // Refs por estado: o Portal monta o conteúdo depois, então mede/desenha quando o elemento aparece
  const [stageEl, setStageEl] = useState<HTMLDivElement | null>(null)
  const [canvasEl, setCanvasEl] = useState<HTMLCanvasElement | null>(null)
  const stageRef = useRef<HTMLDivElement | null>(null)
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  stageRef.current = stageEl
  canvasRef.current = canvasEl
  const imgRef = useRef<HTMLImageElement | null>(null)
  const [loaded, setLoaded] = useState(false)
  const [failed, setFailed] = useState(false)
  const [rotation, setRotation] = useState(0)
  const [size, setSize] = useState({ w: 1, h: 1 })            // foto (já girada), em px
  const [stage, setStage] = useState({ w: 1, h: 1 })
  const [zoom, setZoom] = useState(1)
  const [pan, setPan] = useState({ x: 0, y: 0 })
  const [rect, setRect] = useState<Rect | null>(null)
  const [saving, setSaving] = useState(false)
  const pointers = useRef(new Map<number, { x: number; y: number }>())
  const drag = useRef<Drag | null>(null)
  const touched = useRef(false)

  // Carrega a foto
  useEffect(() => {
    const url = URL.createObjectURL(file)
    const img = new Image()
    img.onload = () => { imgRef.current = img; setLoaded(true) }
    img.onerror = () => setFailed(true)
    img.src = url
    return () => URL.revokeObjectURL(url)
  }, [file])

  // Desenha a foto girada no canvas de trabalho (reduzida pro MAX_SIDE)
  useEffect(() => {
    const img = imgRef.current, cv = canvasRef.current
    if (!loaded || !img || !cv) return
    const k = Math.min(1, MAX_SIDE / Math.max(img.naturalWidth, img.naturalHeight))
    const iw = Math.round(img.naturalWidth * k), ih = Math.round(img.naturalHeight * k)
    const side = rotation % 180 !== 0
    cv.width = side ? ih : iw
    cv.height = side ? iw : ih
    const ctx = cv.getContext('2d')!
    ctx.save()
    ctx.translate(cv.width / 2, cv.height / 2)
    ctx.rotate((rotation * Math.PI) / 180)
    ctx.drawImage(img, -iw / 2, -ih / 2, iw, ih)
    ctx.restore()
    setSize({ w: cv.width, h: cv.height })
  }, [loaded, rotation, canvasEl])

  // Tamanho da área da foto
  useLayoutEffect(() => {
    const el = stageEl
    if (!el) return
    const measure = () => setStage({ w: el.clientWidth, h: el.clientHeight })
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [stageEl])

  const fit = Math.min(stage.w / size.w, stage.h / size.h) * 0.92
  const scale = fit * zoom
  const imgBox = useCallback((z = zoom, p = pan): Rect => {
    const s = fit * z
    return { x: stage.w / 2 + p.x - (size.w * s) / 2, y: stage.h / 2 + p.y - (size.h * s) / 2, w: size.w * s, h: size.h * s }
  }, [fit, zoom, pan, stage, size])

  // Moldura começa na foto inteira (e volta pra ela ao girar)
  const reset = useCallback(() => {
    setZoom(1); setPan({ x: 0, y: 0 })
    const s = Math.min(stage.w / size.w, stage.h / size.h) * 0.92
    setRect({ x: stage.w / 2 - (size.w * s) / 2, y: stage.h / 2 - (size.h * s) / 2, w: size.w * s, h: size.h * s })
  }, [stage, size])
  useEffect(() => { if (size.w > 1 && stage.w > 1) reset() }, [size, stage.w, stage.h]) // eslint-disable-line react-hooks/exhaustive-deps

  const clampRect = (r: Rect): Rect => {
    const w = Math.max(MIN_RECT, Math.min(r.w, stage.w)), h = Math.max(MIN_RECT, Math.min(r.h, stage.h))
    return { w, h, x: Math.min(Math.max(r.x, 0), stage.w - w), y: Math.min(Math.max(r.y, 0), stage.h - h) }
  }

  // Zoom mantendo um ponto da tela parado (o meio da pinça ou o centro)
  function zoomAt(newZoom: number, at: { x: number; y: number }, z0 = zoom, p0 = pan) {
    const z = Math.min(Math.max(newZoom, 1), 8)
    const c = { x: stage.w / 2, y: stage.h / 2 }
    const s0 = fit * z0, s1 = fit * z
    // ponto da foto embaixo de "at" continua embaixo de "at"
    const u = { x: (at.x - c.x - p0.x) / s0, y: (at.y - c.y - p0.y) / s0 }
    setZoom(z)
    setPan({ x: at.x - c.x - u.x * s1, y: at.y - c.y - u.y * s1 })
    touched.current = true
  }

  const local = (e: { clientX: number; clientY: number }) => {
    const b = stageRef.current!.getBoundingClientRect()
    return { x: e.clientX - b.left, y: e.clientY - b.top }
  }

  function onDown(e: React.PointerEvent) {
    if (!rect) return
    ;(e.target as Element).setPointerCapture?.(e.pointerId)
    const p = local(e)
    pointers.current.set(e.pointerId, p)
    if (pointers.current.size === 2) {
      const [a, b] = Array.from(pointers.current.values())
      drag.current = { kind: 'pinch', d0: Math.hypot(a.x - b.x, a.y - b.y) || 1, zoom0: zoom, mid0: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, pan0: pan }
      return
    }
    const near = (v: number, edge: number) => Math.abs(v - edge) <= HANDLE
    const inY = p.y > rect.y - HANDLE && p.y < rect.y + rect.h + HANDLE
    const inX = p.x > rect.x - HANDLE && p.x < rect.x + rect.w + HANDLE
    const edges = {
      l: inY && near(p.x, rect.x), r: inY && near(p.x, rect.x + rect.w),
      t: inX && near(p.y, rect.y), b: inX && near(p.y, rect.y + rect.h),
    }
    if (edges.l || edges.r || edges.t || edges.b) drag.current = { kind: 'resize', edges, x0: p.x, y0: p.y, rect0: rect }
    else drag.current = { kind: 'pan', x0: p.x, y0: p.y, pan0: pan }
  }

  function onMove(e: React.PointerEvent) {
    if (!pointers.current.has(e.pointerId)) return
    const p = local(e)
    pointers.current.set(e.pointerId, p)
    const d = drag.current
    if (!d) return
    if (d.kind === 'pinch' && pointers.current.size >= 2) {
      const [a, b] = Array.from(pointers.current.values())
      const dist = Math.hypot(a.x - b.x, a.y - b.y)
      const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
      const z = Math.min(Math.max(d.zoom0 * (dist / d.d0), 1), 8)
      const c = { x: stage.w / 2, y: stage.h / 2 }
      const s0 = fit * d.zoom0, s1 = fit * z
      const u = { x: (d.mid0.x - c.x - d.pan0.x) / s0, y: (d.mid0.y - c.y - d.pan0.y) / s0 }
      setZoom(z)
      setPan({ x: mid.x - c.x - u.x * s1, y: mid.y - c.y - u.y * s1 })
      touched.current = true
    } else if (d.kind === 'pan') {
      setPan({ x: d.pan0.x + p.x - d.x0, y: d.pan0.y + p.y - d.y0 })
      touched.current = true
    } else if (d.kind === 'resize') {
      const dx = p.x - d.x0, dy = p.y - d.y0, r0 = d.rect0
      let { x, y, w, h } = r0
      if (d.edges.l) { x = Math.min(r0.x + dx, r0.x + r0.w - MIN_RECT); w = r0.x + r0.w - x }
      if (d.edges.r) w = Math.max(MIN_RECT, r0.w + dx)
      if (d.edges.t) { y = Math.min(r0.y + dy, r0.y + r0.h - MIN_RECT); h = r0.y + r0.h - y }
      if (d.edges.b) h = Math.max(MIN_RECT, r0.h + dy)
      setRect(clampRect({ x, y, w, h }))
      touched.current = true
    }
  }

  function onUp(e: React.PointerEvent) {
    pointers.current.delete(e.pointerId)
    if (pointers.current.size === 1 && drag.current?.kind === 'pinch') {
      const [p] = Array.from(pointers.current.values())
      drag.current = { kind: 'pan', x0: p.x, y0: p.y, pan0: pan }
    } else if (pointers.current.size === 0) drag.current = null
  }

  function onWheel(e: React.WheelEvent) {
    zoomAt(zoom * (e.deltaY < 0 ? 1.12 : 1 / 1.12), local(e))
  }

  // Parte da foto dentro da moldura
  const box = imgBox()
  const crop = rect ? (() => {
    const x0 = Math.max(rect.x, box.x), y0 = Math.max(rect.y, box.y)
    const x1 = Math.min(rect.x + rect.w, box.x + box.w), y1 = Math.min(rect.y + rect.h, box.y + box.h)
    if (x1 - x0 < 4 || y1 - y0 < 4) return null
    return { sx: (x0 - box.x) / scale, sy: (y0 - box.y) / scale, sw: (x1 - x0) / scale, sh: (y1 - y0) / scale }
  })() : null
  const unchanged = rotation === 0 && (!touched.current || (crop && crop.sx < 2 && crop.sy < 2 && crop.sw > size.w - 4 && crop.sh > size.h - 4))

  async function use() {
    if (unchanged) { onDone(file); return }
    if (!crop || !canvasRef.current) { onDone(file); return }
    setSaving(true)
    try {
      const out = document.createElement('canvas')
      out.width = Math.max(1, Math.round(crop.sw)); out.height = Math.max(1, Math.round(crop.sh))
      out.getContext('2d')!.drawImage(canvasRef.current, crop.sx, crop.sy, crop.sw, crop.sh, 0, 0, out.width, out.height)
      const blob: Blob | null = await new Promise(res => out.toBlob(res, 'image/jpeg', 0.9))
      if (!blob) { onDone(file); return }
      const name = file.name.replace(/\.[^.]+$/, '') + '.jpg'
      onDone(new File([blob], name, { type: 'image/jpeg', lastModified: Date.now() }))
    } catch (err) {
      console.error(err)
      onDone(file)
    } finally { setSaving(false) }
  }

  const btn = 'flex flex-col items-center gap-1 text-[11px] font-medium text-white/90 px-2 py-1 rounded-lg active:bg-white/10'
  return (
    <Portal>
      <div className="fixed inset-0 z-[120] bg-black flex flex-col select-none" style={{ paddingTop: 'env(safe-area-inset-top, 0px)', paddingBottom: 'env(safe-area-inset-bottom, 0px)' }}>
        <div className="flex items-center justify-between px-4 py-3 text-white">
          <button type="button" onClick={() => onDone(null)} className="flex items-center gap-1 text-sm font-medium text-white/80"><X className="w-5 h-5" /> Cancelar</button>
          <p className="text-sm font-semibold">{total > 1 ? `Foto ${index + 1} de ${total}` : 'Ajustar foto'}</p>
          {total > 1 && onSkipAll
            ? <button type="button" onClick={onSkipAll} className="text-xs font-semibold text-white/80">Usar todas</button>
            : <span className="w-16" />}
        </div>

        <div ref={setStageEl} className="relative flex-1 overflow-hidden" style={{ touchAction: 'none' }}
          onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp} onWheel={onWheel}>
          {failed ? (
            <p className="absolute inset-0 flex items-center justify-center text-sm text-white/70 px-6 text-center">Não deu pra abrir essa foto aqui. Toque em "Usar foto" pra enviar como está.</p>
          ) : !loaded ? (
            <Loader2 className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-8 h-8 text-white/60 animate-spin" />
          ) : null}
          <canvas ref={setCanvasEl} className="absolute left-0 top-0 origin-top-left pointer-events-none"
            style={{ transform: `translate(${box.x}px, ${box.y}px) scale(${scale})`, visibility: loaded && !failed ? 'visible' : 'hidden' }} />
          {rect && loaded && !failed && (
            <div className="absolute pointer-events-none border-2 border-white"
              style={{ left: rect.x, top: rect.y, width: rect.w, height: rect.h, boxShadow: '0 0 0 9999px rgba(0,0,0,0.55)' }}>
              {/* linhas de terço */}
              <div className="absolute inset-0" style={{ backgroundImage: 'linear-gradient(to right, transparent 33%, rgba(255,255,255,.35) 33%, rgba(255,255,255,.35) calc(33% + 1px), transparent calc(33% + 1px), transparent 66%, rgba(255,255,255,.35) 66%, rgba(255,255,255,.35) calc(66% + 1px), transparent calc(66% + 1px)), linear-gradient(to bottom, transparent 33%, rgba(255,255,255,.35) 33%, rgba(255,255,255,.35) calc(33% + 1px), transparent calc(33% + 1px), transparent 66%, rgba(255,255,255,.35) 66%, rgba(255,255,255,.35) calc(66% + 1px), transparent calc(66% + 1px))' }} />
              {(['-left-1 -top-1 border-l-4 border-t-4', '-right-1 -top-1 border-r-4 border-t-4', '-left-1 -bottom-1 border-l-4 border-b-4', '-right-1 -bottom-1 border-r-4 border-b-4'] as const).map(c => (
                <span key={c} className={`absolute w-6 h-6 border-white ${c}`} />
              ))}
            </div>
          )}
        </div>

        <div className="px-4 pt-3 pb-4 space-y-3">
          <p className="text-center text-[11px] text-white/60">Dois dedos: zoom · arraste a foto pra enquadrar · puxe os cantos pra cortar</p>
          <div className="flex items-center justify-center gap-5">
            <button type="button" className={btn} onClick={() => zoomAt(zoom / 1.4, { x: stage.w / 2, y: stage.h / 2 })}><ZoomOut className="w-5 h-5" /> Menos</button>
            <button type="button" className={btn} onClick={() => zoomAt(zoom * 1.4, { x: stage.w / 2, y: stage.h / 2 })}><ZoomIn className="w-5 h-5" /> Mais zoom</button>
            <button type="button" className={btn} onClick={() => { setRotation(r => (r + 90) % 360); touched.current = true }}><RotateCw className="w-5 h-5" /> Girar</button>
            <button type="button" className={btn} onClick={() => { setRotation(0); touched.current = false; reset() }}><Undo2 className="w-5 h-5" /> Desfazer</button>
          </div>
          <button type="button" onClick={use} disabled={saving || (!failed && !loaded)}
            className="w-full flex items-center justify-center gap-2 py-3.5 rounded-xl text-base font-bold text-white disabled:opacity-60"
            style={{ background: 'var(--primary, #f97316)' }}>
            {saving ? <Loader2 className="w-5 h-5 animate-spin" /> : <Check className="w-5 h-5" />}
            Usar foto
          </button>
        </div>
      </div>
    </Portal>
  )
}

// Liga o editor a um <input type="file">: as fotos passam pelo editor (uma
// de cada vez) antes de seguir; PDF, vídeo e outros arquivos passam direto.
//   const photos = usePhotoEditor()
//   <input type="file" onChange={photos.onChange(files => addPhotos(files))} />
//   {photos.element}
export function usePhotoEditor() {
  const [queue, setQueue] = useState<{ files: File[]; i: number; out: File[]; done: (f: File[]) => void } | null>(null)

  const run = useCallback((files: File[], done: (f: File[]) => void) => {
    if (!files.length) return
    if (!files.some(isEditable)) { done(files); return }
    setQueue({ files, i: 0, out: [], done })
  }, [])

  // Avança pulando o que não é foto
  useEffect(() => {
    if (!queue) return
    const { files, i, out, done } = queue
    if (i >= files.length) { setQueue(null); if (out.length) done(out); return }
    if (!isEditable(files[i])) setQueue({ ...queue, i: i + 1, out: [...out, files[i]] })
  }, [queue])

  const onChange = useCallback((cb: (files: File[]) => void) => (e: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? [])
    e.target.value = ''
    run(files, cb)
  }, [run])

  const current = queue && queue.i < queue.files.length && isEditable(queue.files[queue.i]) ? queue.files[queue.i] : null
  const element = current && queue ? (
    <PhotoEditor key={`${queue.i}-${current.name}-${current.size}`} file={current} index={queue.i} total={queue.files.length}
      onDone={f => setQueue(q => q && ({ ...q, i: q.i + 1, out: f ? [...q.out, f] : q.out }))}
      onSkipAll={() => setQueue(q => q && ({ ...q, i: q.files.length, out: [...q.out, ...q.files.slice(q.i)] }))} />
  ) : null

  return { onChange, run, element }
}

// HEIC/HEIF nem todo navegador abre: vai direto
const isEditable = (f: File) => /^image\/(jpeg|jpg|png|webp)$/i.test(f.type) || (/\.(jpe?g|png|webp)$/i.test(f.name) && !f.type)

export default PhotoEditor
