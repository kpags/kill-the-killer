import assert from 'node:assert/strict'
import { once } from 'node:events'
import test from 'node:test'
import { createAuthServer } from '../backend/server.js'
import { hashToken } from '../backend/security.js'

function memoryAccounts() {
  const users = new Map()
  const sessions = new Map()
  const resets = new Map()
  return {
    users, sessions, resets,
    async check() {},
    async register(username, email, passwordHash) {
      const key = username.toLowerCase()
      if (users.has(key) || [...users.values()].some((user) => user.email === email)) {
        throw Object.assign(new Error('Duplicate'), { code: '23505' })
      }
      users.set(key, { id: key, username, email, password_hash: passwordHash })
    },
    async findUser(username) { return users.get(username.toLowerCase()) },
    async createSession(user, hash, expiresAt) {
      sessions.set(hash, { ...user, expires_at: expiresAt })
      return true
    },
    async findSession(hash) {
      const session = sessions.get(hash)
      if (session?.expires_at > Date.now()) return session
    },
    async deleteSession(hash) { sessions.delete(hash) },
    async createReset(email, hash, expiry) {
      if (![...users.values()].some((user) => user.email === email)) return false
      resets.set(email, { hash, expiry })
      return true
    },
    async deleteReset(hash) {
      for (const [email, reset] of resets) if (reset.hash === hash) resets.delete(email)
    },
    async completeReset(email, hash, passwordHash) {
      const reset = resets.get(email)
      if (reset?.hash !== hash || reset.expiry <= Date.now()) return false
      const user = [...users.values()].find((candidate) => candidate.email === email)
      user.password_hash = passwordHash
      resets.delete(email)
      for (const [key, session] of sessions) if (session.id === user.id) sessions.delete(key)
      return true
    },
    async pruneExpired() {},
  }
}

async function setup(context) {
  const appOrigin = 'https://game.example.test'
  const accounts = memoryAccounts()
  const emails = []
  const server = createAuthServer({
    accounts, appOrigin,
    async sendResetEmail(to, link) { emails.push({ to, link }) },
  })
  server.listen(0, '127.0.0.1')
  context.after(() => new Promise((resolve) => server.close(resolve)))
  await once(server, 'listening')
  const url = 'http://127.0.0.1:' + server.address().port
  const get = (path, cookie = '') => fetch(url + path, { headers: { cookie } })
  const post = (action, body, { cookie = '', origin = appOrigin } = {}) => fetch(url + '/api/auth/' + action, {
    method: 'POST',
    headers: { origin, cookie, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
  return { accounts, emails, get, post }
}

test('account signup and login validate inputs and keep session credentials out of JSON', async (context) => {
  const { accounts, get, post } = await setup(context)
  const username = "Player.One+#'"
  const password = 'TestPass123!#$'
  const fields = { username, email: 'person@example.test', password, confirmPassword: password }
  assert.equal((await get('/api/health')).status, 200)
  assert.equal((await get('/api/auth/session')).status, 401)
  assert.equal((await post('register', fields, { origin: 'https://other.example.test' })).status, 403)
  for (const update of [{ username: 'User 1' }, { username: 'A'.repeat(21) },
    { email: 'test@example.test,other' }, { password: 'short' }, { confirmPassword: 'Different123' }]) {
    assert.equal((await post('register', { ...fields, ...update })).status, 400)
  }
  assert.equal((await post('register', fields)).status, 201)
  assert.equal((await post('register', { ...fields, username: 'Other', email: fields.email.toUpperCase() })).status, 409)
  assert.equal((await post('register', { ...fields, username: fields.username.toLowerCase(), email: 'new@example.test' })).status, 409)
  assert.notEqual(accounts.users.get(username.toLowerCase()).password_hash, fields.password)
  assert.equal((await post('login', { username: fields.username, password: 'Incorrect123' })).status, 401)
  const login = await post('login', { username: username.toLowerCase(), password: fields.password })
  assert.equal(login.status, 200)
  const setCookie = login.headers.get('set-cookie')
  assert.match(setCookie, /HttpOnly; SameSite=Lax; Max-Age=604800; Secure/)
  const cookie = setCookie.split(';')[0]
  const session = await (await get('/api/auth/session', cookie)).json()
  assert.deepEqual(session.user, { id: username.toLowerCase(), username })
  assert.ok(Date.parse(session.expiresAt) > Date.now())
  const storedSession = accounts.sessions.get(hashToken(cookie.slice('ktk_session='.length)))
  assert.ok(storedSession)
  const logout = await post('logout', {}, { cookie })
  assert.equal(logout.status, 204)
  assert.match(logout.headers.get('set-cookie'), /Max-Age=0/)
  assert.equal((await get('/api/auth/session', cookie)).status, 401)
})

test('password reset links expire, can be consumed once, and revoke all sessions', async (context) => {
  const { accounts, emails, get, post } = await setup(context)
  const email = 'player@example.test'
  const username = 'ResetPlayer'
  const password = 'ResetPass123'
  assert.equal((await post('register', { username, email, password, confirmPassword: password })).status, 201)
  const login = await post('login', { username, password })
  const cookie = login.headers.get('set-cookie').split(';')[0]
  const known = await post('forgot-password', { email })
  const unknown = await post('forgot-password', { email: 'missing@example.test' })
  assert.equal(known.status, 202)
  assert.equal(unknown.status, 202)
  assert.deepEqual(await known.json(), await unknown.json())
  assert.equal(emails.length, 1)
  assert.equal(emails[0].to, email)
  const expired = new URL(emails[0].link).hash.slice('#reset='.length)
  accounts.resets.get(email).expiry = new Date(0)
  const newPassword = 'Replacement123!?'
  const complete = (token, address = email) => post('reset-password', {
    email: address, token, password: newPassword, confirmPassword: newPassword,
  })
  assert.equal((await complete(expired)).status, 400)
  assert.equal((await post('forgot-password', { email })).status, 202)
  const token = new URL(emails[1].link).hash.slice('#reset='.length)
  assert.equal(accounts.resets.get(email).hash, hashToken(token))
  assert.equal((await complete(token, 'someoneelse@example.test')).status, 400)
  assert.equal((await complete(token)).status, 200)
  assert.equal((await complete(token)).status, 400)
  assert.equal((await get('/api/auth/session', cookie)).status, 401)
  assert.equal((await post('login', { username, password })).status, 401)
  assert.equal((await post('login', { username, password: newPassword })).status, 200)
})
