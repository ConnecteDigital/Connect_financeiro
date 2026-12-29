// Link universal do Waze: abre o app (Android/iOS) já navegando até o
// endereço quando instalado, ou o Waze no navegador como alternativa.
export function mapsUrl(address: string): string {
  return `https://waze.com/ul?q=${encodeURIComponent(address)}&navigate=yes`
}

// Google Maps: abre o app (ou o site) no endereço, com o pino pra conferir
// e o botão de rota. Com o CEP, acha o número certo com mais precisão.
export function googleMapsUrl(address: string): string {
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(address)}`
}

// Com o ponto exato (conferido no mapa): o Waze e o Google abrem direto nas
// coordenadas, sem procurar o texto (que às vezes leva pra outra rua)
export function wazePointUrl(lat: number, lng: number): string {
  return `https://waze.com/ul?ll=${lat.toFixed(6)},${lng.toFixed(6)}&navigate=yes`
}
export function googlePointUrl(lat: number, lng: number): string {
  return `https://www.google.com/maps/search/?api=1&query=${lat.toFixed(6)},${lng.toFixed(6)}`
}
