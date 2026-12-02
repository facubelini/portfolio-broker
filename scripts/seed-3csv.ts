/** Seed de prueba con varios CSV de movimientos: npx tsx scripts/seed-3csv.ts a.csv b.csv c.csv > public/seed-dev.json */
import { readFileSync } from 'node:fs'
import { parsearMovimientos } from '../src/lib/brokerCsv'
const movimientos = process.argv.slice(2).flatMap((f) => parsearMovimientos(readFileSync(f, 'latin1')).movimientos)
process.stdout.write(JSON.stringify({ version: 1, movimientos, metas: {}, snapshots: [], ajustes: { monedaVista: 'ARS', autoRefresh: true } }))
