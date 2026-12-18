import { Navigation, MapPin } from 'lucide-react'
import { mapsUrl, googleMapsUrl } from '@/lib/maps'
import { navigationAddress, geoAddress, type AddressParts } from '@/lib/address'

// Botões de rota do endereço do chamado: Waze (principal) e Google Maps (acha
// o número certo pelo CEP — bom pra conferir quando o Waze leva pro lugar errado).
// `verify`: no agendamento, só o "Conferir no mapa" pra ver o pino antes de salvar.
export default function MapButtons({ parts, verify = false }: { parts: AddressParts; verify?: boolean }) {
  if (verify) {
    return (
      <a href={googleMapsUrl(geoAddress(parts))} target="_blank" rel="noopener noreferrer"
        className="mt-2 flex items-center justify-center gap-2 text-sm font-bold px-4 py-3 rounded-xl bg-white border-2 border-blue-600 text-blue-700 active:scale-[0.98] transition">
        <MapPin className="w-4 h-4" /> Conferir no mapa
      </a>
    )
  }
  return (
    <div className="mt-3 grid grid-cols-[1fr_auto] gap-2">
      <a href={mapsUrl(navigationAddress(parts))} target="_blank" rel="noopener noreferrer"
        className="flex items-center justify-center gap-2 text-sm font-bold px-4 py-3 rounded-xl bg-blue-600 text-white hover:bg-blue-700 active:scale-[0.98] transition shadow-sm">
        <Navigation className="w-4 h-4" /> Abrir no Waze
      </a>
      <a href={googleMapsUrl(geoAddress(parts))} target="_blank" rel="noopener noreferrer"
        className="flex items-center justify-center gap-1.5 text-sm font-bold px-3 py-3 rounded-xl bg-white border border-slate-200 text-slate-700 active:scale-[0.98] transition">
        <MapPin className="w-4 h-4 text-red-500" /> Google Maps
      </a>
    </div>
  )
}
