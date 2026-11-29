import assert from 'node:assert/strict'
import test from 'node:test'
import { attackInPark, advanceParkCombat, equipParkItem } from '../server/parkCombat.js'
import { createParkSession, parkView, setParkInput, stepPark } from '../server/parkSession.js'
import { useSmokeInPark } from '../server/parkSmoke.js'
import { blowgunCooldownMs, blowgunItem, poisonMs, rockItem } from '../shared/combat.js'
import { normalizePerkSlots } from '../shared/perks.js'
import { sprintSpeed, walkSpeed } from '../shared/park.js'
import { smokeItem } from '../shared/smoke.js'

function match(first = [], second = [], roll = 0) {
  const game = createParkSession([{ id: 'a', perks: first }, { id: 'b', perks: second }, { id: 'c' }], () => 0.5, 'Hitman')
  game.npcs.clear()
  game.walkers.length = 0
  game.targets = new Map([['a', 'b'], ['b', 'c'], ['c', 'a']])
  const [a, b, c] = game.players.values()
  Object.assign(a, { area: 0, x: 180, y: 290 })
  Object.assign(b, { area: 0, x: 196, y: 290 })
  Object.assign(c, { area: 0, x: 275, y: 290 })
  game.random = () => roll
  return { game, a, b, c }
}

test('perk slots reject unknown and duplicate perks and cap the loadout at two', () => {
  assert.deepEqual(normalizePerkSlots(['gas_mask', 'gas_mask', 'helmet']), ['gas_mask', null])
  assert.deepEqual(normalizePerkSlots(['constructor', 'roller_skates']), [null, 'roller_skates'])
  assert.deepEqual(normalizePerkSlots(['helmet', 'athletic', 'gomu_gomu']), ['helmet', 'athletic'])
  assert.deepEqual(normalizePerkSlots('helmet'), [null, null])
})

test('Roller Skates and Athletic combine movement, sprint drain, and recovery bonuses', () => {
  const { game, a } = match(['roller_skates', 'athletic'])
  setParkInput(a, { x: 1, y: 0, sprint: false }, 50)
  stepPark(game, 50, 50)
  assert.ok(Math.abs(a.x - 180 - 0.05 * walkSpeed * 1.5) < 0.00001)
  const walkX = a.x
  setParkInput(a, { x: 1, y: 0, sprint: true }, 100)
  stepPark(game, 50, 100)
  assert.ok(Math.abs(a.x - walkX - 0.05 * sprintSpeed * 1.5) < 0.00001)
  assert.equal(a.stamina, 99.3)

  a.stamina = 50
  setParkInput(a, { x: 0, y: 0, sprint: false }, 101)
  stepPark(game, 1999, 2100)
  assert.equal(a.stamina, 50)
  stepPark(game, 1, 2101)
  assert.equal(a.stamina, 60)
  Object.assign(a, { mode: 'sit', stamina: 20 })
  stepPark(game, 1000, 3101)
  assert.equal(a.stamina, 65)
})

test('Gomu Gomu reaches 36 map pixels and Gas Mask keeps the wearer able to attack through smoke', () => {
  const { game, a, b, c } = match(['gomu_gomu', 'gas_mask'])
  b.x = 216.1
  c.x = a.x
  equipParkItem(game, c.id, smokeItem)
  assert.equal(useSmokeInPark(game, c.id, 100), undefined)
  const masked = parkView(game, a.id, 100)
  assert.equal(masked.smokeObscured, false)
  assert.equal(masked.smokeClouds[0].transparent, true)
  assert.equal(parkView(game, b.id, 100).smokeOpaque, true)
  assert.equal(parkView(game, c.id, 100).smokeClouds[0].transparent, undefined)
  assert.match(attackInPark(game, a.id, b.id, 100), /36 pixels/)
  b.x = 216
  assert.equal(attackInPark(game, a.id, b.id, 101), undefined)
  assert.equal(b.life, 'dying')
})

test('Extra Ammo sets the next cooldown and Antidote resolves only when lethal poison expires', () => {
  for (const roll of [0.24, 0.25, 0.5]) {
    const { game, a, b } = match(['extra_ammo'], ['antidote'], roll)
    equipParkItem(game, a.id, blowgunItem)
    assert.equal(attackInPark(game, a.id, b.id, 0), undefined)
    const cooldown = roll < 0.25 ? 3000 : blowgunCooldownMs
    assert.equal(parkView(game, a.id, 0).itemReadyAt[blowgunItem], cooldown)
    assert.equal(parkView(game, a.id, 0).blowgunCooldownMs, cooldown)
    const [{ hitAt }] = game.projectiles
    advanceParkCombat(game, hitAt)
    assert.ok(b.poison)
    advanceParkCombat(game, hitAt + poisonMs - 1)
    assert.equal(b.life, 'alive')
    advanceParkCombat(game, hitAt + poisonMs)
    assert.equal(b.poison, null)
    assert.equal(b.life, roll < 0.5 ? 'alive' : 'dying')
    assert.equal(a.kills, roll < 0.5 ? 0 : 1)
  }
})

test('Helmet only blocks punches and Rock stuns from the assigned target of the wearer', () => {
  for (const item of ['fist', rockItem]) {
    for (const { target, roll, blocked } of [
      { target: 'a', roll: 0.29, blocked: true },
      { target: 'a', roll: 0.3, blocked: false },
      { target: 'c', roll: 0, blocked: false },
    ]) {
      const { game, a, b } = match([], ['helmet'], roll)
      game.targets.set(a.id, 'c')
      game.targets.set(b.id, target)
      equipParkItem(game, a.id, item)
      assert.equal(attackInPark(game, a.id, b.id, 0), undefined)
      if (item === rockItem) advanceParkCombat(game, game.projectiles[0].hitAt)
      assert.equal(Boolean(b.combat), !blocked)
      assert.equal(a.profile, blocked ? 33 : 23)
    }
  }
})

test('Instincts cue only visible opponents privately while the wearer stands or sits', () => {
  const { game, a, b, c } = match(['prey_instincts', 'predator_instincts'])
  const cues = parkView(game, a.id, 0).instinctCues
  assert.deepEqual(cues.map(({ id, prey, predator }) => ({ id, prey, predator })), [
    { id: b.id, prey: false, predator: true }, { id: c.id, prey: true, predator: false },
  ])
  assert.ok(cues[0].intensity > cues[1].intensity)
  assert.equal(parkView(game, b.id, 0).instinctCues, undefined)
  a.pose = 'walk'
  assert.equal(parkView(game, a.id, 0).instinctCues, undefined)
  a.mode = 'sit'
  c.mode = 'hide'
  game.targets.set(b.id, a.id)
  assert.deepEqual(parkView(game, a.id, 0).instinctCues.map(({ id, prey, predator }) => ({ id, prey, predator })), [
    { id: b.id, prey: true, predator: true },
  ])
})
