import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import test from 'node:test'
import { createAuthServer } from '../backend/server.js'
import { accountEconomy } from '../backend/accounts.js'
import { hashToken, newToken } from '../backend/security.js'
import { createAccountVerifier, createMatchSettlement } from '../server/accountSession.js'

const recoveryKeyPattern = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/

function memoryAccounts() {
  const users = new Map()
  const sessions = new Map()
  return {
    users, sessions,
    async check() {},
    async register(username, email, passwordHash, accountKeyHash) {
      const key = username.toLowerCase()
      if (users.has(key) || [...users.values()].some((user) => user.email === email)) {
        throw Object.assign(new Error('Duplicate'), { code: '23505' })
      }
      users.set(key, { id: key, username, email, password_hash: passwordHash, account_key_hash: accountKeyHash })
    },
    async findUser(username) {
      const user = users.get(username.toLowerCase())
      if (user) return { id: user.id, username: user.username, password_hash: user.password_hash }
    },
    async createSession(user, hash, expiresAt, initialKeyHash, previousTokenHash) {
      const verified = users.get(user.id)
      if (verified?.password_hash !== user.password_hash) return null
      const keyIssued = verified.account_key_hash === null
      if (keyIssued) verified.account_key_hash = initialKeyHash
      if (previousTokenHash) sessions.delete(previousTokenHash)
      sessions.set(hash, { id: user.id, username: user.username, expires_at: expiresAt })
      return { keyIssued }
    },
    async findSession(hash) {
      const session = sessions.get(hash)
      if (session?.expires_at > Date.now()) return session
    },
    async deleteSession(hash) { sessions.delete(hash) },
    async completeReset(email, accountKeyHash, passwordHash, replacementKeyHash) {
      const user = [...users.values()].find((candidate) => candidate.email === email)
      if (user?.account_key_hash !== accountKeyHash) return false
      user.password_hash = passwordHash
      user.account_key_hash = replacementKeyHash
      for (const [key, session] of sessions) if (session.id === user.id) sessions.delete(key)
      return true
    },
    async pruneExpired() {},
  }
}

async function setup(context, options = {}) {
  const appOrigin = 'https://game.example.test'
  const accounts = memoryAccounts()
  const server = createAuthServer({ accounts, appOrigin, ...options })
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
  return { accounts, get, post, url }
}

test('guest sign-in uses a temporary session and blocks Career without creating account records', async (context) => {
  const { accounts, get, post, url } = await setup(context)
  const anonymous = await get('/api/auth/session')
  assert.equal(anonymous.status, 401)
  assert.equal((await post('guest', {}, { origin: 'https://other.example.test' })).status, 403)

  const entry = await post('guest', { username: 'Forged', rankId: 'ceo_of_death' })
  assert.equal(entry.status, 201)
  const session = await entry.json()
  assert.deepEqual(Object.keys(session.user).sort(), ['id', 'isGuest', 'username'])
  assert.match(session.user.username, /^Guest-[A-F0-9]{8}$/)
  assert.equal(session.user.isGuest, true)
  const setCookie = entry.headers.get('set-cookie')
  assert.match(setCookie, /Path=\/; HttpOnly; SameSite=Lax; Secure$/)
  assert.doesNotMatch(setCookie, /Max-Age|Expires/i)
  const cookie = setCookie.split(';')[0]
  assert.equal(accounts.users.size, 0)
  assert.equal(accounts.sessions.size, 0)

  const repeated = await post('guest', {}, { cookie })
  assert.equal(repeated.status, 200)
  assert.deepEqual(await repeated.json(), session)
  const refresh = await get('/api/auth/session', cookie)
  assert.equal(refresh.status, 200)
  assert.deepEqual(await refresh.json(), session)
  const verifyAccount = createAccountVerifier(url)
  assert.deepEqual(await verifyAccount(cookie), { ...session.user, expiresAt: Date.parse(session.expiresAt) })
  assert.equal((await get('/api/auth/rank', cookie)).status, 403)
  const logout = await post('logout', {}, { cookie })
  assert.equal(logout.status, 204)
  assert.match(logout.headers.get('set-cookie'), /Max-Age=0/)
  assert.equal((await get('/api/auth/session', cookie)).status, 401)
  assert.equal(await verifyAccount(cookie), null)
})

test('guest passes expire after 24 hours without renewal', async (context) => {
  const { get, post } = await setup(context)
  const start = Date.parse('2026-12-04T00:00:00Z')
  context.mock.timers.enable({ apis: ['Date'], now: start })
  const response = await post('guest', {})
  assert.equal(response.status, 201)
  const { expiresAt, user } = await response.json()
  const cookie = response.headers.get('set-cookie').split(';')[0]
  const lifetime = Date.parse(expiresAt) - start
  assert.equal(lifetime, 24 * 60 * 60 * 1000)
  context.mock.timers.tick(lifetime - 1)
  assert.equal((await get('/api/auth/session', cookie)).status, 200)
  context.mock.timers.tick(1)
  assert.equal((await get('/api/auth/session', cookie)).status, 401)
  const fresh = await post('guest', {}, { cookie })
  assert.equal(fresh.status, 201)
  assert.notEqual((await fresh.json()).user.id, user.id)
})

test('guest rewards are private, credited once, and reset with the session', async (context) => {
  const serviceToken = 'economy-test-token'
  const { get, post, url } = await setup(context, { rankServiceToken: serviceToken })
  const response = await post('guest', {})
  const cookie = response.headers.get('set-cookie').split(';')[0]
  const { user, economy } = await response.json()
  assert.deepEqual(economy.wallet, { ripc: 500, kb: 5 })
  assert.ok(economy.unlockedItemIds.includes('pistol'))
  const match = {
    matchId: randomUUID(), modeId: 'last_man_standing', roomType: 'chill', playerCount: 6,
    players: [{ accountId: user.id, isGuest: true, rewardPlacement: 5, kills: 10 }],
  }
  await assert.rejects(createMatchSettlement(url, 'wrong-token')(match), { status: 403 })
  const settle = createMatchSettlement(url, serviceToken)
  const expected = { ranks: [], awards: [{ accountId: user.id, ripc: 93, kb: 5 }] }
  assert.deepEqual(await settle(match), expected)
  assert.deepEqual(await settle(match), expected)
  assert.deepEqual((await (await get('/api/auth/session', cookie)).json()).economy.wallet, { ripc: 593, kb: 10 })
  assert.equal((await post('purchase-item', { itemId: 'pistol' }, { cookie })).status, 403)
  assert.equal((await post('logout', {}, { cookie })).status, 204)
  assert.deepEqual(await settle(match), { ranks: [], awards: [] })
  const fresh = await (await post('guest', {})).json()
  assert.notEqual(fresh.user.id, user.id)
  assert.deepEqual(fresh.economy.wallet, { ripc: 500, kb: 5 })
})

test('only a signed-in registered account can purchase an item at the catalog price', async (context) => {
  const { accounts, get, post, url } = await setup(context)
  const token = newToken()
  const cookie = `ktk_session=${token}`
  const session = { id: randomUUID(), username: 'Buyer', ripc: 2000, kb: 5,
    purchased_items: [], expires_at: new Date(Date.now() + 60_000) }
  accounts.sessions.set(hashToken(token), session)
  accounts.purchaseItem = async (id, itemId, price) => {
    assert.equal(id, session.id)
    if (itemId === 'pistol') return null
    assert.equal(itemId, 'tear_gas')
    assert.deepEqual(price, { currency: 'ripc', value: 1800 })
    if (session.purchased_items.includes(itemId)) return { economy: accountEconomy(session), chargedAmount: 0 }
    session.ripc -= price.value
    session.purchased_items.push(itemId)
    return { economy: accountEconomy(session), chargedAmount: price.value }
  }
  assert.equal((await post('purchase-item', { itemId: 'tear_gas' })).status, 401)
  assert.equal((await post('purchase-item', { itemId: 'tear_gas' }, { cookie, origin: 'https://invalid.example' })).status, 403)
  assert.equal((await post('purchase-item', { itemId: '__proto__' }, { cookie })).status, 400)
  const free = await (await post('purchase-item', { itemId: 'fist' }, { cookie })).json()
  assert.equal(free.chargedAmount, 0)
  assert.deepEqual(free.economy.wallet, { ripc: 2000, kb: 5 })
  const insufficient = await post('purchase-item', { itemId: 'pistol' }, { cookie })
  assert.equal(insufficient.status, 409)
  assert.equal((await insufficient.json()).error, 'Not enough money')
  const bought = await post('purchase-item', { itemId: 'tear_gas', currency: 'kb', price: 0 }, { cookie })
  assert.equal(bought.status, 200)
  const purchase = await bought.json()
  assert.equal(purchase.chargedAmount, 1800)
  assert.deepEqual(purchase.economy.wallet, { ripc: 200, kb: 5 })
  const repeat = await (await post('purchase-item', { itemId: 'tear_gas' }, { cookie })).json()
  assert.deepEqual(repeat, { economy: purchase.economy, chargedAmount: 0 })
  assert.ok((await createAccountVerifier(url)(cookie)).unlockedItemIds.includes('tear_gas'))
  assert.equal((await (await get('/api/auth/session', cookie)).json()).economy.wallet.ripc, 200)
})

test('perk purchases use the account Kill Bills balance and grant ownership once', async (context) => {
  const { accounts, url, post } = await setup(context)
  const token = newToken()
  const cookie = `ktk_session=${token}`
  const account = { id: randomUUID(), username: 'Buyer', ripc: 500, kb: 5,
    purchased_perks: [], expires_at: new Date(Date.now() + 60_000) }
  accounts.sessions.set(hashToken(token), account)
  accounts.purchasePerk = async (accountId, perkId, { currency, value }) => {
    assert.equal(accountId, account.id)
    assert.equal(currency, 'kb')
    if (account.purchased_perks.includes(perkId)) return { economy: accountEconomy(account), chargedAmount: 0 }
    if (account[currency] < value) return null
    account[currency] -= value
    account.purchased_perks.push(perkId)
    return { economy: accountEconomy(account), chargedAmount: value }
  }
  assert.equal((await post('purchase-perk', { perkId: 'helmet' })).status, 401)
  assert.equal((await post('purchase-perk', { perkId: 'pistol' }, { cookie })).status, 400)
  const free = await (await post('purchase-perk', { perkId: 'gas_mask' }, { cookie })).json()
  assert.deepEqual(free.economy.unlockedPerkIds, ['gas_mask', 'antidote'])
  assert.equal(free.chargedAmount, 0)
  assert.equal((await post('purchase-perk', { perkId: 'extra_ammo' }, { cookie })).status, 409)
  const bought = await (await post('purchase-perk', { perkId: 'helmet', price: 0 }, { cookie })).json()
  assert.equal(bought.chargedAmount, 2)
  assert.deepEqual(bought.economy.wallet, { ripc: 500, kb: 3 })
  assert.deepEqual(bought.economy.unlockedPerkIds, ['gas_mask', 'antidote', 'helmet'])
  assert.deepEqual((await createAccountVerifier(url)(cookie)).unlockedPerkIds, bought.economy.unlockedPerkIds)
  const repeat = await (await post('purchase-perk', { perkId: 'helmet' }, { cookie })).json()
  assert.deepEqual(repeat, { economy: bought.economy, chargedAmount: 0 })
  const guest = await post('guest', {})
  assert.ok((await guest.json()).economy.unlockedPerkIds.includes('extra_ammo'))
  assert.equal((await post('purchase-perk', { perkId: 'helmet' }, {
    cookie: guest.headers.get('set-cookie').split(';')[0],
  })).status, 403)
})

test('Career reads the signed-in account and rank settlement requires a service credential', async (context) => {
  const { accounts, get, url } = await setup(context, { rankServiceToken: 'test-settlement-token' })
  const token = newToken()
  const [first, second] = [randomUUID(), randomUUID()]
  accounts.sessions.set(hashToken(token), { id: first, username: 'CareerPlayer', elo: 701, expires_at: new Date(Date.now() + 60_000) })
  const cookie = `ktk_session=${token}`
  assert.equal((await get('/api/auth/rank')).status, 401)
  const loaded = await get('/api/auth/rank', cookie)
  assert.equal(loaded.status, 200)
  assert.deepEqual(await loaded.json(), { elo: 701 })
  const session = await (await get('/api/auth/session', cookie)).json()
  assert.deepEqual(session.user, { id: first, username: 'CareerPlayer', rankId: 'ceo_of_death' })

  let submitted = null
  accounts.settleRankedMatch = async (match) => {
    submitted = match
    return [{ accountId: first, before: 701, after: 700 }, { accountId: second, before: 3, after: 5 }]
  }
  const match = {
    matchId: randomUUID(), modeId: 'Hitman',
    players: [first, second].map((accountId, index) => ({
      accountId, placement: index + 1, score: 0, kills: 0, deaths: 0, penalties: 0, forfeited: false,
    })),
  }
  function settle(payload, headers = {}) {
    return fetch(url + '/internal/rank-results', {
      method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(payload),
    })
  }
  assert.equal((await settle(match, { cookie })).status, 403)
  assert.equal(submitted, null)
  const service = { authorization: 'Bearer test-settlement-token' }
  assert.equal((await settle({ ...match, players: [match.players[0], match.players[0]] }, service)).status, 400)
  assert.equal((await settle(match, service)).status, 200)
  assert.deepEqual(submitted, match)
})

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
  const signup = await post('register', fields)
  assert.equal(signup.status, 201)
  assert.equal(signup.headers.get('cache-control'), 'no-store')
  const { accountKey } = await signup.json()
  assert.match(accountKey, recoveryKeyPattern)
  assert.equal((await post('register', { ...fields, username: 'Other', email: fields.email.toUpperCase() })).status, 409)
  assert.equal((await post('register', { ...fields, username: fields.username.toLowerCase(), email: 'new@example.test' })).status, 409)
  const storedUser = accounts.users.get(username.toLowerCase())
  assert.notEqual(storedUser.password_hash, fields.password)
  assert.equal(storedUser.account_key_hash, hashToken(accountKey))
  assert.equal((await post('login', { username: fields.username, password: 'Incorrect123' })).status, 401)
  const login = await post('login', { username: username.toLowerCase(), password: fields.password })
  assert.equal(login.status, 200)
  assert.deepEqual(Object.keys(await login.json()).sort(), ['economy', 'expiresAt', 'user'])
  const setCookie = login.headers.get('set-cookie')
  assert.match(setCookie, /HttpOnly; SameSite=Lax; Max-Age=604800; Secure/)
  const cookie = setCookie.split(';')[0]
  const session = await (await get('/api/auth/session', cookie)).json()
  assert.deepEqual(Object.keys(session).sort(), ['economy', 'expiresAt', 'user'])
  assert.deepEqual(session.economy.wallet, { ripc: 500, kb: 5 })
  assert.deepEqual(session.user, { id: username.toLowerCase(), username })
  assert.ok(Date.parse(session.expiresAt) > Date.now())
  const storedSession = accounts.sessions.get(hashToken(cookie.slice('ktk_session='.length)))
  assert.ok(storedSession)
  const logout = await post('logout', {}, { cookie })
  assert.equal(logout.status, 204)
  assert.match(logout.headers.get('set-cookie'), /Max-Age=0/)
  assert.equal((await get('/api/auth/session', cookie)).status, 401)
})

test('reset requires the matching recovery key, rotates it once, and revokes all sessions', async (context) => {
  const { accounts, get, post } = await setup(context)
  const email = 'player@example.test'
  const username = 'ResetPlayer'
  const password = 'ResetPass123'
  const signup = await post('register', { username, email, password, confirmPassword: password })
  assert.equal(signup.status, 201)
  const { accountKey } = await signup.json()
  const cookies = []
  for (let index = 0; index < 2; index++) {
    const login = await post('login', { username, password })
    assert.equal(login.status, 200)
    cookies.push(login.headers.get('set-cookie').split(';')[0])
  }
  assert.equal((await post('forgot-password', { email })).status, 404)
  const newPassword = 'Replacement123!?'
  const complete = (key, address = email, confirmPassword = newPassword) => post('reset-password', {
    email: address, accountKey: key, password: newPassword, confirmPassword,
  })
  const wrongKey = await complete(randomUUID())
  const unknownEmail = await complete(accountKey, 'someoneelse@example.test')
  assert.equal(wrongKey.status, 400)
  assert.equal(unknownEmail.status, 400)
  assert.deepEqual(await wrongKey.json(), await unknownEmail.json())
  assert.equal((await complete(undefined)).status, 400)
  assert.equal((await complete(accountKey, email, 'mismatch')).status, 400)
  for (const cookie of cookies) assert.equal((await get('/api/auth/session', cookie)).status, 200)
  const resets = await Promise.all([complete(accountKey), complete(accountKey.toUpperCase(), email.toUpperCase())])
  assert.deepEqual(resets.map((response) => response.status).sort(), [200, 400])
  const success = resets.find((response) => response.ok)
  const { accountKey: replacementKey } = await success.json()
  assert.match(success.headers.get('set-cookie'), /Max-Age=0/)
  assert.match(replacementKey, recoveryKeyPattern)
  assert.notEqual(replacementKey, accountKey)
  assert.equal(accounts.users.get(username.toLowerCase()).account_key_hash, hashToken(replacementKey))
  assert.equal((await complete(accountKey)).status, 400)
  for (const cookie of cookies) assert.equal((await get('/api/auth/session', cookie)).status, 401)
  assert.equal((await post('login', { username, password })).status, 401)
  assert.equal((await post('login', { username, password: newPassword })).status, 200)
  assert.equal((await complete(replacementKey)).status, 200)
})

test('accounts created before recovery keys receive one on their first successful login', async (context) => {
  const { accounts, get, post } = await setup(context)
  const username = 'ExistingPlayer'
  const email = 'existing@example.test'
  const password = 'ExistingPass123'
  assert.equal((await post('register', { username, email, password, confirmPassword: password })).status, 201)
  const user = accounts.users.get(username.toLowerCase())
  user.account_key_hash = null
  assert.equal((await post('login', { username, password: 'WrongPass123' })).status, 401)
  assert.equal(user.account_key_hash, null)
  const logins = await Promise.all([post('login', { username, password }), post('login', { username, password })])
  let issued = 0
  for (const login of logins) {
    assert.equal(login.status, 200)
    const { accountKey } = await login.json()
    if (accountKey) {
      issued++
      assert.match(accountKey, recoveryKeyPattern)
      assert.equal(user.account_key_hash, hashToken(accountKey))
    }
    const session = await get('/api/auth/session', login.headers.get('set-cookie').split(';')[0])
    assert.equal(session.status, 200)
    assert.deepEqual(Object.keys(await session.json()).sort(), ['economy', 'expiresAt', 'user'])
  }
  assert.equal(issued, 1)
})
