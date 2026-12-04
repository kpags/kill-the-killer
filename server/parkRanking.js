import { compareHitmanPlayers } from './parkMatch.js'

export function trackMatch(game, matchId, players, roomType) {
  game.standings = {
    matchId, roomType, departures: 0,
    players: new Map(players.map(({ id, accountId, isGuest, isBot }) => [id, {
      accountId, isGuest: Boolean(isGuest), isBot: Boolean(isBot), score: 0, kills: 0, deaths: 0, penalties: 0,
    }])),
  }
  if (roomType === 'ranked') game.ranking = game.standings
}

export function trackRankedMatch(game, matchId, players) {
  trackMatch(game, matchId, players, 'ranked')
}

export function recordRankedDeath(game, victim, attackerId, validKill, points, respawnAt, now) {
  const ranking = game.standings
  const defender = ranking?.players.get(victim.id)
  if (!defender) return
  if (respawnAt === null) defender.eliminatedAt = now
  const attacker = ranking.players.get(attackerId)
  if (!attacker || attacker === defender) return
  if (game.modeId === 'Hitman') defender.deaths++
  if (validKill) {
    attacker.kills++
    attacker.score += points
  }
}

export function recordRankedDeparture(game, actor) {
  const ranking = game.standings
  const player = ranking?.players.get(actor.id)
  if (!player || game.result) return
  player.penalties = actor.penalties
  if (player.eliminatedAt == null) player.forfeitOrder = ++ranking.departures
}

function compareDepartures(first, second) {
  if (!first.forfeitOrder) return second.forfeitOrder ? -1 : 0
  if (!second.forfeitOrder) return 1
  return second.forfeitOrder - first.forfeitOrder
}

function compareEliminations(first, second) {
  const firstEliminated = first.eliminatedAt ?? Infinity
  const secondEliminated = second.eliminatedAt ?? Infinity
  return firstEliminated === secondEliminated ? 0 : firstEliminated > secondEliminated ? -1 : 1
}

function placedPlayers(players, compare) {
  players.sort(compare)
  let placement = 0
  return players.map((player, index) => {
    if (!index || compare(players[index - 1], player)) placement = index + 1
    return { ...player, placement }
  })
}

export function rankedMatchResults(game) {
  const ranking = game.ranking
  const players = [...ranking.players.entries()].map(([id, player]) => ({
    ...player, penalties: game.players.get(id)?.penalties ?? player.penalties,
  }))
  const compare = game.modeId === 'Hitman' ? compareHitmanPlayers : compareEliminations
  return {
    matchId: ranking.matchId,
    modeId: game.modeId,
    players: placedPlayers(players, (first, second) => compareDepartures(first, second) || compare(first, second))
      .map(({ accountId, placement, score, kills, deaths, penalties, forfeitOrder }) => ({
        accountId, placement, score, kills, deaths, penalties, forfeited: Boolean(forfeitOrder),
      })),
  }
}

export function matchResults(game) {
  const { matchId, roomType, players } = game.standings
  const hitman = game.modeId === 'Hitman'
  const participants = [...players.entries()].map(([id, player]) => {
    const actor = game.players.get(id)
    if (!actor) return { ...player, left: true }
    return { ...player, score: actor.score, deaths: actor.deaths, penalties: actor.penalties }
  })
  const awards = new Map()
  const compare = hitman ? compareHitmanPlayers : compareEliminations
  for (const { accountId, isGuest, isBot, placement, kills, left } of placedPlayers(participants,
    (first, second) => compareDepartures(first, second) || compare(first, second))) {
    if (!left && !isBot && !awards.has(accountId)) awards.set(accountId, { accountId, isGuest, rewardPlacement: placement, kills })
  }
  return {
    matchId, roomType, modeId: game.modeId, playerCount: players.size,
    players: game.ranking ? rankedMatchResults(game).players.map((player) => ({
      ...player, isGuest: false, rewardPlacement: awards.get(player.accountId)?.rewardPlacement ?? null,
    })) : [...awards.values()],
  }
}
