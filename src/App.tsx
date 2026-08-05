import clsx from 'clsx'
import { HashRouter, NavLink, Navigate, Route, Routes } from 'react-router-dom'
import { Boton } from './components/ui'
import { fmtNum } from './lib/num'
import { StoreProvider, useStore } from './lib/store'
import Ajustes from './pages/Ajustes'
import Conciliacion from './pages/Conciliacion'
import Dashboard from './pages/Dashboard'
import Importar from './pages/Importar'
import Movimientos from './pages/Movimientos'
import Posiciones from './pages/Posiciones'

const NAV = [
  { to: '/', texto: 'Resumen' },
  { to: '/posiciones', texto: 'Posiciones' },
  { to: '/movimientos', texto: 'Movimientos' },
  { to: '/importar', texto: 'Importar' },
  { to: '/conciliacion', texto: 'Conciliación' },
  { to: '/ajustes', texto: 'Ajustes' },
]

function BarraSuperior() {
  const { cotizaciones, cargandoPrecios, refrescarPrecios, errorPrecios } = useStore()
  const hace = cotizaciones.actualizado
    ? Math.round((Date.now() - cotizaciones.actualizado) / 1000)
    : undefined

  return (
    <header className="sticky top-0 z-30 border-b border-[var(--color-borde)] bg-[#0a0e17]/85 backdrop-blur">
      <div className="mx-auto flex max-w-[1500px] flex-wrap items-center gap-x-5 gap-y-2 px-4 py-2.5">
        <div className="flex items-center gap-2">
          <span className="text-lg leading-none">📈</span>
          <span className="text-sm font-semibold tracking-tight">Portfolio Broker</span>
        </div>

        <nav className="order-3 flex w-full gap-1 overflow-x-auto md:order-none md:w-auto">
          {NAV.map((n) => (
            <NavLink
              key={n.to}
              to={n.to}
              end={n.to === '/'}
              className={({ isActive }) =>
                clsx(
                  'shrink-0 rounded-lg px-2.5 py-1.5 text-sm transition',
                  isActive
                    ? 'bg-[var(--color-panel2)] font-medium text-[var(--color-texto)]'
                    : 'text-[var(--color-tenue)] hover:bg-[var(--color-panel2)]/60 hover:text-[var(--color-texto)]',
                )
              }
            >
              {n.texto}
            </NavLink>
          ))}
        </nav>

        <div className="ml-auto flex items-center gap-3 text-xs text-[var(--color-tenue)]">
          {cotizaciones.ccl && (
            <span className="num hidden sm:inline">
              CCL <span className="text-[var(--color-texto)]">${fmtNum(cotizaciones.ccl, 2)}</span>
            </span>
          )}
          {errorPrecios ? (
            <span className="text-[var(--color-rojo)]">sin precios</span>
          ) : (
            hace != null && (
              <span className="hidden sm:inline">
                {hace < 90 ? 'precios al día' : `hace ${Math.round(hace / 60)} min`}
              </span>
            )
          )}
          <Boton
            variante="fantasma"
            onClick={() => void refrescarPrecios()}
            disabled={cargandoPrecios}
            title="Actualizar cotizaciones"
          >
            <span className={cargandoPrecios ? 'inline-block animate-spin' : undefined}>↻</span>
          </Boton>
        </div>
      </div>
    </header>
  )
}

export default function App() {
  return (
    <StoreProvider>
      <HashRouter>
        <div className="min-h-dvh">
          <BarraSuperior />
          <main className="mx-auto max-w-[1500px] px-4 py-5">
            <Routes>
              <Route path="/" element={<Dashboard />} />
              <Route path="/posiciones" element={<Posiciones />} />
              <Route path="/movimientos" element={<Movimientos />} />
              <Route path="/importar" element={<Importar />} />
              <Route path="/conciliacion" element={<Conciliacion />} />
              <Route path="/ajustes" element={<Ajustes />} />
              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
          </main>
          <footer className="mx-auto max-w-[1500px] px-4 pb-8 pt-2 text-[11px] text-[var(--color-tenue)]">
            Los datos se guardan sólo en este navegador. Hacé un backup desde{' '}
            <NavLink to="/ajustes" className="underline hover:text-[var(--color-texto)]">
              Ajustes
            </NavLink>
            . Precios de data912 / Binance / IOL, informativos y con demora según la fuente — no
            son asesoramiento financiero.
          </footer>
        </div>
      </HashRouter>
    </StoreProvider>
  )
}
