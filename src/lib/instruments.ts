import type { Moneda, TipoActivo } from '../types'

export interface InstrumentoParseado {
  ticker?: string
  nombre: string
  tipo: TipoActivo
  /** El campo `instrumento` era en realidad una moneda (dividendos en especie). */
  esMoneda?: Moneda
}

const ETF_HINTS = [
  'ISHARES',
  'INVESCO',
  'GLOBAL X',
  'SPDR',
  'VANGUARD',
  'PROSHARES',
  'ARK ',
  ' ETF',
  'TRUST',
  ' TR ',
  ' TR(',
  'INDEX FUND',
]

const BONO_HINTS = [
  'BONO',
  'BONOS',
  'BONCER',
  'BOPREAL',
  'BONAR',
  'LETRA',
  'LECAP',
  'LELIQ',
  'STEP UP',
  'OBLIGACION',
  'DISCOUNT',
  'GLOBAL 20',
  'TITULO',
]

const MONEDAS_POR_NOMBRE: Array<[RegExp, Moneda]> = [
  [/d[oó]lar\s+estadounidense/i, 'USD'],
  [/^usd$/i, 'USD'],
  [/peso\s+argentino/i, 'ARS'],
  [/^ars$/i, 'ARS'],
  [/^ext$/i, 'EXT'],
]

/** Cripto-ETFs listados como CEDEAR: siguen siendo CEDEAR_ETF pero conviene
 *  reconocerlos para el desglose por clase de activo. */
export const CEDEARS_CRIPTO = new Set(['IBIT', 'ETHA', 'BITO', 'FBTC', 'ARKB', 'GBTC'])

/**
 * "CEDEAR ISHARES BITCOIN TR (IBIT) (IBIT)" -> { ticker: 'IBIT', tipo: 'CEDEAR_ETF' }
 * "BOLSAS Y MERCADOS ARG. $ ORD. (BYMA) (BYMA)" -> { ticker: 'BYMA', tipo: 'ACCION' }
 * "Dólar estadounidense" -> { esMoneda: 'USD' }
 */
export function parseInstrumento(raw: string | undefined): InstrumentoParseado | undefined {
  if (!raw) return undefined
  const original = raw.trim()
  if (!original) return undefined

  for (const [re, moneda] of MONEDAS_POR_NOMBRE) {
    if (re.test(original)) {
      return { nombre: original, tipo: 'OTRO', esMoneda: moneda }
    }
  }

  // El ticker es el último grupo entre paréntesis.
  const grupos = original.match(/\(([^()]+)\)/g) ?? []
  let ticker: string | undefined
  if (grupos.length) {
    const ultimo = grupos[grupos.length - 1].slice(1, -1).trim().toUpperCase()
    if (/^[A-Z0-9._-]{1,12}$/.test(ultimo)) ticker = ultimo
    // Algunos FCI traen el código con un sufijo separado: "(GBALANC AR)".
    else if (/^[A-Z0-9]{3,10} [A-Z]{2}$/.test(ultimo)) ticker = ultimo.replace(' ', '')
  }

  // Nombre legible: sin los paréntesis finales que sólo repiten el ticker.
  let nombre = original
  while (true) {
    const m = /\s*\(([^()]+)\)\s*$/.exec(nombre)
    if (!m) break
    const dentro = m[1].trim().toUpperCase()
    if (/^[A-Z0-9._-]{1,12}$/.test(dentro) || /^[A-Z0-9]{3,10} [A-Z]{2}$/.test(dentro)) {
      nombre = nombre.slice(0, m.index)
    } else break
  }
  nombre = nombre.replace(/\s+/g, ' ').trim() || (ticker ?? original)

  const up = original.toUpperCase()
  let tipo: TipoActivo
  if (up.startsWith('FCI') || /\bFCI\b/.test(up)) {
    tipo = 'FCI'
  } else if (up.startsWith('CEDEAR')) {
    tipo = ETF_HINTS.some((h) => up.includes(h)) ? 'CEDEAR_ETF' : 'CEDEAR'
  } else if (BONO_HINTS.some((h) => up.includes(h))) {
    tipo = 'BONO'
  } else {
    tipo = 'ACCION'
  }

  // Sin ticker entre paréntesis (bonos CER, ON, algún CEDEAR viejo): se arma una
  // clave estable a partir del nombre para que la posición no se pierda.
  if (!ticker) ticker = tickerSintetico(nombre)

  return { ticker, nombre, tipo }
}

/** Clave determinística: 8 caracteres del nombre + 3 de un hash del nombre completo. */
function tickerSintetico(nombre: string): string {
  const limpio = nombre
    .toUpperCase()
    .replace(/^(CEDEAR|ON|BONOS?)\s+/, '')
    .replace(/[^A-Z0-9]/g, '')
  let h = 0
  for (const c of nombre.toUpperCase()) h = (h * 31 + c.charCodeAt(0)) >>> 0
  return `${limpio.slice(0, 8)}-${h.toString(36).toUpperCase().slice(0, 3)}`
}

export function esMonedaValida(v: string | undefined): Moneda {
  const s = (v ?? '').trim().toUpperCase()
  if (s === 'USD' || s === 'U$S' || s === 'DOLAR') return 'USD'
  if (s === 'EXT') return 'EXT'
  return 'ARS'
}

/**
 * Divisor por defecto del precio de mercado.
 *
 * Los bonos y letras argentinos cotizan por cada 100 nominales, y los FCI por
 * cada 1000 cuotapartes. Verificado contra el reporte de tenencias del broker:
 * COCOSPPA figura con 4769,72 cuotapartes a 1399,42 y un total de 6674,83, o
 * sea cantidad × precio / 1000. Cuando se importa un reporte, el factor real se
 * deduce de esos tres números (ver `inferirFactoresPrecio`), así que esto es
 * sólo el arranque.
 */
export function factorPrecioPorDefecto(tipo: TipoActivo | undefined): number {
  if (tipo === 'BONO') return 100
  if (tipo === 'FCI') return 1000
  return 1
}

/** Factores plausibles: sólo potencias de 10 que usan los mercados locales. */
const FACTORES_VALIDOS = [1, 10, 100, 1000, 10000]

/**
 * Deduce el divisor de cada instrumento a partir del reporte de tenencias:
 * si el broker informa cantidad, precio y total, entonces
 * `factor = cantidad × precio / total`.
 *
 * Se acepta sólo si cae muy cerca de una potencia de 10 conocida, para no
 * fabricar factores raros a partir de un total redondeado.
 */
export function inferirFactoresPrecio(
  filas: Array<{ ticker?: string; cantidad: number; precio: number; total: number }>,
): Record<string, number> {
  const out: Record<string, number> = {}
  for (const f of filas) {
    if (!f.ticker || !f.cantidad || !f.precio || !f.total) continue
    const crudo = (f.cantidad * f.precio) / f.total
    if (!Number.isFinite(crudo) || crudo <= 0) continue
    const candidato = FACTORES_VALIDOS.find((v) => Math.abs(crudo / v - 1) < 0.005)
    if (candidato) out[f.ticker] = candidato
  }
  return out
}

export const ETIQUETA_TIPO: Record<TipoActivo, string> = {
  CEDEAR: 'CEDEAR',
  CEDEAR_ETF: 'CEDEAR ETF',
  ACCION: 'Acción ARG',
  BONO: 'Bono / Letra',
  FCI: 'FCI',
  CRIPTO: 'Cripto',
  OTRO: 'Otro',
}

export const COLOR_TIPO: Record<TipoActivo, string> = {
  CEDEAR: '#38bdf8',
  CEDEAR_ETF: '#818cf8',
  ACCION: '#34d399',
  BONO: '#fbbf24',
  FCI: '#f472b6',
  CRIPTO: '#fb923c',
  OTRO: '#94a3b8',
}
