/**
 * Valida el parser y el motor de cálculo contra los CSV reales del broker.
 *
 *   npx tsx scripts/test-calculos.ts <movimientos.csv> <portfolio_report.csv>
 *
 * Si no se pasan rutas, busca los archivos en la carpeta Downloads del usuario.
 */
import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { parsearMovimientos, parsearSnapshot } from '../src/lib/brokerCsv'
import { inferirFactoresPrecio, parseInstrumento } from '../src/lib/instruments'
import { parseFecha, parseNum, round } from '../src/lib/num'
import { calcularCartera } from '../src/lib/portfolio'

let fallas = 0
let pruebas = 0

function ok(condicion: boolean, titulo: string, detalle = '') {
  pruebas++
  if (condicion) {
    console.log(`  \x1b[32m✓\x1b[0m ${titulo}`)
  } else {
    fallas++
    console.log(`  \x1b[31m✗\x1b[0m ${titulo}${detalle ? ` — ${detalle}` : ''}`)
  }
}

function igual(actual: unknown, esperado: unknown, titulo: string) {
  ok(actual === esperado, titulo, `esperaba ${String(esperado)}, obtuve ${String(actual)}`)
}

function cerca(actual: number, esperado: number, tol: number, titulo: string) {
  ok(
    Math.abs(actual - esperado) <= tol,
    titulo,
    `esperaba ${esperado} ±${tol}, obtuve ${round(actual, 4)}`,
  )
}

function seccion(t: string) {
  console.log(`\n\x1b[1m${t}\x1b[0m`)
}

/* ---------------------------------------------------------------- */
seccion('Números en formato argentino')

igual(parseNum('47.740'), 47740, 'punto como separador de miles')
igual(parseNum('-214,83'), -214.83, 'coma decimal con signo')
igual(parseNum('7.177,1429'), 7177.1429, 'miles + decimales')
igual(parseNum('3.881,6'), 3881.6, 'un solo decimal')
igual(parseNum('-1.568,115'), -1568.115, 'tres decimales')
igual(parseNum('638,5'), 638.5, 'sin separador de miles')
igual(parseNum('0'), 0, 'cero')
igual(parseNum(''), undefined, 'vacío es undefined')
igual(parseNum('-0,0116'), -0.0116, 'decimales chicos')
igual(parseNum('2.63'), 2.63, 'punto decimal en formato inglés (fallback)')
igual(parseNum('4769,72'), 4769.72, 'reporte de tenencias sin separador de miles')
igual(parseNum('267000'), 267000, 'entero pelado')

seccion('Fechas')
igual(parseFecha('02-01-2026'), '2026-01-02', 'dd-MM-yyyy')
igual(parseFecha('2026-01-02'), '2026-01-02', 'ISO se mantiene')
igual(parseFecha('5/3/2026'), '2026-03-05', 'd/M/yyyy con relleno')

/* ---------------------------------------------------------------- */
const args = process.argv.slice(2)
const dl = join(homedir(), 'Downloads')
const rutaMovs = args[0] ?? join(dl, 'movimientos_cuenta.csv')
const rutaRep = args[1] ?? join(dl, 'portfolio_report_20260701.csv')

if (!existsSync(rutaMovs)) {
  console.log(`\n\x1b[33mSalteo las pruebas con datos reales: no encontré ${rutaMovs}\x1b[0m`)
  console.log(`\n${pruebas - fallas}/${pruebas} pruebas OK`)
  process.exit(fallas ? 1 : 0)
}

seccion(`Parseo de ${rutaMovs}`)
const r = parsearMovimientos(readFileSync(rutaMovs, 'latin1'))
ok(r.errores.length === 0, 'sin errores de parseo', r.errores.join(' | '))
igual(r.movimientos.length, r.filasLeidas, 'todas las filas se convirtieron en movimientos')
if (r.avisos.length) console.log(`    avisos: ${r.avisos.length}`)

// Cada compra/venta tiene que tener cantidad, ticker y total con el signo correcto.
const compras = r.movimientos.filter((m) => m.kind === 'COMPRA')
const ventas = r.movimientos.filter((m) => m.kind === 'VENTA')
ok(
  compras.every((m) => m.total < 0 && (m.cantidad ?? 0) > 0 && !!m.ticker),
  `las ${compras.length} compras tienen total negativo, cantidad y ticker`,
)
ok(
  ventas.every((m) => m.total > 0 && (m.cantidad ?? 0) > 0 && !!m.ticker),
  `las ${ventas.length} ventas tienen total positivo, cantidad y ticker`,
)

// En compras y ventas el total tiene que ser exactamente bruto + gastos: de ahí
// sale el costo de cada lote. (En los dividendos NO cierra, porque la retención
// de ganancias no viene desglosada en las columnas de gastos.)
const operaciones = r.movimientos.filter(
  (m) => (m.kind === 'COMPRA' || m.kind === 'VENTA') && m.montoBruto != null,
)
const descuadradas = operaciones.filter(
  (m) => Math.abs(m.total - (m.montoBruto! + (m.comisiones ?? 0))) > 0.02,
)
igual(
  descuadradas.length,
  0,
  `total = montoBruto + gastos en las ${operaciones.length} compras y ventas`,
)

const dividendos = r.movimientos.filter(
  (m) => m.kind === 'DIVIDENDO' && m.montoBruto != null,
)
for (const d of dividendos) {
  const retencion = round(d.montoBruto! + (d.comisiones ?? 0) - d.total, 2)
  if (Math.abs(retencion) > 0.02) {
    console.log(
      `    nota: dividendo del ${d.fecha} con ${retencion} de retención no desglosada (se usa el neto)`,
    )
  }
}

seccion('Clasificación de operaciones')
const porKind = new Map<string, number>()
for (const m of r.movimientos) porKind.set(m.kind, (porKind.get(m.kind) ?? 0) + 1)
for (const [k, n] of [...porKind].sort()) console.log(`    ${k}: ${n}`)
ok(!porKind.has('OTRO') || porKind.get('OTRO')! <= 2, 'casi nada cae en OTRO')
ok((porKind.get('DEPOSITO') ?? 0) >= 1, 'los "Recibo De Cobro" se leen como depósitos')
ok((porKind.get('CAUCION_COLOCACION') ?? 0) >= 1, 'las cauciones se reconocen')

// El bono comprado por MEP cotiza por lámina: el costo unitario sale del total.
const mep = r.movimientos.find((m) => m.descripcionOriginal?.toLowerCase().includes('mep'))
if (mep) {
  cerca(
    Math.abs(mep.total) / (mep.cantidad ?? 1),
    (mep.precio ?? 0) / 100,
    0.01,
    'bono por MEP: |total|/cantidad = precio/100 (factor de lámina implícito)',
  )
}

seccion('Cartera reconstruida')
const cartera = calcularCartera(r.movimientos)
const cantidades = new Map(cartera.posiciones.map((p) => [p.ticker, p.cantidad]))

// Cierres completos: la posición tiene que quedar en cero.
for (const t of ['SHOP', 'NVDA', 'QQQ', 'EWZ', 'IBM', 'AGRO', 'METR', 'AL30']) {
  const esperado = { SHOP: 0, NVDA: 46, QQQ: 0, EWZ: 0, IBM: 0, AGRO: 0, METR: 0, AL30: 0 }[t]!
  cerca(cantidades.get(t) ?? 0, esperado, 1e-6, `${t}: quedan ${esperado} unidades`)
}

// El efectivo tiene que ser exactamente la suma de los totales en pesos.
const sumaARS = r.movimientos
  .filter((m) => m.moneda === 'ARS')
  .reduce((s, m) => s + m.total, 0)
cerca(cartera.efectivo.ARS, sumaARS, 0.01, 'efectivo ARS = suma de los totales en pesos')

const sumaUSD = r.movimientos
  .filter((m) => m.moneda === 'USD')
  .reduce((s, m) => s + m.total, 0)
cerca(cartera.efectivo.USD, sumaUSD, 0.01, 'efectivo USD = suma de los totales en dólares')

// SHOP entró y salió por completo: su P&L realizado es verificable a mano.
const shop = cartera.posiciones.find((p) => p.ticker === 'SHOP')
if (shop) {
  const movsShop = r.movimientos.filter((m) => m.ticker === 'SHOP')
  const flujo = movsShop.reduce((s, m) => s + m.total, 0)
  cerca(
    shop.plRealizado,
    flujo,
    0.05,
    'SHOP cerrado: P&L realizado = suma de sus flujos de caja',
  )
}

seccion('Conciliación contra el reporte de tenencias')
if (!existsSync(rutaRep)) {
  console.log(`    \x1b[33msalteado: no encontré ${rutaRep}\x1b[0m`)
} else {
  const { snapshot, errores } = parsearSnapshot(readFileSync(rutaRep, 'latin1'), rutaRep)
  ok(errores.length === 0 && !!snapshot, 'el reporte se parsea', errores.join(' | '))

  if (snapshot) {
    igual(snapshot.fecha, '2026-07-01', 'la fecha sale del nombre del archivo')
    const efectivo = snapshot.filas.filter((f) => f.esEfectivo)
    igual(efectivo.length, 3, 'detecta las 3 líneas de efectivo (ARS, EXT, USD)')

    // El divisor de precio se deduce de cantidad × precio / total.
    const factores = inferirFactoresPrecio(snapshot.filas.filter((f) => !f.esEfectivo))
    igual(factores.COCOSPPA, 1000, 'FCI: deduce que el precio es por cada 1000 cuotapartes')
    igual(factores.NVDA, 1, 'CEDEAR: divisor 1')
    igual(factores.IBIT, 1, 'CEDEAR cripto: divisor 1')
    igual(factores.VALO, 1, 'acción ARG: divisor 1')

    // Con el divisor puesto, la valuación tiene que dar el total del broker.
    const fci = snapshot.filas.find((f) => f.ticker === 'COCOSPPA')!
    cerca(
      (fci.cantidad * fci.precio) / factores.COCOSPPA,
      fci.total,
      0.05, // el broker redondea la cantidad de cuotapartes a 2 decimales
      'FCI valuado con el divisor coincide con el total informado',
    )

    const reportadas = new Map(
      snapshot.filas.filter((f) => !f.esEfectivo && f.ticker).map((f) => [f.ticker!, f.cantidad]),
    )

    // Cuadran los que no tenían posición previa al 02-01-2026.
    for (const t of ['NVDA', 'IREN', 'ETHA', 'BYMA', 'VALO', 'COCOSPPA']) {
      cerca(
        cantidades.get(t) ?? 0,
        reportadas.get(t) ?? -1,
        0.01,
        `${t} cuadra con el broker (${reportadas.get(t)})`,
      )
    }

    // Y estos NO cuadran: el export no arranca desde la apertura de la cuenta.
    for (const [t, faltante] of [
      ['MSTR', 368],
      ['UPST', 245],
      ['COIN', 155],
      ['IBIT', 49],
    ] as const) {
      cerca(
        (reportadas.get(t) ?? 0) - (cantidades.get(t) ?? 0),
        faltante,
        0.01,
        `${t}: la conciliación detecta ${faltante} unidades de posición inicial`,
      )
    }
  }
}

// Instrumentos sin ticker entre paréntesis o con sufijo (CSV 2024)
{
  const gb = parseInstrumento('CUOT.GAINVEST BALANCEADO FCI $ (GBALANC AR)')
  ok(gb?.ticker === 'GBALANCAR' && gb.tipo === 'FCI', 'FCI con ticker con espacio (GBALANC AR)')
  const bono = parseInstrumento('BONOS TESORO $ AJ. CER 1,50% V.25/03/24')
  const bono2 = parseInstrumento('BONOS TESORO $ AJ. CER 1,50% V.25/03/24')
  ok(!!bono?.ticker && bono.ticker === bono2?.ticker, 'sin ticker: clave sintética estable')
  const on2 = parseInstrumento('ON EDENOR CL.2 V.22/11/24')
  const on3 = parseInstrumento('ON EDENOR CL.3 V.22/11/26')
  ok(on2?.ticker !== on3?.ticker, 'sin ticker: instrumentos distintos no colisionan')
}

console.log(
  `\n${fallas === 0 ? '\x1b[32m' : '\x1b[31m'}${pruebas - fallas}/${pruebas} pruebas OK\x1b[0m`,
)
process.exit(fallas ? 1 : 0)
