export function trackRankedMatch(game, matchId, players) {
  game.ranking = {
    matchId,
    departures: 0,
    players: new Map(players.map(({ id, accountId }) => [id, { accountId, score: 0, kills: 0, deaths: 0, penalties: 0 }])),
  }
}

export function recordRankedDeath(game, victim, attackerId, validKill, points, respawnAt, now) {
  const ranking = game.ranking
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
  const ranking = game.ranking
  const player = ranking?.players.get(actor.id)
  if (!player || game.result) return
  player.penalties = actor.penalties
  if (player.eliminatedAt == null) player.forfeitOrder = ++ranking.departures
}

export function rankedMatchResults(game) {
  const ranking = game.ranking
  const players = [...ranking.players.entries()].map(([id, player]) => ({
    ...player, penalties: game.players.get(id)?.penalties ?? player.penalties,
  }))
  function compare(first, second) {
    if (first.forfeitOrder || second.forfeitOrder) {
      if (!first.forfeitOrder) return -1
      if (!second.forfeitOrder) return 1
      return second.forfeitOrder - first.forfeitOrder
    }
    if (game.modeId === 'Hitman') {
      return second.score - first.score || first.deaths - second.deaths || first.penalties - second.penalties
    }
    const firstEliminated = first.eliminatedAt ?? Infinity
    const secondEliminated = second.eliminatedAt ?? Infinity
    return firstEliminated === secondEliminated ? 0 : firstEliminated > secondEliminated ? -1 : 1
  }
  players.sort(compare)
  let placement = 0
  return {
    matchId: ranking.matchId,
    modeId: game.modeId,
    players: players.map((player, index) => {
      if (!index || compare(players[index - 1], player)) placement = index + 1
      const { accountId, score, kills, deaths, penalties } = player
      return { accountId, placement, score, kills, deaths, penalties, forfeited: Boolean(player.forfeitOrder) }
    }),
  }
}
