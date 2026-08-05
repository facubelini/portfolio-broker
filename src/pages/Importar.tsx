import { useCallback, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import ConexionIOL from '../components/ConexionIOL'
import { ETIQUETA_KIND } from '../components/FormMovimiento'
import { Aviso, Boton, Chip, Delta, Panel } from '../components/ui'
import {
  detectarTipoArchivo,
  fechaDesdeNombre,
  parsearMovimientos,
  parsearSnapshot,
} from '../lib/brokerCsv'
import { COLOR_TIPO, ETIQUETA_TIPO, inferirFactoresPrecio } from '../lib/instruments'
import { operacionesAMovimientos } from '../lib/iolImport'
import { fmtCantidad, fmtFecha, fmtMoneda } from '../lib/num'
import { useStore } from '../lib/store'
import type { ActivoIOL, OperacionIOL } from '../lib/iol'
import type { Movimiento, Snapshot, TipoActivo } from '../types'

interface Pendiente {
  nombreArchivo: string
  movimientos: Movimiento[]
  snapshot?: Snapshot
  errores: string[]
  avisos: string[]
  filasLeidas: number
  crudoIOL?: unknown
}

export default function Importar() {
  const { datos, agregarMovimientos, agregarSnapshot, guardarMeta } = useStore()
  const [pendiente, setPendiente] = useState<Pendiente | null>(null)
  const [resultado, setResultado] = useState<string | null>(null)
  const [arrastrando, setArrastrando] = useState(false)
  const [sobrescribir, setSobrescribir] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)

  /** Clasifica un símbolo usando lo que ya sabemos de otros movimientos. */
  const clasificar = useCallback(
    (simbolo: string): { tipo: TipoActivo; nombre?: string } => {
      const meta = datos.metas[simbolo]
      if (meta?.tipo) return { tipo: meta.tipo, nombre: meta.nombre }
      const previo = datos.movimientos.find((m) => m.ticker === simbolo && m.tipo)
      if (previo?.tipo) return { tipo: previo.tipo, nombre: previo.nombre }
      return { tipo: 'CEDEAR' }
    },
    [datos.metas, datos.movimientos],
  )

  const procesarArchivos = useCallback(async (files: FileList | File[]) => {
    setResultado(null)
    const lista = [...files]
    const movimientos: Movimiento[] = []
    const errores: string[] = []
    const avisos: string[] = []
    let snapshot: Snapshot | undefined
    let filasLeidas = 0
    const nombres: string[] = []

    for (const file of lista) {
      nombres.push(file.name)
      let texto: string
      try {
        texto = await file.text()
      } catch {
        errores.push(`No pude leer "${file.name}".`)
        continue
      }

      const tipo = detectarTipoArchivo(texto)
      if (tipo === 'movimientos') {
        const r = parsearMovimientos(texto)
        movimientos.push(...r.movimientos)
        errores.push(...r.errores.map((e) => `${file.name}: ${e}`))
        avisos.push(...r.avisos.map((a) => `${file.name}: ${a}`))
        filasLeidas += r.filasLeidas
      } else if (tipo === 'snapshot') {
        const r = parsearSnapshot(texto, file.name)
        errores.push(...r.errores.map((e) => `${file.name}: ${e}`))
        if (r.snapshot) {
          snapshot = r.snapshot
          if (!fechaDesdeNombre(file.name)) {
            avisos.push(
              `${file.name}: no pude sacar la fecha del nombre del archivo, usé la de hoy. Podés corregirla en Conciliación.`,
            )
          }
        }
      } else {
        errores.push(
          `${file.name}: no reconocí el formato. Esperaba el CSV de movimientos (con columna "tipoOperacion") o el de tenencias (con "instrumento;cantidad;precio").`,
        )
      }
    }

    setPendiente({
      nombreArchivo: nombres.join(', '),
      movimientos,
      snapshot,
      errores,
      avisos,
      filasLeidas,
    })
  }, [])

  const confirmar = () => {
    if (!pendiente) return
    const partes: string[] = []
    if (pendiente.movimientos.length) {
      const r = agregarMovimientos(pendiente.movimientos, sobrescribir)
      partes.push(
        `${r.agregados} movimiento(s) nuevo(s)`,
        r.actualizados ? `${r.actualizados} actualizado(s)` : '',
        r.duplicados ? `${r.duplicados} ya existente(s) omitido(s)` : '',
      )
    }
    if (pendiente.snapshot) {
      agregarSnapshot(pendiente.snapshot)
      partes.push(`tenencias al ${fmtFecha(pendiente.snapshot.fecha)} guardadas`)

      // El reporte trae cantidad, precio y total: de ahí sale el divisor real
      // de cada instrumento (1 para acciones, 100 para bonos, 1000 para FCI).
      const factores = inferirFactoresPrecio(pendiente.snapshot.filas.filter((f) => !f.esEfectivo))
      const factoresNuevos = Object.entries(factores).filter(
        ([ticker, factor]) => datos.metas[ticker]?.factorPrecio !== factor,
      )
      for (const [ticker, factor] of factoresNuevos) {
        guardarMeta({ ...(datos.metas[ticker] ?? { ticker }), ticker, factorPrecio: factor })
      }
      const noTriviales = factoresNuevos.filter(([, f]) => f !== 1)
      if (noTriviales.length) {
        partes.push(
          `divisor de precio deducido para ${noTriviales.map(([t, f]) => `${t} (÷${f})`).join(', ')}`,
        )
      }
    }
    setResultado(partes.filter(Boolean).join(' · '))
    setPendiente(null)
    if (inputRef.current) inputRef.current.value = ''
  }

  const recibirOperacionesIOL = (ops: OperacionIOL[]) => {
    const r = operacionesAMovimientos(ops, clasificar)
    setResultado(null)
    setPendiente({
      nombreArchivo: `IOL — ${ops.length} operación(es)`,
      movimientos: r.movimientos,
      errores: [],
      avisos: r.avisos,
      filasLeidas: ops.length,
      crudoIOL: ops[0]?.crudo,
    })
  }

  const recibirPortafolioIOL = (activos: ActivoIOL[]) => {
    const snapshot: Snapshot = {
      id: `snap-iol-${new Date().toISOString().slice(0, 10)}`,
      fecha: new Date().toISOString().slice(0, 10),
      origen: 'app',
      filas: activos
        .filter((a) => a.simbolo && (a.cantidad ?? 0) !== 0)
        .map((a) => ({
          instrumentoRaw: `${a.descripcion ?? a.simbolo} (${a.simbolo})`,
          ticker: a.simbolo,
          nombre: a.descripcion ?? a.simbolo,
          cantidad: a.cantidad ?? 0,
          precio: a.ultimoPrecio ?? 0,
          moneda: (a.moneda ?? '').toLowerCase().includes('dolar') ? 'USD' : 'ARS',
          total: a.valorizado ?? (a.cantidad ?? 0) * (a.ultimoPrecio ?? 0),
          esEfectivo: false,
        })),
    }
    setResultado(null)
    setPendiente({
      nombreArchivo: `IOL — ${snapshot.filas.length} tenencia(s)`,
      movimientos: [],
      snapshot,
      errores: [],
      avisos: [],
      filasLeidas: snapshot.filas.length,
      crudoIOL: activos[0],
    })
  }

  const yaExisten = new Set(datos.movimientos.map((m) => m.id))
  const nuevos = pendiente?.movimientos.filter((m) => !yaExisten.has(m.id)) ?? []
  const dups = (pendiente?.movimientos.length ?? 0) - nuevos.length

  return (
    <div className="space-y-4">
      <Panel
        titulo="Importar desde archivos del broker"
        descripcion="Acepta el CSV de movimientos y el de tenencias. Podés soltar los dos juntos."
      >
        <div className="p-4">
          <div
            onDragOver={(e) => {
              e.preventDefault()
              setArrastrando(true)
            }}
            onDragLeave={() => setArrastrando(false)}
            onDrop={(e) => {
              e.preventDefault()
              setArrastrando(false)
              if (e.dataTransfer.files.length) void procesarArchivos(e.dataTransfer.files)
            }}
            onClick={() => inputRef.current?.click()}
            className={`cursor-pointer rounded-xl border-2 border-dashed px-6 py-10 text-center transition ${
              arrastrando
                ? 'border-[var(--color-acento)] bg-[var(--color-acento)]/5'
                : 'border-[var(--color-borde)] hover:border-[#3a4870]'
            }`}
          >
            <p className="text-2xl">📄</p>
            <p className="mt-2 text-sm font-medium">
              Soltá acá tus CSV o hacé clic para elegirlos
            </p>
            <p className="mt-1 text-xs text-[var(--color-tenue)]">
              <code>movimientos_cuenta.csv</code> y{' '}
              <code>portfolio_report_AAAAMMDD.csv</code> — separados por punto y coma, con números
              en formato argentino
            </p>
          </div>
          <input
            ref={inputRef}
            type="file"
            accept=".csv,text/csv"
            multiple
            className="hidden"
            onChange={(e) => {
              if (e.target.files?.length) void procesarArchivos(e.target.files)
            }}
          />

          {resultado && (
            <div className="mt-3">
              <Aviso tono="ok">
                Listo: {resultado}.{' '}
                <Link to="/conciliacion" className="underline">
                  Revisá la conciliación
                </Link>{' '}
                para chequear que las cantidades cuadren.
              </Aviso>
            </div>
          )}
        </div>
      </Panel>

      {pendiente && (
        <Panel
          titulo={`Previsualización — ${pendiente.nombreArchivo}`}
          descripcion="Nada se guarda hasta que confirmes."
          accion={
            <div className="flex gap-2">
              <Boton variante="fantasma" onClick={() => setPendiente(null)}>
                Descartar
              </Boton>
              <Boton
                variante="primario"
                onClick={confirmar}
                disabled={!nuevos.length && !pendiente.snapshot && !sobrescribir}
              >
                Confirmar import
              </Boton>
            </div>
          }
        >
          <div className="space-y-3 p-4">
            {pendiente.errores.map((e) => (
              <Aviso key={e} tono="error">
                {e}
              </Aviso>
            ))}
            {pendiente.avisos.slice(0, 6).map((a) => (
              <Aviso key={a} tono="alerta">
                {a}
              </Aviso>
            ))}
            {pendiente.avisos.length > 6 && (
              <p className="text-xs text-[var(--color-tenue)]">
                …y {pendiente.avisos.length - 6} aviso(s) más del mismo tipo.
              </p>
            )}

            {pendiente.movimientos.length > 0 && (
              <>
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  <Chip color="#34d399">{nuevos.length} nuevos</Chip>
                  {dups > 0 && <Chip color="#fbbf24">{dups} ya cargados</Chip>}
                  <Chip>{pendiente.filasLeidas} filas leídas</Chip>
                  {dups > 0 && (
                    <label className="ml-auto flex items-center gap-2 text-xs text-[var(--color-tenue)]">
                      <input
                        type="checkbox"
                        checked={sobrescribir}
                        onChange={(e) => setSobrescribir(e.target.checked)}
                      />
                      Sobrescribir los que ya existen
                    </label>
                  )}
                </div>

                <div className="max-h-80 overflow-auto rounded-lg border border-[var(--color-borde)]">
                  <table className="w-full border-collapse">
                    <thead>
                      <tr>
                        <th className="th">Fecha</th>
                        <th className="th">Movimiento</th>
                        <th className="th">Activo</th>
                        <th className="th text-right">Cantidad</th>
                        <th className="th text-right">Total</th>
                        <th className="th" />
                      </tr>
                    </thead>
                    <tbody>
                      {pendiente.movimientos.slice(0, 200).map((m) => {
                        const dup = yaExisten.has(m.id)
                        return (
                          <tr key={m.id} className={`fila ${dup ? 'opacity-40' : ''}`}>
                            <td className="td num">{fmtFecha(m.fecha)}</td>
                            <td className="td text-xs">{ETIQUETA_KIND[m.kind]}</td>
                            <td className="td">
                              {m.ticker ? (
                                <span className="flex items-center gap-1.5">
                                  <span className="font-medium">{m.ticker}</span>
                                  {m.tipo && (
                                    <Chip color={COLOR_TIPO[m.tipo]}>
                                      {ETIQUETA_TIPO[m.tipo]}
                                    </Chip>
                                  )}
                                </span>
                              ) : (
                                <span className="text-xs text-[var(--color-tenue)]">
                                  {m.descripcionOriginal ?? '—'}
                                </span>
                              )}
                            </td>
                            <td className="td num text-right">
                              {m.cantidad != null ? fmtCantidad(m.cantidad) : '—'}
                            </td>
                            <td className="td text-right">
                              <Delta valor={m.total}>{fmtMoneda(m.total, m.moneda, 2)}</Delta>
                            </td>
                            <td className="td text-xs text-[var(--color-tenue)]">
                              {dup ? 'duplicado' : ''}
                            </td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
                {pendiente.movimientos.length > 200 && (
                  <p className="text-xs text-[var(--color-tenue)]">
                    Se muestran las primeras 200 filas de {pendiente.movimientos.length}. Al
                    confirmar se importan todas.
                  </p>
                )}
              </>
            )}

            {pendiente.snapshot && (
              <div>
                <p className="mb-2 text-sm">
                  Tenencias al <strong>{fmtFecha(pendiente.snapshot.fecha)}</strong> —{' '}
                  {pendiente.snapshot.filas.length} líneas
                </p>
                <div className="max-h-64 overflow-auto rounded-lg border border-[var(--color-borde)]">
                  <table className="w-full border-collapse">
                    <thead>
                      <tr>
                        <th className="th">Instrumento</th>
                        <th className="th text-right">Cantidad</th>
                        <th className="th text-right">Precio</th>
                        <th className="th text-right">Total</th>
                      </tr>
                    </thead>
                    <tbody>
                      {pendiente.snapshot.filas.map((f, i) => (
                        <tr key={`${f.instrumentoRaw}-${i}`} className="fila">
                          <td className="td">
                            {f.ticker ? (
                              <span className="font-medium">{f.ticker}</span>
                            ) : (
                              <span className="text-[var(--color-tenue)]">{f.nombre}</span>
                            )}
                          </td>
                          <td className="td num text-right">{fmtCantidad(f.cantidad)}</td>
                          <td className="td num text-right">{fmtMoneda(f.precio, f.moneda, 2)}</td>
                          <td className="td num text-right">{fmtMoneda(f.total, f.moneda, 2)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {pendiente.crudoIOL != null && (
              <details className="rounded-lg border border-[var(--color-borde)] p-3">
                <summary className="cursor-pointer text-xs text-[var(--color-tenue)]">
                  Ver el JSON crudo de la primera fila que devolvió IOL (útil si algún campo quedó
                  vacío)
                </summary>
                <pre className="mt-2 max-h-60 overflow-auto text-[11px] leading-relaxed text-[var(--color-tenue)]">
                  {JSON.stringify(pendiente.crudoIOL, null, 2)}
                </pre>
              </details>
            )}
          </div>
        </Panel>
      )}

      <ConexionIOL
        onOperaciones={recibirOperacionesIOL}
        onPortafolio={recibirPortafolioIOL}
      />

      <Panel titulo="Cómo se interpreta cada tipo de operación">
        <div className="overflow-x-auto p-4">
          <table className="w-full text-sm">
            <tbody className="align-top">
              {[
                ['Compra / Compra Trading / Compra Dólar MEP', 'Compra: suma tenencia y resta efectivo'],
                ['Venta / Venta Trading', 'Venta: resta tenencia por FIFO y suma efectivo'],
                ['Liquidación Suscripción FCI', 'Compra de cuotapartes del fondo'],
                ['Recibo De Cobro', 'Depósito de efectivo (cuenta para la TIR)'],
                ['Orden De Pago', 'Extracción de efectivo'],
                [
                  'Colocador Caución Contado / Término',
                  'Las dos patas se registran como movimientos de caja: la diferencia queda como interés ganado',
                ],
                [
                  'Dividendos',
                  'Renta en efectivo, neta de retenciones',
                ],
                [
                  'Dividendos En Especie',
                  'Sólo impacta la retención: la especie entra por la fila de «Nota De Crédito Conversión»',
                ],
                ['Nota De Crédito / Débito Conversión', 'Ajuste de saldo en la moneda indicada'],
              ].map(([op, que]) => (
                <tr key={op} className="border-b border-[var(--color-borde)]/50">
                  <td className="py-2 pr-4 font-mono text-xs">{op}</td>
                  <td className="py-2 text-[var(--color-tenue)]">{que}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="mt-3 text-xs text-[var(--color-tenue)]">
            El costo de cada lote sale del campo <code>total</code>, o sea del efectivo realmente
            desembolsado, con comisiones, derechos de mercado e IVA incluidos. Por eso los bonos —
            que cotizan por cada 100 nominales — quedan bien sin ninguna corrección extra.
          </p>
        </div>
      </Panel>
    </div>
  )
}
