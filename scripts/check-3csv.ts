import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { parsearMovimientos } from '../src/lib/brokerCsv'
import { calcularCartera } from '../src/lib/portfolio'
const dl = join(homedir(), 'Downloads')
const todos: any[] = []
for (const n of [5, 3, 4]) {
  const r = parsearMovimientos(readFileSync(join(dl, `movimientos_cuenta (${n}).csv`), 'latin1'))
  console.log(n, 'filas', r.filasLeidas, 'movs', r.movimientos.length, 'errores', r.errores.length, 'avisos', r.avisos.length)
  r.errores.slice(0, 5).forEach((e) => console.log('  ERR', e))
  r.avisos.slice(0, 8).forEach((e) => console.log('  AVISO', e))
  todos.push(...r.movimientos)
}
const ids = new Set(todos.map((m) => m.id))
console.log('total', todos.length, 'ids únicos', ids.size)
const kinds: Record<string, number> = {}
todos.forEach((m) => (kinds[m.kind] = (kinds[m.kind] ?? 0) + 1))
console.log(kinds)
const c: any = calcularCartera(todos, {})
console.log('avisos cartera', c.avisos.length); c.avisos.slice(0, 15).forEach((a: string) => console.log('  ', a))
console.log('efectivo', c.efectivo, 'aportes', c.aportes, 'retiros', c.retiros)
const pos = c.posiciones ?? []
console.log('posiciones', pos.length)
pos.forEach((p: any) => console.log(p.ticker, p.lotes.reduce((s: number, l: any) => s + l.cantidad, 0).toFixed(2), 'plReal', Math.round(p.plRealizado)))
