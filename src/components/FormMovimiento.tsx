import { useEffect, useMemo, useState } from 'react'
import { Aviso, Boton } from '../components/ui'
import { ETIQUETA_TIPO } from '../lib/instruments'
import { fmtMoneda, hoyISO, round } from '../lib/num'
import type {
  Moneda,
  Movimiento,
  TipoActivo,
  TipoMovimiento,
} from '../types'

export const ETIQUETA_KIND: Record<TipoMovimiento, string> = {
  COMPRA: 'Compra',
  VENTA: 'Venta',
  POSICION_INICIAL: 'Posición inicial',
  SALDO_INICIAL: 'Saldo inicial de efectivo',
  TRANSFERENCIA_IN: 'Ingreso de activo (transferencia)',
  TRANSFERENCIA_OUT: 'Egreso de activo (transferencia)',
  DEPOSITO: 'Depósito de efectivo',
  RETIRO: 'Extracción de efectivo',
  DIVIDENDO: 'Dividendo / renta',
  DIVIDENDO_ESPECIE: 'Dividendo en especie',
  CAUCION_COLOCACION: 'Caución — colocación',
  CAUCION_LIQUIDACION: 'Caución — liquidación',
  AJUSTE_CASH: 'Ajuste de efectivo',
  OTRO: 'Otro',
}

const KINDS_CON_ACTIVO: TipoMovimiento[] = [
  'COMPRA',
  'VENTA',
  'POSICION_INICIAL',
  'TRANSFERENCIA_IN',
  'TRANSFERENCIA_OUT',
]

const KINDS_SOLO_CAJA: TipoMovimiento[] = [
  'DEPOSITO',
  'RETIRO',
  'SALDO_INICIAL',
  'DIVIDENDO',
  'DIVIDENDO_ESPECIE',
  'CAUCION_COLOCACION',
  'CAUCION_LIQUIDACION',
  'AJUSTE_CASH',
  'OTRO',
]

const TIPOS: TipoActivo[] = [
  'CEDEAR',
  'CEDEAR_ETF',
  'ACCION',
  'BONO',
  'FCI',
  'CRIPTO',
  'OTRO',
]

interface Props {
  inicial?: Movimiento
  onGuardar: (m: Movimiento) => void
  onCancelar: () => void
}

function nuevoId(): string {
  return `man-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
}

export default function FormMovimiento({ inicial, onGuardar, onCancelar }: Props) {
  const [fecha, setFecha] = useState(inicial?.fecha ?? hoyISO())
  const [kind, setKind] = useState<TipoMovimiento>(inicial?.kind ?? 'COMPRA')
  const [ticker, setTicker] = useState(inicial?.ticker ?? '')
  const [nombre, setNombre] = useState(inicial?.nombre ?? '')
  const [tipo, setTipo] = useState<TipoActivo>(inicial?.tipo ?? 'CEDEAR')
  const [moneda, setMoneda] = useState<Moneda>(inicial?.moneda ?? 'ARS')
  const [cantidad, setCantidad] = useState(inicial?.cantidad?.toString() ?? '')
  const [precio, setPrecio] = useState(inicial?.precio?.toString() ?? '')
  const [comisiones, setComisiones] = useState(
    inicial?.comisiones != null ? Math.abs(inicial.comisiones).toString() : '',
  )
  const [total, setTotal] = useState(inicial?.total?.toString() ?? '')
  const [totalEditado, setTotalEditado] = useState(!!inicial)
  const [notas, setNotas] = useState(inicial?.notas ?? '')
  const [error, setError] = useState<string | undefined>()

  const conActivo = KINDS_CON_ACTIVO.includes(kind)
  const esOperacion = kind === 'COMPRA' || kind === 'VENTA'
  const esTransferencia = kind === 'TRANSFERENCIA_IN' || kind === 'TRANSFERENCIA_OUT'
  const esInicial = kind === 'POSICION_INICIAL'

  const nCantidad = Number(cantidad.replace(',', '.'))
  const nPrecio = Number(precio.replace(',', '.'))
  const nComisiones = Math.abs(Number(comisiones.replace(',', '.')) || 0)

  /** Total sugerido a partir de cantidad × precio ± comisiones. */
  const totalSugerido = useMemo(() => {
    if (!esOperacion) return undefined
    if (!Number.isFinite(nCantidad) || !Number.isFinite(nPrecio)) return undefined
    if (nCantidad <= 0 || nPrecio <= 0) return undefined
    const bruto = nCantidad * nPrecio
    return round(kind === 'COMPRA' ? -(bruto + nComisiones) : bruto - nComisiones, 6)
  }, [esOperacion, kind, nCantidad, nPrecio, nComisiones])

  useEffect(() => {
    if (!totalEditado && totalSugerido != null) setTotal(String(totalSugerido))
  }, [totalSugerido, totalEditado])

  // Las transferencias de activos y la posición inicial no mueven la caja.
  useEffect(() => {
    if (esTransferencia || esInicial) {
      setTotal('0')
      setTotalEditado(true)
    }
  }, [esTransferencia, esInicial])

  const guardar = () => {
    setError(undefined)

    if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha)) return setError('La fecha no es válida.')

    const nTotal = Number(total.replace(',', '.'))
    if (!Number.isFinite(nTotal)) return setError('El total no es un número válido.')

    if (conActivo) {
      if (!ticker.trim()) return setError('Hace falta el ticker del activo.')
      if (!Number.isFinite(nCantidad) || nCantidad <= 0)
        return setError('La cantidad tiene que ser mayor a cero.')
      if (esInicial && (!Number.isFinite(nPrecio) || nPrecio <= 0))
        return setError('En una posición inicial el precio es el costo unitario y es obligatorio.')
    }

    if (kind === 'COMPRA' && nTotal > 0)
      return setError('En una compra el total tiene que ser negativo (sale plata).')
    if (kind === 'VENTA' && nTotal < 0)
      return setError('En una venta el total tiene que ser positivo (entra plata).')
    if (kind === 'DEPOSITO' && nTotal <= 0)
      return setError('Un depósito tiene que ser positivo.')
    if (kind === 'RETIRO' && nTotal >= 0)
      return setError('Una extracción tiene que ser negativa.')

    const t = ticker.trim().toUpperCase()

    onGuardar({
      id: inicial?.id ?? nuevoId(),
      fecha,
      kind,
      ticker: conActivo ? t : undefined,
      nombre: conActivo ? nombre.trim() || t : undefined,
      tipo: conActivo ? tipo : undefined,
      moneda,
      cantidad: conActivo ? round(nCantidad, 8) : undefined,
      precio: Number.isFinite(nPrecio) && nPrecio > 0 ? round(nPrecio, 8) : undefined,
      comisiones: nComisiones > 0 ? -nComisiones : undefined,
      total: round(nTotal, 6),
      notas: notas.trim() || undefined,
      origen: inicial?.origen === 'broker' ? 'broker' : 'manual',
      nroTicket: inicial?.nroTicket,
      nroComprobante: inicial?.nroComprobante,
      descripcionOriginal: inicial?.descripcionOriginal,
    })
  }

  return (
    <div className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <label>
          <span className="etiqueta">Fecha</span>
          <input
            type="date"
            className="campo"
            value={fecha}
            onChange={(e) => setFecha(e.target.value)}
          />
        </label>
        <label>
          <span className="etiqueta">Tipo de movimiento</span>
          <select
            className="campo"
            value={kind}
            onChange={(e) => {
              setKind(e.target.value as TipoMovimiento)
              setTotalEditado(false)
            }}
          >
            <optgroup label="Con activo">
              {KINDS_CON_ACTIVO.map((k) => (
                <option key={k} value={k}>
                  {ETIQUETA_KIND[k]}
                </option>
              ))}
            </optgroup>
            <optgroup label="Sólo efectivo">
              {KINDS_SOLO_CAJA.map((k) => (
                <option key={k} value={k}>
                  {ETIQUETA_KIND[k]}
                </option>
              ))}
            </optgroup>
          </select>
        </label>
      </div>

      {conActivo && (
        <div className="grid gap-3 sm:grid-cols-3">
          <label>
            <span className="etiqueta">Ticker</span>
            <input
              className="campo uppercase"
              placeholder="NVDA / BTC / AL30"
              value={ticker}
              onChange={(e) => setTicker(e.target.value)}
            />
          </label>
          <label className="sm:col-span-2">
            <span className="etiqueta">Nombre (opcional)</span>
            <input
              className="campo"
              placeholder="CEDEAR NVIDIA CORPORATION"
              value={nombre}
              onChange={(e) => setNombre(e.target.value)}
            />
          </label>
          <label>
            <span className="etiqueta">Clase de activo</span>
            <select
              className="campo"
              value={tipo}
              onChange={(e) => setTipo(e.target.value as TipoActivo)}
            >
              {TIPOS.map((t) => (
                <option key={t} value={t}>
                  {ETIQUETA_TIPO[t]}
                </option>
              ))}
            </select>
          </label>
          <label>
            <span className="etiqueta">Cantidad</span>
            <input
              className="campo num"
              inputMode="decimal"
              placeholder="10"
              value={cantidad}
              onChange={(e) => setCantidad(e.target.value)}
            />
          </label>
          <label>
            <span className="etiqueta">
              {esInicial ? 'Costo unitario' : 'Precio unitario'}
            </span>
            <input
              className="campo num"
              inputMode="decimal"
              placeholder="12345,67"
              value={precio}
              onChange={(e) => setPrecio(e.target.value)}
            />
          </label>
        </div>
      )}

      <div className="grid gap-3 sm:grid-cols-3">
        <label>
          <span className="etiqueta">Moneda</span>
          <select
            className="campo"
            value={moneda}
            onChange={(e) => setMoneda(e.target.value as Moneda)}
          >
            <option value="ARS">ARS — pesos</option>
            <option value="USD">USD — dólares</option>
            <option value="EXT">EXT — exterior</option>
          </select>
        </label>
        {esOperacion && (
          <label>
            <span className="etiqueta">Comisiones y gastos</span>
            <input
              className="campo num"
              inputMode="decimal"
              placeholder="0"
              value={comisiones}
              onChange={(e) => {
                setComisiones(e.target.value)
                setTotalEditado(false)
              }}
            />
          </label>
        )}
        <label>
          <span className="etiqueta">Total (impacto en la caja)</span>
          <input
            className="campo num"
            inputMode="decimal"
            placeholder="-123456,78"
            value={total}
            disabled={esTransferencia || esInicial}
            onChange={(e) => {
              setTotal(e.target.value)
              setTotalEditado(true)
            }}
          />
        </label>
      </div>

      {esOperacion && totalSugerido != null && (
        <p className="text-xs text-[var(--color-tenue)]">
          Sugerido: {fmtMoneda(totalSugerido, moneda)}{' '}
          {totalEditado && (
            <button
              type="button"
              className="underline hover:text-[var(--color-texto)]"
              onClick={() => {
                setTotal(String(totalSugerido))
                setTotalEditado(false)
              }}
            >
              usar
            </button>
          )}
        </p>
      )}

      {(esTransferencia || esInicial) && (
        <Aviso tono="info">
          {esInicial
            ? 'Una posición inicial suma tenencia con el costo unitario que indiques, sin tocar el efectivo. Se usa para cargar lo que ya tenías antes de que arranque tu historial.'
            : 'Las transferencias de activos mueven la tenencia sin mover efectivo. Sirven para cripto que entra o sale de un exchange.'}
        </Aviso>
      )}

      <label>
        <span className="etiqueta">Notas (opcional)</span>
        <input
          className="campo"
          value={notas}
          onChange={(e) => setNotas(e.target.value)}
          placeholder="Lo que quieras recordar de esta operación"
        />
      </label>

      {error && <Aviso tono="error">{error}</Aviso>}

      <div className="flex justify-end gap-2 pt-1">
        <Boton variante="fantasma" onClick={onCancelar}>
          Cancelar
        </Boton>
        <Boton variante="primario" onClick={guardar}>
          {inicial ? 'Guardar cambios' : 'Agregar movimiento'}
        </Boton>
      </div>
    </div>
  )
}
