import pg from 'pg'
import nodemailer from 'nodemailer'
import { createAccounts, migrateAccounts } from './accounts.js'
import { createAuthServer } from './server.js'

const origin = new URL(process.env.APP_ORIGIN || 'http://localhost:8080')
const appEnv = process.env.APP_ENV || 'development'
if (!['development', 'production'].includes(appEnv)) throw new Error('Set APP_ENV to development or production.')
const mailMode = process.env.MAIL_MODE || (appEnv === 'development' ? 'log' : 'smtp')
const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(origin.hostname)
if (!['http:', 'https:'].includes(origin.protocol) || origin.href !== origin.origin + '/'
  || (appEnv === 'production' && origin.protocol !== 'https:')) throw new Error('Configure APP_ORIGIN as the public site origin.')
if (mailMode === 'log' && (appEnv !== 'development' || !loopback)) {
  throw new Error('MAIL_MODE=log requires a localhost development origin.')
}
if (!['log', 'smtp'].includes(mailMode) || (mailMode === 'smtp' && (!process.env.SMTP_URL || !process.env.SMTP_FROM))) {
  throw new Error('Configure MAIL_MODE, SMTP_URL, and SMTP_FROM.')
}
if (!process.env.DATABASE_URL) throw new Error('Configure DATABASE_URL for the backend service.')

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 5000 })
pool.on('error', () => console.error('An idle PostgreSQL connection closed.'))
try {
  await migrateAccounts(pool)
} catch {
  await pool.end()
  throw new Error('The account database could not be initialized. Check DATABASE_URL and PostgreSQL readiness.')
}

const transport = mailMode === 'smtp' ? nodemailer.createTransport({
  url: process.env.SMTP_URL, requireTLS: true, connectionTimeout: 5000, greetingTimeout: 5000, socketTimeout: 10_000,
}) : null
const server = createAuthServer({
  accounts: createAccounts(pool),
  appOrigin: origin.origin,
  async sendResetEmail(to, link) {
    if (!transport) {
      console.log(`Local password reset link: ${link}`)
      return
    }
    await transport.sendMail({
      from: process.env.SMTP_FROM, to, subject: 'Reset your Kill the Killer password',
      text: `Open this link within 30 minutes to choose a new password:\n${link}\n\nIf you did not request this reset, you can ignore this email.`,
    })
  },
})
server.listen(Number(process.env.BACKEND_PORT || 3000), '0.0.0.0',
  () => console.log(`Backend service listening on port ${server.address().port}`))

function shutDown() {
  server.close(() => pool.end())
}
process.once('SIGTERM', shutDown)
process.once('SIGINT', shutDown)
