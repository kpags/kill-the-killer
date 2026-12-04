import assert from 'node:assert/strict'
import test from 'node:test'
import { attackInPark, equipParkItem } from '../server/parkCombat.js'
import { createParkSession, interactInPark, parkView, stepPark } from '../server/parkSession.js'
import { reportCityKill, stepCityPolice } from '../server/cityPolice.js'
import { respawnDelayMs } from '../shared/combat.js'
import { areasFor, sprintSpeed, walkSpeed } from '../shared/park.js'
import { blowgunItem } from '../shared/inventory.js'

const station = areasFor('city').findIndex(({ policeSpawn }) => policeSpawn)

function room(mode = 'Hitman') {
  const game = createParkSession([{ id: 'suspect', name: 'Suspect' }, { id: 'observer', name: 'Observer' }],
    () => 0.5, mode, 0, 'city')
  game.walkers.length = 0
  game.npcs.clear()
  for (const route of game.traffic) route.nextAt = Infinity
  const [suspect, observer] = game.players.values()
  Object.assign(suspect, { area: station, x: 280, y: 211 })
  Object.assign(observer, { area: station, x: 400, y: 210 })
  return { game, suspect, observer }
}

test('a police bust in Last Man Standing shows a private cue and respawns without ending the match', () => {
  const { game, suspect, observer } = room('last_man_standing')
  const door = areasFor('city')[station].policeSpawn
  Object.assign(observer, { x: door.rect[0] + door.rect[2] / 2, y: door.y + 8 })
  assert.equal(parkView(game, observer.id, 0).spotId, null)
  interactInPark(game, observer.id, 0)
  assert.equal(game.police, undefined)
  game.npcs.set('witness', { id: 'witness', mapId: 'city', area: station, color: 'green', x: 283, y: 211,
    pose: 'idle', facing: 1, mode: 'free', life: 'alive' })
  equipParkItem(game, suspect.id, 'fist', 0)
  assert.equal(attackInPark(game, suspect.id, 'witness', 0), undefined)
  game.soundEvents.clear()
  const officer = game.police
  assert.equal(officer.y, door.y)
  assert.equal(parkView(game, suspect.id, 0).wantedSeconds, 10)
  assert.equal(parkView(game, observer.id, 0).wantedSeconds, undefined)
  for (let now = 50; now <= 1000 && suspect.life === 'alive'; now += 50) stepPark(game, 50, now)
  assert.equal(suspect.life, 'dying')
  const bustedAt = suspect.victimCue.startedAt
  const respawnAt = bustedAt + respawnDelayMs
  assert.equal(suspect.respawnAt, respawnAt)
  assert.equal(game.result, null)
  assert.equal(parkView(game, suspect.id, bustedAt).victimCue.kind, 'busted')
  assert.equal(parkView(game, suspect.id, bustedAt).penaltySounds.length, 1)
  const bustSounds = () => game.soundEvents.get(station)
    .filter(({ kind }) => kind === 'busted' || kind === 'kill')
    .map(({ kind, listenerId }) => [kind, listenerId])
  assert.deepEqual(bustSounds(), [['kill', undefined], ['busted', suspect.id]])
  assert.equal(parkView(game, suspect.id, bustedAt).wantedSeconds, undefined)
  const publicView = parkView(game, observer.id, bustedAt)
  assert.equal(publicView.victimCue, undefined)
  const bust = publicView.combatFeed.find(({ kind }) => kind === 'police-bust')
  assert.deepEqual(bust?.actor, { name: suspect.name, color: suspect.color })
  assert.equal(publicView.actors.find(({ id }) => id === suspect.id).pose, 'death')
  assert.equal(publicView.actors.find(({ id }) => id === officer.id).pose, 'attack')
  assert.deepEqual(publicView.target, { name: suspect.name, color: suspect.color })
  assert.equal(suspect.deaths, 0)
  assert.equal(observer.kills, 0)
  const now = officer.combat.endsAt
  stepPark(game, 50, now)
  assert.equal(officer.task, 'return')
  assert.deepEqual(bustSounds(), [['kill', undefined], ['busted', suspect.id]])
  assert.equal(officer.pose, 'walk')
  stepPark(game, 50, suspect.vanishesAt)
  assert.equal(suspect.life, 'respawning')
  assert.equal(parkView(game, suspect.id, respawnAt - 1).spectating, false)
  stepPark(game, 50, respawnAt - 1)
  assert.equal(suspect.life, 'respawning')
  assert.ok(parkView(game, suspect.id, respawnAt - 1).penaltyUntil > respawnAt)
  stepPark(game, 50, respawnAt)
  assert.equal(suspect.life, 'alive')
  assert.equal(suspect.respawnedAt, respawnAt)
  assert.equal(game.result, null)
  assert.equal(game.targets.get(observer.id), suspect.id)
  const respawned = parkView(game, suspect.id, respawnAt)
  assert.equal(respawned.penaltyUntil, undefined)
  assert.equal(respawned.penaltySounds, undefined)
  assert.equal(parkView(game, observer.id, respawnAt).penaltyNotices.length, 0)
})

test('police cross areas, observe concealment for five seconds, and respond to another kill on their return', () => {
  const { game, suspect, observer } = room()
  reportCityKill(game, suspect, station, 0)
  const officer = game.police
  Object.assign(suspect, { area: station + 1, x: 37, y: 175, pose: 'idle' })
  game.npcs.set('crowd', { id: 'crowd', area: suspect.area, mapId: 'city', crowd: true,
    x: 35, y: 175, life: 'alive', mode: 'free', pose: 'talk' })
  let now = 0
  while (officer.task !== 'observe' && now < 4000) stepCityPolice(game, 50, (now += 50))
  assert.equal(officer.area, suspect.area)
  assert.equal(officer.task, 'observe')
  assert.equal(officer.pose, 'idle')
  assert.equal(officer.observeUntil - now, 5000)
  assert.equal(parkView(game, suspect.id, now).wantedSeconds, 5)
  suspect.mode = 'hide'
  game.npcs.clear()
  assert.equal(stepCityPolice(game, 50, now + 4999), undefined)
  assert.equal(officer.task, 'observe')
  stepCityPolice(game, 0, now + 5000)
  assert.equal(officer.task, 'return')
  assert.equal(parkView(game, suspect.id, now + 5000).wantedSeconds, undefined)
  Object.assign(observer, { area: officer.area, x: 160, y: officer.y })
  reportCityKill(game, observer, observer.area, now + 5001)
  assert.equal(game.police, officer)
  assert.equal(parkView(game, observer.id, now + 5001).wantedSeconds, 10)
  const x = officer.x
  stepCityPolice(game, 50, now + 5051)
  assert.ok(Math.abs(officer.x - x - sprintSpeed / 20) < 0.001)
  const chaseEnd = officer.chaseUntil
  const beforeReturn = officer.x
  stepCityPolice(game, 50, chaseEnd)
  assert.equal(officer.task, 'return')
  assert.ok(Math.abs(beforeReturn - officer.x - walkSpeed / 20) < 0.001)
  for (let at = chaseEnd + 50; at < chaseEnd + 5000 && game.police; at += 50) stepCityPolice(game, 50, at)
  assert.equal(game.police, null)
})

test('a real ranged projectile kills the officer and gives only the shooter the police penalty message', () => {
  const { game, suspect, observer } = room()
  reportCityKill(game, suspect, station, 0)
  const officer = game.police
  equipParkItem(game, suspect.id, 'fist', 0)
  assert.equal(attackInPark(game, suspect.id, officer.id, 0), 'Use a ranged weapon against the police officer.')
  assert.equal(equipParkItem(game, suspect.id, blowgunItem, 0), undefined)
  assert.equal(attackInPark(game, suspect.id, officer.id, 0), undefined)
  const { hitAt } = game.projectiles[0]
  stepPark(game, 50, hitAt)
  assert.equal(officer.life, 'dying')
  assert.equal(officer.pose, 'death')
  const shooter = parkView(game, suspect.id, hitAt)
  assert.equal(shooter.wantedSeconds, undefined)
  assert.equal(shooter.penaltyReason, 'You killed a police officer.')
  assert.ok(shooter.penaltyUntil > hitAt)
  assert.equal(parkView(game, observer.id, hitAt).penaltyReason, undefined)
})

test('police enter the suspect’s area before observing sitting, phone surfing, group talk, or hiding', () => {
  for (const [mode, pose] of [['sit', 'sit'], ['action', 'phone-two'], ['action', 'talk-one'], ['hide', 'idle']]) {
    const { game, suspect } = room()
    reportCityKill(game, suspect, station, 0)
    stepCityPolice(game, 100, 100)
    const officer = game.police
    Object.assign(suspect, { area: station + 1, x: 45, y: 175, mode, pose })
    if (pose === 'talk-one') {
      game.npcs.set('crowd', { id: 'crowd', area: suspect.area, mapId: 'city', crowd: true,
        x: 43, y: 175, life: 'alive', mode: 'free', pose: 'talk' })
    }
    let now = 100
    while (officer.area !== suspect.area && now < 4000) {
      assert.equal(officer.task, 'chase')
      stepCityPolice(game, 50, (now += 50))
    }
    assert.deepEqual([officer.area, officer.task, officer.pose], [suspect.area, 'observe', 'idle'])
    assert.equal(officer.observeUntil, now + 5000)
    assert.equal(parkView(game, suspect.id, now).wantedSeconds, 5)
    const position = { x: officer.x, y: officer.y }
    stepCityPolice(game, 50, now + 4999)
    assert.equal(officer.task, 'observe')
    assert.deepEqual({ x: officer.x, y: officer.y }, position)
    stepCityPolice(game, 50, now + 5000)
    assert.equal(officer.task, 'return')
  }
})

test('police resume pursuit if a suspect reveals themselves during observation', () => {
  const { game, suspect } = room()
  reportCityKill(game, suspect, station, 0)
  const officer = game.police
  Object.assign(suspect, { area: station + 1, x: 170, y: 175, mode: 'action', pose: 'phone-one' })
  let now = 0
  while (officer.area !== suspect.area && now < 4000) stepCityPolice(game, 50, (now += 50))
  assert.equal(officer.task, 'observe')
  suspect.mode = 'free'
  suspect.pose = 'idle'
  const x = officer.x
  stepCityPolice(game, 50, now + 50)
  assert.equal(officer.task, 'chase')
  assert.ok(officer.x > x)
})

test('killing another player starts a chase at the station and a Hitman bust counts as a death', () => {
  const { game, suspect, observer } = room()
  Object.assign(observer, { x: suspect.x + 5, y: suspect.y })
  equipParkItem(game, suspect.id, 'fist', 0)
  assert.equal(attackInPark(game, suspect.id, observer.id, 0), undefined)
  assert.equal(game.police.suspectId, suspect.id)
  assert.equal(suspect.kills, 1)
  for (let now = 50; now <= 1000 && suspect.life === 'alive'; now += 50) stepPark(game, 50, now)
  assert.equal(suspect.victimCue.kind, 'busted')
  assert.equal(suspect.deaths, 1)
  assert.equal(observer.kills, 0)
  const respawnAt = suspect.respawnAt
  stepPark(game, 50, respawnAt)
  assert.equal(suspect.life, 'alive')
})
