import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react'
import type {
  Ajustes,
  Cotizaciones,
  MetaInstrumento,
  Movimiento,
  Snapshot,
} from '../types'
import { calcularCartera, calcularTIR, flujosParaTIR, valorizar } from './portfolio'
import { cotizacionesVacias, traerCotizaciones } from './prices'

const VERSION = 1
const K_DATOS = 'pb.datos.v1'
const K_SEED = 'pb.seed.v1'
const K_COT ='pb.cotizaciones.v1'

export interface Datos {
  version: number
  movimientos: Movimiento[]
  metas: Record<string, MetaInstrumento>
  snapshots: Snapshot[]
  ajustes: Ajustes
}

function datosVacios(): Datos {
  return {
    version: VERSION,
    movimientos: [],
    metas: {},
    snapshots: [],
    ajustes: { monedaVista: 'ARS', autoRefresh: true },
  }
}

/** JSON.parse tolerante al BOM que dejan algunos editores y exports. */
export function parsearJSON<T>(texto: string): T {
  const limpio = texto.charCodeAt(0) === 0xfeff ? texto.slice(1) : texto
  return JSON.parse(limpio) as T
}

function leerDatos(): Datos {
  try {
    const raw = localStorage.getItem(K_DATOS)
    if (!raw) return datosVacios()
    const parsed = parsearJSON<Partial<Datos>>(raw)
    return {
      ...datosVacios(),
      ...parsed,
      ajustes: { ...datosVacios().ajustes, ...(parsed.ajustes ?? {}) },
      version: VERSION,
    }
  } catch {
    return datosVacios()
  }
}

function leerCotizaciones(): Cotizaciones {
  try {
    const raw = sessionStorage.getItem(K_COT)
    if (!raw) return cotizacionesVacias()
    return JSON.parse(raw) as Cotizaciones
  } catch {
    return cotizacionesVacias()
  }
}

export interface ResumenImport {
  agregados: number
  duplicados: number
  actualizados: number
}

interface Store {
  datos: Datos
  cotizaciones: Cotizaciones
  cargandoPrecios: boolean
  errorPrecios?: string

  agregarMovimientos: (movs: Movimiento[], sobrescribir?: boolean) => ResumenImport
  guardarMovimiento: (mov: Movimiento) => void
  borrarMovimiento: (id: string) => void
  borrarMovimientos: (ids: string[]) => void

  guardarMeta: (meta: MetaInstrumento) => void
  borrarMeta: (ticker: string) => void

  agregarSnapshot: (s: Snapshot) => void
  borrarSnapshot: (id: string) => void

  setAjustes: (a: Partial<Ajustes>) => void
  importarTodo: (d: Datos) => void
  borrarTodo: () => void
  refrescarPrecios: () => Promise<void>
}

const Ctx = createContext<Store | null>(null)

export function StoreProvider({ children }: { children: ReactNode }) {
  const [datos, setDatos] = useState<Datos>(leerDatos)
  const [cotizaciones, setCotizaciones] = useState<Cotizaciones>(leerCotizaciones)
  const [cargandoPrecios, setCargandoPrecios] = useState(false)
  const [errorPrecios, setErrorPrecios] = useState<string | undefined>()

  // Precarga local: sólo con `npm run dev`, si existe public/seed-dev.json (ignorado
  // por git, así que nunca llega al sitio público) y todavía no se cargó una vez.
  // El flag evita que "Borrar todos" se deshaga solo en la próxima recarga.
  useEffect(() => {
    if (!import.meta.env.DEV) return
    try {
      if (localStorage.getItem(K_SEED)) return
    } catch {
      return
    }
    let cancelado = false
    fetch(`${import.meta.env.BASE_URL}seed-dev.json`)
      .then((r) => (r.ok ? r.text() : Promise.reject(new Error(String(r.status)))))
      .then((t) => {
        const d = parsearJSON<Partial<Datos>>(t)
        if (cancelado || !Array.isArray(d.movimientos)) return
        setDatos((prev) =>
          prev.movimientos.length
            ? prev
            : { ...datosVacios(), ...d, ajustes: { ...datosVacios().ajustes, ...(d.ajustes ?? {}) }, version: VERSION },
        )
        try {
          localStorage.setItem(K_SEED, '1')
        } catch {
          /* sin storage: se recarga cada vez, no pasa nada */
        }
      })
      .catch(() => {})
    return () => {
      cancelado = true
    }
  }, [])

  useEffect(() => {
    try {
      localStorage.setItem(K_DATOS, JSON.stringify(datos))
    } catch (e) {
      console.error('No se pudieron guardar los datos', e)
    }
  }, [datos])

  const refrescarPrecios = useCallback(async () => {
    setCargandoPrecios(true)
    setErrorPrecios(undefined)
    try {
      const cripto = Object.values(datos.metas)
        .map((m) => m.simboloBinance)
        .filter((s): s is string => !!s)
      const extra = Object.values(datos.metas)
        .filter((m) => m.tipo === 'CRIPTO')
        .map((m) => `${m.ticker}USDT`)
      const c = await traerCotizaciones([...cripto, ...extra])
      const hayAlgo =
        Object.keys(c.cedears).length + Object.keys(c.acciones).length > 0
      if (!hayAlgo) {
        setErrorPrecios('No se pudo traer ninguna cotización. ¿Hay conexión?')
      }
      setCotizaciones(c)
      try {
        sessionStorage.setItem(K_COT, JSON.stringify(c))
      } catch {
        /* cuota llena: seguimos sin cachear */
      }
    } catch (e) {
      setErrorPrecios(e instanceof Error ? e.message : 'Error trayendo cotizaciones')
    } finally {
      setCargandoPrecios(false)
    }
  }, [datos.metas])

  // Primera carga + refresco automático cada 60s.
  useEffect(() => {
    if (Date.now() - cotizaciones.actualizado > 60_000) void refrescarPrecios()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    if (!datos.ajustes.autoRefresh) return
    const id = setInterval(() => void refrescarPrecios(), 60_000)
    return () => clearInterval(id)
  }, [datos.ajustes.autoRefresh, refrescarPrecios])

  const agregarMovimientos = useCallback<Store['agregarMovimientos']>(
    (movs, sobrescribir = false) => {
      let agregados = 0
      let duplicados = 0
      let actualizados = 0

      setDatos((prev) => {
        const porId = new Map(prev.movimientos.map((m) => [m.id, m]))
        for (const m of movs) {
          if (porId.has(m.id)) {
            if (sobrescribir) {
              porId.set(m.id, m)
              actualizados++
            } else {
              duplicados++
            }
          } else {
            porId.set(m.id, m)
            agregados++
          }
        }
        return { ...prev, movimientos: [...porId.values()] }
      })

      return { agregados, duplicados, actualizados }
    },
    [],
  )

  const guardarMovimiento = useCallback<Store['guardarMovimiento']>((mov) => {
    setDatos((prev) => {
      const i = prev.movimientos.findIndex((m) => m.id === mov.id)
      const movimientos = [...prev.movimientos]
      if (i >= 0) movimientos[i] = mov
      else movimientos.push(mov)
      return { ...prev, movimientos }
    })
  }, [])

  const borrarMovimiento = useCallback<Store['borrarMovimiento']>((id) => {
    setDatos((prev) => ({
      ...prev,
      movimientos: prev.movimientos.filter((m) => m.id !== id),
    }))
  }, [])

  const borrarMovimientos = useCallback<Store['borrarMovimientos']>((ids) => {
    const set = new Set(ids)
    setDatos((prev) => ({
      ...prev,
      movimientos: prev.movimientos.filter((m) => !set.has(m.id)),
    }))
  }, [])

  const guardarMeta = useCallback<Store['guardarMeta']>((meta) => {
    setDatos((prev) => ({
      ...prev,
      metas: { ...prev.metas, [meta.ticker]: meta },
    }))
  }, [])

  const borrarMeta = useCallback<Store['borrarMeta']>((ticker) => {
    setDatos((prev) => {
      const metas = { ...prev.metas }
      delete metas[ticker]
      return { ...prev, metas }
    })
  }, [])

  const agregarSnapshot = useCallback<Store['agregarSnapshot']>((s) => {
    setDatos((prev) => ({
      ...prev,
      snapshots: [...prev.snapshots.filter((x) => x.id !== s.id), s].sort((a, b) =>
        a.fecha < b.fecha ? -1 : 1,
      ),
    }))
  }, [])

  const borrarSnapshot = useCallback<Store['borrarSnapshot']>((id) => {
    setDatos((prev) => ({ ...prev, snapshots: prev.snapshots.filter((s) => s.id !== id) }))
  }, [])

  const setAjustes = useCallback<Store['setAjustes']>((a) => {
    setDatos((prev) => ({ ...prev, ajustes: { ...prev.ajustes, ...a } }))
  }, [])

  const importarTodo = useCallback<Store['importarTodo']>((d) => {
    setDatos({ ...datosVacios(), ...d, version: VERSION })
  }, [])

  const borrarTodo = useCallback(() => setDatos(datosVacios()), [])

  const valor = useMemo<Store>(
    () => ({
      datos,
      cotizaciones,
      cargandoPrecios,
      errorPrecios,
      agregarMovimientos,
      guardarMovimiento,
      borrarMovimiento,
      borrarMovimientos,
      guardarMeta,
      borrarMeta,
      agregarSnapshot,
      borrarSnapshot,
      setAjustes,
      importarTodo,
      borrarTodo,
      refrescarPrecios,
    }),
    [
      datos,
      cotizaciones,
      cargandoPrecios,
      errorPrecios,
      agregarMovimientos,
      guardarMovimiento,
      borrarMovimiento,
      borrarMovimientos,
      guardarMeta,
      borrarMeta,
      agregarSnapshot,
      borrarSnapshot,
      setAjustes,
      importarTodo,
      borrarTodo,
      refrescarPrecios,
    ],
  )

  return <Ctx.Provider value={valor}>{children}</Ctx.Provider>
}

export function useStore(): Store {
  const c = useContext(Ctx)
  if (!c) throw new Error('useStore debe usarse dentro de <StoreProvider>')
  return c
}

/** Cartera valorizada + TIR, memoizada sobre movimientos/metas/cotizaciones. */
export function useCartera() {
  const { datos, cotizaciones } = useStore()

  return useMemo(() => {
    const base = calcularCartera(datos.movimientos, datos.metas)
    const val = valorizar(base, cotizaciones, datos.metas)
    const flujos = flujosParaTIR(datos.movimientos, val.totalARS, cotizaciones.ccl)
    const tir = calcularTIR(flujos)
    return { ...val, tir, flujos }
  }, [datos.movimientos, datos.metas, cotizaciones])
}
