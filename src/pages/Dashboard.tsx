import { motion } from 'framer-motion'
import { Link } from 'react-router-dom'
import { Cell, Pie, PieChart, ResponsiveContainer, Tooltip } from 'recharts'
import { Aviso, Chip, Delta, Kpi, Panel, Vacio, VariacionPct } from '../components/ui'
import { COLOR_TIPO, ETIQUETA_TIPO } from '../lib/instruments'
import { fmtMoneda, fmtMonedaCorta, fmtPct } from '../lib/num'
import { useCartera, useStore } from '../lib/store'
import type { Moneda, TipoActivo } from '../types'

export default function Dashboard() {
  const { datos, cotizaciones } = useStore()
  const val = useCartera()
  const { cartera } = val

  if (!datos.movimientos.length) {
    return (
      <Panel>
        <Vacio titulo="Todavía no hay movimientos">
          Andá a{' '}
          <Link to="/importar" className="text-[var(--color-acento)] underline">
            Importar
          </Link>{' '}
          y subí el CSV de movimientos de tu broker, conectá tu cuenta de IOL, o cargá una
          operación a mano desde Movimientos.
        </Vacio>
      </Panel>
    )
  }

  const abiertas = cartera.posiciones.filter((p) => p.cantidad > 1e-9)

  // Composición por clase de activo, en pesos.
  const porTipo = new Map<TipoActivo, number>()
  for (const p of abiertas) {
    const enARS =
      p.moneda === 'ARS'
        ? (p.valorActual ?? 0)
        : (p.valorActual ?? 0) * (cotizaciones.ccl ?? 1)
    porTipo.set(p.tipo, (porTipo.get(p.tipo) ?? 0) + enARS)
  }
  const datosTorta = [...porTipo.entries()]
    .filter(([, v]) => v > 0)
    .map(([tipo, valor]) => ({
      nombre: ETIQUETA_TIPO[tipo],
      valor,
      color: COLOR_TIPO[tipo],
    }))
    .sort((a, b) => b.valor - a.valor)

  const top = [...abiertas]
    .filter((p) => (p.valorActual ?? 0) > 0)
    .sort((a, b) => (b.peso ?? 0) - (a.peso ?? 0))
    .slice(0, 8)

  const realizado = cartera.plRealizadoTotal.ARS
  const dividendos = cartera.dividendos.ARS
  const comisiones = cartera.comisiones.ARS
  const aportesNetos = cartera.aportes.ARS + cartera.retiros.ARS
  const capitalInicial =
    cartera.capitalInicial.ARS +
    (cotizaciones.ccl
      ? cartera.capitalInicial.USD * cotizaciones.ccl
      : cartera.capitalInicial.USD)

  const monedasConSaldo = (['ARS', 'USD', 'EXT'] as Moneda[]).filter(
    (m) => Math.abs(cartera.efectivo[m]) > 0.005,
  )

  const sinPrecio = abiertas.filter((p) => p.fuentePrecio === 'ninguna')

  return (
    <div className="space-y-4">
      <motion.div
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.25 }}
        className="grid grid-cols-2 gap-3 lg:grid-cols-5"
      >
        <Kpi
          titulo="Valor total"
          valor={fmtMonedaCorta(val.totalARS, 'ARS')}
          detalle={
            cotizaciones.ccl
              ? `US$ ${fmtMonedaCorta(val.totalARS / cotizaciones.ccl, 'USD').replace('US$', '')} al CCL`
              : 'tenencias + efectivo'
          }
        />
        <Kpi
          titulo="Tenencias"
          valor={fmtMonedaCorta(val.valorPosicionesARS, 'ARS')}
          detalle={`${abiertas.length} posiciones abiertas`}
        />
        <Kpi
          titulo="P&L no realizado"
          valor={fmtMonedaCorta(val.plNoRealizadoARS, 'ARS')}
          detalle={`${fmtPct(val.plNoRealizadoPct)} sobre un costo de ${fmtMonedaCorta(val.costoARS)}`}
          color={
            val.plNoRealizadoARS >= 0 ? 'var(--color-verde)' : 'var(--color-rojo)'
          }
        />
        <Kpi
          titulo="P&L realizado"
          valor={fmtMonedaCorta(realizado, 'ARS')}
          detalle="ventas cerradas, FIFO, neto de gastos"
          color={realizado >= 0 ? 'var(--color-verde)' : 'var(--color-rojo)'}
        />
        <Kpi
          titulo="TIR anual"
          valor={val.tir != null ? fmtPct(val.tir) : '—'}
          detalle={
            val.tir != null
              ? 'sobre todo el capital aportado, incluido el inicial'
              : 'hacen falta aportes registrados'
          }
          color={
            val.tir == null
              ? undefined
              : val.tir >= 0
                ? 'var(--color-verde)'
                : 'var(--color-rojo)'
          }
        />
      </motion.div>

      {(cartera.avisos.length > 0 || sinPrecio.length > 0) && (
        <div className="space-y-2">
          {cartera.avisos.slice(0, 4).map((a) => (
            <Aviso key={a} tono="alerta">
              {a}
            </Aviso>
          ))}
          {sinPrecio.length > 0 && (
            <Aviso tono="info">
              Sin cotización de mercado para {sinPrecio.map((p) => p.ticker).join(', ')}. Se usa el
              último precio operado.{' '}
              <Link to="/ajustes" className="underline">
                Fijá un precio manual en Ajustes
              </Link>{' '}
              para valuarlas bien.
            </Aviso>
          )}
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-[1fr_1.4fr]">
        <Panel titulo="Composición por clase de activo" descripcion="A valor de mercado, en pesos">
          {datosTorta.length === 0 ? (
            <Vacio titulo="Sin tenencias valuadas" />
          ) : (
            <div className="flex flex-col items-center gap-2 p-4 sm:flex-row">
              <div className="h-[190px] w-[190px] shrink-0">
                <ResponsiveContainer>
                  <PieChart>
                    <Pie
                      data={datosTorta}
                      dataKey="valor"
                      nameKey="nombre"
                      innerRadius={52}
                      outerRadius={88}
                      paddingAngle={2}
                      stroke="none"
                    >
                      {datosTorta.map((d) => (
                        <Cell key={d.nombre} fill={d.color} />
                      ))}
                    </Pie>
                    <Tooltip
                      formatter={(v) => fmtMoneda(Number(v), 'ARS', 0)}
                      contentStyle={{
                        background: '#171f31',
                        border: '1px solid #232d44',
                        borderRadius: 8,
                        fontSize: 12,
                      }}
                    />
                  </PieChart>
                </ResponsiveContainer>
              </div>
              <ul className="w-full space-y-1.5">
                {datosTorta.map((d) => {
                  const pct = (d.valor / val.valorPosicionesARS) * 100
                  return (
                    <li key={d.nombre} className="flex items-center gap-2 text-sm">
                      <span
                        className="size-2.5 shrink-0 rounded-sm"
                        style={{ background: d.color }}
                      />
                      <span className="min-w-0 flex-1 truncate">{d.nombre}</span>
                      <span className="num text-[var(--color-tenue)]">{fmtPct(pct, 1)}</span>
                      <span className="num w-24 text-right">{fmtMonedaCorta(d.valor)}</span>
                    </li>
                  )
                })}
              </ul>
            </div>
          )}
        </Panel>

        <Panel titulo="Mayores posiciones" descripcion="Ordenadas por peso en la cartera">
          {top.length === 0 ? (
            <Vacio titulo="Sin posiciones abiertas" />
          ) : (
            <div className="space-y-2.5 p-4">
              {top.map((p) => (
                <div key={p.ticker} className="space-y-1">
                  <div className="flex items-baseline gap-2 text-sm">
                    <Link
                      to="/posiciones"
                      className="font-semibold hover:text-[var(--color-acento)]"
                    >
                      {p.ticker}
                    </Link>
                    <Chip color={COLOR_TIPO[p.tipo]}>{ETIQUETA_TIPO[p.tipo]}</Chip>
                    <VariacionPct pct={p.variacionDia} />
                    <span className="num ml-auto">{fmtMonedaCorta(p.valorActual, p.moneda)}</span>
                    <Delta valor={p.plNoRealizadoPct} className="w-16 text-right text-xs">
                      {fmtPct(p.plNoRealizadoPct, 1)}
                    </Delta>
                  </div>
                  <div className="flex items-center gap-2">
                    <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-[var(--color-panel2)]">
                      <motion.div
                        className="h-full rounded-full"
                        style={{ background: COLOR_TIPO[p.tipo] }}
                        initial={{ width: 0 }}
                        animate={{ width: `${Math.min(100, p.peso ?? 0)}%` }}
                        transition={{ duration: 0.5, ease: 'easeOut' }}
                      />
                    </div>
                    <span className="num w-12 text-right text-[11px] text-[var(--color-tenue)]">
                      {fmtPct(p.peso, 1)}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </Panel>
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        <Panel titulo="Efectivo en cuenta" descripcion="Saldo derivado de todos los movimientos">
          <div className="p-4">
            {monedasConSaldo.length === 0 ? (
              <p className="text-sm text-[var(--color-tenue)]">Saldo cero en todas las monedas.</p>
            ) : (
              <ul className="space-y-2">
                {monedasConSaldo.map((m) => (
                  <li key={m} className="flex items-baseline justify-between text-sm">
                    <span className="text-[var(--color-tenue)]">{m}</span>
                    <Delta valor={cartera.efectivo[m]} className="text-base font-semibold">
                      {fmtMoneda(cartera.efectivo[m], m)}
                    </Delta>
                  </li>
                ))}
              </ul>
            )}
            <p className="mt-3 text-[11px] leading-relaxed text-[var(--color-tenue)]">
              Si tu export de movimientos no arranca desde la apertura de la cuenta, este saldo va a
              estar corrido.{' '}
              <Link to="/conciliacion" className="underline">
                Conciliá contra el reporte de tenencias
              </Link>{' '}
              para cargar el saldo inicial.
            </p>
          </div>
        </Panel>

        <Panel titulo="Flujos acumulados" descripcion="Todo en pesos, desde el primer movimiento">
          <ul className="divide-y divide-[var(--color-borde)]/60 p-1">
            {[
              { t: 'Aportes netos', v: aportesNetos, ayuda: 'depósitos menos extracciones' },
              ...(Math.abs(capitalInicial) > 0.01
                ? [
                    {
                      t: 'Capital inicial',
                      v: capitalInicial,
                      ayuda: 'tenencias y efectivo previos al historial, según la conciliación',
                    },
                  ]
                : []),
              { t: 'Dividendos y rentas', v: dividendos, ayuda: 'neto de retenciones' },
              { t: 'Comisiones y derechos', v: comisiones, ayuda: 'comisión + mercado + IVA' },
              { t: 'P&L realizado', v: realizado, ayuda: 'ventas cerradas por FIFO' },
            ].map((f) => (
              <li key={f.t} className="flex items-baseline justify-between gap-3 px-3 py-2.5">
                <div className="min-w-0">
                  <p className="text-sm">{f.t}</p>
                  <p className="text-[11px] text-[var(--color-tenue)]">{f.ayuda}</p>
                </div>
                <Delta valor={f.v} className="text-sm font-medium">
                  {fmtMoneda(f.v, 'ARS', 0)}
                </Delta>
              </li>
            ))}
          </ul>
        </Panel>
      </div>
    </div>
  )
}
