/**
 * Genera el JSON que la app guarda en localStorage a partir de los CSV del
 * broker. Sirve para probar la UI con datos reales sin pasar por el uploader.
 *
 *   npx tsx scripts/seed-local.ts > seed.json
 */
import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { parsearMovimientos, parsearSnapshot } from '../src/lib/brokerCsv'

const dl = join(homedir(), 'Downloads')
const rutaMovs = process.argv[2] ?? join(dl, 'movimientos_cuenta.csv')
const rutaRep = process.argv[3] ?? join(dl, 'portfolio_report_20260701.csv')

const { movimientos } = parsearMovimientos(readFileSync(rutaMovs, 'latin1'))
const snapshots = []
if (existsSync(rutaRep)) {
  const { snapshot } = parsearSnapshot(readFileSync(rutaRep, 'latin1'), rutaRep)
  if (snapshot) snapshots.push(snapshot)
}

process.stdout.write(
  JSON.stringify({
    version: 1,
    movimientos,
    metas: {
      COCOSPPA: {
        ticker: 'COCOSPPA',
        tipo: 'FCI',
        fuente: 'manual',
        precioManual: 1399.42,
      },
    },
    snapshots,
    ajustes: { monedaVista: 'ARS', autoRefresh: true },
  }),
)
