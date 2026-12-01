import assert from 'node:assert/strict'
import test from 'node:test'
import { attackInPark, advanceParkCombat, equipParkItem, stunInPark } from '../server/parkCombat.js'
import { createParkSession, interactInPark, parkView, playParkAction, setParkInput, stepPark } from '../server/parkSession.js'
import { useSmokeInPark } from '../server/parkSmoke.js'
import { animationDuration, blowgunCooldownMs, blowgunItem, poisonMs, rockItem } from '../shared/combat.js'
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
  assert.deepEqual(normalizePerkSlots(['x-ray vision', 'helmet']), ['x_ray_vision', 'helmet'])
  assert.deepEqual(normalizePerkSlots(['x_ray_vision', 'x-ray vision']), ['x_ray_vision', null])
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
  assert.deepEqual(parkView(game, a.id, 100).activePerks, ['roller_skates', 'athletic'])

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

test('Gomu Gomu reaches 44 map pixels and Gas Mask lets the wearer attack through smoke', () => {
  const { game, a, b, c } = match(['gomu_gomu', 'gas_mask'])
  b.x = 224.1
  c.x = a.x
  equipParkItem(game, c.id, smokeItem)
  assert.equal(useSmokeInPark(game, c.id, 100), undefined)
  const masked = parkView(game, a.id, 100)
  assert.equal(masked.smokeObscured, false)
  assert.equal(masked.smokeClouds[0].transparent, true)
  assert.equal(parkView(game, b.id, 100).smokeOpaque, true)
  assert.equal(parkView(game, c.id, 100).smokeClouds[0].transparent, undefined)
  assert.match(attackInPark(game, a.id, b.id, 100), /44 pixels/)
  b.x = 224
  assert.equal(attackInPark(game, a.id, b.id, 101), undefined)
  assert.equal(b.life, 'dying')
  assert.deepEqual(parkView(game, a.id, 101).activePerks, ['gomu_gomu', 'gas_mask'])
  assert.deepEqual(parkView(game, a.id, 1301).activePerks, ['gas_mask'])
})

test('Extra Ammo sets the next cooldown and Antidote resolves only when lethal poison expires', () => {
  for (const roll of [0.24, 0.25, 0.5]) {
    const { game, a, b, c } = match(['extra_ammo'], ['antidote'], roll)
    equipParkItem(game, a.id, blowgunItem)
    assert.equal(attackInPark(game, a.id, b.id, 0), undefined)
    const cooldown = roll < 0.25 ? 3000 : blowgunCooldownMs
    assert.equal(parkView(game, a.id, 0).itemReadyAt[blowgunItem], cooldown)
    assert.equal(parkView(game, a.id, 0).blowgunCooldownMs, cooldown)
    assert.deepEqual(parkView(game, a.id, 0).activePerks, roll < 0.25 ? ['extra_ammo'] : [])
    const [{ hitAt }] = game.projectiles
    advanceParkCombat(game, hitAt)
    assert.ok(b.poison)
    advanceParkCombat(game, hitAt + poisonMs - 1)
    assert.equal(b.life, 'alive')
    advanceParkCombat(game, hitAt + poisonMs)
    assert.equal(b.poison, null)
    assert.equal(b.life, roll < 0.5 ? 'alive' : 'dying')
    assert.equal(a.kills, roll < 0.5 ? 0 : 1)
    assert.deepEqual(parkView(game, b.id, hitAt + poisonMs).activePerks, roll < 0.5 ? ['antidote'] : [])
    const applied = { kind: 'antidote', text: 'Antidote Applied', startedAt: hitAt + poisonMs }
    if (roll < 0.5) {
      assert.deepEqual(parkView(game, b.id, applied.startedAt).combatFeedback, [applied])
      assert.deepEqual(parkView(game, a.id, applied.startedAt).combatFeedback, [{ ...applied, actorId: b.id }])
    } else {
      assert.equal(parkView(game, b.id, applied.startedAt).combatFeedback, undefined)
      assert.ok(!parkView(game, a.id, applied.startedAt).combatFeedback.some(({ kind }) => kind === 'antidote'))
    }
    assert.equal(parkView(game, c.id, applied.startedAt).combatFeedback, undefined)
  }
})

test('Helmet only blocks punches and Rock stuns from the assigned target of the wearer', () => {
  for (const item of ['fist', rockItem]) {
    for (const { target, roll, blocked } of [
      { target: 'a', roll: 0.29, blocked: true },
      { target: 'a', roll: 0.3, blocked: false },
      { target: 'c', roll: 0, blocked: false },
    ]) {
      const { game, a, b, c } = match([], ['helmet'], roll)
      game.targets.set(a.id, 'c')
      game.targets.set(b.id, target)
      equipParkItem(game, a.id, item)
      const hit = item === rockItem ? attackInPark : stunInPark
      assert.equal(hit(game, a.id, b.id, 0), undefined)
      const at = item === rockItem ? game.projectiles[0].hitAt : 0
      if (item === rockItem) advanceParkCombat(game, at)
      assert.equal(Boolean(b.combat), !blocked)
      assert.equal(a.profile, blocked ? 33 : 23)
      const view = parkView(game, b.id, at)
      const reaction = view.actors.find(({ id }) => id === b.id).helmetReaction
      assert.deepEqual(view.activePerks, blocked ? ['helmet'] : [])
      if (blocked) {
        const endsAt = at + animationDuration(b.color, 'pre-stun')
        const feedback = { kind: 'helmet', text: 'Helmet Perk', startedAt: at }
        assert.deepEqual(reaction, { startedAt: at, endsAt })
        assert.equal(view.victimCue, undefined)
        assert.equal(game.targets.get(b.id), a.id)
        assert.deepEqual(view.combatFeedback, [feedback])
        assert.deepEqual(parkView(game, a.id, at).combatFeedback, [{ ...feedback, actorId: b.id }])
        assert.equal(parkView(game, c.id, at).combatFeedback, undefined)
        const startX = b.x
        setParkInput(b, { x: 1, y: 0, sprint: false }, at + 50)
        stepPark(game, 50, at + 50)
        assert.ok(b.x > startX)
        assert.equal(parkView(game, b.id, endsAt).actors.find(({ id }) => id === b.id).helmetReaction, undefined)
        assert.equal(b.combat, null)
      } else {
        assert.equal(reaction, undefined)
        assert.equal(view.combatFeedback, undefined)
      }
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
  assert.deepEqual(parkView(game, a.id, 0).activePerks, ['prey_instincts', 'predator_instincts'])
  assert.equal(parkView(game, b.id, 0).instinctCues, undefined)
  a.pose = 'walk'
  assert.equal(parkView(game, a.id, 0).instinctCues, undefined)
  assert.deepEqual(parkView(game, a.id, 0).activePerks, [])
  a.mode = 'sit'
  c.mode = 'hide'
  game.targets.set(b.id, a.id)
  assert.deepEqual(parkView(game, a.id, 0).instinctCues.map(({ id, prey, predator }) => ({ id, prey, predator })), [
    { id: b.id, prey: true, predator: true },
  ])
})

test('Dodgeball Artist can dodge melee, blowgun or Rock attacks at the point of impact', () => {
  for (const item of ['fist', blowgunItem, rockItem]) {
    for (const roll of [0.249, 0.25]) {
      const { game, a, b, c } = match([], ['dodgeball_artist'], roll)
      equipParkItem(game, a.id, item)
      assert.equal(attackInPark(game, a.id, b.id, 50), undefined)
      const hitAt = game.projectiles[0]?.hitAt ?? 50
      advanceParkCombat(game, hitAt)
      const affected = item === blowgunItem ? b.poison : b.combat
      assert.equal(Boolean(affected), roll >= 0.25)
      const view = parkView(game, b.id, hitAt)
      assert.deepEqual(view.activePerks, roll < 0.25 ? ['dodgeball_artist'] : [])
      if (roll < 0.25) {
        const feedback = { kind: 'dodge', text: 'Dodged 😆', startedAt: hitAt }
        assert.deepEqual(view.combatFeedback, [feedback])
        assert.deepEqual(parkView(game, a.id, hitAt).combatFeedback, [{ ...feedback, actorId: b.id }])
        assert.equal(parkView(game, c.id, hitAt).combatFeedback, undefined)
      } else {
        assert.equal(view.combatFeedback, undefined)
      }
    }
  }
})

test('X-Ray Vision waits ten seconds after entering an area and reveals a hiding player privately', () => {
  const { game, a, b, c } = match(['x_ray_vision'])
  stepPark(game, 1, 1)
  Object.assign(a, { area: 3, x: 415, y: 273 })
  Object.assign(b, { area: 3, x: 435, y: 273 })
  Object.assign(c, { area: 3, x: 320, y: 278 })
  stepPark(game, 50, 250)
  assert.equal(interactInPark(game, b.id, 7000), undefined)
  stepPark(game, 50, 10249)
  assert.equal(parkView(game, a.id, 10249).xrayReveal, undefined)
  stepPark(game, 50, 10250)
  assert.deepEqual(parkView(game, a.id, 10250).xrayReveal, { color: b.color, facing: b.facing, spotId: 'hide-A' })
  assert.deepEqual(parkView(game, a.id, 10250).activePerks, ['x_ray_vision'])
  assert.equal(parkView(game, c.id, 10250).xrayReveal, undefined)
  assert.equal(parkView(game, a.id, 10250).actors.some(({ id }) => id === b.id), false)
  assert.match(attackInPark(game, a.id, b.id, 10250), /unavailable/)
  assert.equal(parkView(game, a.id, 15250).xrayReveal, undefined)
})

test('Intimidation affects living players within 100 map pixels of an assigned-target kill for three seconds', () => {
  for (const offset of [100, 100.1]) {
    const { game, a, b, c } = match(['intimidation'])
    c.x = b.x + offset
    assert.equal(attackInPark(game, a.id, b.id, 100), undefined)
    const activated = offset === 100
    assert.equal(parkView(game, c.id, 3099).intimidatedUntil, activated ? 3100 : undefined)
    assert.equal(parkView(game, c.id, 3100).intimidatedUntil, undefined)
    assert.equal(parkView(game, a.id, 100).intimidatedUntil, undefined)
    assert.deepEqual(parkView(game, a.id, 100).activePerks, activated ? ['intimidation'] : [])
  }
})

test('Gluttony needs five consecutive completed servings and waives NPC penalties only during rage', () => {
  const { game, a } = match(['gluttony'])
  Object.assign(a, { x: 426, y: 278 })
  const eat = (now) => {
    assert.equal(interactInPark(game, a.id, now), undefined)
    assert.equal(a.mode, 'consume')
    const finished = now + animationDuration(a.color, 'consume')
    stepPark(game, 50, finished)
    return finished + 1
  }
  let now = 100
  for (let index = 0; index < 4; index++) now = eat(now)
  assert.deepEqual(parkView(game, a.id, now).activePerks, [])
  assert.equal(playParkAction(game, a.id, 'phone', now), undefined)
  now = eat(now + 1)
  assert.deepEqual(parkView(game, a.id, now).activePerks, [])
  for (let index = 0; index < 4; index++) now = eat(now)
  assert.deepEqual(parkView(game, a.id, now).activePerks, ['gluttony'])
  const npc = { id: 'npc-rage', area: 0, x: 434, y: 278, color: 'blue', pose: 'idle' }
  game.npcs.set(npc.id, npc)
  assert.equal(attackInPark(game, a.id, npc.id, now), undefined)
  assert.equal(a.penalties, 0)
  const expired = now + 9999
  advanceParkCombat(game, expired)
  assert.deepEqual(parkView(game, a.id, expired).activePerks, [])
  const second = { ...npc, id: 'npc-after', life: 'alive', pose: 'idle', mode: 'free' }
  game.npcs.set(second.id, second)
  assert.equal(attackInPark(game, a.id, second.id, expired), undefined)
  assert.equal(a.penalties, 1)
})

test('Assassin fires a private blowgun trace without leaving hiding and exposes the shooter only after exit', () => {
  for (const roll of [0.299, 0.3]) {
    const { game, a, b, c } = match(['assassin'], [], roll)
    Object.assign(a, { area: 3, x: 435, y: 273 })
    Object.assign(b, { area: 3, x: 484, y: 273 })
    Object.assign(c, { area: 3, x: 310, y: 280 })
    const active = roll < 0.3
    equipParkItem(game, a.id, blowgunItem)
    assert.equal(interactInPark(game, a.id, 500), undefined)
    assert.deepEqual(parkView(game, a.id, 500).activePerks, active ? ['assassin'] : [])
    assert.equal(attackInPark(game, a.id, b.id, 600), undefined)
    assert.equal(parkView(game, c.id, 600).blowgunTraces.length, active ? 0 : 1)
    assert.deepEqual(parkView(game, c.id, 600).revealedPlayers, [])
    assert.equal(a.mode, active ? 'hide' : 'combat')
    const exit = a.combat.endsAt + 1
    advanceParkCombat(game, exit)
    if (active) {
      assert.equal(a.mode, 'hide')
      assert.equal(interactInPark(game, a.id, exit), undefined)
    }
    assert.equal(a.mode, 'free')
    assert.deepEqual(parkView(game, a.id, exit).activePerks, [])
    assert.equal(parkView(game, c.id, exit).actors.find(({ id }) => id === a.id).exposed, active ? true : undefined)
    assert.equal(parkView(game, c.id, exit + 4999).revealedPlayers.length, active ? 1 : 0)
    assert.equal(parkView(game, c.id, exit + 5000).revealedPlayers.length, 0)
  }
})

test('Assassin exposure tracks the shooter across areas without applying the NPC penalty for a covert kill', () => {
  for (const roll of [0.299, 0.3]) {
    const { game, a, b, c } = match(['assassin'], [], roll)
    const covert = roll < 0.3
    Object.assign(a, { area: 3, x: 435, y: 273 })
    Object.assign(b, { area: 3, x: 320, y: 280 })
    Object.assign(c, { area: 4, x: 250, y: 280 })
    const npc = { id: 'npc', area: 3, x: 480, y: 273, color: 'blue', pose: 'idle' }
    game.npcs.set(npc.id, npc)
    equipParkItem(game, a.id, blowgunItem)
    assert.equal(interactInPark(game, a.id, 500), undefined)
    assert.equal(attackInPark(game, a.id, npc.id, 600), undefined)
    const hitAt = game.projectiles[0].hitAt
    const exitAt = Math.max(hitAt, a.combat.endsAt) + 1
    advanceParkCombat(game, exitAt)
    if (covert) {
      assert.equal(interactInPark(game, a.id, exitAt), undefined)
      assert.equal(parkView(game, b.id, exitAt).revealedPlayers[0].area, 3)
      assert.equal(parkView(game, c.id, exitAt).revealedPlayers[0].area, 3)
    }

    a.area = 4
    const killedAt = hitAt + poisonMs
    advanceParkCombat(game, killedAt)
    assert.equal(npc.life, 'dying')
    const shooter = parkView(game, a.id, killedAt)
    assert.equal(a.penalties, covert ? 0 : 1)
    assert.equal(shooter.penaltyUntil, covert ? undefined : killedAt + 10_000)
    assert.equal(shooter.penaltySounds?.length, covert ? undefined : 1)
    assert.deepEqual(parkView(game, b.id, killedAt).revealedPlayers.map(({ area }) => area), covert ? [4] : [])
    assert.equal(parkView(game, c.id, killedAt).actors.find(({ id }) => id === a.id).exposed, covert ? true : undefined)
    assert.equal(parkView(game, b.id, exitAt + 5000).revealedPlayers.length, 0)
    equipParkItem(game, a.id, smokeItem)
    assert.equal(useSmokeInPark(game, a.id, killedAt + 1), covert ? undefined : 'Items are disabled during a penalty.')
  }
})
