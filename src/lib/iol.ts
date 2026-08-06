/**
 * Conexión opcional con la API de InvertirOnline (IOL).
 *
 * OJO CON EL CORS. La API responde el preflight OPTIONS y manda
 * `access-control-allow-origin: *`, pero medido el 2026-08-05 lo manda sólo en
 * las respuestas de ERROR (401, 404, 405, 301). En los 200 que se pueden probar
 * sin credenciales (`/`, `/help`) el header no aparece. Es el patrón típico de
 * OWIN/ASP.NET, donde el header lo agrega el handler de errores y no el camino
 * feliz.
 *
 * La consecuencia es contraintuitiva y cuesta diagnosticar: con credenciales
 * inválidas todo anda (el 401 se lee bien) y el login falla justo cuando sale
 * bien, porque el navegador bloquea el 200. Se ve como un "Failed to fetch" que
 * parece de red o de credenciales, y no es ninguna de las dos.
 *
 * Por eso `iolLogin` no se limita a propagar el error: cuando el fetch no
 * completa, repite el pedido en `mode: 'no-cors'` para distinguir un bloqueo de
 * red real de este problema, y recién ahí decide qué contarle al usuario.
 *
 * DECISIONES DE SEGURIDAD (a propósito, no las relajes sin pensarlo):
 *
 * 1. La contraseña se usa UNA sola vez para pedir el token y no se guarda en
 *    ningún lado: ni localStorage, ni sessionStorage, ni estado persistido.
 * 2. Los tokens viven por defecto en sessionStorage, así que se borran al
 *    cerrar la pestaña. "Recordar sesión" guarda SÓLO el refresh_token en
 *    localStorage, nunca la contraseña.
 * 3. Este módulo es de LECTURA. No implementa ningún endpoint de operar
 *    (/api/v2/operar/*). No los agregues acá: una app estática no es el lugar
 *    para tener capacidad de mandar órdenes.
 */

/**
 * Con `npm run dev` pegamos contra el proxy del dev server (ver `vite.config.ts`),
 * que es el único modo en que el login llega a completarse. En el build publicado
 * no hay proxy posible, así que apuntamos directo a IOL sabiendo que la respuesta
 * exitosa va a quedar bloqueada; `iolLogin` lo detecta y lo explica.
 */
export const IOL_POR_PROXY = import.meta.env.DEV
const BASE = IOL_POR_PROXY ? '/iol' : 'https://api.invertironline.com'

const K_ACCESS = 'pb.iol.access'
const K_REFRESH = 'pb.iol.refresh'
const K_EXPIRA = 'pb.iol.expira'
const K_USUARIO = 'pb.iol.usuario'
const K_RECORDAR = 'pb.iol.recordar'

export interface EstadoIOL {
  conectado: boolean
  usuario?: string
  expira?: number
  recordar: boolean
}

function leer(clave: string): string | null {
  return sessionStorage.getItem(clave) ?? localStorage.getItem(clave)
}

function guardarTokens(
  access: string,
  refresh: string | undefined,
  expiraEnSeg: number,
  recordar: boolean,
) {
  const expira = Date.now() + Math.max(0, expiraEnSeg - 60) * 1000
  sessionStorage.setItem(K_ACCESS, access)
  sessionStorage.setItem(K_EXPIRA, String(expira))
  if (refresh) sessionStorage.setItem(K_REFRESH, refresh)

  if (recordar && refresh) {
    // Sólo el refresh token. Nunca la contraseña.
    localStorage.setItem(K_REFRESH, refresh)
    localStorage.setItem(K_RECORDAR, '1')
  }
}

export function iolLimpiarSesion() {
  for (const k of [K_ACCESS, K_REFRESH, K_EXPIRA, K_USUARIO]) {
    sessionStorage.removeItem(k)
    localStorage.removeItem(k)
  }
  localStorage.removeItem(K_RECORDAR)
}

export function iolEstado(): EstadoIOL {
  const access = leer(K_ACCESS)
  const expira = Number(leer(K_EXPIRA) ?? 0)
  return {
    conectado: !!access && Date.now() < expira,
    usuario: leer(K_USUARIO) ?? undefined,
    expira: expira || undefined,
    recordar: localStorage.getItem(K_RECORDAR) === '1',
  }
}

/** Hay credenciales usables (token vivo o refresh token guardado). */
export function iolSesionActiva(): boolean {
  return iolEstado().conectado || !!leer(K_REFRESH)
}

interface RespuestaToken {
  access_token?: string
  refresh_token?: string
  expires_in?: number
  error?: string
  error_description?: string
}

/**
 * `fetch` sólo tira TypeError cuando la request no llegó a completarse: no hubo
 * respuesta HTTP que leer. El mensaje del browser ("Failed to fetch",
 * "NetworkError") no dice por qué, así que lo traducimos a algo accionable.
 */
export class ErrorRedIOL extends Error {
  readonly causaOriginal: string

  constructor(causaOriginal: string) {
    super(
      'No se pudo llegar a la API de IOL: el pedido no salió del navegador ' +
        `(${causaOriginal}). No es un problema de usuario o contraseña. ` +
        'Algo lo está bloqueando antes de llegar a la red: una extensión (adblock, antitracking), ' +
        'una VPN o proxy, o un antivirus que inspecciona HTTPS. Probá en una ventana de incógnito ' +
        'con las extensiones desactivadas.',
    )
    this.name = 'ErrorRedIOL'
    this.causaOriginal = causaOriginal
  }
}

/**
 * El pedido llega a IOL y vuelve, pero el navegador no deja leer la respuesta
 * porque le falta el header de CORS. No hay nada que arreglar del lado de la
 * app: es cómo responde IOL.
 */
export class ErrorCorsIOL extends Error {
  constructor() {
    super(
      'El login llegó bien a IOL, pero el navegador bloqueó la respuesta: IOL no manda el header ' +
        'access-control-allow-origin cuando el login sale bien (sí lo manda cuando falla). ' +
        'Por eso probar con credenciales inválidas da 401 sin problema y con las tuyas se corta. ' +
        'No es tu usuario, tu contraseña, ni tu red. Desde una web publicada no se puede sortear. ' +
        'Para usar la API, corré la app en tu máquina con "npm run dev" y entrá por localhost:5181: ' +
        'ahí los pedidos pasan por un proxy local y el login funciona. Si no, la importación por CSV ' +
        'cubre lo mismo.',
    )
    this.name = 'ErrorCorsIOL'
  }
}

/**
 * Distingue las dos causas de un fetch que no completa: que el pedido no salga,
 * o que salga y vuelva sin el header que habilita leerlo.
 *
 * En `mode: 'no-cors'` el navegador manda la request igual y devuelve una
 * respuesta opaca sin revisar CORS. Si el pedido normal explota y este no, la
 * request llegó bien y lo que falla es el header de la respuesta.
 *
 * Reintenta el login una vez. Sólo se llega acá cuando la respuesta no se pudo
 * leer, que es justamente el caso en que el login habría salido bien: unas
 * credenciales equivocadas devuelven un 401 perfectamente legible.
 */
async function explicarFalloDeRed(cuerpo: URLSearchParams, original: ErrorRedIOL): Promise<Error> {
  // Por el proxy el pedido es del mismo origen y CORS no interviene, así que un
  // fallo acá es de red de verdad (o el dev server se cayó).
  if (IOL_POR_PROXY) return original

  try {
    await fetch(`${BASE}/token`, {
      method: 'POST',
      mode: 'no-cors',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: cuerpo.toString(),
    })
  } catch {
    return original
  }
  return new ErrorCorsIOL()
}

async function fetchIOL(url: string, init?: RequestInit): Promise<Response> {
  try {
    return await fetch(url, init)
  } catch (e) {
    throw new ErrorRedIOL(e instanceof Error ? e.message : String(e))
  }
}

async function pedirToken(cuerpo: URLSearchParams): Promise<RespuestaToken> {
  const r = await fetchIOL(`${BASE}/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: cuerpo.toString(),
  })
  let json: RespuestaToken = {}
  try {
    json = (await r.json()) as RespuestaToken
  } catch {
    /* respuesta sin cuerpo */
  }
  if (!r.ok || !json.access_token) {
    const detalle = json.error_description || json.error || `HTTP ${r.status}`
    throw new Error(
      r.status === 400 || r.status === 401
        ? `IOL rechazó el login (${detalle}). Revisá usuario y contraseña; si la cuenta tiene ` +
          'segundo factor activado, la API puede no aceptar este método de autenticación.'
        : `No se pudo autenticar contra IOL: ${detalle}`,
    )
  }
  return json
}

/**
 * Inicia sesión. `password` se consume acá y se descarta: no vuelve al store
 * ni se persiste.
 */
export async function iolLogin(
  usuario: string,
  password: string,
  recordar = false,
): Promise<void> {
  const cuerpo = new URLSearchParams({
    username: usuario,
    password,
    grant_type: 'password',
  })

  let json: RespuestaToken
  try {
    json = await pedirToken(cuerpo)
  } catch (e) {
    // Un fetch que no completa no dice por qué. Averiguarlo acá evita mandar al
    // usuario a buscar extensiones y VPNs cuando el problema es de IOL.
    if (e instanceof ErrorRedIOL) throw await explicarFalloDeRed(cuerpo, e)
    throw e
  }

  guardarTokens(json.access_token!, json.refresh_token, json.expires_in ?? 900, recordar)
  sessionStorage.setItem(K_USUARIO, usuario)
  if (recordar) localStorage.setItem(K_USUARIO, usuario)
}

async function refrescar(): Promise<string | undefined> {
  const refresh = leer(K_REFRESH)
  if (!refresh) return undefined
  try {
    const json = await pedirToken(
      new URLSearchParams({ refresh_token: refresh, grant_type: 'refresh_token' }),
    )
    guardarTokens(
      json.access_token!,
      json.refresh_token ?? refresh,
      json.expires_in ?? 900,
      localStorage.getItem(K_RECORDAR) === '1',
    )
    return json.access_token
  } catch {
    iolLimpiarSesion()
    return undefined
  }
}

async function tokenVigente(): Promise<string | undefined> {
  const access = leer(K_ACCESS)
  const expira = Number(leer(K_EXPIRA) ?? 0)
  if (access && Date.now() < expira) return access
  return refrescar()
}

/** GET autenticado contra la API v2. Sólo lectura. */
async function iolGet<T>(path: string): Promise<T> {
  let token = await tokenVigente()
  if (!token) throw new Error('No hay sesión de IOL activa.')

  const pedir = (t: string) =>
    fetchIOL(`${BASE}${path}`, {
      headers: { Authorization: `Bearer ${t}`, Accept: 'application/json' },
    })

  let r = await pedir(token)
  if (r.status === 401) {
    token = await refrescar()
    if (!token) throw new Error('La sesión de IOL expiró. Volvé a conectarte.')
    r = await pedir(token)
  }
  if (!r.ok) throw new Error(`IOL respondió ${r.status} en ${path}`)
  return (await r.json()) as T
}

/* ------------------------------------------------------------------ */
/* Diagnóstico                                                        */
/* ------------------------------------------------------------------ */

export interface PasoDiagnostico {
  paso: string
  ok: boolean
  detalle: string
}

/**
 * Prueba capa por capa la conexión con IOL, SIN usar credenciales reales:
 * manda un usuario y contraseña inexistentes a propósito. Un 400 o 401 es el
 * resultado bueno, porque significa que la request llegó y volvió.
 *
 * Sirve para separar tres cosas que desde la UI se ven igual:
 *   1. el host no es alcanzable (extensión, VPN, proxy, antivirus, DNS);
 *   2. el host responde pero el navegador bloquea por CORS;
 *   3. todo llega bien y el problema son las credenciales o el 2FA.
 */
export async function iolDiagnostico(): Promise<PasoDiagnostico[]> {
  const pasos: PasoDiagnostico[] = []

  pasos.push({
    paso: 'Origen de la página',
    ok: true,
    detalle: window.location.origin,
  })

  // 1) ¿Se puede llegar al host? Un 401 sin cuerpo ya es señal de vida.
  try {
    const r = await fetch(`${BASE}/api/v2/estadocuenta`, {
      headers: { Authorization: 'Bearer diagnostico-sin-token' },
    })
    pasos.push({
      paso: 'Alcanzar api.invertironline.com',
      ok: true,
      detalle: `HTTP ${r.status} — el host responde y el navegador pudo leer la respuesta`,
    })
  } catch (e) {
    pasos.push({
      paso: 'Alcanzar api.invertironline.com',
      ok: false,
      detalle: `${e instanceof Error ? e.message : String(e)} — algo entre el navegador y IOL está cortando el pedido (extensión, VPN, proxy, antivirus o DNS)`,
    })
    return pasos
  }

  // 2) ¿Funciona el endpoint de token con credenciales que no existen?
  try {
    const r = await fetch(`${BASE}/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        username: 'diagnostico-usuario-inexistente',
        password: 'diagnostico-clave-inexistente',
        grant_type: 'password',
      }).toString(),
    })
    const esperado = r.status === 400 || r.status === 401
    pasos.push({
      paso: 'POST /token con credenciales falsas',
      ok: esperado,
      detalle: esperado
        ? `HTTP ${r.status} — correcto: IOL rechaza credenciales inventadas. El canal funciona, así que si tu login falla el problema está en las credenciales o en un 2FA de la cuenta.`
        : `HTTP ${r.status} — respuesta inesperada; pegámela para revisarla.`,
    })
  } catch (e) {
    pasos.push({
      paso: 'POST /token con credenciales falsas',
      ok: false,
      detalle: `${e instanceof Error ? e.message : String(e)} — el host responde para GET pero el POST al token se bloquea. Suele ser Cloudflare desafiando al navegador, o una extensión que filtra formularios de login.`,
    })
  }

  return pasos
}

/**
 * Prueba el login real y reporta la FORMA de la falla, no el resultado.
 *
 * Existe porque hay un caso que el diagnóstico con credenciales falsas no puede
 * distinguir: que la respuesta 401 traiga `access-control-allow-origin` y la 200
 * no. Si fuera así, el canal se ve perfecto con credenciales inventadas y se
 * rompe justo cuando el login sale bien.
 *
 * La forma de comprobarlo es repetir el mismo pedido en `mode: 'no-cors'`. Ahí
 * el navegador manda la request igual pero devuelve una respuesta opaca sin
 * revisar CORS. Si en modo `cors` explota y en `no-cors` no, la request llegó
 * bien a IOL y lo que falla es el header de la respuesta.
 *
 * La contraseña se usa acá y se descarta: no se guarda, no se muestra y no se
 * manda a ningún lado que no sea IOL. Tampoco guarda la sesión.
 */
export async function iolDiagnosticoLogin(
  usuario: string,
  password: string,
): Promise<PasoDiagnostico[]> {
  const pasos: PasoDiagnostico[] = []
  const cuerpo = () =>
    new URLSearchParams({ username: usuario, password, grant_type: 'password' }).toString()

  let corsFallo = false

  // 1) El pedido tal como lo hace la app.
  try {
    const r = await fetch(`${BASE}/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: cuerpo(),
      redirect: 'follow',
    })
    pasos.push({
      paso: 'Login en modo normal (cors)',
      ok: r.ok,
      detalle: r.ok
        ? `HTTP ${r.status} — el login funciona. Si igual falla al conectar, avisame.`
        : `HTTP ${r.status} — IOL rechazó el login. Revisá usuario y contraseña.`,
    })
    if (r.ok) return pasos
  } catch (e) {
    corsFallo = true
    pasos.push({
      paso: 'Login en modo normal (cors)',
      ok: false,
      detalle: `${e instanceof Error ? e.message : String(e)} — el navegador no pudo leer la respuesta.`,
    })
  }

  // 2) ¿Es un redirect a otro host? Con 'manual' un redirect no explota.
  try {
    const r = await fetch(`${BASE}/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: cuerpo(),
      redirect: 'manual',
    })
    pasos.push({
      paso: 'Login sin seguir redirects',
      ok: true,
      detalle:
        r.type === 'opaqueredirect'
          ? 'IOL contesta con un redirect. Esa es la causa: el navegador no puede seguirlo entre dominios distintos.'
          : `HTTP ${r.status} (tipo ${r.type}) — no hay redirect en el medio.`,
    })
  } catch (e) {
    pasos.push({
      paso: 'Login sin seguir redirects',
      ok: false,
      detalle: `${e instanceof Error ? e.message : String(e)} — tampoco funciona sin seguir redirects.`,
    })
  }

  // 3) La prueba decisiva: misma request, sin control de CORS. Sólo tiene
  //    sentido sin proxy; con proxy el pedido ya es del mismo origen.
  if (IOL_POR_PROXY) {
    pasos.push({
      paso: 'Control de CORS',
      ok: true,
      detalle:
        'No aplica: estás en modo local y los pedidos van por el proxy del dev server, así que ' +
        'nunca son cross-origin. Si el login falla acá, el problema sí está en las credenciales.',
    })
    return pasos
  }

  try {
    await fetch(`${BASE}/token`, {
      method: 'POST',
      mode: 'no-cors',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: cuerpo(),
    })
    pasos.push({
      paso: 'Login sin control de CORS (no-cors)',
      ok: true,
      detalle: corsFallo
        ? 'El pedido llegó a IOL y volvió. Conclusión: el problema NO es de red ni de tus credenciales. ' +
          'IOL no manda el header access-control-allow-origin en la respuesta exitosa del login, así que ' +
          'el navegador la bloquea y el token nunca llega a la app. Desde una web estática no hay forma ' +
          'de sortearlo: hace falta un intermediario propio, o usar la importación por CSV.'
        : 'El pedido llegó a IOL.',
    })
  } catch (e) {
    pasos.push({
      paso: 'Login sin control de CORS (no-cors)',
      ok: false,
      detalle: `${e instanceof Error ? e.message : String(e)} — el pedido no sale ni siquiera sin control de CORS: acá sí hay algo de red bloqueando (extensión, VPN, proxy o antivirus).`,
    })
  }

  return pasos
}

/* ------------------------------------------------------------------ */
/* Cotizaciones                                                       */
/* ------------------------------------------------------------------ */

type Tabla = Record<string, { c: number; pct: number }>

/** El endpoint devuelve `{ titulos: [...] }` en algunas versiones y un array
 *  pelado en otras: acepto las dos formas. */
function filasDePanel(resp: unknown): Array<Record<string, unknown>> {
  if (Array.isArray(resp)) return resp as Array<Record<string, unknown>>
  if (resp && typeof resp === 'object') {
    const t = (resp as { titulos?: unknown }).titulos
    if (Array.isArray(t)) return t as Array<Record<string, unknown>>
  }
  return []
}

function num(v: unknown): number | undefined {
  const n = typeof v === 'string' ? Number(v) : v
  return typeof n === 'number' && Number.isFinite(n) ? n : undefined
}

function aTablaIOL(resp: unknown): Tabla {
  const out: Tabla = {}
  for (const fila of filasDePanel(resp)) {
    const simbolo = String(fila.simbolo ?? fila.Simbolo ?? '').trim().toUpperCase()
    if (!simbolo) continue
    const c =
      num(fila.ultimoPrecio) ??
      num(fila.UltimoPrecio) ??
      num(fila.cierreAnterior) ??
      num(fila.precioPromedio)
    if (!c || c <= 0) continue
    out[simbolo] = {
      c,
      pct: num(fila.variacionPorcentual) ?? num(fila.variacion) ?? 0,
    }
  }
  return out
}

const PANELES = {
  cedears: 'cedears',
  acciones: 'acciones',
  bonos: 'titulosPublicos',
} as const

export async function iolCotizacionesPorPanel(): Promise<{
  cedears: Tabla
  acciones: Tabla
  bonos: Tabla
}> {
  const pedir = async (instrumento: string) => {
    try {
      return aTablaIOL(
        await iolGet<unknown>(`/api/v2/Cotizaciones/${instrumento}/argentina/Todos`),
      )
    } catch {
      return {}
    }
  }
  const [cedears, acciones, bonos] = await Promise.all([
    pedir(PANELES.cedears),
    pedir(PANELES.acciones),
    pedir(PANELES.bonos),
  ])
  return { cedears, acciones, bonos }
}

/* ------------------------------------------------------------------ */
/* Cuenta: tenencias, saldos e historial                              */
/* ------------------------------------------------------------------ */

export interface ActivoIOL {
  simbolo: string
  descripcion?: string
  cantidad?: number
  ppc?: number
  ultimoPrecio?: number
  valorizado?: number
  moneda?: string
  tipo?: string
  mercado?: string
  variacionDiaria?: number
}

export async function iolPortafolio(
  pais: 'argentina' | 'estados_Unidos' = 'argentina',
): Promise<ActivoIOL[]> {
  const resp = await iolGet<{ activos?: Array<Record<string, unknown>> }>(
    `/api/v2/portafolio/${pais}`,
  )
  const activos = Array.isArray(resp?.activos) ? resp.activos : []
  return activos.map((a) => {
    const titulo = (a.titulo ?? {}) as Record<string, unknown>
    return {
      simbolo: String(titulo.simbolo ?? a.simbolo ?? '').trim().toUpperCase(),
      descripcion: (titulo.descripcion ?? a.descripcion) as string | undefined,
      cantidad: num(a.cantidad),
      ppc: num(a.ppc),
      ultimoPrecio: num(a.ultimoPrecio),
      valorizado: num(a.valorizado),
      moneda: (titulo.moneda ?? a.moneda) as string | undefined,
      tipo: (titulo.tipo ?? a.tipo) as string | undefined,
      mercado: (titulo.mercado ?? a.mercado) as string | undefined,
      variacionDiaria: num(a.variacionDiaria),
    }
  })
}

export interface SaldoIOL {
  moneda: string
  disponible?: number
  saldo?: number
  total?: number
  titulosValorizados?: number
}

export async function iolEstadoCuenta(): Promise<SaldoIOL[]> {
  const resp = await iolGet<{ cuentas?: Array<Record<string, unknown>> }>(
    '/api/v2/estadocuenta',
  )
  const cuentas = Array.isArray(resp?.cuentas) ? resp.cuentas : []
  return cuentas.map((c) => ({
    moneda: String(c.moneda ?? '').trim(),
    disponible: num(c.disponible),
    saldo: num(c.saldo),
    total: num(c.total),
    titulosValorizados: num(c.titulosValorizados),
  }))
}

export interface OperacionIOL {
  numero?: number
  fechaOrden?: string
  fechaOperada?: string
  tipo?: string
  estado?: string
  simbolo?: string
  mercado?: string
  moneda?: string
  cantidadOperada?: number
  precioOperado?: number
  montoOperado?: number
  cantidad?: number
  precio?: number
  monto?: number
  /** JSON original, para poder ajustar el mapeo si IOL cambia los campos. */
  crudo?: unknown
}

/**
 * Historial de operaciones terminadas entre dos fechas (ISO yyyy-mm-dd).
 *
 * OJO: no pude verificar contra la cuenta real la forma exacta de la respuesta
 * (hace falta credenciales), así que el mapeo es defensivo y la pantalla de
 * importación muestra el JSON crudo de la primera fila para poder corregirlo.
 */
export async function iolOperaciones(
  desde: string,
  hasta: string,
): Promise<OperacionIOL[]> {
  const qs = new URLSearchParams({
    'filtro.estado': 'terminadas',
    'filtro.fechaDesde': desde,
    'filtro.fechaHasta': hasta,
  })
  const resp = await iolGet<unknown>(`/api/v2/operaciones?${qs.toString()}`)
  const filas = Array.isArray(resp)
    ? (resp as Array<Record<string, unknown>>)
    : filasDePanel(resp)

  return filas.map((o) => ({
    numero: num(o.numero),
    fechaOrden: o.fechaOrden as string | undefined,
    fechaOperada: o.fechaOperada as string | undefined,
    tipo: o.tipo as string | undefined,
    estado: o.estado as string | undefined,
    simbolo: o.simbolo as string | undefined,
    mercado: o.mercado as string | undefined,
    moneda: o.moneda as string | undefined,
    cantidadOperada: num(o.cantidadOperada),
    precioOperado: num(o.precioOperado),
    montoOperado: num(o.montoOperado),
    cantidad: num(o.cantidad),
    precio: num(o.precio),
    monto: num(o.monto),
    crudo: o,
  }))
}
