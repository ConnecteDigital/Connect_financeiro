// Lê o XML da nota fiscal eletrônica (NF-e) que o fornecedor manda junto com o
// PDF no e-mail: número, data, fornecedor e as peças (código, quantidade, valor).
// Código da peça: o código original quando a descrição traz ("OR - W10531315"),
// os números de série quando vêm um por unidade ("A / B / C"), senão o código
// do fornecedor.
// codeFrom: de onde veio o código — 'serie' (nº de série), 'original' ("OR - ...") ou 'loja' (código do fornecedor)
export interface NfeLine { name: string; code: string; quantity: number; unitCost: number; codeFrom: 'serie' | 'original' | 'loja' }
export interface NfeData { invoice: string; date: string; supplier: string; lines: NfeLine[] }

const text = (el: Element | Document | null | undefined, tag: string) => el?.getElementsByTagName(tag)[0]?.textContent?.trim() ?? ''

export function parseNfeXml(xml: string): NfeData {
  const doc = new DOMParser().parseFromString(xml, 'application/xml')
  if (doc.getElementsByTagName('parsererror').length || !doc.getElementsByTagName('det').length) {
    throw new Error('Esse arquivo não parece o XML de uma nota fiscal.')
  }
  const ide = doc.getElementsByTagName('ide')[0]
  const emit = doc.getElementsByTagName('emit')[0]
  const invoice = text(ide, 'nNF')
  const date = (text(ide, 'dhEmi') || text(ide, 'dEmi')).slice(0, 10)
  const supplier = text(emit, 'xFant') || text(emit, 'xNome')
  const lines: NfeLine[] = []
  for (const det of Array.from(doc.getElementsByTagName('det'))) {
    const prod = det.getElementsByTagName('prod')[0]
    if (!prod) continue
    let name = text(prod, 'xProd')
    const extra = text(det, 'infAdProd')
    const quantity = Math.max(1, Math.round(Number(text(prod, 'qCom')) || 1))
    const unitCost = Number(text(prod, 'vUnCom')) || 0
    let code = ''
    let codeFrom: NfeLine['codeFrom'] = 'loja'
    // Números de série: vários códigos separados por "/" (um por unidade)
    const serialRe = /([A-Za-z0-9]{6,}(?:\s*\/\s*[A-Za-z0-9]{6,})+)/
    const serial = `${name} ${extra}`.match(serialRe)
    if (serial && serial[1].split('/').length === quantity) {
      code = serial[1].split('/').map(s => s.trim()).join(' / ')
      codeFrom = 'serie'
      name = name.replace(serial[1], '')
    }
    // Código original da peça ("OR - W10531315", "OR- W10169464")
    const orig = name.match(/\bOR\s*-\s*([A-Z0-9][A-Z0-9.\-]{3,})/i)
    if (orig) { if (!code) { code = orig[1]; codeFrom = 'original' } name = name.replace(orig[0], '') }
    if (!code) code = text(prod, 'cProd')
    name = name.replace(/\s{2,}/g, ' ').replace(/[\s\-/]+$/, '').trim()
    lines.push({ name, code, quantity, unitCost, codeFrom })
  }
  return { invoice, date, supplier, lines }
}
