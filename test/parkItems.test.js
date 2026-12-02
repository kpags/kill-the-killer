import assert from 'node:assert/strict'
import test from 'node:test'
import atlases from '../assets/gameplay/atlases.json' with { type: 'json' }
import { advanceParkCombat, attackInPark, equipParkItem, startParkItemSkill, stopParkItemSkill, stunInPark } from '../server/parkCombat.js'
import { createParkSession, parkView, setParkInput, stepPark } from '../server/parkSession.js'
import { useUtilityInPark } from '../server/parkSmoke.js'
import { animationDuration, equippedAttackRange, knifeBlinkOpacity, knifeImpactMs, knifeSkillRange, knifeTeleportBlinkMs, pistolShotAt,
  skillHoldMs, spearFlightMs, spearSlowMs } from '../shared/combat.js'
import { batItem, blowgunItem, flashbangItem, inventory, knifeItem, pistolItem, rockItem, smokeItem, spearItem,
  tearGasItem } from '../shared/inventory.js'
import { colors, metersToMapPixels, sprintSpeed, walkSpeed } from '../shared/park.js'
import { nearestModel } from '../src/parkPicking.js'
import { flashbangBlindMs, flashbangRadius, flashbangSpriteMs, smokeDurationMs, utilitySizes } from '../shared/smoke.js'

function match(inventory, mode = 'Hitman', count = 4, perks = []) {
  const game = createParkSession(Array.from({ length: count }, (_, index) => ({
    id: String(index), name: `Player ${index + 1}`, ...(index === 0 && { inventory, perks }),
  })), () => 0.5, mode)
  game.npcs.clear()
  game.walkers.length = 0
  const actors = [...game.players.values()]
  for (const actor of actors) Object.assign(actor, { area: 0, x: 150, y: 290 })
  game.targetOrder = actors.map(({ id }) => id)
  game.targets = new Map(game.targetOrder.map((id, index, ids) => [id, ids[(index + 1) % ids.length]]))
  return { game, actors }
}

test('match start gives equipped active and passive skills a five-second cooldown', () => {
  const startedAt = 30_000
  const readyAt = startedAt + 5000
  for (const item of ['fist', knifeItem, batItem]) {
    const game = createParkSession([
      { id: 'owner', inventory: [item, blowgunItem, smokeItem, rockItem] },
      { id: 'target' },
    ], () => 0.5, 'Hitman', startedAt)
    const [owner, target] = game.players.values()
    Object.assign(target, { area: owner.area, x: owner.x, y: owner.y })
    const state = parkView(game, owner.id, startedAt)
    assert.deepEqual(state.skillReadyAt, { [item]: readyAt })
    assert.deepEqual(state.cooldownDurationMs, {})
    assert.deepEqual(state.skillCooldownDurationMs, { [item]: 5000 })
    assert.deepEqual(state.itemReadyAt, {})
    if (item === knifeItem) {
      assert.match(startParkItemSkill(game, owner.id, readyAt - 1), /recharging/)
      assert.equal(startParkItemSkill(game, owner.id, readyAt), undefined)
    } else {
      assert.equal(attackInPark(game, owner.id, target.id, readyAt - 1), undefined)
      assert.equal(target.life, 'dying')
      assert.equal(owner.fistSpeedUntil, undefined)
      assert.equal(owner.batRevealUntil, undefined)
      assert.equal(owner.skillReadyAt[item], readyAt)
    }
  }
})

test('map distances and utility art use the catalog scale and dimensions', () => {
  assert.deepEqual([0.01, 0.1, 0.5, 1].map(metersToMapPixels), [1, 10, 50, 100])
  assert.equal(flashbangRadius, 300)
  assert.equal(knifeSkillRange, 1000)
  assert.equal(flashbangSpriteMs, 300)
  assert.deepEqual(utilitySizes[tearGasItem], { width: 170, height: 170 })
  assert.deepEqual(utilitySizes[flashbangItem], { width: 30, height: 30 })
})

test('matches preserve inventory slot order and reject equipping unselected items', () => {
  const slots = [null, blowgunItem, tearGasItem, flashbangItem]
  const { game, actors: [owner, guest] } = match(slots)
  assert.deepEqual(parkView(game, owner.id, 0).inventory, slots)
  assert.equal(owner.equippedItem, blowgunItem)
  assert.match(equipParkItem(game, owner.id, rockItem), /unavailable/)
  assert.match(equipParkItem(game, owner.id, null), /unavailable/)
  assert.deepEqual(parkView(game, guest.id, 0).inventory, ['fist', blowgunItem, smokeItem, rockItem])
  assert.equal(equipParkItem(game, owner.id, tearGasItem), undefined)
})

test('Tear Gas protects its user, resets exposure on exit, and only awards assigned target kills', () => {
  const { game, actors: [owner, victim, survivor, remote] } = match(['fist', blowgunItem, tearGasItem, rockItem])
  victim.perks = ['gas_mask', null]
  remote.area = 1
  assert.equal(equipParkItem(game, owner.id, tearGasItem), undefined)
  assert.equal(useUtilityInPark(game, owner.id, tearGasItem, 10), undefined)
  assert.equal(owner.itemReadyAt[tearGasItem], 10 + inventory[tearGasItem].cooldown_in_seconds * 1000)
  assert.deepEqual(game.soundEvents.get(owner.area).map(({ kind, listenerId }) => ({ kind, listenerId })), [
    { kind: 'tear-gas-used', listenerId: owner.id },
  ])
  const cloud = parkView(game, owner.id, 10).smokeClouds[0]
  assert.deepEqual(cloud, { itemId: tearGasItem, x: 150, y: 290, startedAt: 10, endsAt: 10 + smokeDurationMs, transparent: true })
  assert.equal(parkView(game, owner.id, 11).smokeObscured, false)
  assert.equal(parkView(game, owner.id, 11).tearGasAffected, undefined)
  assert.equal(parkView(game, victim.id, 11).smokeObscured, false)
  assert.equal(parkView(game, victim.id, 11).tearGasAffected, true)
  assert.equal(parkView(game, survivor.id, 11).smokeObscured, true)
  assert.equal(parkView(game, survivor.id, 11).tearGasAffected, true)
  assert.equal(parkView(game, survivor.id, 11).smokeClouds[0].transparent, undefined)
  assert.equal(parkView(game, remote.id, 11).smokeClouds.length, 0)
  assert.equal(parkView(game, remote.id, 11).tearGasAffected, undefined)
  survivor.x += 86
  advanceParkCombat(game, 2000)
  assert.equal(parkView(game, survivor.id, 2000).tearGasAffected, undefined)
  survivor.x -= 86
  advanceParkCombat(game, 2010)
  advanceParkCombat(game, 3009)
  assert.equal(victim.life, 'alive')
  advanceParkCombat(game, 3010)
  assert.equal(victim.life, 'dying')
  assert.equal(parkView(game, victim.id, 3010).tearGasAffected, undefined)
  assert.equal(owner.life, 'alive')
  assert.equal(owner.kills, 1)
  const score = owner.score
  assert.equal(survivor.life, 'alive')
  advanceParkCombat(game, 5010)
  assert.equal(survivor.life, 'dying')
  assert.equal(survivor.deaths, 1)
  assert.equal(owner.kills, 1)
  assert.equal(owner.score, score)
  assert.deepEqual(parkView(game, survivor.id, 5010).victimCue, {
    kind: 'killed', startedAt: 5010, killerName: owner.name, accidentalTearGas: true,
  })
  assert.match(useUtilityInPark(game, owner.id, tearGasItem, 7000), /recharging/)
})

test('Last Man Standing keeps accidental Tear Gas victims in contention during the three-second respawn', () => {
  const { game, actors: [owner, assigned, other] } = match(['fist', null, tearGasItem, null], 'last_man_standing', 3)
  game.npcs.set('npc', { id: 'npc', area: other.area, x: other.x + 4, y: other.y, color: 'green', pose: 'idle', facing: 1, mode: 'free' })
  assert.equal(attackInPark(game, other.id, 'npc', 0), undefined)
  equipParkItem(game, owner.id, tearGasItem)
  useUtilityInPark(game, owner.id, tearGasItem, 0)
  advanceParkCombat(game, 3000)
  assert.equal(owner.life, 'alive')
  assert.equal(assigned.life, 'dying')
  assert.equal(assigned.respawnAt, null)
  assert.equal(other.life, 'dying')
  assert.equal(other.respawnAt, 6000)
  assert.equal(game.targets.get(other.id), owner.id)
  assert.equal(game.result, null)
  assert.equal(parkView(game, other.id, 3000).victimCue.accidentalTearGas, true)
  assert.deepEqual(parkView(game, owner.id, 3000).playerList[2], { name: other.name, eliminated: false, respawning: true })
  advanceParkCombat(game, 5999)
  assert.equal(other.life, 'respawning')
  assert.equal(game.result, null)
  assert.equal(parkView(game, other.id, 5999).penaltySounds.length, 1)
  advanceParkCombat(game, 6000)
  assert.equal(other.life, 'alive')
  assert.equal(assigned.life, 'dying')
  assert.equal(game.targets.get(owner.id), other.id)
  assert.equal(parkView(game, other.id, 6000).victimCue, undefined)
  const respawned = parkView(game, other.id, 6000)
  assert.equal(respawned.penaltyUntil, undefined)
  assert.equal(respawned.penaltySounds, undefined)
  assert.equal(parkView(game, owner.id, 6000).penaltyNotices.length, 0)
  advanceParkCombat(game, 6300)
  assert.equal(assigned.life, 'eliminated')
})

test('the last assigned Tear Gas target is permanently eliminated and the user wins', () => {
  const { game, actors: [owner, assigned] } = match(['fist', null, tearGasItem, null], 'last_man_standing', 2)
  equipParkItem(game, owner.id, tearGasItem)
  useUtilityInPark(game, owner.id, tearGasItem, 0)
  advanceParkCombat(game, 3000)
  assert.equal(assigned.respawnAt, null)
  assert.equal(owner.life, 'alive')
  assert.deepEqual(game.result.winners.map(({ id }) => id), [owner.id])
})

test('Flashbang exposure is private, lasts five seconds, and scales with distance up to 300 pixels', () => {
  const { game, actors: [owner, near, edge, outside] } = match(['fist', blowgunItem, flashbangItem, null])
  near.x += 100
  edge.x += 300
  outside.x += 301
  equipParkItem(game, owner.id, flashbangItem)
  assert.equal(useUtilityInPark(game, owner.id, flashbangItem, 100), undefined)
  assert.deepEqual(game.soundEvents.get(owner.area).map(({ kind, listenerId }) => [kind, listenerId]), [['flashbang-used', undefined]])
  assert.equal(owner.itemReadyAt[flashbangItem], 100 + inventory[flashbangItem].cooldown_in_seconds * 1000)
  const view = actor => parkView(game, actor.id, 100)
  assert.deepEqual(view(owner).flashbangs[0], { x: 150, y: 290, startedAt: 100, endsAt: 100 + flashbangSpriteMs })
  assert.equal(view(owner).flashExposure, undefined)
  assert.equal(flashbangBlindMs, 5000)
  assert.equal(view(near).flashExposure[0].endsAt, 5100)
  assert.ok(view(near).flashExposure[0].intensity > view(edge).flashExposure[0].intensity)
  assert.ok(view(edge).flashExposure[0].intensity > 0)
  assert.equal(view(outside).flashExposure, undefined)
  assert.match(attackInPark(game, near.id, owner.id, 101), /flashbang/)
  near.area = 1
  assert.equal(parkView(game, near.id, 102).flashbangs.length, 0)
  assert.equal(parkView(game, near.id, 102).flashExposure.length, 1)
  near.area = 0
  near.x = owner.x + 10
  assert.match(attackInPark(game, near.id, owner.id, 5099), /flashbang/)
  assert.deepEqual(parkView(game, near.id, 5100).flashExposure, [])
  assert.equal(stunInPark(game, near.id, owner.id, 5100), undefined)
})

test('Butterfly Knife needs two normal hits and only teleports after its active skill is armed', () => {
  const { game, actors: [owner, victim, farTarget] } = match([knifeItem, blowgunItem, null, null])
  victim.x += 11
  assert.equal(attackInPark(game, owner.id, victim.id, 0), undefined)
  assert.deepEqual(game.soundEvents.get(owner.area).map(({ kind }) => kind), ['butterfly-knife-used'])
  assert.equal(owner.pose, 'stab')
  assert.equal(victim.life, 'alive')
  const model = (actor, at) => parkView(game, owner.id, at).actors.find(({ id }) => id === actor.id)
  assert.equal(model(owner, 0).knifeAttackAt, 0)
  assert.equal(model(victim, 0).knifeHitAt, 0)
  assert.equal(model(victim, knifeImpactMs).knifeHitAt, undefined)
  advanceParkCombat(game, 500)
  assert.equal(attackInPark(game, owner.id, victim.id, 500), undefined)
  assert.equal(victim.life, 'dying')
  assert.equal(owner.skillReadyAt[knifeItem], 5000)
  advanceParkCombat(game, 3500)
  game.targets.set(owner.id, farTarget.id)
  farTarget.x = owner.x + 180
  assert.match(attackInPark(game, owner.id, farTarget.id, 3500), /within 12 pixels/)
  assert.equal(startParkItemSkill(game, owner.id, 5000), undefined)
  stopParkItemSkill(game, owner.id, 5000 + skillHoldMs - 1)
  assert.equal(parkView(game, owner.id, 5700).skillActivation, undefined)
  assert.equal(startParkItemSkill(game, owner.id, 5800), undefined)
  assert.equal(parkView(game, owner.id, 5800).skillActivation.readyAt, 5800 + skillHoldMs)
  assert.equal(parkView(game, farTarget.id, 5800).skillActivation, undefined)
  const armedAt = 5800 + skillHoldMs
  stopParkItemSkill(game, owner.id, armedAt)
  assert.equal(equipParkItem(game, owner.id, blowgunItem, armedAt), undefined)
  assert.equal(equipParkItem(game, owner.id, knifeItem, armedAt), undefined)
  farTarget.pose = 'walk'
  const origin = owner.x
  game.soundEvents.clear()
  assert.equal(attackInPark(game, owner.id, farTarget.id, armedAt), undefined)
  assert.equal(game.soundEvents.size, 0)
  assert.equal(owner.x, origin)
  assert.equal(model(owner, armedAt).teleportBlinkAt, armedAt)
  advanceParkCombat(game, armedAt + knifeTeleportBlinkMs - 1)
  assert.equal(farTarget.life, 'alive')
  const arrival = armedAt + knifeTeleportBlinkMs
  advanceParkCombat(game, arrival)
  assert.deepEqual(game.soundEvents.get(owner.area).map(({ kind }) => kind), ['butterfly-knife-used', 'kill'])
  assert.equal(farTarget.life, 'dying')
  assert.equal(owner.x, farTarget.x - 8)
  assert.equal(model(owner, arrival).teleportBlinkAt, arrival)
  assert.equal(model(owner, arrival).knifeAttackAt, arrival)
  assert.equal(model(farTarget, arrival).knifeHitAt, arrival)
  assert.equal(parkView(game, owner.id, arrival).skillActivation, undefined)
  assert.equal(owner.skillReadyAt[knifeItem], armedAt + inventory[knifeItem].active_skill.cooldown_in_seconds * 1000)
  assert.equal(owner.skillCooldownDurationMs[knifeItem], inventory[knifeItem].active_skill.cooldown_in_seconds * 1000)
  advanceParkCombat(game, armedAt + 500)
  assert.match(startParkItemSkill(game, owner.id, armedAt + 500), /recharging/)
})

test('a second full hold disarms an active item skill without starting cooldown', () => {
  const { game, actors: [owner, victim] } = match([knifeItem, blowgunItem, null, null])
  const itemReadyAt = 5000
  const armedAt = itemReadyAt + skillHoldMs
  assert.equal(startParkItemSkill(game, owner.id, itemReadyAt), undefined)
  stopParkItemSkill(game, owner.id, armedAt)

  const disarmStart = armedAt + 20
  assert.equal(startParkItemSkill(game, owner.id, disarmStart), undefined)
  assert.equal(parkView(game, owner.id, disarmStart).skillActivation.disarmAt, disarmStart + skillHoldMs)
  const earlyRelease = disarmStart + skillHoldMs - 1
  stopParkItemSkill(game, owner.id, earlyRelease)
  assert.equal(parkView(game, owner.id, earlyRelease).skillActivation.disarmAt, undefined)
  assert.equal(owner.skillActivation.readyAt, armedAt)

  assert.equal(startParkItemSkill(game, owner.id, earlyRelease + 1), undefined)
  const disarmedAt = earlyRelease + 1 + skillHoldMs
  advanceParkCombat(game, disarmedAt - 1)
  assert.equal(owner.skillActivation.disarmAt, disarmedAt)
  advanceParkCombat(game, disarmedAt)
  assert.equal(parkView(game, owner.id, disarmedAt).skillActivation, undefined)
  assert.equal(owner.skillReadyAt[knifeItem], itemReadyAt)
  victim.x = owner.x + 50
  assert.match(attackInPark(game, owner.id, victim.id, disarmedAt), /within 12 pixels/)
  assert.equal(startParkItemSkill(game, owner.id, disarmedAt), undefined)
  assert.equal(owner.skillActivation.readyAt, disarmedAt + skillHoldMs)
})

test('landed normal knife stabs use a facing-specific reaction before the finishing death animation', () => {
  for (const [facing, pose] of [[-1, 'face-hit'], [1, 'head-hit']]) {
    const { game, actors: [owner, victim] } = match([knifeItem, null, null, null])
    victim.x += 8
    victim.facing = facing
    const model = (now) => parkView(game, owner.id, now).actors.find(({ id }) => id === victim.id)
    const hitDuration = animationDuration(victim.color, pose)
    assert.equal(attackInPark(game, owner.id, victim.id, 0), undefined)
    assert.deepEqual(model(0).knifeImpact, { pose, facing, startedAt: 0, endsAt: hitDuration })
    assert.equal(model(hitDuration).knifeImpact, undefined)
    assert.equal(victim.life, 'alive')
    advanceParkCombat(game, 700)
    assert.equal(attackInPark(game, owner.id, victim.id, 700), undefined)
    assert.equal(victim.life, 'dying')
    assert.deepEqual(model(700).knifeImpact, { pose, facing, startedAt: 700, endsAt: 700 + hitDuration })
    assert.equal(victim.combat.startedAt, 700 + hitDuration)
    assert.equal(model(700 + hitDuration).knifeImpact, undefined)
  }
})

test('armed knife attacks can hit moving NPCs and unassigned players with either control path', () => {
  for (const isNpc of [true, false]) {
    const { game, actors: [owner, assigned, other] } = match([knifeItem, null, null, null])
    const victim = isNpc ? { ...other, id: 'npc' } : other
    if (isNpc) game.npcs.set(victim.id, victim)
    const armedAt = 5000 + skillHoldMs
    assert.equal(startParkItemSkill(game, owner.id, 5000), undefined)
    victim.x = owner.x + 120
    assert.match(attackInPark(game, owner.id, victim.id, armedAt - 1, knifeItem, true), /armed Butterfly Knife/)
    victim.pose = isNpc ? 'walk' : 'sprint'
    assert.match(attackInPark(game, owner.id, victim.id, armedAt, knifeItem, false), /within 12 pixels/)
    assert.equal(attackInPark(game, owner.id, victim.id, armedAt, knifeItem, isNpc ? true : undefined), undefined)
    victim.x += 5
    advanceParkCombat(game, armedAt + knifeTeleportBlinkMs)
    assert.equal(victim.life, 'dying')
    assert.equal(owner.kills, 0)
    assert.equal(owner.penalties, Number(isNpc))
    if (!isNpc) {
      assert.equal(victim.victimCue.killerName, owner.name)
      const nextAttack = owner.combat.endsAt
      advanceParkCombat(game, nextAttack)
      assigned.x = owner.x + 11
      assert.match(startParkItemSkill(game, owner.id, nextAttack), /recharging/)
      assert.equal(attackInPark(game, owner.id, assigned.id, nextAttack, knifeItem, false), undefined)
      assert.equal(assigned.knifeHits.get(owner.id), 1)
      assert.equal(owner.skillReadyAt[knifeItem], armedAt + inventory[knifeItem].active_skill.cooldown_in_seconds * 1000)
    }
  }
})

test('Butterfly Knife teleport accepts the exact map range and rejects unavailable models', () => {
  const { game, actors: [owner, victim] } = match([knifeItem, null, null, null])
  const armedAt = 5000 + skillHoldMs
  assert.equal(startParkItemSkill(game, owner.id, 5000), undefined)
  Object.assign(victim, { x: owner.x + 600, y: owner.y + 800.01 })
  assert.match(attackInPark(game, owner.id, victim.id, armedAt, knifeItem, true), /within 10 meters/)
  victim.y = owner.y + 800
  victim.area = 1
  assert.match(attackInPark(game, owner.id, victim.id, armedAt, knifeItem, true), /unavailable/)
  victim.area = owner.area
  victim.mode = 'hide'
  assert.match(attackInPark(game, owner.id, victim.id, armedAt, knifeItem, true), /unavailable/)
  victim.mode = 'free'
  victim.life = 'dying'
  assert.match(attackInPark(game, owner.id, victim.id, armedAt, knifeItem, true), /unavailable/)
  assert.equal(owner.skillReadyAt[knifeItem], 5000)
  assert.equal(owner.skillActivation.readyAt, armedAt)
  victim.life = 'alive'
  assert.equal(attackInPark(game, owner.id, victim.id, armedAt, knifeItem, true), undefined)
  assert.equal(owner.knifeTeleport.victim, victim)
})

test('Butterfly Knife revalidates the target when the teleport arrives', () => {
  for (const changes of [{ area: 1 }, { mode: 'hide' }, { x: 150 + knifeSkillRange + 1 }, { life: 'respawning' }]) {
    const { game, actors: [owner, victim] } = match([knifeItem, null, null, null])
    const armedAt = 5000 + skillHoldMs
    victim.x += 120
    const origin = owner.x
    assert.equal(startParkItemSkill(game, owner.id, 5000), undefined)
    assert.equal(attackInPark(game, owner.id, victim.id, armedAt, knifeItem, true), undefined)
    Object.assign(victim, changes)
    advanceParkCombat(game, armedAt + knifeTeleportBlinkMs)
    assert.equal(owner.x, origin)
    assert.equal(owner.knifeTeleport, null)
    assert.equal(owner.combatFeedback.at(-1).text, 'Target moved out of reach')
    assert.ok(owner.skillReadyAt[knifeItem] > armedAt)
  }
})

test('close-range stuns use the punch animation and shared sounds for every melee weapon', () => {
  const impact = 6000
  for (const item of ['fist', knifeItem, batItem]) {
    for (const defensive of [false, true]) {
      const { game, actors: [owner, , unrelated, killer] } = match([item, null, null, null])
      const victim = defensive ? killer : unrelated
      victim.x += 8
      assert.match(attackInPark(game, owner.id, victim.id, impact), /Use Stun/)
      assert.equal(owner.combat, null)
      assert.equal(attackInPark(game, owner.id, victim.id, impact, item, false, true), undefined)
      assert.equal(owner.pose, 'punch')
      assert.equal(victim.pose, 'pre-stun')
      assert.equal(owner.knifeAttackAt, undefined)
      assert.equal(victim.knifeHitAt, undefined)
      assert.equal(victim.knifeImpact, undefined)
      assert.equal(victim.knifeHits, undefined)
      const sounds = () => game.soundEvents.get(owner.area).map(({ kind }) => kind)
      const startStun = impact + animationDuration(victim.color, 'pre-stun')
      advanceParkCombat(game, startStun - 1)
      assert.deepEqual(sounds(), defensive ? ['pre-stun'] : ['pre-stun', 'quick-stun'])
      advanceParkCombat(game, startStun)
      assert.deepEqual(sounds(), defensive ? ['pre-stun', 'full-stun'] : ['pre-stun', 'quick-stun'])
      assert.equal(victim.pose, defensive ? 'stun' : 'idle')
    }
  }
})

test('dedicated stuns ignore ranged and utility cooldowns and only show feedback on NPCs', () => {
  for (const item of [pistolItem, smokeItem]) {
    const { game, actors: [owner, assigned, observer] } = match([null, pistolItem, smokeItem, null])
    assert.equal(equipParkItem(game, owner.id, item, 0), undefined)
    owner.itemReadyAt[item] = 1000
    const npc = { id: 'npc', area: owner.area, x: owner.x + 4, y: owner.y, pose: 'walk', facing: 1, color: 'red' }
    game.npcs.set(npc.id, npc)
    assigned.x = owner.x + 20.01
    assert.match(stunInPark(game, owner.id, assigned.id, 10), /within 20 pixels/)
    assert.equal(stunInPark(game, owner.id, npc.id, 10), undefined)
    assert.equal(npc.pose, 'walk')
    assert.equal(owner.combat, null)
    assert.equal(game.soundEvents.size, 0)
    const [feedback] = parkView(game, owner.id, 10).combatFeedback
    assert.deepEqual(feedback, { kind: 'information', text: 'NPC', startedAt: 10, actorId: npc.id })
    assert.equal(parkView(game, observer.id, 10).combatFeedback, undefined)
    assigned.x = owner.x + 20
    assert.equal(stunInPark(game, owner.id, assigned.id, 20), undefined)
    assert.equal(owner.pose, 'punch')
    assert.equal(assigned.pose, 'pre-stun')
    assert.equal(assigned.life, 'alive')
    assert.equal(owner.itemReadyAt[item], 1000)
  }
})

test('a teleport sequence dims and restores the model twice and respects reduced motion', () => {
  const opacity = [0, 35, 70, 105, 140].map((now) => knifeBlinkOpacity(0, now, false))
  assert.deepEqual(opacity, [0.18, 1, 0.18, 1, 1])
  assert.deepEqual([0, 35, 70, 105, 140].map((now) => knifeBlinkOpacity(0, now, true)), [0.65, 0.65, 0.65, 0.65, 1])
})

test('Fist and Spiked Bat apply kill skills with catalog cooldowns and the equipped Bat slows movement', () => {
  for (const color of colors) assert.equal(animationDuration(color, 'bat-swing'), 540)
  for (const item of ['fist', batItem]) {
    const { game, actors: [owner, victim, observer, hunter] } = match([item, null, null, null])
    victim.x += 10
    const attackAt = 5000
    const moveAt = attackAt + 700
    assert.match(startParkItemSkill(game, owner.id, attackAt), /no active skill/)
    assert.equal(attackInPark(game, owner.id, victim.id, attackAt), undefined)
    assert.equal(owner.skillReadyAt[item], attackAt + inventory[item].active_skill.cooldown_in_seconds * 1000)
    assert.equal(owner.skillCooldownDurationMs[item], inventory[item].active_skill.cooldown_in_seconds * 1000)
    assert.equal(owner.itemReadyAt[item], undefined)
    advanceParkCombat(game, moveAt)
    const x = owner.x
    setParkInput(owner, { x: 1, y: 0, sprint: false }, moveAt)
    stepPark(game, 100, moveAt)
    const multiplier = item === 'fist' ? 1.05 : 0.97
    assert.ok(Math.abs(owner.x - x - walkSpeed * multiplier / 10) < 0.0001)
    if (item === batItem) {
      assert.deepEqual(game.soundEvents.get(owner.area).map(({ kind }) => kind), ['spiked-bat-used', 'kill'])
      const mark = (viewer, subject, now) => parkView(game, viewer.id, now).actors.find(({ id }) => id === subject.id)?.hunterMarkedUntil
      assert.equal(mark(owner, hunter, 9999), 10000)
      assert.equal(mark(owner, hunter, 10000), undefined)
      assert.equal(mark(observer, hunter, moveAt), undefined)
      assert.equal(mark(owner, observer, moveAt), undefined)
      assert.equal(mark(hunter, hunter, moveAt), undefined)
      hunter.area = 1
      assert.equal(mark(owner, hunter, moveAt), undefined)
      hunter.area = 0
      hunter.mode = 'hide'
      assert.equal(mark(owner, hunter, moveAt), undefined)
      const sprintX = owner.x
      setParkInput(owner, { x: 1, y: 0, sprint: true }, moveAt + 100)
      stepPark(game, 100, moveAt + 100)
      assert.ok(Math.abs(owner.x - sprintX - sprintSpeed * multiplier / 10) < 0.0001)
    }
  }
})

test('Knife and Bat use their catalog ranges unless Gomu Gomu sets the normal range to 44 pixels', () => {
  for (const [item, base] of [[knifeItem, 12], [batItem, 15]]) {
    for (const [perks, range] of [[[], base], [['gomu_gomu'], 44]]) {
      const { game, actors: [owner, victim] } = match([item, null, null, null], 'Hitman', 2, perks)
      assert.equal(equippedAttackRange(item, owner.area, owner.perks), range)
      victim.x = owner.x + range + 0.01
      assert.equal(nearestModel([owner, victim], owner, range), null)
      assert.equal(attackInPark(game, owner.id, victim.id, 0), `Move within ${range} pixels of that model.`)
      assert.equal(game.soundEvents.size, 0)
      victim.x = owner.x + range
      assert.equal(nearestModel([owner, victim], owner, range), victim.id)
      assert.equal(attackInPark(game, owner.id, victim.id, 0), undefined)
      assert.equal(owner.pose, item === knifeItem ? 'stab' : 'bat-swing')
      assert.equal(victim.life, item === knifeItem ? 'alive' : 'dying')
    }
  }
})
test('ranged weapons start the catalog cooldown or the Extra Ammo override on use', () => {
  for (const item of [blowgunItem, pistolItem, spearItem]) {
    for (const extraAmmo of [false, true]) {
      const { game, actors: [owner, victim] } = match([null, item, null, null], 'Hitman', 4, extraAmmo ? ['extra_ammo'] : [])
      game.random = () => 0
      victim.x += 100
      assert.equal(attackInPark(game, owner.id, victim.id, 0), undefined)
      assert.equal(owner.itemReadyAt[item], extraAmmo ? 3000 : inventory[item].cooldown_in_seconds * 1000)
      const [{ hitAt }] = game.projectiles
      advanceParkCombat(game, hitAt)
      if (item === pistolItem) assert.equal(victim.life, 'dying')
    }
  }
})

test('Pistol starts its trace at the muzzle flash and shares its death impact with other viewers only', () => {
  for (const color of colors) {
    const { muzzle, durations } = atlases[`${color}-pistol`]
    assert.ok(muzzle[0] > 0 && muzzle[1] < 0)
    assert.equal(pistolShotAt(color), durations.slice(0, 5).reduce((sum, duration) => sum + duration, 0))
  }
  const { game, actors: [shooter, victim, observer] } = match([null, pistolItem, null, null])
  victim.x += 100
  assert.equal(attackInPark(game, shooter.id, victim.id, 100), undefined)
  assert.equal(shooter.pose, 'pistol')
  const [shot] = game.projectiles
  assert.equal(shot.startedAt, 100 + pistolShotAt(shooter.color))
  assert.deepEqual(parkView(game, observer.id, shot.startedAt).blowgunTraces[0], {
    itemId: pistolItem, shooterColor: shooter.color, from: shot.from, to: shot.to,
    startedAt: shot.startedAt, hitAt: shot.hitAt,
  })
  advanceParkCombat(game, shot.startedAt - 1)
  assert.equal(game.soundEvents.size, 0)
  advanceParkCombat(game, shot.startedAt)
  assert.deepEqual(game.soundEvents.get(shooter.area).map(({ kind, listenerId }) => [kind, listenerId]), [['pistol-used', undefined]])
  advanceParkCombat(game, shot.hitAt - 1)
  assert.equal(game.soundEvents.get(shooter.area).length, 1)
  assert.equal(victim.life, 'alive')
  advanceParkCombat(game, shot.hitAt)
  const model = (viewer, at) => parkView(game, viewer.id, at).actors.find(({ id }) => id === victim.id)
  assert.equal(model(shooter, shot.hitAt).pose, 'death')
  assert.equal(model(shooter, shot.hitAt).pistolImpactAt, shot.hitAt)
  assert.equal(model(observer, shot.hitAt).pistolImpactAt, shot.hitAt)
  assert.equal(model(victim, shot.hitAt).pistolImpactAt, undefined)
  assert.equal(model(observer, shot.hitAt + animationDuration(victim.color, 'death')).pistolImpactAt, undefined)
})

test('Throwing Spear plays the throw and 20ms flight frames, then completes head-hit before slowing movement', () => {
  assert.ok(atlases['spear-projectile'].durations.every((duration) => duration === 20))
  const { game, actors: [thrower, victim] } = match([null, spearItem, null, null])
  victim.x += 100
  assert.equal(attackInPark(game, thrower.id, victim.id, 100), undefined)
  assert.equal(thrower.pose, 'throw')
  const [shot] = game.projectiles
  const view = parkView(game, thrower.id, shot.startedAt)
  assert.equal(shot.hitAt - shot.startedAt, spearFlightMs)
  assert.equal(view.blowgunTraces.length, 0)
  assert.equal(view.spearThrows[0].hitAt, shot.hitAt)
  advanceParkCombat(game, shot.hitAt - 1)
  assert.equal(game.soundEvents.size, 0)
  advanceParkCombat(game, shot.hitAt)
  assert.deepEqual(game.soundEvents.get(victim.area).map(({ kind }) => kind), ['throwing-spear-used'])
  const endsAt = shot.hitAt + animationDuration(victim.color, 'head-hit')
  const model = (now) => parkView(game, victim.id, now).actors.find(({ id }) => id === victim.id)
  assert.deepEqual(model(shot.hitAt).spearImpact, { startedAt: shot.hitAt, endsAt, facing: victim.facing })
  advanceParkCombat(game, endsAt - 1)
  assert.equal(victim.spearSlowUntil, undefined)
  advanceParkCombat(game, endsAt)
  assert.equal(model(endsAt).spearImpact, undefined)
  assert.equal(victim.spearSlowUntil, endsAt + spearSlowMs)
  const x = victim.x
  setParkInput(victim, { x: 1, y: 0, sprint: false }, endsAt)
  stepPark(game, 100, endsAt)
  assert.ok(Math.abs(victim.x - x - walkSpeed * 0.2 / 10) < 0.0001)
})

test('a dodged spear never plays its impact sound', () => {
  const { game, actors: [thrower, victim] } = match([null, spearItem, null, null])
  game.random = () => 0
  victim.perks = ['dodgeball_artist', null]
  victim.x += 100
  assert.equal(attackInPark(game, thrower.id, victim.id, 100), undefined)
  advanceParkCombat(game, game.projectiles[0].hitAt)
  assert.equal(victim.spearImpact, undefined)
  assert.equal(game.soundEvents.size, 0)
})
