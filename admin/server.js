import AdminJSExpress from '@adminjs/express'
import { PrismaPg } from '@prisma/adapter-pg'
import connectPgSimple from 'connect-pg-simple'
import express from 'express'
import { rateLimit } from 'express-rate-limit'
import session from 'express-session'
import pg from 'pg'
import { normalizeEmail, verifyPassword } from '../backend/security.js'
import { createDashboard } from './dashboard.js'
import { PrismaClient } from './generated/client.ts'

const port = Number(process.env.ADMIN_PORT || 3001)
const email = normalizeEmail(process.env.ADMIN_EMAIL)
const passwordHash = process.env.ADMIN_PASSWORD_HASH ?? ''
const secret = process.env.ADMIN_SESSION_SECRET ?? ''
const databaseUrl = process.env.ADMIN_DATABASE_URL
if (!Number.isInteger(port) || port < 1024 || port > 65535 || !email || !databaseUrl
  || !/^[a-f0-9]{32}:[a-f0-9]{64}$/.test(passwordHash) || !/^[a-f0-9]{64}$/.test(secret)) {
  throw new Error('Configure ADMIN_PORT, ADMIN_EMAIL, ADMIN_DATABASE_URL, ADMIN_PASSWORD_HASH, and ADMIN_SESSION_SECRET.')
}

const host = `127.0.0.1:${port}`
const origin = `http://${host}`
const pool = new pg.Pool({ connectionString: databaseUrl, max: 4, connectionTimeoutMillis: 5000 })
pool.on('error', () => console.error('An idle AdminJS database connection closed.'))
const prisma = new PrismaClient({ adapter: new PrismaPg(pool) })
const Store = connectPgSimple(session)
const store = new Store({ pool, schemaName: 'ktk_admin', tableName: 'sessions' })
const dashboard = createDashboard(prisma)
const app = express()
let checkingPassword = false

app.disable('x-powered-by')
app.use((request, response, next) => {
  response.set({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'same-origin',
    'X-Frame-Options': 'DENY', 'X-Content-Type-Options': 'nosniff' })
  if (request.headers.host !== host) return response.sendStatus(403)
  if (!['GET', 'HEAD'].includes(request.method)) {
    if (request.headers.origin !== origin) return response.sendStatus(403)
    if (Number(request.headers['content-length']) > 16 * 1024) return response.sendStatus(413)
  }
  next()
})
app.post('/admin/login', rateLimit({ windowMs: 15 * 60_000, limit: 8, standardHeaders: 'draft-8', legacyHeaders: false }))

app.use('/admin', AdminJSExpress.buildAuthenticatedRouter(dashboard, {
  cookieName: 'ktk_admin_session',
  cookiePassword: secret,
  async authenticate(submittedEmail, password, { req }) {
    if (checkingPassword || normalizeEmail(submittedEmail) !== email
      || typeof password !== 'string' || password.length < 1 || password.length > 256) return null
    checkingPassword = true
    try {
      if (!await verifyPassword(password, passwordHash)) return null
      await new Promise((resolve, reject) => req.session.regenerate((error) => error ? reject(error) : resolve()))
      return { email }
    } finally {
      checkingPassword = false
    }
  },
}, null, {
  store,
  resave: false,
  saveUninitialized: false,
  cookie: { path: '/admin', httpOnly: true, sameSite: 'strict', maxAge: 30 * 60_000 },
}, { maxFields: 20, maxFieldsSize: 16 * 1024, maxFileSize: 1 }))

app.use((error, _request, response, next) => {
  if (response.headersSent) return next(error)
  console.error('An AdminJS request failed.')
  response.status(500).send('The admin request could not be completed.')
})

try {
  await prisma.player.count()
  await pool.query('SELECT sid FROM ktk_admin.sessions LIMIT 0')
  const { rows: [permissions] } = await pool.query(`
    SELECT has_column_privilege(current_user, 'public.users', 'password_hash', 'SELECT')
      OR has_column_privilege(current_user, 'public.users', 'account_key_hash', 'SELECT') AS "canReadCredentials"
  `)
  if (permissions.canReadCredentials) throw new Error('The admin connection can read game credentials.')
} catch {
  await store.close()
  await prisma.$disconnect()
  await pool.end()
  throw new Error('AdminJS could not reach its database. Run the AdminJS database setup and check ADMIN_DATABASE_URL.')
}

const listenHost = process.env.ADMIN_LISTEN_HOST || '127.0.0.1'
const server = app.listen(port, listenHost, () => console.log(`AdminJS available on ${origin}/admin through loopback.`))
function shutDown() {
  server.close(async () => {
    await store.close()
    await prisma.$disconnect()
    await pool.end()
  })
}
process.once('SIGTERM', shutDown)
process.once('SIGINT', shutDown)
