import type { Moneda, Movimiento, TipoActivo } from '../types'
import type { OperacionIOL } from './iol'
import { parseFecha, round } from './num'

function monedaIOL(v: string | undefined): Moneda {
  const s = (v ?? '').toLowerCase()
  if (s.includes('dolar') || s.includes('usd') || s.includes('u$s')) return 'USD'
  return 'ARS'
}

function fechaIOL(v: string | undefined): string | undefined {
  if (!v) return undefined
  // IOL manda ISO con hora ("2026-03-12T14:05:00") o dd/MM/yyyy según endpoint.
  const soloFecha = v.split('T')[0]
  return parseFecha(soloFecha)
}

export interface ResultadoIOLImport {
  movimientos: Movimiento[]
  omitidas: number
  avisos: string[]
}

/**
 * Traduce el historial de IOL a movimientos de la app.
 *
 * Diferencia importante contra el CSV del broker: el CSV trae `total` neto de
 * comisiones, derechos de mercado e IVA. El `montoOperado` de IOL es el monto
 * bruto, así que el costo de estas operaciones queda levemente subestimado.
 * Por eso, cuando una operación ya existe por CSV, gana la del CSV.
 */
export function operacionesAMovimientos(
  ops: OperacionIOL[],
  clasificar: (simbolo: string) => { tipo: TipoActivo; nombre?: string },
): ResultadoIOLImport {
  const movimientos: Movimiento[] = []
  const avisos: string[] = []
  let omitidas = 0

  for (const o of ops) {
    const tipoTxt = (o.tipo ?? '').toLowerCase()
    const esCompra = tipoTxt.includes('compra')
    const esVenta = tipoTxt.includes('venta')
    if (!esCompra && !esVenta) {
      omitidas++
      continue
    }

    const fecha = fechaIOL(o.fechaOperada) ?? fechaIOL(o.fechaOrden)
    const simbolo = (o.simbolo ?? '').trim().toUpperCase()
    const cantidad = Math.abs(o.cantidadOperada ?? o.cantidad ?? 0)
    const monto = Math.abs(o.montoOperado ?? o.monto ?? 0)

    if (!fecha || !simbolo || cantidad <= 0 || monto <= 0) {
      omitidas++
      continue
    }

    const { tipo, nombre } = clasificar(simbolo)
    const moneda = monedaIOL(o.moneda)

    movimientos.push({
      id: o.numero != null ? `iol-${o.numero}` : `iol-${fecha}-${simbolo}-${cantidad}-${monto}`,
      fecha,
      kind: esCompra ? 'COMPRA' : 'VENTA',
      ticker: simbolo,
      nombre: nombre ?? simbolo,
      tipo,
      moneda,
      mercado: o.mercado,
      cantidad: round(cantidad, 8),
      precio: o.precioOperado ?? o.precio,
      montoBruto: round(esCompra ? -monto : monto, 6),
      total: round(esCompra ? -monto : monto, 6),
      origen: 'broker',
      descripcionOriginal: o.tipo,
      notas: 'Importado de IOL (monto bruto, sin comisiones)',
    })
  }

  if (omitidas > 0) {
    avisos.push(
      `${omitidas} operación(es) de IOL no eran compra/venta o venían incompletas y se omitieron.`,
    )
  }
  return { movimientos, omitidas, avisos }
}
