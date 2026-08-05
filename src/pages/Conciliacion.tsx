import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { Aviso, Boton, Chip, Delta, Panel, Vacio } from '../components/ui'
import { fmtCantidad, fmtFecha, fmtMoneda, fmtNum, round } from '../lib/num'
import { calcularCartera, ordenarMovimientos } from '../lib/portfolio'
import { useStore } from '../lib/store'
import type { Moneda, Movimiento, TipoActivo } from '../types'

const TOLERANCIA = 0.01

interface FilaConciliacion {
  ticker: string
  nombre: string
  tipo: TipoActivo
  moneda: Moneda
  calculada: number
  reportada: number
  diferencia: number
  precioReportado?: number
  primerPrecio?: number
  primeraFecha?: string
}

/** Día anterior al primer movimiento: ahí van los ajustes de apertura. */
function fechaApertura(movs: Movimiento[]): string {
  if (!movs.length) return new Date().toISOString().slice(0, 10)
  const primera = ordenarMovimientos(movs)[0].fecha
  const d = new Date(`${primera}T12:00:00`)
  d.setDate(d.getDate() - 1)
  return d.toISOString().slice(0, 10)
}

export default function Conciliacion() {
  const { datos, guardarMovimiento, borrarSnapshot } = useStore()
  const [idSnapshot, setIdSnapshot] = useState<string>('')
  const [costos, setCostos] = useState<Record<string, string>>({})
  const [hechos, setHechos] = useState<string[]>([])

  const snapshots = datos.snapshots
  const snapshot = useMemo(
    () => snapshots.find((s) => s.id === idSnapshot) ?? snapshots[snapshots.length - 1],
    [snapshots, idSnapshot],
  )

  const apertura = useMemo(() => fechaApertura(datos.movimientos), [datos.movimientos])

  /** Cartera reconstruida SÓLO con movimientos hasta la fecha del reporte. */
  const alCorte = useMemo(() => {
    if (!snapshot) return undefined
    const hasta = datos.movimientos.filter((m) => m.fecha <= snapshot.fecha)
    return calcularCartera(hasta, datos.metas)
  }, [snapshot, datos.movimientos, datos.metas])

  const filas = useMemo<FilaConciliacion[]>(() => {
    if (!snapshot || !alCorte) return []

    const reportadas = new Map<string, { cantidad: number; precio: number; moneda: Moneda; nombre: string }>()
    for (const f of snapshot.filas) {
      if (f.esEfectivo || !f.ticker) continue
      const previo = reportadas.get(f.ticker)
      reportadas.set(f.ticker, {
        cantidad: (previo?.cantidad ?? 0) + f.cantidad,
        precio: f.precio,
        moneda: f.moneda,
        nombre: f.nombre,
      })
    }

    const calculadas = new Map(alCorte.posiciones.map((p) => [p.ticker, p]))
    const tickers = [...new Set([...reportadas.keys(), ...calculadas.keys()])]

    const out: FilaConciliacion[] = []
    for (const ticker of tickers) {
      const rep = reportadas.get(ticker)
      const calc = calculadas.get(ticker)
      const calculada = round(calc?.cantidad ?? 0, 8)
      const reportada = round(rep?.cantidad ?? 0, 8)
      const diferencia = round(reportada - calculada, 8)

      // Primer precio conocido del ticker: sirve como estimación del costo de apertura.
      const primero = ordenarMovimientos(
        datos.movimientos.filter((m) => m.ticker === ticker && m.precio),
      )[0]

      out.push({
        ticker,
        nombre: rep?.nombre ?? calc?.nombre ?? ticker,
        tipo: calc?.tipo ?? 'OTRO',
        moneda: rep?.moneda ?? calc?.moneda ?? 'ARS',
        calculada,
        reportada,
        diferencia,
        precioReportado: rep?.precio,
        primerPrecio: primero?.precio,
        primeraFecha: primero?.fecha,
      })
    }

    return out.sort((a, b) => {
      const da = Math.abs(a.diferencia) > TOLERANCIA ? 0 : 1
      const db = Math.abs(b.diferencia) > TOLERANCIA ? 0 : 1
      if (da !== db) return da - db
      return a.ticker.localeCompare(b.ticker)
    })
  }, [snapshot, alCorte, datos.movimientos])

  const conDiferencia = filas.filter((f) => Math.abs(f.diferencia) > TOLERANCIA)
  const okCount = filas.length - conDiferencia.length

  /* Efectivo reportado vs calculado */
  const efectivo = useMemo(() => {
    if (!snapshot || !alCorte) return []
    const rep: Record<string, number> = {}
    for (const f of snapshot.filas) {
      if (!f.esEfectivo) continue
      rep[f.moneda] = (rep[f.moneda] ?? 0) + f.cantidad
    }
    const monedas = [...new Set([...Object.keys(rep), 'ARS', 'USD'])] as Moneda[]
    return monedas
      .map((m) => {
        const calculado = round(alCorte.efectivo[m] ?? 0, 2)
        const reportado = round(rep[m] ?? 0, 2)
        return { moneda: m, calculado, reportado, diferencia: round(reportado - calculado, 2) }
      })
      .filter((e) => Math.abs(e.calculado) > 0.005 || Math.abs(e.reportado) > 0.005)
  }, [snapshot, alCorte])

  const crearAjustePosicion = (f: FilaConciliacion) => {
    const costoTxt = costos[f.ticker]
    const costo = Number((costoTxt ?? '').replace(',', '.'))
    const costoFinal =
      Number.isFinite(costo) && costo > 0 ? costo : (f.primerPrecio ?? f.precioReportado ?? 0)

    const positiva = f.diferencia > 0
    const mov: Movimiento = {
      id: `ajuste-${positiva ? 'ini' : 'out'}-${f.ticker}`,
      fecha: apertura,
      kind: positiva ? 'POSICION_INICIAL' : 'TRANSFERENCIA_OUT',
      ticker: f.ticker,
      nombre: f.nombre,
      tipo: f.tipo,
      moneda: f.moneda,
      cantidad: Math.abs(f.diferencia),
      precio: positiva ? round(costoFinal, 6) : undefined,
      total: 0,
      origen: 'ajuste',
      notas: positiva
        ? `Posición inicial estimada para cuadrar con el reporte del ${fmtFecha(snapshot!.fecha)}`
        : `Egreso de ajuste para cuadrar con el reporte del ${fmtFecha(snapshot!.fecha)}`,
    }
    guardarMovimiento(mov)
    setHechos((h) => [...new Set([...h, f.ticker])])
  }

  const crearAjusteEfectivo = (moneda: Moneda, diferencia: number) => {
    guardarMovimiento({
      id: `ajuste-cash-${moneda}`,
      fecha: apertura,
      kind: 'SALDO_INICIAL',
      moneda,
      total: round(diferencia, 2),
      origen: 'ajuste',
      notas: `Saldo inicial de ${moneda} para cuadrar con el reporte del ${fmtFecha(snapshot!.fecha)}`,
    })
    setHechos((h) => [...new Set([...h, `cash-${moneda}`])])
  }

  const crearTodos = () => {
    for (const f of conDiferencia) crearAjustePosicion(f)
  }

  if (!snapshots.length) {
    return (
      <Panel titulo="Conciliación">
        <Vacio titulo="Todavía no cargaste un reporte de tenencias">
          Importá el archivo <code>portfolio_report_AAAAMMDD.csv</code> desde{' '}
          <Link to="/importar" className="text-[var(--color-acento)] underline">
            Importar
          </Link>{' '}
          (o traé las tenencias desde IOL) y acá vas a poder comparar, línea por línea, lo que el
          broker dice que tenés contra lo que sale de tus movimientos.
        </Vacio>
      </Panel>
    )
  }

  return (
    <div className="space-y-4">
      <Panel
        titulo="Conciliación contra el reporte del broker"
        descripcion={
          snapshot
            ? `Comparando el reporte del ${fmtFecha(snapshot.fecha)} contra tus movimientos hasta esa misma fecha.`
            : undefined
        }
        accion={
          snapshots.length > 1 ? (
            <select
              className="campo w-auto"
              value={snapshot?.id ?? ''}
              onChange={(e) => setIdSnapshot(e.target.value)}
            >
              {snapshots.map((s) => (
                <option key={s.id} value={s.id}>
                  {fmtFecha(s.fecha)} ({s.origen === 'broker' ? 'CSV' : 'IOL'})
                </option>
              ))}
            </select>
          ) : undefined
        }
      >
        <div className="space-y-3 p-4">
          <div className="flex flex-wrap items-center gap-2">
            <Chip color="#34d399">{okCount} cuadran</Chip>
            {conDiferencia.length > 0 && (
              <Chip color="#f87171">{conDiferencia.length} con diferencia</Chip>
            )}
            {snapshot && (
              <Boton
                variante="fantasma"
                className="ml-auto"
                onClick={() => borrarSnapshot(snapshot.id)}
              >
                Borrar este reporte
              </Boton>
            )}
          </div>

          {conDiferencia.length === 0 ? (
            <Aviso tono="ok">
              Todas las tenencias cuadran con el reporte del broker. Tus movimientos reconstruyen la
              cartera exactamente.
            </Aviso>
          ) : (
            <Aviso tono="alerta">
              Hay {conDiferencia.length} instrumento(s) donde el broker informa una cantidad
              distinta a la que sale de tus movimientos. Lo más común es que el export no arranque
              desde la apertura de la cuenta: la diferencia es lo que ya tenías antes. Con el botón
              de cada fila se crea un movimiento de <strong>posición inicial</strong> con fecha{' '}
              {fmtFecha(apertura)}, que suma la tenencia faltante sin tocar el efectivo. Revisá el
              costo unitario antes de aplicarlo: es una estimación y define tu P&L.
            </Aviso>
          )}
        </div>

        {filas.length > 0 && (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse">
              <thead>
                <tr>
                  <th className="th">Activo</th>
                  <th className="th text-right">Según movimientos</th>
                  <th className="th text-right">Según broker</th>
                  <th className="th text-right">Diferencia</th>
                  <th className="th text-right">Costo unitario a usar</th>
                  <th className="th" />
                </tr>
              </thead>
              <tbody>
                {filas.map((f) => {
                  const hayDif = Math.abs(f.diferencia) > TOLERANCIA
                  const hecho = hechos.includes(f.ticker)
                  const sugerido = f.primerPrecio ?? f.precioReportado
                  return (
                    <tr key={f.ticker} className="fila">
                      <td className="td">
                        <span className="font-semibold">{f.ticker}</span>
                        <p className="max-w-[18rem] truncate text-[11px] text-[var(--color-tenue)]">
                          {f.nombre}
                        </p>
                      </td>
                      <td className="td num text-right">{fmtCantidad(f.calculada)}</td>
                      <td className="td num text-right">{fmtCantidad(f.reportada)}</td>
                      <td className="td text-right">
                        {hayDif ? (
                          <Delta valor={f.diferencia} className="font-semibold">
                            {f.diferencia > 0 ? '+' : ''}
                            {fmtCantidad(f.diferencia)}
                          </Delta>
                        ) : (
                          <span className="text-[var(--color-verde)]">✓</span>
                        )}
                      </td>
                      <td className="td text-right">
                        {hayDif && f.diferencia > 0 ? (
                          <input
                            className="campo num w-28 text-right"
                            inputMode="decimal"
                            placeholder={sugerido != null ? fmtNum(sugerido, 2) : '0'}
                            value={costos[f.ticker] ?? ''}
                            onChange={(e) =>
                              setCostos((c) => ({ ...c, [f.ticker]: e.target.value }))
                            }
                          />
                        ) : (
                          <span className="text-[var(--color-tenue)]">—</span>
                        )}
                      </td>
                      <td className="td text-right">
                        {hayDif && (
                          <Boton
                            variante={hecho ? 'fantasma' : 'neutro'}
                            onClick={() => crearAjustePosicion(f)}
                          >
                            {hecho ? 'Aplicado ✓' : f.diferencia > 0 ? 'Cargar inicial' : 'Ajustar'}
                          </Boton>
                        )}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}

        {conDiferencia.length > 1 && (
          <div className="flex justify-end border-t border-[var(--color-borde)] p-3">
            <Boton variante="primario" onClick={crearTodos}>
              Aplicar los {conDiferencia.length} ajustes con el costo sugerido
            </Boton>
          </div>
        )}
      </Panel>

      {efectivo.length > 0 && (
        <Panel
          titulo="Efectivo"
          descripcion="El saldo del broker contra el que se deriva de tus movimientos"
        >
          <div className="overflow-x-auto">
            <table className="w-full border-collapse">
              <thead>
                <tr>
                  <th className="th">Moneda</th>
                  <th className="th text-right">Según movimientos</th>
                  <th className="th text-right">Según broker</th>
                  <th className="th text-right">Diferencia</th>
                  <th className="th" />
                </tr>
              </thead>
              <tbody>
                {efectivo.map((e) => {
                  const hayDif = Math.abs(e.diferencia) > 0.01
                  const hecho = hechos.includes(`cash-${e.moneda}`)
                  return (
                    <tr key={e.moneda} className="fila">
                      <td className="td font-medium">{e.moneda}</td>
                      <td className="td num text-right">{fmtMoneda(e.calculado, e.moneda)}</td>
                      <td className="td num text-right">{fmtMoneda(e.reportado, e.moneda)}</td>
                      <td className="td text-right">
                        {hayDif ? (
                          <Delta valor={e.diferencia} className="font-semibold">
                            {fmtMoneda(e.diferencia, e.moneda)}
                          </Delta>
                        ) : (
                          <span className="text-[var(--color-verde)]">✓</span>
                        )}
                      </td>
                      <td className="td text-right">
                        {hayDif && (
                          <Boton
                            variante={hecho ? 'fantasma' : 'neutro'}
                            onClick={() => crearAjusteEfectivo(e.moneda, e.diferencia)}
                          >
                            {hecho ? 'Aplicado ✓' : 'Cargar saldo inicial'}
                          </Boton>
                        )}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
          <p className="px-4 py-3 text-xs text-[var(--color-tenue)]">
            El ajuste se registra como «saldo inicial» con fecha {fmtFecha(apertura)}. Sí cuenta
            como capital aportado para la TIR — igual que el costo de las posiciones iniciales —
            porque es plata que ya habías puesto: si no se contara, el rendimiento saldría inflado.
          </p>
        </Panel>
      )}
    </div>
  )
}
