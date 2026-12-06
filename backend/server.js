import { createServer } from 'node:http'
import { randomUUID, timingSafeEqual } from 'node:crypto'
import { rankForElo } from '../shared/ranking.js'
import { currencyNames, matchCurrency, startingWallet } from '../shared/economy.js'
import { inventory } from '../shared/inventory.js'
import { perkCatalog } from '../shared/perks.js'
import { accountEconomy } from './accounts.js'
import { formatSessionCookie, hashPassword, hashToken, newAccountKey, newToken, normalizeAccountKey,
  normalizeEmail, readSessionCookie, sessionSeconds, validPassword, validUsername, verifyPassword } from './security.js'

const invalidCredentials = 'Invalid username or password.'
const invalidReset = 'The email or recovery key is incorrect.'
const bodyLimit = 16 * 1024
const rateWindowMs = 15 * 60 * 1000
const limits = { register: 8, login: 30, guest: 60, 'reset-password': 20 }
const purchases = {
  'purchase-item': { catalog: inventory, field: 'itemId', name: 'item', method: 'purchaseItem' },
  'purchase-perk': { catalog: perkCatalog, field: 'perkId', name: 'perk', method: 'purchasePerk' },
}
const guestLifetimeMs = 24 * 60 * 60 * 1000
const guestSessionCapacity = 10_000
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/

function validRankedMatch({ matchId, modeId, players }) {
  if (typeof matchId !== 'string' || !uuid.test(matchId)
    || !['Hitman', 'last_man_standing'].includes(modeId)
    || !Array.isArray(players) || players.length < 2 || players.length > 6) return false
  return players.every((player) => player && typeof player.accountId === 'string' && uuid.test(player.accountId)
    && Number.isInteger(player.placement) && player.placement >= 1 && player.placement <= players.length
    && typeof player.forfeited === 'boolean'
    && [player.score, player.kills, player.deaths, player.penalties]
      .every((value) => Number.isInteger(value) && value >= 0 && value <= 2_147_483_647))
    && new Set(players.map(({ accountId }) => accountId)).size === players.length
}

function validMatchSettlement(match) {
  const { matchId, modeId, roomType, playerCount, players } = match
  if (typeof matchId !== 'string' || !uuid.test(matchId) || !['Hitman', 'last_man_standing'].includes(modeId)
    || !['ranked', 'chill'].includes(roomType) || !Number.isInteger(playerCount) || playerCount < 2 || playerCount > 6
    || !Array.isArray(players) || players.length > playerCount) return false
  if (roomType === 'ranked' && (playerCount !== players.length || !validRankedMatch(match))) return false
  return players.every((player) => player && typeof player.accountId === 'string' && uuid.test(player.accountId)
    && typeof player.isGuest === 'boolean' && !(roomType === 'ranked' && player.isGuest)
    && Number.isInteger(player.kills) && player.kills >= 0 && player.kills < 2_147_483_000
    && (player.rewardPlacement === null ? roomType === 'ranked'
      : Number.isInteger(player.rewardPlacement) && player.rewardPlacement >= 1 && player.rewardPlacement <= playerCount))
    && new Set(players.map(({ accountId }) => accountId)).size === players.length
}

class RequestError extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
  }
}

function send(response, status, body, headers = {}) {
  response.writeHead(status, { 'Cache-Control': 'no-store', 'Content-Type': 'application/json; charset=utf-8', ...headers })
  response.end(body === undefined ? undefined : JSON.stringify(body))
}

async function readBody(request) {
  if (request.headers['content-type']?.split(';')[0].trim() !== 'application/json') {
    throw new RequestError(415, 'Send a JSON request.')
  }
  let length = 0
  const chunks = []
  // Keep the connection available for a 413 response after a payload exceeds the limit.
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    length += chunk.length
    if (length > bodyLimit) {
      request.resume()
      throw new RequestError(413, 'The request is too large.')
    }
    chunks.push(chunk)
  }
  try {
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    if (body && typeof body === 'object' && !Array.isArray(body)) return body
  } catch {
    // Malformed input receives the same response as a non-object payload.
  }
  throw new RequestError(400, 'Send a JSON object.')
}

function validateNewPassword(password, confirmPassword) {
  if (!validPassword(password)) throw new RequestError(400, 'Use 8–128 letters, digits, or symbols for your password, without spaces.')
  if (password !== confirmPassword) throw new RequestError(400, 'The passwords do not match.')
}

export function createAuthServer({ accounts, appOrigin, rankServiceToken, logger = console }) {
  const attempts = new Map()
  const guests = new Map()
  const guestTokens = new Map()
  const secureCookie = new URL(appOrigin).protocol === 'https:'
  const rankAuthorization = rankServiceToken && Buffer.from(hashToken(`Bearer ${rankServiceToken}`))
  let activeHashes = 0

  function canAttempt(key, limit) {
    const now = Date.now()
    let attempt = attempts.get(key)
    if (!attempt || attempt.until <= now) {
      attempt = { count: 0, until: now + rateWindowMs }
      attempts.set(key, attempt)
    }
    return ++attempt.count <= limit
  }

  async function passwordWork(work) {
    if (activeHashes >= 2) throw new RequestError(429, 'Too many requests. Try again shortly.')
    activeHashes++
    try {
      return await work()
    } finally {
      activeHashes--
    }
  }

  function findGuest(tokenHash) {
    const guest = guests.get(tokenHash)
    if (guest && guest.expiresAt.getTime() > Date.now()) return guest
    if (guest) removeGuest(tokenHash)
    return null
  }

  function removeGuest(tokenHash) {
    const guest = guests.get(tokenHash)
    if (!guest) return false
    guestTokens.delete(guest.user.id)
    return guests.delete(tokenHash)
  }

  function guestSession({ user, expiresAt, wallet }) {
    return { user, expiresAt, economy: { wallet, unlockedItemIds: Object.keys(inventory), unlockedPerkIds: Object.keys(perkCatalog) } }
  }

  async function playAsGuest(response, tokenHash) {
    const current = findGuest(tokenHash)
    if (current) return send(response, 200, guestSession(current))
    if (tokenHash && await accounts.findSession(tokenHash)) {
      throw new RequestError(409, 'Log out to play as a guest.')
    }
    if (guests.size >= guestSessionCapacity) throw new RequestError(429, 'Guest access is busy. Try again shortly.')
    const token = newToken()
    const id = randomUUID()
    const guest = {
      user: { id, username: `Guest-${id.slice(0, 8).toUpperCase()}`, isGuest: true },
      expiresAt: new Date(Date.now() + guestLifetimeMs),
      wallet: { ...startingWallet },
      rewards: new Map(),
    }
    const hash = hashToken(token)
    guests.set(hash, guest)
    guestTokens.set(id, hash)
    return send(response, 201, guestSession(guest), {
      'Set-Cookie': formatSessionCookie(token, secureCookie, { browserSession: true }),
    })
  }

  async function settleMatch(match) {
    const registered = match.players.filter(({ isGuest }) => !isGuest)
    const result = registered.length ? await accounts.settleMatch({ ...match, players: registered }) : { ranks: [], awards: [] }
    for (const player of match.players) {
      if (!player.isGuest) continue
      const guest = findGuest(guestTokens.get(player.accountId))
      if (!guest) continue
      let award = guest.rewards.get(match.matchId)
      if (!award) {
        award = matchCurrency(match.modeId, match.roomType, { placement: player.rewardPlacement, kills: player.kills })
        guest.wallet.ripc += award.ripc
        guest.wallet.kb += award.kb
        guest.rewards.set(match.matchId, award)
      }
      result.awards.push({ accountId: player.accountId, ...award })
    }
    return result
  }

  async function register(response, body) {
    const { username, password, confirmPassword } = body
    const email = normalizeEmail(body.email)
    if (!validUsername(username)) throw new RequestError(400, 'Use 1–20 letters, digits, or symbols for your username, without spaces.')
    if (!email) throw new RequestError(400, 'Enter a valid email address.')
    validateNewPassword(password, confirmPassword)
    const passwordHash = await passwordWork(() => hashPassword(password))
    const accountKey = newAccountKey()
    try {
      await accounts.register(username, email, passwordHash, hashToken(accountKey))
    } catch (error) {
      if (error.code === '23505') throw new RequestError(409, 'That username or email is already in use.')
      throw error
    }
    send(response, 201, { accountKey })
  }

  async function login(response, body, previousTokenHash, client) {
    const { username, password } = body
    if (!validUsername(username) || !validPassword(password)) throw new RequestError(401, invalidCredentials)
    if (!canAttempt(`login:${client}:${username.toLowerCase()}`, 8)) {
      throw new RequestError(429, 'Too many requests. Try again later.')
    }
    const user = await accounts.findUser(username)
    const verified = await passwordWork(() => verifyPassword(password, user?.password_hash))
    if (!verified || !user) throw new RequestError(401, invalidCredentials)
    const token = newToken()
    const expiresAt = new Date(Date.now() + sessionSeconds * 1000)
    const accountKey = newAccountKey()
    const wasGuest = guests.has(previousTokenHash)
    const session = await accounts.createSession(user, hashToken(token), expiresAt, hashToken(accountKey),
      wasGuest ? undefined : previousTokenHash)
    if (!session) throw new RequestError(401, invalidCredentials)
    if (wasGuest) removeGuest(previousTokenHash)
    send(response, 200, { user: { id: user.id, username: user.username }, expiresAt, economy: accountEconomy(user),
      ...(session.keyIssued ? { accountKey } : {}) },
      { 'Set-Cookie': formatSessionCookie(token, secureCookie) })
  }

  async function handle(request, response) {
    const path = request.url?.split('?')[0]
    if (request.method === 'POST' && (path === '/internal/rank-results' || path === '/internal/match-results')) {
      const authorization = Buffer.from(hashToken(request.headers.authorization ?? ''))
      if (!rankAuthorization || !timingSafeEqual(authorization, rankAuthorization)) {
        throw new RequestError(403, 'Rank settlement requires service authorization.')
      }
      const match = await readBody(request)
      if (path === '/internal/match-results') {
        if (!validMatchSettlement(match)) throw new RequestError(400, 'Invalid match results.')
        return send(response, 200, await settleMatch(match))
      }
      if (!validRankedMatch(match)) throw new RequestError(400, 'Invalid ranked match results.')
      return send(response, 200, { players: await accounts.settleRankedMatch(match) })
    }
    const token = readSessionCookie(request.headers.cookie)
    const tokenHash = token && hashToken(token)
    if (request.method === 'GET' && path === '/api/health') {
      try {
        await accounts.check()
        return send(response, 200, { status: 'ok' })
      } catch {
        return send(response, 503, { status: 'unavailable' })
      }
    }
    if (request.method === 'GET' && path === '/api/auth/session') {
      const guest = findGuest(tokenHash)
      if (guest) return send(response, 200, guestSession(guest))
      const session = tokenHash && await accounts.findSession(tokenHash)
      if (!session) throw new RequestError(401, 'Log in to continue.')
      const rankId = Number.isInteger(session.elo) ? rankForElo(session.elo).id : undefined
      return send(response, 200, { user: { id: session.id, username: session.username, rankId }, expiresAt: session.expires_at,
        economy: accountEconomy(session) })
    }
    if (request.method === 'GET' && path === '/api/auth/rank') {
      if (findGuest(tokenHash)) throw new RequestError(403, 'Career is available to registered players.')
      const session = tokenHash && await accounts.findSession(tokenHash)
      if (!session) throw new RequestError(401, 'Log in to continue.')
      return send(response, 200, { elo: session.elo })
    }
    const action = path?.startsWith('/api/auth/') && path.slice('/api/auth/'.length)
    const purchaseType = Object.hasOwn(purchases, action) ? purchases[action] : null
    if (request.method !== 'POST' || !(action === 'logout' || purchaseType || Object.hasOwn(limits, action))) {
      throw new RequestError(404, 'The endpoint was not found.')
    }
    if (request.headers.origin !== appOrigin) throw new RequestError(403, 'This origin cannot submit account requests.')
    const client = request.headers['x-real-ip'] || request.socket.remoteAddress
    if (Object.hasOwn(limits, action) && !canAttempt(`${action}:${client}`, limits[action])) {
      throw new RequestError(429, 'Too many requests. Try again later.')
    }
    if (action === 'logout') {
      if (tokenHash && !removeGuest(tokenHash)) await accounts.deleteSession(tokenHash)
      return send(response, 204, undefined, { 'Set-Cookie': formatSessionCookie(null, secureCookie) })
    }
    const body = await readBody(request)
    if (action === 'guest') return playAsGuest(response, tokenHash)
    if (action === 'register') return register(response, body)
    if (action === 'login') return login(response, body, tokenHash, client)
    if (purchaseType) {
      const { catalog, field, name, method } = purchaseType
      if (findGuest(tokenHash)) throw new RequestError(403, `All ${name}s are already available to guests.`)
      const session = tokenHash && await accounts.findSession(tokenHash)
      if (!session) throw new RequestError(401, 'Log in to continue.')
      const id = body[field]
      if (typeof id !== 'string' || !Object.hasOwn(catalog, id)) throw new RequestError(400, `Unknown ${name}.`)
      const price = catalog[id].price
      if (price?.value == null) return send(response, 200, { economy: accountEconomy(session), chargedAmount: 0 })
      if (!Object.hasOwn(currencyNames, price.currency) || !Number.isSafeInteger(price.value) || price.value < 0) {
        throw new RequestError(503, `This ${name} is temporarily unavailable.`)
      }
      const purchase = await accounts[method](session.id, id, price)
      if (!purchase) throw new RequestError(409, 'Not enough money')
      return send(response, 200, purchase)
    }
    const email = normalizeEmail(body.email)
    if (!email) throw new RequestError(400, 'Enter a valid email address.')
    const accountKey = normalizeAccountKey(body.accountKey)
    if (!accountKey) throw new RequestError(400, invalidReset)
    validateNewPassword(body.password, body.confirmPassword)
    const passwordHash = await passwordWork(() => hashPassword(body.password))
    const replacement = newAccountKey()
    if (!await accounts.completeReset(email, hashToken(accountKey), passwordHash, hashToken(replacement))) {
      throw new RequestError(400, invalidReset)
    }
    removeGuest(tokenHash)
    send(response, 200, { accountKey: replacement },
      { 'Set-Cookie': formatSessionCookie(null, secureCookie) })
  }

  const server = createServer({ requestTimeout: 10_000, headersTimeout: 5000 }, (request, response) => {
    handle(request, response).catch((error) => {
      if (error instanceof RequestError) return send(response, error.status, { error: error.message })
      logger.error('The backend service could not complete a request.')
      send(response, 503, { error: 'The account service is temporarily unavailable.' })
    })
  })
  const sweep = setInterval(() => {
    for (const [key, attempt] of attempts) if (attempt.until <= Date.now()) attempts.delete(key)
    for (const key of guests.keys()) findGuest(key)
    accounts.pruneExpired().catch(() => logger.error('Could not prune expired account records.'))
  }, rateWindowMs)
  sweep.unref()
  server.once('close', () => clearInterval(sweep))
  return server
}
