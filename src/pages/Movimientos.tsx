import { useMemo, useState } from 'react'
import FormMovimiento, { ETIQUETA_KIND } from '../components/FormMovimiento'
import Modal from '../components/Modal'
import { Boton, Chip, Delta, Panel, Vacio } from '../components/ui'
import { COLOR_TIPO } from '../lib/instruments'
import { fmtCantidad, fmtFecha, fmtMoneda, fmtNum } from '../lib/num'
import { ordenarMovimientos } from '../lib/portfolio'
import { useStore } from '../lib/store'
import type { Movimiento, TipoMovimiento } from '../types'

const COLOR_KIND: Partial<Record<TipoMovimiento, string>> = {
  COMPRA: '#38bdf8',
  VENTA: '#fbbf24',
  POSICION_INICIAL: '#a78bfa',
  SALDO_INICIAL: '#a78bfa',
  DEPOSITO: '#34d399',
  RETIRO: '#f87171',
  DIVIDENDO: '#4ade80',
  DIVIDENDO_ESPECIE: '#4ade80',
  TRANSFERENCIA_IN: '#22d3ee',
  TRANSFERENCIA_OUT: '#fb923c',
}

export default function Movimientos() {
  const { datos, guardarMovimiento, borrarMovimiento, borrarMovimientos } = useStore()
  const [busqueda, setBusqueda] = useState('')
  const [filtroKind, setFiltroKind] = useState<'todos' | TipoMovimiento>('todos')
  const [desde, setDesde] = useState('')
  const [hasta, setHasta] = useState('')
  const [editando, setEditando] = useState<Movimiento | null>(null)
  const [creando, setCreando] = useState(false)
  const [confirmarBorrarTodo, setConfirmarBorrarTodo] = useState(false)

  const kindsPresentes = useMemo(
    () => [...new Set(datos.movimientos.map((m) => m.kind))].sort(),
    [datos.movimientos],
  )

  const filtrados = useMemo(() => {
    const q = busqueda.trim().toLowerCase()
    return ordenarMovimientos(datos.movimientos)
      .reverse()
      .filter((m) => {
        if (filtroKind !== 'todos' && m.kind !== filtroKind) return false
        if (desde && m.fecha < desde) return false
        if (hasta && m.fecha > hasta) return false
        if (!q) return true
        return (
          (m.ticker ?? '').toLowerCase().includes(q) ||
          (m.nombre ?? '').toLowerCase().includes(q) ||
          (m.descripcionOriginal ?? '').toLowerCase().includes(q) ||
          (m.notas ?? '').toLowerCase().includes(q) ||
          (m.nroTicket ?? '').includes(q)
        )
      })
  }, [datos.movimientos, busqueda, filtroKind, desde, hasta])

  const totalFiltradoARS = filtrados
    .filter((m) => m.moneda === 'ARS')
    .reduce((s, m) => s + m.total, 0)

  return (
    <div className="space-y-4">
      <Panel
        titulo={`Movimientos (${filtrados.length}${
          filtrados.length !== datos.movimientos.length ? ` de ${datos.movimientos.length}` : ''
        })`}
        descripcion="El total es el impacto en la caja, ya neto de comisiones."
        accion={
          <div className="flex gap-2">
            <Boton variante="primario" onClick={() => setCreando(true)}>
              + Nuevo
            </Boton>
            {datos.movimientos.length > 0 && (
              <Boton variante="peligro" onClick={() => setConfirmarBorrarTodo(true)}>
                Borrar todos
              </Boton>
            )}
          </div>
        }
      >
        <div className="grid gap-3 border-b border-[var(--color-borde)] p-3 sm:grid-cols-2 lg:grid-cols-4">
          <label>
            <span className="etiqueta">Buscar</span>
            <input
              className="campo"
              placeholder="ticker, nombre, nro de ticket…"
              value={busqueda}
              onChange={(e) => setBusqueda(e.target.value)}
            />
          </label>
          <label>
            <span className="etiqueta">Tipo</span>
            <select
              className="campo"
              value={filtroKind}
              onChange={(e) => setFiltroKind(e.target.value as 'todos' | TipoMovimiento)}
            >
              <option value="todos">Todos</option>
              {kindsPresentes.map((k) => (
                <option key={k} value={k}>
                  {ETIQUETA_KIND[k]}
                </option>
              ))}
            </select>
          </label>
          <label>
            <span className="etiqueta">Desde</span>
            <input
              type="date"
              className="campo"
              value={desde}
              onChange={(e) => setDesde(e.target.value)}
            />
          </label>
          <label>
            <span className="etiqueta">Hasta</span>
            <input
              type="date"
              className="campo"
              value={hasta}
              onChange={(e) => setHasta(e.target.value)}
            />
          </label>
        </div>

        {filtrados.length === 0 ? (
          <Vacio titulo="Ningún movimiento coincide con el filtro" />
        ) : (
          <div className="max-h-[70vh] overflow-auto">
            <table className="w-full border-collapse">
              <thead>
                <tr>
                  <th className="th">Fecha</th>
                  <th className="th">Movimiento</th>
                  <th className="th">Activo</th>
                  <th className="th text-right">Cantidad</th>
                  <th className="th text-right">Precio</th>
                  <th className="th text-right">Comisiones</th>
                  <th className="th text-right">Total</th>
                  <th className="th" />
                </tr>
              </thead>
              <tbody>
                {filtrados.map((m) => (
                  <tr key={m.id} className="fila">
                    <td className="td num text-[var(--color-tenue)]">{fmtFecha(m.fecha)}</td>
                    <td className="td">
                      <Chip color={COLOR_KIND[m.kind] ?? '#94a3b8'}>{ETIQUETA_KIND[m.kind]}</Chip>
                      {m.origen === 'manual' && (
                        <span
                          className="ml-1 text-[10px] text-[var(--color-tenue)]"
                          title="Cargado a mano"
                        >
                          ✎
                        </span>
                      )}
                    </td>
                    <td className="td">
                      {m.ticker ? (
                        <span className="flex items-center gap-1.5">
                          <span className="font-medium">{m.ticker}</span>
                          {m.tipo && (
                            <span
                              className="size-2 rounded-sm"
                              style={{ background: COLOR_TIPO[m.tipo] }}
                              title={m.tipo}
                            />
                          )}
                        </span>
                      ) : (
                        <span
                          className="text-[var(--color-tenue)]"
                          title={m.descripcionOriginal ?? m.notas}
                        >
                          {m.descripcionOriginal ?? m.notas ?? '—'}
                        </span>
                      )}
                    </td>
                    <td className="td num text-right">
                      {m.cantidad != null ? fmtCantidad(m.cantidad) : '—'}
                    </td>
                    <td className="td num text-right">
                      {m.precio != null ? fmtNum(m.precio, 2) : '—'}
                    </td>
                    <td className="td num text-right text-[var(--color-tenue)]">
                      {m.comisiones != null ? fmtNum(Math.abs(m.comisiones), 2) : '—'}
                    </td>
                    <td className="td text-right">
                      <Delta valor={m.total} className="font-medium">
                        {fmtMoneda(m.total, m.moneda, 2)}
                      </Delta>
                    </td>
                    <td className="td">
                      <div className="flex justify-end gap-0.5">
                        <button
                          className="rounded px-1.5 py-0.5 text-xs text-[var(--color-tenue)] hover:bg-[var(--color-panel2)] hover:text-[var(--color-texto)]"
                          onClick={() => setEditando(m)}
                          title="Editar"
                        >
                          Editar
                        </button>
                        <button
                          className="rounded px-1.5 py-0.5 text-xs text-[var(--color-tenue)] hover:bg-[#2a1620] hover:text-[var(--color-rojo)]"
                          onClick={() => borrarMovimiento(m.id)}
                          title="Borrar"
                        >
                          ✕
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <td colSpan={6} className="td text-right text-[var(--color-tenue)]">
                    Suma de los movimientos filtrados en ARS
                  </td>
                  <td className="td text-right">
                    <Delta valor={totalFiltradoARS} className="font-semibold">
                      {fmtMoneda(totalFiltradoARS, 'ARS', 2)}
                    </Delta>
                  </td>
                  <td className="td" />
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </Panel>

      <Modal
        abierto={creando || !!editando}
        titulo={editando ? 'Editar movimiento' : 'Nuevo movimiento'}
        onCerrar={() => {
          setCreando(false)
          setEditando(null)
        }}
      >
        <FormMovimiento
          inicial={editando ?? undefined}
          onGuardar={(m) => {
            guardarMovimiento(m)
            setCreando(false)
            setEditando(null)
          }}
          onCancelar={() => {
            setCreando(false)
            setEditando(null)
          }}
        />
      </Modal>

      <Modal
        abierto={confirmarBorrarTodo}
        titulo="Borrar todos los movimientos"
        ancho="max-w-md"
        onCerrar={() => setConfirmarBorrarTodo(false)}
      >
        <p className="text-sm">
          Se van a borrar los {datos.movimientos.length} movimientos guardados. Las tenencias
          importadas y los ajustes de instrumentos quedan. Esto no se puede deshacer.
        </p>
        <div className="mt-4 flex justify-end gap-2">
          <Boton variante="fantasma" onClick={() => setConfirmarBorrarTodo(false)}>
            Cancelar
          </Boton>
          <Boton
            variante="peligro"
            onClick={() => {
              borrarMovimientos(datos.movimientos.map((m) => m.id))
              setConfirmarBorrarTodo(false)
            }}
          >
            Sí, borrar todo
          </Boton>
        </div>
      </Modal>
    </div>
  )
}
