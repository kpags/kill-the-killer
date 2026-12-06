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
    const { user, expiresAt, economy } = await response.json()
    const expires = Date.parse(expiresAt)
    if (!user?.id || !user.username || !Number.isFinite(expires) || expires <= Date.now()) return null
    if (user.isGuest === true) return { id: user.id, username: user.username, expiresAt: expires, isGuest: true }
    const unlockedItemIds = Array.isArray(economy?.unlockedItemIds) ? economy.unlockedItemIds : undefined
    const unlockedPerkIds = Array.isArray(economy?.unlockedPerkIds) ? economy.unlockedPerkIds : undefined
    return { id: user.id, username: user.username, expiresAt: expires, rankId: rankById(user.rankId)?.id, unlockedItemIds, unlockedPerkIds }
  }
}

export function createMatchSettlement(apiOrigin, token) {
  if (!token) return undefined
  const url = new URL('/internal/match-results', apiOrigin)
  return async function settleMatch(match) {
    const response = await fetch(url, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify(match),
      signal: AbortSignal.timeout(4000),
    })
    if (!response.ok) throw Object.assign(new Error('Match settlement failed.'), { status: response.status })
    const { ranks, awards } = await response.json()
    const validElo = (value) => Number.isInteger(value) && clampElo(value) === value
    const validAmount = (value) => Number.isSafeInteger(value) && value >= 0
    const players = new Map(match.players.map((player) => [player.accountId, player]))
    if (!Array.isArray(ranks) || !Array.isArray(awards)
      || ranks.length !== (match.roomType === 'ranked' ? players.size : 0)
      || new Set(ranks.map(({ accountId }) => accountId)).size !== ranks.length
      || ranks.some(({ accountId, before, after }) => !players.has(accountId) || !validElo(before) || !validElo(after))
      || awards.some(({ accountId, ripc, kb }) => players.get(accountId)?.rewardPlacement == null || !validAmount(ripc) || !validAmount(kb))) {
      throw new Error('Match settlement returned an invalid result.')
    }
    return { ranks, awards }
  }
}
