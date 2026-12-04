import { clampElo, rankById } from '../shared/ranking.js'

export function createAccountVerifier(apiOrigin) {
  const sessionUrl = new URL('/api/auth/session', apiOrigin)
  return async function verifyAccount(cookie) {
    if (!cookie) return null
    const response = await fetch(sessionUrl, {
      headers: { cookie },
      signal: AbortSignal.timeout(2500),
    })
    if (response.status === 401) return null
    if (!response.ok) throw new Error('Account verification is unavailable.')
    const { user, expiresAt } = await response.json()
    const expires = Date.parse(expiresAt)
    if (!user?.id || !user.username || !Number.isFinite(expires) || expires <= Date.now()) return null
    if (user.isGuest === true) return { id: user.id, username: user.username, expiresAt: expires, isGuest: true }
    return { id: user.id, username: user.username, expiresAt: expires, rankId: rankById(user.rankId)?.id }
  }
}

export function createRankSettlement(apiOrigin, token) {
  if (!token) return undefined
  const url = new URL('/internal/rank-results', apiOrigin)
  return async function settleRankedMatch(match) {
    const response = await fetch(url, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify(match),
      signal: AbortSignal.timeout(4000),
    })
    if (!response.ok) {
      throw Object.assign(new Error('Rank settlement failed.'), { status: response.status })
    }
    const { players } = await response.json()
    const validElo = (value) => Number.isInteger(value) && clampElo(value) === value
    if (!Array.isArray(players) || players.length !== match.players.length
      || !match.players.every(({ accountId }) => players.some((player) => player?.accountId === accountId
        && validElo(player.before) && validElo(player.after)))) {
      throw new Error('Rank settlement returned an invalid result.')
    }
    return players
  }
}
