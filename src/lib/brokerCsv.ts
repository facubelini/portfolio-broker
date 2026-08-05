import type {
  FilaSnapshot,
  Movimiento,
  Snapshot,
  TipoMovimiento,
} from '../types'
import { esMonedaValida, parseInstrumento } from './instruments'
import { parseFecha, parseNum, parseNum0, round } from './num'

/* ------------------------------------------------------------------ */
/* Utilidades de CSV                                                  */
/* ------------------------------------------------------------------ */

function quitarBOM(s: string): string {
  return s.charCodeAt(0) === 0xfeff ? s.slice(1) : s
}

function detectarDelimitador(encabezado: string): string {
  const candidatos = [';', '\t', ',', '|']
  let mejor = ';'
  let max = -1
  for (const c of candidatos) {
    const n = encabezado.split(c).length - 1
    if (n > max) {
      max = n
      mejor = c
    }
  }
  return mejor
}

/** Split respetando comillas dobles. */
function partirLinea(linea: string, delim: string): string[] {
  const out: string[] = []
  let actual = ''
  let enComillas = false
  for (let i = 0; i < linea.length; i++) {
    const ch = linea[i]
    if (ch === '"') {
      if (enComillas && linea[i + 1] === '"') {
        actual += '"'
        i++
      } else enComillas = !enComillas
    } else if (ch === delim && !enComillas) {
      out.push(actual)
      actual = ''
    } else {
      actual += ch
    }
  }
  out.push(actual)
  return out.map((s) => s.trim())
}

function normalizarClave(s: string): string {
  return s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]/g, '')
}

/** Hash estable para generar ids cuando el broker no trae comprobante. */
function hash(s: string): string {
  let h = 2166136261
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return (h >>> 0).toString(36)
}

export type TipoArchivo = 'movimientos' | 'snapshot' | 'desconocido'

export function detectarTipoArchivo(texto: string): TipoArchivo {
  const primera = normalizarClave(quitarBOM(texto).split(/\r?\n/)[0] ?? '')
  if (primera.includes('nroticket') || primera.includes('tipooperacion')) return 'movimientos'
  if (
    primera.includes('instrumento') &&
    primera.includes('cantidad') &&
    primera.includes('precio') &&
    !primera.includes('tipooperacion')
  )
    return 'snapshot'
  return 'desconocido'
}

/* ------------------------------------------------------------------ */
/* Mapeo de tipoOperacion -> clase normalizada                        */
/* ------------------------------------------------------------------ */

function limpiarOperacion(s: string): string {
  return s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

export function mapearTipoOperacion(
  tipoOperacion: string,
  total: number,
): TipoMovimiento {
  const t = limpiarOperacion(tipoOperacion)
  if (!t) return 'OTRO'

  if (t.includes('recibo de cobro')) return 'DEPOSITO'
  if (t.includes('orden de pago')) return 'RETIRO'
  if (t.includes('transferencia')) return total >= 0 ? 'DEPOSITO' : 'RETIRO'

  if (t.includes('caucion')) {
    if (t.includes('termino')) return 'CAUCION_LIQUIDACION'
    if (t.includes('contado')) return 'CAUCION_COLOCACION'
    return total < 0 ? 'CAUCION_COLOCACION' : 'CAUCION_LIQUIDACION'
  }

  if (t.includes('dividendos en especie')) return 'DIVIDENDO_ESPECIE'
  if (t.includes('dividendo')) return 'DIVIDENDO'
  if (t.includes('renta') || t.includes('amortizacion') || t.includes('cupon'))
    return 'DIVIDENDO'

  if (t.includes('suscripcion')) return 'COMPRA'
  if (t.includes('rescate')) return 'VENTA'

  if (t.startsWith('compra')) return 'COMPRA'
  if (t.startsWith('venta')) return 'VENTA'

  if (t.includes('nota de credito') || t.includes('nota de debito')) return 'AJUSTE_CASH'
  if (t.includes('acreditacion') || t.includes('credito')) return 'AJUSTE_CASH'
  if (t.includes('debito') || t.includes('comision') || t.includes('gasto'))
    return 'AJUSTE_CASH'

  return 'OTRO'
}

/* ------------------------------------------------------------------ */
/* Movimientos                                                        */
/* ------------------------------------------------------------------ */

export interface ResultadoImport {
  movimientos: Movimiento[]
  errores: string[]
  avisos: string[]
  filasLeidas: number
}

const ALIAS: Record<string, string[]> = {
  nroTicket: ['nroticket', 'ticket', 'numeroticket', 'nrooperacion', 'numero'],
  nroComprobante: ['nrocomprobante', 'comprobante', 'numerocomprobante'],
  fechaEjecucion: ['fechaejecucion', 'fecha', 'fechaoperacion', 'fechaconcertacion'],
  fechaLiquidacion: ['fechaliquidacion', 'liquidacion'],
  tipoOperacion: ['tipooperacion', 'tipo', 'operacion', 'descripcion', 'concepto'],
  instrumento: ['instrumento', 'especie', 'titulo', 'simbolo', 'activo'],
  moneda: ['moneda', 'divisa'],
  mercado: ['mercado', 'plaza'],
  cantidad: ['cantidad', 'nominales', 'qty'],
  precio: ['precio', 'preciounitario', 'px'],
  montoBruto: ['montobruto', 'bruto', 'monto'],
  comision: ['comision', 'comisiones', 'arancel'],
  ddmm: ['ddmm', 'derechosdemercado', 'derechomercado'],
  iva: ['iva'],
  otros: ['otros', 'otrosgastos', 'gastos'],
  total: ['total', 'neto', 'importe', 'montoneto'],
}

function construirIndice(encabezados: string[]): Record<string, number> {
  const normalizados = encabezados.map(normalizarClave)
  const idx: Record<string, number> = {}
  for (const [campo, alias] of Object.entries(ALIAS)) {
    for (const a of alias) {
      const i = normalizados.indexOf(a)
      if (i >= 0) {
        idx[campo] = i
        break
      }
    }
  }
  return idx
}

export function parsearMovimientos(texto: string): ResultadoImport {
  const errores: string[] = []
  const avisos: string[] = []
  const movimientos: Movimiento[] = []

  const lineas = quitarBOM(texto)
    .split(/\r?\n/)
    .filter((l) => l.trim() !== '')
  if (lineas.length < 2) {
    return { movimientos, errores: ['El archivo está vacío o no tiene filas de datos.'], avisos, filasLeidas: 0 }
  }

  const delim = detectarDelimitador(lineas[0])
  const encabezados = partirLinea(lineas[0], delim)
  const idx = construirIndice(encabezados)

  for (const req of ['tipoOperacion', 'total']) {
    if (idx[req] == null) {
      errores.push(
        `No encontré la columna "${req}" en el encabezado. Columnas leídas: ${encabezados.join(', ')}`,
      )
    }
  }
  if (errores.length) return { movimientos, errores, avisos, filasLeidas: lineas.length - 1 }

  const get = (f: string[], campo: string): string | undefined => {
    const i = idx[campo]
    return i == null ? undefined : f[i]
  }

  for (let n = 1; n < lineas.length; n++) {
    const f = partirLinea(lineas[n], delim)
    if (f.every((c) => c === '')) continue

    const tipoOperacion = get(f, 'tipoOperacion') ?? ''
    const total = parseNum0(get(f, 'total'))
    const fecha = parseFecha(get(f, 'fechaEjecucion'))
    if (!fecha) {
      avisos.push(`Fila ${n + 1}: fecha ilegible ("${get(f, 'fechaEjecucion') ?? ''}"), se omitió.`)
      continue
    }

    const kind = mapearTipoOperacion(tipoOperacion, total)
    const instRaw = get(f, 'instrumento')
    const inst = parseInstrumento(instRaw)
    const moneda = esMonedaValida(get(f, 'moneda'))

    const cantidadCruda = parseNum(get(f, 'cantidad'))
    const cantidad =
      cantidadCruda == null ? undefined : round(Math.abs(cantidadCruda), 8)

    const comisiones = round(
      parseNum0(get(f, 'comision')) +
        parseNum0(get(f, 'ddmm')) +
        parseNum0(get(f, 'iva')) +
        parseNum0(get(f, 'otros')),
      6,
    )

    const nroTicket = get(f, 'nroTicket')?.trim() || undefined
    const nroComprobante = get(f, 'nroComprobante')?.trim() || undefined
    const id =
      nroTicket || nroComprobante
        ? `bk-${nroTicket ?? 'x'}-${nroComprobante ?? 'x'}`
        : `bk-h-${hash(lineas[n])}`

    // Los dividendos en especie llegan con el campo `instrumento` cargado con
    // una MONEDA (ej. "Dólar estadounidense"): la especie entra por una fila
    // aparte de "Nota de crédito", así que acá sólo impacta la retención.
    const esEspecieMoneda = kind === 'DIVIDENDO_ESPECIE' && !!inst?.esMoneda

    let tieneEspecie = false
    let ticker: string | undefined
    let nombre: string | undefined
    let tipo = inst?.tipo

    if (!esEspecieMoneda && inst && !inst.esMoneda && inst.ticker) {
      ticker = inst.ticker
      nombre = inst.nombre
      tieneEspecie = true
    }

    let kindFinal = kind
    if ((kind === 'COMPRA' || kind === 'VENTA') && !tieneEspecie) {
      // Compra/venta sin instrumento identificable: sólo movimiento de caja.
      avisos.push(
        `Fila ${n + 1}: "${tipoOperacion}" sin instrumento reconocible, se registró como movimiento de efectivo.`,
      )
      kindFinal = 'OTRO'
      tipo = undefined
    }

    const notas =
      esEspecieMoneda && cantidad != null
        ? `Dividendo en especie: ${cantidad} ${inst?.esMoneda}`
        : undefined

    movimientos.push({
      id,
      fecha,
      fechaLiquidacion: parseFecha(get(f, 'fechaLiquidacion')),
      kind: kindFinal,
      ticker,
      nombre,
      tipo,
      moneda,
      mercado: get(f, 'mercado')?.trim() || undefined,
      cantidad: kindFinal === 'COMPRA' || kindFinal === 'VENTA' ? cantidad : undefined,
      precio: parseNum(get(f, 'precio')),
      montoBruto: parseNum(get(f, 'montoBruto')),
      comisiones: comisiones === 0 ? undefined : comisiones,
      total: round(total, 6),
      nroTicket,
      nroComprobante,
      notas,
      origen: 'broker',
      descripcionOriginal: tipoOperacion || undefined,
    })
  }

  return { movimientos, errores, avisos, filasLeidas: lineas.length - 1 }
}

/* ------------------------------------------------------------------ */
/* Snapshot de tenencias (portfolio_report)                           */
/* ------------------------------------------------------------------ */

const CODIGOS_EFECTIVO = new Set(['ARS', 'USD', 'EXT', 'U$S', 'PESOS', 'DOLARES'])

/** Toma la fecha del nombre del archivo: portfolio_report_20260701.csv */
export function fechaDesdeNombre(nombre: string): string | undefined {
  const m = /(\d{4})(\d{2})(\d{2})/.exec(nombre)
  if (m) return `${m[1]}-${m[2]}-${m[3]}`
  const m2 = /(\d{4})-(\d{2})-(\d{2})/.exec(nombre)
  if (m2) return `${m2[1]}-${m2[2]}-${m2[3]}`
  return undefined
}

export function parsearSnapshot(
  texto: string,
  nombreArchivo = '',
): { snapshot?: Snapshot; errores: string[] } {
  const errores: string[] = []
  const lineas = quitarBOM(texto)
    .split(/\r?\n/)
    .filter((l) => l.trim() !== '')
  if (lineas.length < 2) return { errores: ['El archivo de tenencias está vacío.'] }

  const delim = detectarDelimitador(lineas[0])
  const encabezados = partirLinea(lineas[0], delim).map(normalizarClave)
  const iInst = encabezados.indexOf('instrumento')
  const iCant = encabezados.indexOf('cantidad')
  const iPrec = encabezados.indexOf('precio')
  const iMon = encabezados.indexOf('moneda')
  const iTot = encabezados.indexOf('total')

  if (iInst < 0 || iCant < 0) {
    return { errores: ['El archivo de tenencias no tiene columnas "instrumento" y "cantidad".'] }
  }

  const filas: FilaSnapshot[] = []
  for (let n = 1; n < lineas.length; n++) {
    const f = partirLinea(lineas[n], delim)
    const instrumentoRaw = f[iInst] ?? ''
    if (!instrumentoRaw) continue

    const cantidad = parseNum0(f[iCant])
    const precio = iPrec >= 0 ? parseNum0(f[iPrec]) : 0
    const moneda = esMonedaValida(iMon >= 0 ? f[iMon] : 'ARS')
    const total = iTot >= 0 ? parseNum0(f[iTot]) : cantidad * precio

    const esEfectivo = CODIGOS_EFECTIVO.has(instrumentoRaw.trim().toUpperCase())
    if (esEfectivo) {
      filas.push({
        instrumentoRaw,
        nombre: `Efectivo ${instrumentoRaw.trim().toUpperCase()}`,
        cantidad,
        precio: 1,
        moneda: esMonedaValida(instrumentoRaw),
        total,
        esEfectivo: true,
      })
      continue
    }

    const inst = parseInstrumento(instrumentoRaw)
    filas.push({
      instrumentoRaw,
      ticker: inst?.ticker,
      nombre: inst?.nombre ?? instrumentoRaw,
      cantidad,
      precio,
      moneda,
      total,
      esEfectivo: false,
    })
  }

  if (!filas.length) return { errores: ['No se pudo leer ninguna tenencia del archivo.'] }

  const fecha = fechaDesdeNombre(nombreArchivo) ?? new Date().toISOString().slice(0, 10)
  const totalARS = filas
    .filter((f) => f.moneda === 'ARS')
    .reduce((a, f) => a + f.total, 0)

  return {
    snapshot: {
      id: `snap-${fecha}-${hash(texto).slice(0, 6)}`,
      fecha,
      filas,
      origen: 'broker',
      totalARS,
    },
    errores,
  }
}
