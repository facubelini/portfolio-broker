import type {
  Cartera,
  Cotizaciones,
  Lote,
  MetaInstrumento,
  Moneda,
  Movimiento,
  Posicion,
  TipoActivo,
  TipoMovimiento,
} from '../types'
import { factorPrecioPorDefecto } from './instruments'
import { round } from './num'

const MONEDAS: Moneda[] = ['ARS', 'USD', 'EXT']

function cero(): Record<Moneda, number> {
  return { ARS: 0, USD: 0, EXT: 0 }
}

/** Los que suman tenencia van primero dentro del mismo día. */
const PRIORIDAD: Partial<Record<TipoMovimiento, number>> = {
  SALDO_INICIAL: 0,
  POSICION_INICIAL: 0,
  COMPRA: 1,
  TRANSFERENCIA_IN: 1,
  VENTA: 2,
  TRANSFERENCIA_OUT: 2,
}

/**
 * Orden cronológico estable: fecha, después ingresos antes que egresos, y
 * recién ahí nro de ticket e id.
 *
 * El desempate por tipo importa: el CSV del broker no trae hora, y hay
 * round trips que se abren y cierran el mismo día con el nro de ticket de la
 * venta más bajo que el de la compra (por ejemplo el AL30 del dólar MEP del
 * 30-06-2026). Si se procesara la venta primero quedaría una venta sin lote
 * previo, con costo 0 y una posición fantasma. Dentro de un mismo día el orden
 * FIFO es indeterminable de todos modos, así que priorizar las entradas es la
 * opción que no inventa datos.
 */
export function ordenarMovimientos(movs: Movimiento[]): Movimiento[] {
  return [...movs].sort((a, b) => {
    if (a.fecha !== b.fecha) return a.fecha < b.fecha ? -1 : 1
    const pa = PRIORIDAD[a.kind] ?? 3
    const pb = PRIORIDAD[b.kind] ?? 3
    if (pa !== pb) return pa - pb
    const ta = Number(a.nroTicket ?? 0)
    const tb = Number(b.nroTicket ?? 0)
    if (Number.isFinite(ta) && Number.isFinite(tb) && ta !== tb) return ta - tb
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0
  })
}

interface Acumulador {
  ticker: string
  nombre: string
  tipo: TipoActivo
  moneda: Moneda
  lotes: Lote[]
  plRealizado: number
  ultimoPrecio?: number
  ultimaFecha?: string
}

/**
 * Recorre los movimientos en orden y arma posiciones con costeo FIFO.
 *
 * El costo unitario de cada lote sale de `|total| / cantidad`, es decir del
 * efectivo realmente desembolsado (comisiones, derechos de mercado e IVA
 * incluidos). Eso también resuelve solo el caso de los bonos, que cotizan por
 * cada 100 nominales: no hace falta aplicar el factor acá.
 */
export function calcularCartera(
  movimientos: Movimiento[],
  metas: Record<string, MetaInstrumento> = {},
): Cartera {
  const avisos: string[] = []
  const efectivo = cero()
  const plRealizadoTotal = cero()
  const dividendos = cero()
  const comisiones = cero()
  const aportes = cero()
  const retiros = cero()
  const capitalInicial = cero()
  const acc = new Map<string, Acumulador>()

  const obtener = (m: Movimiento): Acumulador => {
    const ticker = m.ticker!
    let a = acc.get(ticker)
    if (!a) {
      a = {
        ticker,
        nombre: m.nombre ?? ticker,
        tipo: m.tipo ?? 'OTRO',
        moneda: m.moneda,
        lotes: [],
        plRealizado: 0,
      }
      acc.set(ticker, a)
    }
    if (m.nombre && m.nombre.length > a.nombre.length) a.nombre = m.nombre
    if (m.tipo && a.tipo === 'OTRO') a.tipo = m.tipo
    return a
  }

  for (const m of ordenarMovimientos(movimientos)) {
    const mon = m.moneda
    efectivo[mon] = round(efectivo[mon] + (m.total || 0), 6)
    if (m.comisiones) comisiones[mon] = round(comisiones[mon] + m.comisiones, 6)

    switch (m.kind) {
      case 'DEPOSITO':
        aportes[mon] = round(aportes[mon] + m.total, 6)
        break
      case 'RETIRO':
        retiros[mon] = round(retiros[mon] + m.total, 6)
        break
      case 'DIVIDENDO':
      case 'DIVIDENDO_ESPECIE':
        dividendos[mon] = round(dividendos[mon] + m.total, 6)
        break
      case 'SALDO_INICIAL':
        capitalInicial[mon] = round(capitalInicial[mon] + m.total, 6)
        break
      case 'POSICION_INICIAL':
        if (m.cantidad && m.precio) {
          capitalInicial[mon] = round(capitalInicial[mon] + m.cantidad * m.precio, 6)
        }
        break
    }

    if (!m.ticker) continue
    const cantidad = m.cantidad ?? 0

    switch (m.kind) {
      case 'COMPRA':
      case 'POSICION_INICIAL':
      case 'TRANSFERENCIA_IN': {
        if (cantidad <= 0) break
        const a = obtener(m)
        const costoUnitario =
          m.kind === 'COMPRA'
            ? Math.abs(m.total) / cantidad
            : (m.precio ?? (Math.abs(m.total) / cantidad || 0))
        a.lotes.push({ fecha: m.fecha, cantidad, costoUnitario })
        if (m.precio) {
          a.ultimoPrecio = m.precio
          a.ultimaFecha = m.fecha
        }
        break
      }

      case 'VENTA':
      case 'TRANSFERENCIA_OUT': {
        if (cantidad <= 0) break
        const a = obtener(m)
        const ingreso = m.kind === 'VENTA' ? m.total : 0
        let restante = cantidad
        let costoConsumido = 0

        while (restante > 1e-9 && a.lotes.length) {
          const lote = a.lotes[0]
          const usar = Math.min(lote.cantidad, restante)
          costoConsumido += usar * lote.costoUnitario
          lote.cantidad = round(lote.cantidad - usar, 8)
          restante = round(restante - usar, 8)
          if (lote.cantidad <= 1e-9) a.lotes.shift()
        }

        if (restante > 1e-9) {
          avisos.push(
            `${a.ticker}: se vendieron ${restante} unidades sin compra previa registrada (${m.fecha}). Su costo se tomó como 0 — cargá la posición inicial en Conciliación para corregir el resultado.`,
          )
        }

        if (m.kind === 'VENTA') {
          const pl = round(ingreso - costoConsumido, 6)
          a.plRealizado = round(a.plRealizado + pl, 6)
          plRealizadoTotal[mon] = round(plRealizadoTotal[mon] + pl, 6)
        }
        if (m.precio) {
          a.ultimoPrecio = m.precio
          a.ultimaFecha = m.fecha
        }
        break
      }
    }
  }

  const posiciones: Posicion[] = []
  for (const a of acc.values()) {
    const meta = metas[a.ticker]
    if (meta?.oculto) continue

    const cantidad = round(
      a.lotes.reduce((s, l) => s + l.cantidad, 0),
      8,
    )
    const costoTotal = round(
      a.lotes.reduce((s, l) => s + l.cantidad * l.costoUnitario, 0),
      6,
    )

    posiciones.push({
      ticker: a.ticker,
      nombre: meta?.nombre ?? a.nombre,
      tipo: meta?.tipo ?? a.tipo,
      moneda: meta?.moneda ?? a.moneda,
      cantidad,
      costoTotal,
      costoUnitario: cantidad > 0 ? round(costoTotal / cantidad, 6) : 0,
      lotes: a.lotes.filter((l) => l.cantidad > 1e-9),
      plRealizado: a.plRealizado,
      precioActual: a.ultimoPrecio,
      fuentePrecio: 'ninguna',
      precioDesactualizado: true,
    })
  }

  posiciones.sort((x, y) => y.costoTotal - x.costoTotal)

  return {
    posiciones,
    efectivo,
    plRealizadoTotal,
    dividendos,
    comisiones,
    aportes,
    retiros,
    capitalInicial,
    avisos: [...new Set(avisos)],
  }
}

/* ------------------------------------------------------------------ */
/* Valuación con precios de mercado                                   */
/* ------------------------------------------------------------------ */

function precioDeMercado(
  pos: Posicion,
  meta: MetaInstrumento | undefined,
  cot: Cotizaciones | undefined,
): { precio?: number; pct?: number; fuente: Posicion['fuentePrecio'] } {
  // Precio fijado a mano: gana siempre (FCI, activos sin cotización pública).
  if (meta?.fuente === 'manual' && meta.precioManual != null) {
    return { precio: meta.precioManual, fuente: 'manual' }
  }
  if (!cot) {
    return meta?.precioManual != null
      ? { precio: meta.precioManual, fuente: 'manual' }
      : { fuente: 'ninguna' }
  }

  const buscar = (
    tabla: Record<string, { c: number; pct: number }>,
    clave: string,
    fuente: Posicion['fuentePrecio'],
  ) => {
    const hit = tabla[clave]
    if (hit && hit.c > 0) return { precio: hit.c, pct: hit.pct, fuente }
    return undefined
  }

  const fuenteForzada = meta?.fuente && meta.fuente !== 'auto' ? meta.fuente : undefined
  const t = pos.ticker.toUpperCase()

  if (fuenteForzada === 'binance' || (!fuenteForzada && pos.tipo === 'CRIPTO')) {
    const simbolo = (meta?.simboloBinance ?? `${t}USDT`).toUpperCase()
    const hit = buscar(cot.cripto, simbolo, 'binance')
    if (hit) return hit
  }

  const orden: Array<[Record<string, { c: number; pct: number }>, Posicion['fuentePrecio']]> =
    fuenteForzada === 'cedear'
      ? [[cot.cedears, 'cedear']]
      : fuenteForzada === 'accion'
        ? [[cot.acciones, 'accion']]
        : fuenteForzada === 'bono'
          ? [[cot.bonos, 'bono']]
          : pos.tipo === 'ACCION'
            ? [
                [cot.acciones, 'accion'],
                [cot.cedears, 'cedear'],
                [cot.bonos, 'bono'],
              ]
            : pos.tipo === 'BONO'
              ? [
                  [cot.bonos, 'bono'],
                  [cot.acciones, 'accion'],
                ]
              : [
                  [cot.cedears, 'cedear'],
                  [cot.acciones, 'accion'],
                  [cot.bonos, 'bono'],
                ]

  for (const [tabla, fuente] of orden) {
    const hit = buscar(tabla, t, fuente)
    if (hit) return hit
  }

  if (meta?.precioManual != null) return { precio: meta.precioManual, fuente: 'manual' }
  return { fuente: 'ninguna' }
}

export interface Valuacion {
  cartera: Cartera
  /** Valor de mercado de las tenencias, por moneda. */
  valorPosiciones: Record<Moneda, number>
  valorPosicionesARS: number
  efectivoARS: number
  totalARS: number
  costoARS: number
  plNoRealizadoARS: number
  plNoRealizadoPct: number
}

/** Completa precios, P&L no realizado y pesos. Devuelve una copia. */
export function valorizar(
  cartera: Cartera,
  cot: Cotizaciones | undefined,
  metas: Record<string, MetaInstrumento> = {},
): Valuacion {
  const ccl = cot?.ccl && cot.ccl > 0 ? cot.ccl : undefined

  const posiciones = cartera.posiciones.map<Posicion>((p) => {
    const meta = metas[p.ticker]
    const { precio, pct, fuente } = precioDeMercado(p, meta, cot)
    const factor = meta?.factorPrecio ?? factorPrecioPorDefecto(p.tipo)

    if (precio == null) {
      // Sin precio de mercado: uso el último precio operado como referencia.
      const ref = p.precioActual
      const valor = ref != null ? (p.cantidad * ref) / factor : undefined
      return {
        ...p,
        precioActual: ref,
        precioUnitario: ref != null ? round(ref / factor, 6) : undefined,
        factorPrecio: factor,
        fuentePrecio: 'ninguna',
        precioDesactualizado: true,
        valorActual: valor,
        plNoRealizado: valor != null ? round(valor - p.costoTotal, 6) : undefined,
        plNoRealizadoPct:
          valor != null && p.costoTotal > 0
            ? round(((valor - p.costoTotal) / p.costoTotal) * 100, 4)
            : undefined,
      }
    }

    const valorActual = round((p.cantidad * precio) / factor, 6)
    const plNoRealizado = round(valorActual - p.costoTotal, 6)
    return {
      ...p,
      precioActual: precio,
      precioUnitario: round(precio / factor, 6),
      factorPrecio: factor,
      variacionDia: pct,
      fuentePrecio: fuente,
      precioDesactualizado: false,
      valorActual,
      plNoRealizado,
      plNoRealizadoPct:
        p.costoTotal > 0 ? round((plNoRealizado / p.costoTotal) * 100, 4) : undefined,
    }
  })

  const enARS = (monto: number, moneda: Moneda) =>
    moneda === 'ARS' ? monto : ccl ? monto * ccl : monto

  const valorPosiciones = cero()
  for (const p of posiciones) {
    if (p.valorActual != null) {
      valorPosiciones[p.moneda] = round(valorPosiciones[p.moneda] + p.valorActual, 6)
    }
  }

  const valorPosicionesARS = round(
    posiciones.reduce((s, p) => s + enARS(p.valorActual ?? 0, p.moneda), 0),
    2,
  )
  const efectivoARS = round(
    MONEDAS.reduce((s, m) => s + enARS(cartera.efectivo[m], m), 0),
    2,
  )
  const costoARS = round(
    posiciones.reduce((s, p) => s + enARS(p.costoTotal, p.moneda), 0),
    2,
  )

  for (const p of posiciones) {
    p.peso =
      valorPosicionesARS > 0
        ? round((enARS(p.valorActual ?? 0, p.moneda) / valorPosicionesARS) * 100, 4)
        : 0
  }

  const plNoRealizadoARS = round(valorPosicionesARS - costoARS, 2)

  return {
    cartera: { ...cartera, posiciones },
    valorPosiciones,
    valorPosicionesARS,
    efectivoARS,
    totalARS: round(valorPosicionesARS + efectivoARS, 2),
    costoARS,
    plNoRealizadoARS,
    plNoRealizadoPct: costoARS > 0 ? round((plNoRealizadoARS / costoARS) * 100, 4) : 0,
  }
}

/* ------------------------------------------------------------------ */
/* TIR (money-weighted return) por bisección                          */
/* ------------------------------------------------------------------ */

export interface FlujoCaja {
  fecha: string
  monto: number
}

/**
 * Flujos para la TIR: todo el capital que entró a la cuenta va con signo
 * negativo (es plata que sale de tu bolsillo), los retiros con signo positivo,
 * y el valor actual de la cartera cierra como último flujo positivo.
 *
 * Cuenta cuatro cosas:
 *  - DEPOSITO / RETIRO: los movimientos de efectivo del período.
 *  - SALDO_INICIAL: el efectivo con el que ya arrancaba la cuenta.
 *  - POSICION_INICIAL: el costo de las tenencias previas al historial.
 *
 * Las dos últimas son clave: sin ellas, una cuenta cuyo export no arranca desde
 * la apertura muestra una TIR absurdamente alta, porque el valor final incluye
 * capital que nunca aparece como aporte.
 */
export function flujosParaTIR(
  movimientos: Movimiento[],
  valorFinalARS: number,
  ccl?: number,
): FlujoCaja[] {
  const aARS = (monto: number, moneda: Movimiento['moneda']) =>
    moneda === 'ARS' ? monto : ccl ? monto * ccl : monto

  const flujos: FlujoCaja[] = []
  for (const m of movimientos) {
    switch (m.kind) {
      case 'DEPOSITO':
      case 'RETIRO':
      case 'SALDO_INICIAL':
        // El broker informa los ingresos en positivo: para la TIR son salidas.
        flujos.push({ fecha: m.fecha, monto: -aARS(m.total, m.moneda) })
        break
      case 'POSICION_INICIAL':
        if (m.cantidad && m.precio) {
          flujos.push({
            fecha: m.fecha,
            monto: -aARS(m.cantidad * m.precio, m.moneda),
          })
        }
        break
    }
  }
  if (!flujos.length) return []
  const ultima = [...flujos].sort((a, b) => (a.fecha < b.fecha ? 1 : -1))[0].fecha
  const hoy = new Date().toISOString().slice(0, 10)
  flujos.push({ fecha: hoy > ultima ? hoy : ultima, monto: valorFinalARS })
  return flujos.sort((a, b) => (a.fecha < b.fecha ? -1 : 1))
}

function vpn(flujos: FlujoCaja[], tasa: number): number {
  const t0 = new Date(flujos[0].fecha).getTime()
  return flujos.reduce((s, f) => {
    const anios = (new Date(f.fecha).getTime() - t0) / (365 * 24 * 3600 * 1000)
    return s + f.monto / Math.pow(1 + tasa, anios)
  }, 0)
}

/** TIR anualizada en %, o undefined si no converge. */
export function calcularTIR(flujos: FlujoCaja[]): number | undefined {
  if (flujos.length < 2) return undefined
  const hayPos = flujos.some((f) => f.monto > 0)
  const hayNeg = flujos.some((f) => f.monto < 0)
  if (!hayPos || !hayNeg) return undefined

  let bajo = -0.9999
  let alto = 100
  let fBajo = vpn(flujos, bajo)
  let fAlto = vpn(flujos, alto)
  if (fBajo * fAlto > 0) return undefined

  for (let i = 0; i < 200; i++) {
    const medio = (bajo + alto) / 2
    const fMedio = vpn(flujos, medio)
    if (Math.abs(fMedio) < 1e-6) return round(medio * 100, 4)
    if (fBajo * fMedio < 0) {
      alto = medio
      fAlto = fMedio
    } else {
      bajo = medio
      fBajo = fMedio
    }
  }
  return round(((bajo + alto) / 2) * 100, 4)
}
