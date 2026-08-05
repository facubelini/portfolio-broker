import { Fragment, useMemo, useState } from 'react'
import { Boton, Chip, Delta, Panel, Vacio, VariacionPct } from '../components/ui'
import { COLOR_TIPO, ETIQUETA_TIPO } from '../lib/instruments'
import {
  fmtCantidad,
  fmtFecha,
  fmtMoneda,
  fmtNum,
  fmtPct,
} from '../lib/num'
import { useCartera, useStore } from '../lib/store'
import type { Posicion } from '../types'

type Columna =
  | 'ticker'
  | 'cantidad'
  | 'costoUnitario'
  | 'precioActual'
  | 'variacionDia'
  | 'valorActual'
  | 'plNoRealizado'
  | 'plNoRealizadoPct'
  | 'peso'
  | 'plRealizado'

const ETIQUETA_FUENTE: Record<string, string> = {
  cedear: 'CEDEAR',
  accion: 'acciones ARG',
  bono: 'bonos',
  binance: 'Binance',
  manual: 'manual',
  ninguna: 'último operado',
  auto: 'auto',
}

function csvDePosiciones(posiciones: Posicion[]): string {
  const cab = [
    'ticker',
    'nombre',
    'tipo',
    'moneda',
    'cantidad',
    'costo_unitario',
    'costo_total',
    'precio_actual',
    'valor_actual',
    'pl_no_realizado',
    'pl_no_realizado_pct',
    'peso_pct',
    'pl_realizado',
  ]
  const filas = posiciones.map((p) =>
    [
      p.ticker,
      `"${p.nombre.replace(/"/g, '""')}"`,
      p.tipo,
      p.moneda,
      p.cantidad,
      p.costoUnitario,
      p.costoTotal,
      p.precioActual ?? '',
      p.valorActual ?? '',
      p.plNoRealizado ?? '',
      p.plNoRealizadoPct ?? '',
      p.peso ?? '',
      p.plRealizado,
    ].join(','),
  )
  return [cab.join(','), ...filas].join('\n')
}

export default function Posiciones() {
  const { datos } = useStore()
  const { cartera } = useCartera()
  const [orden, setOrden] = useState<Columna>('valorActual')
  const [desc, setDesc] = useState(true)
  const [verCerradas, setVerCerradas] = useState(false)
  const [expandido, setExpandido] = useState<string | null>(null)

  const visibles = useMemo(() => {
    const base = cartera.posiciones.filter((p) =>
      verCerradas ? p.cantidad <= 1e-9 : p.cantidad > 1e-9,
    )
    const dir = desc ? -1 : 1
    return [...base].sort((a, b) => {
      if (orden === 'ticker') return a.ticker.localeCompare(b.ticker) * dir
      const va = (a[orden] as number | undefined) ?? -Infinity
      const vb = (b[orden] as number | undefined) ?? -Infinity
      return (va - vb) * dir
    })
  }, [cartera.posiciones, orden, desc, verCerradas])

  const cerradas = cartera.posiciones.filter((p) => p.cantidad <= 1e-9).length

  const th = (col: Columna, texto: string, alinearDerecha = true) => (
    <th
      className={`th cursor-pointer select-none hover:text-[var(--color-texto)] ${alinearDerecha ? 'text-right' : ''}`}
      onClick={() => {
        if (orden === col) setDesc(!desc)
        else {
          setOrden(col)
          setDesc(true)
        }
      }}
    >
      {texto}
      {orden === col && <span className="ml-1">{desc ? '↓' : '↑'}</span>}
    </th>
  )

  const descargarCSV = () => {
    const blob = new Blob([csvDePosiciones(visibles)], { type: 'text/csv;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `posiciones_${new Date().toISOString().slice(0, 10)}.csv`
    a.click()
    URL.revokeObjectURL(url)
  }

  if (!datos.movimientos.length) {
    return (
      <Panel>
        <Vacio titulo="Sin datos todavía">Importá tus movimientos para ver posiciones.</Vacio>
      </Panel>
    )
  }

  return (
    <Panel
      titulo={verCerradas ? 'Posiciones cerradas' : 'Posiciones abiertas'}
      descripcion="Costo por FIFO, con comisiones incluidas. Tocá una fila para ver los lotes."
      accion={
        <div className="flex gap-2">
          <Boton variante="fantasma" onClick={() => setVerCerradas(!verCerradas)}>
            {verCerradas ? 'Ver abiertas' : `Ver cerradas (${cerradas})`}
          </Boton>
          <Boton variante="neutro" onClick={descargarCSV} disabled={!visibles.length}>
            Exportar CSV
          </Boton>
        </div>
      }
    >
      {visibles.length === 0 ? (
        <Vacio titulo={verCerradas ? 'No hay posiciones cerradas' : 'No hay posiciones abiertas'} />
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full border-collapse">
            <thead>
              <tr>
                {th('ticker', 'Activo', false)}
                {th('cantidad', 'Cantidad')}
                {th('costoUnitario', 'PPC')}
                {th('precioActual', 'Precio')}
                {th('variacionDia', 'Día')}
                {th('valorActual', 'Valor')}
                {th('plNoRealizado', 'P&L')}
                {th('plNoRealizadoPct', '%')}
                {!verCerradas && th('peso', 'Peso')}
                {th('plRealizado', 'Realizado')}
              </tr>
            </thead>
            <tbody>
              {visibles.map((p) => {
                const abierto = expandido === p.ticker
                return (
                  <Fragment key={p.ticker}>
                    <tr
                      className="fila cursor-pointer"
                      onClick={() => setExpandido(abierto ? null : p.ticker)}
                    >
                      <td className="td">
                        <div className="flex items-center gap-2">
                          <span className="text-[10px] text-[var(--color-tenue)]">
                            {abierto ? '▾' : '▸'}
                          </span>
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <span className="font-semibold">{p.ticker}</span>
                              <Chip color={COLOR_TIPO[p.tipo]}>{ETIQUETA_TIPO[p.tipo]}</Chip>
                              {p.moneda !== 'ARS' && <Chip>{p.moneda}</Chip>}
                            </div>
                            <p className="max-w-[22rem] truncate text-[11px] text-[var(--color-tenue)]">
                              {p.nombre}
                            </p>
                          </div>
                        </div>
                      </td>
                      <td className="td num text-right">{fmtCantidad(p.cantidad)}</td>
                      <td className="td num text-right">{fmtNum(p.costoUnitario, 2)}</td>
                      <td className="td num text-right">
                        {p.precioUnitario != null ? fmtNum(p.precioUnitario, 2) : '—'}
                        {p.fuentePrecio === 'ninguna' && (
                          <span
                            className="ml-1 text-[var(--color-ambar)]"
                            title="Sin cotización de mercado: es el último precio operado"
                          >
                            ⚠
                          </span>
                        )}
                      </td>
                      <td className="td text-right">
                        <VariacionPct pct={p.variacionDia} />
                      </td>
                      <td className="td num text-right font-medium">
                        {fmtMoneda(p.valorActual, p.moneda, 0)}
                      </td>
                      <td className="td text-right">
                        <Delta valor={p.plNoRealizado}>
                          {fmtMoneda(p.plNoRealizado, p.moneda, 0)}
                        </Delta>
                      </td>
                      <td className="td text-right">
                        <Delta valor={p.plNoRealizadoPct}>{fmtPct(p.plNoRealizadoPct, 1)}</Delta>
                      </td>
                      {!verCerradas && (
                        <td className="td num text-right text-[var(--color-tenue)]">
                          {fmtPct(p.peso, 1)}
                        </td>
                      )}
                      <td className="td text-right">
                        <Delta valor={p.plRealizado}>
                          {p.plRealizado === 0 ? '—' : fmtMoneda(p.plRealizado, p.moneda, 0)}
                        </Delta>
                      </td>
                    </tr>

                    {abierto && (
                      <tr>
                        <td colSpan={verCerradas ? 9 : 10} className="td !whitespace-normal">
                          <div className="grid gap-4 py-1 md:grid-cols-2">
                            <div>
                              <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-[var(--color-tenue)]">
                                Lotes abiertos (FIFO)
                              </p>
                              {p.lotes.length === 0 ? (
                                <p className="text-xs text-[var(--color-tenue)]">
                                  Sin lotes: la posición está cerrada.
                                </p>
                              ) : (
                                <table className="w-full">
                                  <tbody>
                                    {p.lotes.map((l, i) => (
                                      <tr key={`${l.fecha}-${i}`} className="text-xs">
                                        <td className="py-0.5 text-[var(--color-tenue)]">
                                          {fmtFecha(l.fecha)}
                                        </td>
                                        <td className="num py-0.5 text-right">
                                          {fmtCantidad(l.cantidad)}
                                        </td>
                                        <td className="num py-0.5 text-right">
                                          {fmtNum(l.costoUnitario, 2)}
                                        </td>
                                        <td className="num py-0.5 text-right">
                                          {fmtMoneda(l.cantidad * l.costoUnitario, p.moneda, 0)}
                                        </td>
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                              )}
                            </div>
                            <dl className="space-y-1 text-xs">
                              {[
                                ['Costo total', fmtMoneda(p.costoTotal, p.moneda, 0)],
                                [
                                  'Fuente del precio',
                                  ETIQUETA_FUENTE[p.fuentePrecio ?? 'auto'] ?? '—',
                                ],
                                ...((p.factorPrecio ?? 1) !== 1
                                  ? [
                                      [
                                        `Precio de mercado (por ${fmtCantidad(p.factorPrecio)})`,
                                        fmtNum(p.precioActual, 2),
                                      ] as [string, string],
                                    ]
                                  : []),
                                ['Nombre completo', p.nombre],
                              ].map(([k, v]) => (
                                <div key={k} className="flex justify-between gap-3">
                                  <dt className="text-[var(--color-tenue)]">{k}</dt>
                                  <dd className="num max-w-[60%] truncate text-right">{v}</dd>
                                </div>
                              ))}
                            </dl>
                          </div>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
    </Panel>
  )
}
