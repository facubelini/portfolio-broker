import clsx from 'clsx'
import type { ButtonHTMLAttributes, ReactNode } from 'react'
import { fmtPct } from '../lib/num'

export function Panel({
  children,
  className,
  titulo,
  accion,
  descripcion,
}: {
  children?: ReactNode
  className?: string
  titulo?: ReactNode
  descripcion?: ReactNode
  accion?: ReactNode
}) {
  return (
    <section className={clsx('panel', className)}>
      {(titulo || accion) && (
        <header className="flex items-start justify-between gap-3 border-b border-[var(--color-borde)] px-4 py-3">
          <div className="min-w-0">
            <h2 className="truncate text-sm font-semibold">{titulo}</h2>
            {descripcion && (
              <p className="mt-0.5 text-xs text-[var(--color-tenue)]">{descripcion}</p>
            )}
          </div>
          {accion && <div className="shrink-0">{accion}</div>}
        </header>
      )}
      {children}
    </section>
  )
}

type Variante = 'primario' | 'neutro' | 'peligro' | 'fantasma'

const VARIANTES: Record<Variante, string> = {
  primario:
    'bg-[var(--color-acento)] text-[#04121c] hover:brightness-110 border-transparent font-semibold',
  neutro:
    'bg-[var(--color-panel2)] text-[var(--color-texto)] hover:border-[#3a4870] border-[var(--color-borde)]',
  peligro:
    'bg-transparent text-[var(--color-rojo)] border-[#4a2530] hover:bg-[#2a1620]',
  fantasma:
    'bg-transparent text-[var(--color-tenue)] border-transparent hover:text-[var(--color-texto)] hover:bg-[var(--color-panel2)]',
}

export function Boton({
  variante = 'neutro',
  className,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { variante?: Variante }) {
  return (
    <button
      {...props}
      className={clsx(
        'inline-flex items-center justify-center gap-1.5 rounded-lg border px-3 py-1.5 text-sm transition',
        'disabled:cursor-not-allowed disabled:opacity-45',
        VARIANTES[variante],
        className,
      )}
    />
  )
}

export function Chip({
  children,
  color,
  className,
}: {
  children: ReactNode
  color?: string
  className?: string
}) {
  return (
    <span
      className={clsx(
        'inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-medium',
        className,
      )}
      style={
        color
          ? { color, backgroundColor: `${color}1f`, border: `1px solid ${color}3d` }
          : undefined
      }
    >
      {children}
    </span>
  )
}

/** Número con color según signo. */
export function Delta({
  valor,
  children,
  className,
  neutroEnCero = true,
}: {
  valor: number | undefined
  children?: ReactNode
  className?: string
  neutroEnCero?: boolean
}) {
  const v = valor ?? 0
  const color =
    v > 0
      ? 'text-[var(--color-verde)]'
      : v < 0
        ? 'text-[var(--color-rojo)]'
        : neutroEnCero
          ? 'text-[var(--color-tenue)]'
          : ''
  return <span className={clsx('num', color, className)}>{children}</span>
}

export function VariacionPct({ pct }: { pct: number | undefined }) {
  if (pct == null) return <span className="text-[var(--color-tenue)]">—</span>
  return (
    <Delta valor={pct} className="text-xs">
      {fmtPct(pct)}
    </Delta>
  )
}

export function Kpi({
  titulo,
  valor,
  detalle,
  color,
}: {
  titulo: string
  valor: ReactNode
  detalle?: ReactNode
  color?: string
}) {
  return (
    <div className="panel px-4 py-3">
      <p className="text-[11px] font-semibold uppercase tracking-wider text-[var(--color-tenue)]">
        {titulo}
      </p>
      <p
        className="num mt-1 text-xl font-semibold tabular-nums"
        style={color ? { color } : undefined}
      >
        {valor}
      </p>
      {detalle && <p className="mt-0.5 text-xs text-[var(--color-tenue)]">{detalle}</p>}
    </div>
  )
}

export function Vacio({
  titulo,
  children,
}: {
  titulo: string
  children?: ReactNode
}) {
  return (
    <div className="px-6 py-14 text-center">
      <p className="text-sm font-medium text-[var(--color-texto)]">{titulo}</p>
      {children && (
        <p className="mx-auto mt-1.5 max-w-md text-xs text-[var(--color-tenue)]">{children}</p>
      )}
    </div>
  )
}

export function Aviso({
  tono = 'info',
  children,
}: {
  tono?: 'info' | 'alerta' | 'error' | 'ok'
  children: ReactNode
}) {
  const estilos = {
    info: 'border-[#24405c] bg-[#0f2130] text-[#bfe3f7]',
    alerta: 'border-[#4d3d17] bg-[#241d0c] text-[#f5dfa6]',
    error: 'border-[#4a2530] bg-[#2a1620] text-[#f8c3cb]',
    ok: 'border-[#1d4a3a] bg-[#0d2620] text-[#b6efd9]',
  }[tono]
  return (
    <div className={clsx('rounded-lg border px-3 py-2 text-xs leading-relaxed', estilos)}>
      {children}
    </div>
  )
}
