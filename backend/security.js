import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'

export const sessionSeconds = 7 * 24 * 60 * 60
const sessionCookie = 'ktk_session'
const tokenPattern = /^[A-Za-z0-9_-]{43}$/
const accountKeyPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
const usernamePattern = /^[\x21-\x7E]{1,20}$/
const passwordPattern = /^[\x21-\x7E]{8,128}$/
const derive = promisify(scrypt)
const scryptOptions = { N: 2 ** 17, r: 8, p: 1, maxmem: 160 * 1024 ** 2 }
const dummyHash = `${'0'.repeat(32)}:${'0'.repeat(64)}`

export const validUsername = (username) => typeof username === 'string' && usernamePattern.test(username)
export const validPassword = (password) => typeof password === 'string' && passwordPattern.test(password)
export const newToken = () => randomBytes(32).toString('base64url')
export const newAccountKey = () => randomUUID()
export const hashToken = (token) => createHash('sha256').update(token).digest('hex')

export function normalizeAccountKey(value) {
  if (typeof value !== 'string') return null
  const key = value.trim().toLowerCase()
  return accountKeyPattern.test(key) ? key : null
}

export function normalizeEmail(value) {
  if (typeof value !== 'string') return null
  const email = value.trim().toLowerCase()
  const [local, domain, extra] = email.split('@')
  if (email.length > 254 || extra !== undefined || !local || local.length > 64 || !domain) return null
  if (!/^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+$/.test(local) || local.startsWith('.') || local.endsWith('.') || local.includes('..')) return null
  const label = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/
  if (!domain.includes('.') || !domain.split('.').every((part) => label.test(part))) return null
  return email
}

export function readSessionCookie(cookies = '') {
  for (const entry of cookies.split(';')) {
    const [name, value] = entry.trim().split('=')
    if (name === sessionCookie && value && tokenPattern.test(value)) return value
  }
}

export function formatSessionCookie(token, secure, { browserSession = false } = {}) {
  const lifetime = token && browserSession ? '' : `; Max-Age=${token ? sessionSeconds : 0}`
  return `${sessionCookie}=${token ?? ''}; Path=/; HttpOnly; SameSite=Lax${lifetime}${secure ? '; Secure' : ''}`
}

export async function hashPassword(password) {
  const salt = randomBytes(16).toString('hex')
  const key = await derive(password, salt, 32, scryptOptions)
  return `${salt}:${key.toString('hex')}`
}

export async function verifyPassword(password, storedHash = dummyHash) {
  const [salt, key] = storedHash.split(':')
  const actual = await derive(password, salt, 32, scryptOptions)
  return timingSafeEqual(actual, Buffer.from(key, 'hex'))
}
