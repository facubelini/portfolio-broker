import { useMemo, useRef, useState } from 'react'
import { Aviso, Boton, Chip, Panel, Vacio } from '../components/ui'
import { ETIQUETA_TIPO, factorPrecioPorDefecto } from '../lib/instruments'
import { fmtNum } from '../lib/num'
import { parsearJSON, useCartera, useStore, type Datos } from '../lib/store'
import type { FuentePrecio, MetaInstrumento, TipoActivo } from '../types'

const TIPOS: TipoActivo[] = [
  'CEDEAR',
  'CEDEAR_ETF',
  'ACCION',
  'BONO',
  'FCI',
  'CRIPTO',
  'OTRO',
]

const FUENTES: Array<[FuentePrecio, string]> = [
  ['auto', 'Automática'],
  ['cedear', 'CEDEARs (data912 / IOL)'],
  ['accion', 'Acciones ARG'],
  ['bono', 'Bonos y letras'],
  ['binance', 'Binance (cripto)'],
  ['manual', 'Precio manual'],
]

export default function Ajustes() {
  const { datos, guardarMeta, borrarMeta, setAjustes, importarTodo, borrarTodo } = useStore()
  const { cartera } = useCartera()
  const [mensaje, setMensaje] = useState<string | undefined>()
  const [error, setError] = useState<string | undefined>()
  const [confirmar, setConfirmar] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)

  const tickers = useMemo(() => {
    const set = new Set<string>()
    for (const m of datos.movimientos) if (m.ticker) set.add(m.ticker)
    for (const t of Object.keys(datos.metas)) set.add(t)
    return [...set].sort()
  }, [datos.movimientos, datos.metas])

  const porTicker = useMemo(
    () => new Map(cartera.posiciones.map((p) => [p.ticker, p])),
    [cartera.posiciones],
  )

  const actualizar = (ticker: string, cambio: Partial<MetaInstrumento>) => {
    const actual: MetaInstrumento = datos.metas[ticker] ?? { ticker }
    guardarMeta({ ...actual, ...cambio, ticker })
  }

  const exportar = () => {
    const blob = new Blob([JSON.stringify(datos, null, 2)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `portfolio-broker_backup_${new Date().toISOString().slice(0, 10)}.json`
    a.click()
    URL.revokeObjectURL(url)
    setMensaje('Backup descargado.')
    setError(undefined)
  }

  const importar = async (file: File) => {
    setMensaje(undefined)
    setError(undefined)
    try {
      const parsed = parsearJSON<Partial<Datos>>(await file.text())
      if (!Array.isArray(parsed.movimientos)) {
        setError('El archivo no tiene un array "movimientos": no parece un backup de esta app.')
        return
      }
      importarTodo(parsed as Datos)
      setMensaje(`Backup restaurado: ${parsed.movimientos.length} movimientos.`)
    } catch (e) {
      setError(e instanceof Error ? `No pude leer el backup: ${e.message}` : 'Backup inválido.')
    } finally {
      if (inputRef.current) inputRef.current.value = ''
    }
  }

  return (
    <div className="space-y-4">
      <Panel titulo="Preferencias">
        <div className="space-y-3 p-4">
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={datos.ajustes.autoRefresh}
              onChange={(e) => setAjustes({ autoRefresh: e.target.checked })}
            />
            Actualizar cotizaciones automáticamente cada minuto
          </label>
        </div>
      </Panel>

      <Panel
        titulo="Instrumentos"
        descripcion="Corregí la clase de activo, elegí de dónde sale el precio o fijalo a mano."
      >
        {tickers.length === 0 ? (
          <Vacio titulo="Todavía no hay instrumentos" />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse">
              <thead>
                <tr>
                  <th className="th">Ticker</th>
                  <th className="th">Clase</th>
                  <th className="th">Fuente del precio</th>
                  <th className="th">Símbolo Binance</th>
                  <th className="th text-right">Precio manual</th>
                  <th className="th text-right">Divisor</th>
                  <th className="th text-right">Precio en uso</th>
                  <th className="th" />
                </tr>
              </thead>
              <tbody>
                {tickers.map((t) => {
                  const meta = datos.metas[t]
                  const pos = porTicker.get(t)
                  const tipo = meta?.tipo ?? pos?.tipo ?? 'OTRO'
                  const fuente = meta?.fuente ?? 'auto'
                  return (
                    <tr key={t} className="fila">
                      <td className="td">
                        <span className="font-semibold">{t}</span>
                        {pos && pos.cantidad > 1e-9 && (
                          <Chip className="ml-1.5 text-[var(--color-tenue)]">en cartera</Chip>
                        )}
                      </td>
                      <td className="td">
                        <select
                          className="campo w-32"
                          value={tipo}
                          onChange={(e) =>
                            actualizar(t, { tipo: e.target.value as TipoActivo })
                          }
                        >
                          {TIPOS.map((x) => (
                            <option key={x} value={x}>
                              {ETIQUETA_TIPO[x]}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="td">
                        <select
                          className="campo w-44"
                          value={fuente}
                          onChange={(e) =>
                            actualizar(t, { fuente: e.target.value as FuentePrecio })
                          }
                        >
                          {FUENTES.map(([v, txt]) => (
                            <option key={v} value={v}>
                              {txt}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="td">
                        <input
                          className="campo w-28 uppercase"
                          placeholder={`${t}USDT`}
                          value={meta?.simboloBinance ?? ''}
                          onChange={(e) =>
                            actualizar(t, {
                              simboloBinance: e.target.value.toUpperCase() || undefined,
                            })
                          }
                        />
                      </td>
                      <td className="td">
                        <input
                          className="campo num w-28 text-right"
                          inputMode="decimal"
                          placeholder="—"
                          value={meta?.precioManual?.toString() ?? ''}
                          onChange={(e) => {
                            const n = Number(e.target.value.replace(',', '.'))
                            actualizar(t, {
                              precioManual: Number.isFinite(n) && n > 0 ? n : undefined,
                            })
                          }}
                        />
                      </td>
                      <td className="td">
                        <input
                          className="campo num w-20 text-right"
                          inputMode="decimal"
                          placeholder={String(factorPrecioPorDefecto(tipo))}
                          value={meta?.factorPrecio?.toString() ?? ''}
                          onChange={(e) => {
                            const n = Number(e.target.value.replace(',', '.'))
                            actualizar(t, {
                              factorPrecio: Number.isFinite(n) && n > 0 ? n : undefined,
                            })
                          }}
                        />
                      </td>
                      <td className="td num text-right">
                        {pos?.precioActual != null ? fmtNum(pos.precioActual, 2) : '—'}
                        {pos?.fuentePrecio === 'ninguna' && (
                          <span className="ml-1 text-[var(--color-ambar)]" title="Sin cotización">
                            ⚠
                          </span>
                        )}
                      </td>
                      <td className="td text-right">
                        {meta && (
                          <button
                            className="rounded px-1.5 py-0.5 text-xs text-[var(--color-tenue)] hover:text-[var(--color-texto)]"
                            onClick={() => borrarMeta(t)}
                            title="Volver a los valores automáticos"
                          >
                            Reset
                          </button>
                        )}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
        <p className="px-4 py-3 text-xs text-[var(--color-tenue)]">
          El <strong>divisor</strong> se aplica al precio de mercado: vale 100 para bonos y letras,
          que cotizan por cada 100 nominales. Para cripto, poné la clase «Cripto» y el par de
          Binance (por ejemplo <code>BTCUSDT</code>).
        </p>
      </Panel>

      <Panel
        titulo="Backup y datos"
        descripcion="Todo vive en el localStorage de este navegador. Si lo borrás, se pierde."
      >
        <div className="space-y-3 p-4">
          <div className="flex flex-wrap gap-2">
            <Boton variante="neutro" onClick={exportar}>
              Descargar backup JSON
            </Boton>
            <Boton variante="neutro" onClick={() => inputRef.current?.click()}>
              Restaurar backup
            </Boton>
            <input
              ref={inputRef}
              type="file"
              accept=".json,application/json"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0]
                if (f) void importar(f)
              }}
            />
            <Boton variante="peligro" className="ml-auto" onClick={() => setConfirmar(true)}>
              Borrar todos los datos
            </Boton>
          </div>

          <div className="grid gap-2 text-xs text-[var(--color-tenue)] sm:grid-cols-3">
            <p>{datos.movimientos.length} movimientos</p>
            <p>{Object.keys(datos.metas).length} instrumentos configurados</p>
            <p>{datos.snapshots.length} reportes de tenencias</p>
          </div>

          {mensaje && <Aviso tono="ok">{mensaje}</Aviso>}
          {error && <Aviso tono="error">{error}</Aviso>}

          {confirmar && (
            <Aviso tono="error">
              <p className="mb-2">
                Esto borra movimientos, instrumentos y reportes. Descargá el backup antes si no
                estás seguro.
              </p>
              <div className="flex gap-2">
                <Boton variante="fantasma" onClick={() => setConfirmar(false)}>
                  Cancelar
                </Boton>
                <Boton
                  variante="peligro"
                  onClick={() => {
                    borrarTodo()
                    setConfirmar(false)
                    setMensaje('Datos borrados.')
                  }}
                >
                  Sí, borrar todo
                </Boton>
              </div>
            </Aviso>
          )}
        </div>
      </Panel>
    </div>
  )
}
