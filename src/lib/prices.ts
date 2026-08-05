import type { Cotizaciones } from '../types'
import { iolCotizacionesPorPanel, iolSesionActiva } from './iol'

const DATA912 = 'https://data912.com'
const BINANCE = 'https://api.binance.com/api/v3'
const DOLARAPI = 'https://dolarapi.com/v1/dolares'

type Tabla = Record<string, { c: number; pct: number }>

interface FilaData912 {
  symbol?: string
  c?: number
  pct_change?: number
  px_bid?: number
  px_ask?: number
}

async function getJSON<T>(url: string, timeoutMs = 12000): Promise<T | undefined> {
  const ctrl = new AbortController()
  const t = setTimeout(() => ctrl.abort(), timeoutMs)
  try {
    const r = await fetch(url, { signal: ctrl.signal })
    if (!r.ok) return undefined
    return (await r.json()) as T
  } catch {
    return undefined
  } finally {
    clearTimeout(t)
  }
}

function aTabla(filas: FilaData912[] | undefined): Tabla {
  const out: Tabla = {}
  if (!Array.isArray(filas)) return out
  for (const f of filas) {
    const sym = f.symbol?.trim().toUpperCase()
    if (!sym) continue
    // Si no hubo cierre, uso el punto medio del libro.
    let c = typeof f.c === 'number' && f.c > 0 ? f.c : 0
    if (!c && f.px_bid && f.px_ask) c = (f.px_bid + f.px_ask) / 2
    if (!c && f.px_bid) c = f.px_bid
    if (!c) continue
    out[sym] = { c, pct: typeof f.pct_change === 'number' ? f.pct_change : 0 }
  }
  return out
}

/** Símbolos de cripto que vale la pena traer siempre de Binance. */
const CRIPTO_BASE = [
  'BTCUSDT',
  'ETHUSDT',
  'SOLUSDT',
  'BNBUSDT',
  'XRPUSDT',
  'ADAUSDT',
  'DOGEUSDT',
  'AVAXUSDT',
  'LINKUSDT',
  'MATICUSDT',
  'DOTUSDT',
  'LTCUSDT',
]

interface FilaBinance {
  symbol: string
  lastPrice: string
  priceChangePercent: string
}

async function traerCripto(extra: string[]): Promise<Tabla> {
  const simbolos = [...new Set([...CRIPTO_BASE, ...extra.map((s) => s.toUpperCase())])]
  const url = `${BINANCE}/ticker/24hr?symbols=${encodeURIComponent(JSON.stringify(simbolos))}`
  const filas = await getJSON<FilaBinance[]>(url)
  const out: Tabla = {}
  if (!Array.isArray(filas)) return out
  for (const f of filas) {
    const c = Number(f.lastPrice)
    if (!Number.isFinite(c) || c <= 0) continue
    out[f.symbol.toUpperCase()] = { c, pct: Number(f.priceChangePercent) || 0 }
  }
  return out
}

interface FilaDolar {
  casa?: string
  compra?: number
  venta?: number
}

async function traerDolares() {
  const filas = await getJSON<FilaDolar[]>(DOLARAPI)
  const buscar = (casa: string) => {
    const f = filas?.find((x) => x.casa === casa)
    if (!f) return undefined
    const v = f.venta ?? f.compra
    return typeof v === 'number' && v > 0 ? v : undefined
  }
  return {
    ccl: buscar('contadoconliqui'),
    mep: buscar('bolsa'),
    oficial: buscar('oficial'),
    cripto_usd: buscar('cripto'),
  }
}

/**
 * Trae todas las cotizaciones en paralelo.
 *
 * Si hay sesión de IOL activa, los precios de CEDEARs/acciones/bonos salen de
 * IOL (datos de tu cuenta, en tiempo real) y data912 queda como respaldo para
 * los símbolos que IOL no devuelva.
 */
export async function traerCotizaciones(
  simbolosCripto: string[] = [],
): Promise<Cotizaciones> {
  const usarIOL = iolSesionActiva()

  const [cedears, acciones, bonos, notas, corp, cripto, dolares, iol] = await Promise.all([
    getJSON<FilaData912[]>(`${DATA912}/live/arg_cedears`),
    getJSON<FilaData912[]>(`${DATA912}/live/arg_stocks`),
    getJSON<FilaData912[]>(`${DATA912}/live/arg_bonds`),
    getJSON<FilaData912[]>(`${DATA912}/live/arg_notes`),
    getJSON<FilaData912[]>(`${DATA912}/live/arg_corp`),
    traerCripto(simbolosCripto),
    traerDolares(),
    usarIOL ? iolCotizacionesPorPanel().catch(() => undefined) : Promise.resolve(undefined),
  ])

  return {
    actualizado: Date.now(),
    // IOL primero (más fresco), data912 rellena lo que falte.
    cedears: { ...aTabla(cedears), ...(iol?.cedears ?? {}) },
    acciones: { ...aTabla(acciones), ...(iol?.acciones ?? {}) },
    bonos: {
      ...aTabla(bonos),
      ...aTabla(notas),
      ...aTabla(corp),
      ...(iol?.bonos ?? {}),
    },
    cripto,
    ...dolares,
  }
}

export function cotizacionesVacias(): Cotizaciones {
  return { actualizado: 0, cedears: {}, acciones: {}, bonos: {}, cripto: {} }
}
