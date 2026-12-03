import pg from 'pg'
import { createAccounts, migrateAccounts } from './accounts.js'
import { createAuthServer } from './server.js'

const origin = new URL(process.env.APP_ORIGIN || 'http://localhost:8080')
const appEnv = process.env.APP_ENV || 'development'
if (!['development', 'production'].includes(appEnv)) throw new Error('Set APP_ENV to development or production.')
if (!['http:', 'https:'].includes(origin.protocol) || origin.href !== origin.origin + '/'
  || (appEnv === 'production' && origin.protocol !== 'https:')) throw new Error('Configure APP_ORIGIN as the public site origin.')
if (!process.env.DATABASE_URL) throw new Error('Configure DATABASE_URL for the backend service.')

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 5000 })
pool.on('error', () => console.error('An idle PostgreSQL connection closed.'))
try {
  await migrateAccounts(pool)
} catch {
  await pool.end()
  throw new Error('The account database could not be initialized. Check DATABASE_URL and PostgreSQL readiness.')
}

const server = createAuthServer({
  accounts: createAccounts(pool),
  appOrigin: origin.origin,
  rankServiceToken: process.env.RANK_SERVICE_TOKEN,
})
server.listen(Number(process.env.BACKEND_PORT || 3000), '0.0.0.0',
  () => console.log(`Backend service listening on port ${server.address().port}`))

function shutDown() {
  server.close(() => pool.end())
}
process.once('SIGTERM', shutDown)
process.once('SIGINT', shutDown)
