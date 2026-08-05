export type Moneda = 'ARS' | 'USD' | 'EXT'

export type TipoActivo =
  | 'CEDEAR'
  | 'CEDEAR_ETF'
  | 'ACCION'
  | 'BONO'
  | 'FCI'
  | 'CRIPTO'
  | 'OTRO'

/** Clase normalizada de movimiento. El broker usa muchas etiquetas distintas
 *  que colapsan en estas. */
export type TipoMovimiento =
  | 'COMPRA'
  | 'VENTA'
  | 'POSICION_INICIAL'
  | 'SALDO_INICIAL'
  | 'TRANSFERENCIA_IN'
  | 'TRANSFERENCIA_OUT'
  | 'DEPOSITO'
  | 'RETIRO'
  | 'DIVIDENDO'
  | 'DIVIDENDO_ESPECIE'
  | 'CAUCION_COLOCACION'
  | 'CAUCION_LIQUIDACION'
  | 'AJUSTE_CASH'
  | 'OTRO'

/** Un movimiento. `total` es SIEMPRE el impacto firmado en efectivo expresado
 *  en `moneda`, tal como lo informa el broker (ya neto de comisiones).
 *  `cantidad` es siempre positiva; el signo lo determina `kind`. */
export interface Movimiento {
  id: string
  fecha: string // ISO yyyy-mm-dd
  fechaLiquidacion?: string
  kind: TipoMovimiento
  ticker?: string
  nombre?: string
  tipo?: TipoActivo
  moneda: Moneda
  mercado?: string
  cantidad?: number
  precio?: number
  montoBruto?: number
  comisiones?: number
  total: number
  nroTicket?: string
  nroComprobante?: string
  notas?: string
  origen: 'broker' | 'manual' | 'ajuste'
  descripcionOriginal?: string
}

export type FuentePrecio =
  | 'auto'
  | 'cedear'
  | 'accion'
  | 'bono'
  | 'binance'
  | 'manual'
  | 'ninguna'

/** Metadatos por instrumento: permiten corregir el tipo detectado, elegir de
 *  dónde sale el precio y fijar precios a mano (FCI, activos ilíquidos). */
export interface MetaInstrumento {
  ticker: string
  nombre?: string
  tipo?: TipoActivo
  moneda?: Moneda
  fuente?: FuentePrecio
  simboloBinance?: string
  precioManual?: number
  /** Divisor del precio de mercado (100 para bonos cotizados por lámina). */
  factorPrecio?: number
  oculto?: boolean
}

export interface Lote {
  fecha: string
  cantidad: number
  costoUnitario: number
}

export interface Posicion {
  ticker: string
  nombre: string
  tipo: TipoActivo
  moneda: Moneda
  cantidad: number
  costoTotal: number
  costoUnitario: number
  lotes: Lote[]
  plRealizado: number
  /** Precio tal como lo publica el mercado (puede ser por lámina o por 1000). */
  precioActual?: number
  /** `precioActual / factorPrecio`: comparable contra el costo unitario. */
  precioUnitario?: number
  factorPrecio?: number
  variacionDia?: number
  fuentePrecio?: FuentePrecio
  precioDesactualizado?: boolean
  valorActual?: number
  plNoRealizado?: number
  plNoRealizadoPct?: number
  peso?: number
}

export interface Cartera {
  posiciones: Posicion[]
  efectivo: Record<Moneda, number>
  plRealizadoTotal: Record<Moneda, number>
  dividendos: Record<Moneda, number>
  comisiones: Record<Moneda, number>
  aportes: Record<Moneda, number>
  retiros: Record<Moneda, number>
  /** Capital con el que arrancaba la cuenta antes del primer movimiento:
   *  costo de las posiciones iniciales más el saldo inicial de efectivo. */
  capitalInicial: Record<Moneda, number>
  avisos: string[]
}

export interface FilaSnapshot {
  instrumentoRaw: string
  ticker?: string
  nombre: string
  cantidad: number
  precio: number
  moneda: Moneda
  total: number
  esEfectivo: boolean
}

export interface Snapshot {
  id: string
  fecha: string
  filas: FilaSnapshot[]
  origen: 'broker' | 'app'
  totalARS?: number
}

export interface Cotizaciones {
  actualizado: number
  cedears: Record<string, { c: number; pct: number }>
  acciones: Record<string, { c: number; pct: number }>
  bonos: Record<string, { c: number; pct: number }>
  cripto: Record<string, { c: number; pct: number }>
  ccl?: number
  mep?: number
  oficial?: number
  cripto_usd?: number
}

export interface Ajustes {
  monedaVista: 'ARS' | 'USD'
  autoRefresh: boolean
}
