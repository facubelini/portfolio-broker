import { useState } from 'react'
import { Aviso, Boton, Panel } from '../components/ui'
import {
  ErrorCorsIOL,
  IOL_POR_PROXY,
  iolDiagnostico,
  iolDiagnosticoLogin,
  iolEstado,
  iolLimpiarSesion,
  iolLogin,
  iolOperaciones,
  iolPortafolio,
  type ActivoIOL,
  type OperacionIOL,
  type PasoDiagnostico,
} from '../lib/iol'
import { hoyISO } from '../lib/num'

interface Props {
  onOperaciones: (ops: OperacionIOL[]) => void
  onPortafolio: (activos: ActivoIOL[]) => void
}

export default function ConexionIOL({ onOperaciones, onPortafolio }: Props) {
  const [estado, setEstado] = useState(iolEstado)
  const [usuario, setUsuario] = useState(estado.usuario ?? '')
  const [password, setPassword] = useState('')
  const [recordar, setRecordar] = useState(estado.recordar)
  const [ocupado, setOcupado] = useState<string | null>(null)
  const [error, setError] = useState<string | undefined>()
  const [bloqueoCors, setBloqueoCors] = useState(false)
  const [ok, setOk] = useState<string | undefined>()
  const [desde, setDesde] = useState('2024-01-01')
  const [hasta, setHasta] = useState(hoyISO())
  const [diagnostico, setDiagnostico] = useState<PasoDiagnostico[] | null>(null)

  const probar = async () => {
    setDiagnostico(null)
    setError(undefined)
    setOcupado('diagnostico')
    try {
      const base = await iolDiagnostico()
      // Si además cargaste las credenciales, seguimos con la prueba decisiva:
      // hay fallas que sólo aparecen cuando el login sale bien.
      if (usuario.trim() && password) {
        base.push(...(await iolDiagnosticoLogin(usuario.trim(), password)))
      }
      setDiagnostico(base)
    } finally {
      setOcupado(null)
    }
  }

  const conectar = async () => {
    setError(undefined)
    setBloqueoCors(false)
    setOk(undefined)
    if (!usuario.trim() || !password) {
      setError('Completá usuario y contraseña de IOL.')
      return
    }
    setOcupado('conectando')
    try {
      await iolLogin(usuario.trim(), password, recordar)
      // La contraseña se descarta del estado en cuanto se obtuvo el token.
      setPassword('')
      setEstado(iolEstado())
      setOk('Conectado a IOL.')
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No se pudo conectar a IOL.')
      setBloqueoCors(e instanceof ErrorCorsIOL)
    } finally {
      setOcupado(null)
    }
  }

  const desconectar = () => {
    iolLimpiarSesion()
    setEstado(iolEstado())
    setPassword('')
    setOk('Sesión de IOL cerrada.')
  }

  const traerOperaciones = async () => {
    setError(undefined)
    setOk(undefined)
    setOcupado('operaciones')
    try {
      const ops = await iolOperaciones(desde, hasta)
      onOperaciones(ops)
      setOk(`IOL devolvió ${ops.length} operación(es) entre ${desde} y ${hasta}.`)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Error trayendo operaciones.')
    } finally {
      setOcupado(null)
    }
  }

  const traerPortafolio = async () => {
    setError(undefined)
    setOk(undefined)
    setOcupado('portafolio')
    try {
      const [ar, us] = await Promise.all([
        iolPortafolio('argentina'),
        iolPortafolio('estados_Unidos').catch(() => [] as ActivoIOL[]),
      ])
      const activos = [...ar, ...us]
      onPortafolio(activos)
      setOk(`IOL devolvió ${activos.length} tenencia(s).`)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Error trayendo tenencias.')
    } finally {
      setOcupado(null)
    }
  }

  return (
    <Panel
      titulo="Conectar con InvertirOnline"
      descripcion="Opcional. Trae tus operaciones y tenencias directo de la cuenta, sin CSV."
    >
      <div className="space-y-3 p-4">
        {IOL_POR_PROXY ? (
          <Aviso tono="ok">
            <strong>Modo local: la conexión con IOL funciona acá.</strong> Los pedidos van por el
            proxy del dev server, así que dejan de ser cross-origin y el navegador ya no bloquea la
            respuesta. Tu contraseña no sale de esta máquina más que hacia IOL: no hay ningún
            intermediario de terceros.
          </Aviso>
        ) : (
          <Aviso tono="alerta">
            <strong>Acá la conexión con IOL no va a funcionar, y no es tu culpa.</strong> IOL manda
            el header <code>access-control-allow-origin</code> en las respuestas de error pero no en
            las exitosas, así que el navegador deja pasar el rechazo y bloquea el login cuando sale
            bien. El token nunca llega a la página. Desde una web publicada no hay forma de
            sortearlo.
            <br />
            <br />
            Para usar la API, corré la app en tu máquina —{' '}
            <code>npm run dev</code> — y entrá por <code>localhost:5181</code>: ahí el pedido pasa
            por un proxy local y funciona. Si no, usá la{' '}
            <strong>importación por CSV</strong>, que cubre lo mismo.
          </Aviso>
        )}

        <Aviso tono="alerta">
          <strong>Leé esto antes de conectar.</strong> IOL sólo permite autenticarse con tu usuario y
          contraseña de la cuenta (no tiene API keys de sólo lectura). Esta app usa la contraseña una
          única vez para pedir el token y <strong>no la guarda en ningún lado</strong>. Los tokens
          quedan en <code>sessionStorage</code>, así que se borran al cerrar la pestaña. Con
          «recordar sesión» se guarda sólo el <em>refresh token</em>, nunca la contraseña. La app es
          de lectura: no implementa ningún endpoint para operar. Aun así, si no te sentís cómodo
          poniendo la clave de tu broker en una web, usá la importación por CSV: hace lo mismo.
        </Aviso>

        {estado.conectado ? (
          <>
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <span className="inline-flex items-center gap-1.5 text-[var(--color-verde)]">
                <span className="size-2 rounded-full bg-[var(--color-verde)]" />
                Conectado{estado.usuario ? ` como ${estado.usuario}` : ''}
              </span>
              <Boton variante="fantasma" onClick={desconectar} className="ml-auto">
                Desconectar
              </Boton>
            </div>

            <div className="grid gap-3 sm:grid-cols-[1fr_1fr_auto]">
              <label>
                <span className="etiqueta">Operaciones desde</span>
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
              <div className="flex items-end">
                <Boton
                  variante="primario"
                  onClick={() => void traerOperaciones()}
                  disabled={!!ocupado}
                  className="w-full"
                >
                  {ocupado === 'operaciones' ? 'Trayendo…' : 'Traer operaciones'}
                </Boton>
              </div>
            </div>

            <Boton
              variante="neutro"
              onClick={() => void traerPortafolio()}
              disabled={!!ocupado}
            >
              {ocupado === 'portafolio' ? 'Trayendo…' : 'Traer tenencias actuales'}
            </Boton>
          </>
        ) : (
          <form
            className="grid gap-3 sm:grid-cols-2"
            onSubmit={(e) => {
              e.preventDefault()
              void conectar()
            }}
          >
            <label>
              <span className="etiqueta">Usuario de IOL</span>
              <input
                className="campo"
                autoComplete="username"
                value={usuario}
                onChange={(e) => setUsuario(e.target.value)}
              />
            </label>
            <label>
              <span className="etiqueta">Contraseña</span>
              <input
                type="password"
                className="campo"
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </label>
            <label className="flex items-center gap-2 text-xs text-[var(--color-tenue)]">
              <input
                type="checkbox"
                checked={recordar}
                onChange={(e) => setRecordar(e.target.checked)}
              />
              Recordar sesión en este navegador (guarda sólo el refresh token)
            </label>
            <div className="flex items-end justify-end gap-2">
              <Boton
                variante="neutro"
                type="button"
                onClick={() => void probar()}
                disabled={!!ocupado}
                title="Prueba la conexión paso a paso. Si cargaste usuario y contraseña, también prueba el login real sin guardar la sesión."
              >
                {ocupado === 'diagnostico'
                  ? 'Probando…'
                  : usuario.trim() && password
                    ? 'Probar conexión y login'
                    : 'Probar conexión'}
              </Boton>
              <Boton variante="primario" type="submit" disabled={!!ocupado}>
                {ocupado === 'conectando' ? 'Conectando…' : 'Conectar'}
              </Boton>
            </div>
          </form>
        )}

        {error && <Aviso tono="error">{error}</Aviso>}
        {bloqueoCors && (
          <div className="rounded-lg border border-[var(--color-borde)] bg-[var(--color-panel2)] p-3 text-xs leading-relaxed">
            <p className="mb-2 font-medium text-[var(--color-texto)]">
              Esto ya está comprobado, no hace falta que pruebes nada más
            </p>
            <p className="text-[var(--color-suave)]">
              La app repitió el login sin control de CORS y el pedido llegó a IOL sin problema. O
              sea: tu usuario, tu contraseña y tu conexión están bien. Lo único que falla es que el
              navegador no puede leer la respuesta.
            </p>
            <p className="mt-2 text-[var(--color-suave)]">
              Tenés dos caminos.{' '}
              <strong className="text-[var(--color-texto)]">Correr la app en tu máquina</strong> —
              <code className="mx-1">npm run dev</code>y entrar por{' '}
              <code>localhost:5181</code>: ahí los pedidos pasan por un proxy local, dejan de ser
              cross-origin y el login funciona. O{' '}
              <strong className="text-[var(--color-texto)]">importar los CSV del broker</strong>, que
              cubre lo mismo y ya está probado con tus datos.
            </p>
          </div>
        )}
        {ok && <Aviso tono="ok">{ok}</Aviso>}

        {diagnostico && (
          <div className="rounded-lg border border-[var(--color-borde)] p-3">
            <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-[var(--color-tenue)]">
              Diagnóstico de conexión
            </p>
            <ul className="space-y-2">
              {diagnostico.map((p) => (
                <li key={p.paso} className="flex gap-2 text-xs leading-relaxed">
                  <span
                    className={
                      p.ok ? 'text-[var(--color-verde)]' : 'text-[var(--color-rojo)]'
                    }
                  >
                    {p.ok ? '✓' : '✗'}
                  </span>
                  <span>
                    <strong>{p.paso}:</strong>{' '}
                    <span className="text-[var(--color-tenue)]">{p.detalle}</span>
                  </span>
                </li>
              ))}
            </ul>
            <p className="mt-2 text-[11px] text-[var(--color-tenue)]">
              Los primeros pasos usan un usuario y una contraseña inventados: no tocan tu cuenta, y
              ahí un HTTP 400 o 401 es el resultado bueno. Si cargaste tus credenciales, los pasos de
              «Login» sí las usan para pedirle el token a IOL, sin guardar la sesión ni mostrarlas.
            </p>
          </div>
        )}
      </div>
    </Panel>
  )
}
