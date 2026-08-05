/** Parsing y formato de números/fechas en formato argentino, que es el que
 *  usan los CSV del broker: punto = miles, coma = decimales. */

/**
 * Convierte "47.740" -> 47740, "3.881,6" -> 3881.6, "-214,83" -> -214.83.
 *
 * Regla: si hay coma, la coma es el separador decimal y los puntos son miles.
 * Si sólo hay puntos, se asume miles cuando el último grupo tiene exactamente
 * 3 dígitos (así "2.107" -> 2107); en cualquier otro caso el punto se toma como
 * decimal (así "2.63" -> 2.63 si alguna vez llegara en formato inglés).
 */
export function parseNum(raw: string | undefined | null): number | undefined {
  if (raw == null) return undefined
  let s = String(raw).trim().replace(/\s| /g, '')
  if (s === '' || s === '-' || s === '--') return undefined

  let negativo = false
  if (s.startsWith('(') && s.endsWith(')')) {
    negativo = true
    s = s.slice(1, -1)
  }
  s = s.replace(/[^0-9.,+-]/g, '')
  if (s === '') return undefined

  if (s.includes(',')) {
    s = s.replace(/\./g, '').replace(',', '.')
  } else if (s.includes('.')) {
    const grupos = s.split('.')
    const ultimo = grupos[grupos.length - 1]
    const soloDigitos = /^\d+$/.test(ultimo)
    if (grupos.length > 1 && soloDigitos && ultimo.length === 3) {
      s = grupos.join('')
    }
  }

  const n = Number(s)
  if (!Number.isFinite(n)) return undefined
  return negativo ? -n : n
}

/** Igual que parseNum pero devuelve 0 en lugar de undefined. */
export function parseNum0(raw: string | undefined | null): number {
  return parseNum(raw) ?? 0
}

/** "02-01-2026" | "02/01/2026" | "2026-01-02" -> "2026-01-02" */
export function parseFecha(raw: string | undefined | null): string | undefined {
  if (!raw) return undefined
  const s = String(raw).trim()
  if (!s) return undefined

  let m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s)
  if (m) return `${m[1]}-${m[2]}-${m[3]}`

  m = /^(\d{1,2})[-/](\d{1,2})[-/](\d{2,4})/.exec(s)
  if (m) {
    const d = m[1].padStart(2, '0')
    const mes = m[2].padStart(2, '0')
    let a = m[3]
    if (a.length === 2) a = Number(a) > 70 ? `19${a}` : `20${a}`
    return `${a}-${mes}-${d}`
  }
  return undefined
}

export function hoyISO(): string {
  const d = new Date()
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

const nf = (min: number, max: number) =>
  new Intl.NumberFormat('es-AR', {
    minimumFractionDigits: min,
    maximumFractionDigits: max,
  })

const f0 = nf(0, 0)
const f2 = nf(2, 2)

export function fmtNum(n: number | undefined, decimales = 2): string {
  if (n == null || !Number.isFinite(n)) return '—'
  return nf(decimales, decimales).format(n)
}

/** Cantidades: enteras si lo son, hasta 4 decimales si son fraccionarias. */
export function fmtCantidad(n: number | undefined): string {
  if (n == null || !Number.isFinite(n)) return '—'
  if (Number.isInteger(n)) return f0.format(n)
  return nf(2, 8).format(n)
}

const simbolo: Record<string, string> = { ARS: '$', USD: 'US$', EXT: 'EXT ' }

export function fmtMoneda(
  n: number | undefined,
  moneda: string = 'ARS',
  decimales = 2,
): string {
  if (n == null || !Number.isFinite(n)) return '—'
  const s = simbolo[moneda] ?? `${moneda} `
  const signo = n < 0 ? '-' : ''
  return `${signo}${s}${nf(decimales, decimales).format(Math.abs(n))}`
}

/** Montos grandes en tarjetas: sin decimales, con sufijo M/mil M. */
export function fmtMonedaCorta(n: number | undefined, moneda = 'ARS'): string {
  if (n == null || !Number.isFinite(n)) return '—'
  const s = simbolo[moneda] ?? `${moneda} `
  const abs = Math.abs(n)
  const signo = n < 0 ? '-' : ''
  if (abs >= 1_000_000_000) return `${signo}${s}${f2.format(abs / 1_000_000_000)} MM`
  if (abs >= 1_000_000) return `${signo}${s}${f2.format(abs / 1_000_000)} M`
  if (abs >= 10_000) return `${signo}${s}${f0.format(abs)}`
  return `${signo}${s}${f2.format(abs)}`
}

export function fmtPct(n: number | undefined, decimales = 2): string {
  if (n == null || !Number.isFinite(n)) return '—'
  const signo = n > 0 ? '+' : ''
  return `${signo}${nf(decimales, decimales).format(n)}%`
}

export function fmtFecha(iso: string | undefined): string {
  if (!iso) return '—'
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso)
  if (!m) return iso
  return `${m[3]}/${m[2]}/${m[1]}`
}

/** Redondeo a n decimales evitando el ruido binario típico de floats. */
export function round(n: number, decimales = 6): number {
  const f = Math.pow(10, decimales)
  return Math.round((n + Number.EPSILON) * f) / f
}
