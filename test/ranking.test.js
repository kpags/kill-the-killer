import assert from 'node:assert/strict'
import test from 'node:test'
import { clampElo, eloChange, rankForElo } from '../shared/ranking.js'
import { matchCurrency } from '../shared/economy.js'
import { matchResults, rankedMatchResults, recordRankedDeath, recordRankedDeparture, trackMatch,
  trackRankedMatch } from '../server/parkRanking.js'

test('Elo formulas weight placement and performance and clamp within the published ranks', () => {
  assert.equal(eloChange('Hitman', 1, { placement: 1, kills: 4, deaths: 0 }), 0)
  assert.equal(eloChange('Hitman', 2, { placement: 1, kills: 1, deaths: 0 }), 19)
  assert.equal(eloChange('Hitman', 6, { placement: 6, kills: 0, deaths: 6 }), -20)
  assert.equal(eloChange('last_man_standing', 6, { placement: 1, kills: 2 }), 21)
  assert.equal(eloChange('last_man_standing', 6, { placement: 1, kills: 5 }), 25)
  assert.equal(eloChange('last_man_standing', 6, { placement: 6, kills: 0 }), -20)
  assert.equal(clampElo(-19), 1)
  assert.equal(clampElo(875), 850)
  assert.equal(rankForElo(1).name, 'Unpaid Intern')
  assert.equal(rankForElo(700).name, 'Chief Elimination Officer')
  assert.equal(rankForElo(701).name, 'CEO of Death')
  assert.equal(rankForElo(850).max, 850)
})

function makeRankedGame(modeId) {
  const players = new Map(['one', 'two', 'three', 'four'].map((id) => [id, { id, accountId: id, penalties: 0 }]))
  const game = { modeId, players }
  trackRankedMatch(game, 'match', [...players.values()])
  return game
}

test('Hitman Elo ignores environment and bot combat and keeps departed humans below finishers', () => {
  const game = makeRankedGame('Hitman')
  const players = game.players
  recordRankedDeath(game, players.get('one'), 'vehicle', false, 0, 5, 1)
  recordRankedDeath(game, { id: 'npc' }, 'two', false, 0, null, 1)
  recordRankedDeath(game, { id: 'bot' }, 'two', true, 400, 5, 1)
  recordRankedDeath(game, players.get('three'), 'two', true, 200, 5, 1)
  recordRankedDeath(game, players.get('two'), 'three', false, 0, 5, 1)
  players.get('two').penalties = 1
  recordRankedDeparture(game, players.get('two'))
  players.delete('two')
  const { players: places } = rankedMatchResults(game)
  assert.deepEqual(places.map(({ accountId, placement }) => [accountId, placement]), [
    ['one', 1], ['four', 1], ['three', 3], ['two', 4],
  ])
  assert.deepEqual(places[3], {
    accountId: 'two', placement: 4, score: 200, kills: 1, deaths: 1, penalties: 1, forfeited: true,
  })
})

test('Last Man Standing preserves survival placement for spectators who leave and ties simultaneous deaths', () => {
  const game = makeRankedGame('last_man_standing')
  const players = game.players
  recordRankedDeath(game, players.get('one'), 'vehicle', false, 0, 5, 1)
  recordRankedDeath(game, players.get('two'), 'one', true, 0, null, 2)
  recordRankedDeath(game, players.get('three'), 'one', true, 0, null, 2)
  for (const id of ['two', 'four']) {
    recordRankedDeparture(game, players.get(id))
    players.delete(id)
  }
  const { players: places } = rankedMatchResults(game)
  assert.deepEqual(places.map(({ accountId, placement, forfeited }) => [accountId, placement, forfeited]), [
    ['one', 1, false], ['two', 2, false], ['three', 2, false], ['four', 4, true],
  ])
  assert.equal(places[0].kills, 2)
})

test('currency pays each place, rounds bonuses and replaces every second fifth-kill payout', () => {
  for (const [modeId, roomType, amounts] of [
    ['Hitman', 'chill', [385, 220, 165, 110, 88, 55]], ['Hitman', 'ranked', [420, 240, 180, 120, 96, 60]],
    ['last_man_standing', 'chill', [220, 165, 121, 99, 83, 55]],
    ['last_man_standing', 'ranked', [240, 180, 132, 108, 90, 60]],
  ]) {
    for (const [index, ripc] of amounts.entries()) {
      assert.deepEqual(matchCurrency(modeId, roomType, { placement: index + 1, kills: 0 }), { ripc, kb: 0 })
    }
  }
  const kills = [0, 4, 5, 9, 10, 15, 20]
  assert.deepEqual(kills.map((kills) => matchCurrency('Hitman', 'chill', { placement: 1, kills }).kb), [0, 0, 1, 1, 3, 4, 6])
  assert.deepEqual(kills.map((kills) => matchCurrency('last_man_standing', 'ranked', { placement: 1, kills }).kb), [0, 0, 2, 2, 5, 7, 10])
  assert.equal(matchCurrency('last_man_standing', 'chill', { placement: 5, kills: 3 }).ripc, 86)
})

test('Chill currency counts assigned bot kills and ties, keeps standings and skips departed accounts', () => {
  const players = new Map(['guest', 'bot', 'departed', 'spectator', 'forfeited'].map((id) => [id, {
    id, accountId: id, penalties: 0, isBot: id === 'bot', isGuest: id === 'guest',
  }]))
  const game = { modeId: 'last_man_standing', players }
  trackMatch(game, 'match', [...players.values()], 'chill')
  recordRankedDeath(game, players.get('bot'), 'guest', true, 0, null, 30)
  recordRankedDeath(game, players.get('departed'), 'guest', false, 0, null, 20)
  recordRankedDeath(game, players.get('spectator'), 'guest', false, 0, null, 20)
  recordRankedDeath(game, { id: 'npc' }, 'guest', false, 0, null, 25)
  for (const id of ['departed', 'forfeited']) {
    recordRankedDeparture(game, players.get(id))
    players.delete(id)
  }
  assert.deepEqual(matchResults(game).players, [
    { accountId: 'guest', isGuest: true, rewardPlacement: 1, kills: 1 },
    { accountId: 'spectator', isGuest: false, rewardPlacement: 3, kills: 0 },
  ])
})
