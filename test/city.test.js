import assert from 'node:assert/strict'
import test from 'node:test'
import atlases from '../assets/gameplay/atlases.json' with { type: 'json' }
import { createParkSession, interactInPark, parkView, setParkInput, stepPark } from '../server/parkSession.js'
import { areasFor, constrain, modelScaleAt, randomGroundPoint } from '../shared/park.js'
import { blowgunItem, deathOpacity, equippedAttackRange, respawnDelayMs } from '../shared/combat.js'
import { steerParkBot } from '../server/parkBots.js'
import { stepParkNpcs } from '../server/parkNpcs.js'
import { cityVehicleImpact, createCityTraffic, stepCityTraffic } from '../server/cityTraffic.js'
import { vehicleArt, vehiclePosition, vehicleSpeed, vehicleTravelMs } from '../shared/cityTraffic.js'
import { isArtSpot } from '../shared/parkActivity.js'

const city = areasFor('city')
const roster = [{ id: 'host' }, { id: 'guest' }]

function onSidewalk(area, y) {
  const [far, near] = area.curbs
  return y <= far || y >= near
}

test('City uses the six guide layouts, sidewalk spawns, and registered crowd markers', () => {
  const game = createParkSession(roster, () => 0.5, 'Hitman', 0, 'city')
  assert.deepEqual(city.map(({ id }) => id), ['cafe', 'bank', 'bus_stop', 'police_station', 'art', 'trash'])
  assert.deepEqual(city.map(({ crowds }) => crowds.length), [4, 6, 4, 3, 4, 3])
  for (const [index, area] of city.entries()) {
    const crowd = [...game.npcs.values()].filter((npc) => npc.area === index && npc.crowd)
    for (const [x, y, width, height] of area.crowds) {
      const members = crowd.filter((npc) => npc.x >= x && npc.x <= x + width && npc.y >= y && npc.y <= y + height)
      assert.equal(members.length, 2)
      assert.equal(new Set(members.map(({ color }) => color)).size, members.length)
      assert.ok(members.every(({ pose }) => pose === 'talk'))
    }
    const walkers = game.walkers.filter((slot) => slot.area === index)
    assert.equal(walkers.length, area.walkingNpcs)
    assert.ok(walkers.every(({ actor }) => onSidewalk(area, actor.y) && [area.left, area.right].includes(actor.x)))
    for (const roll of [0.2, 0.7]) {
      const point = randomGroundPoint(area, () => roll)
      assert.deepEqual(constrain(area, point.x, point.y), point)
      assert.ok(onSidewalk(area, point.y))
    }
  }
  for (const actor of game.players.values()) assert.ok(onSidewalk(city[actor.area], actor.y))
  const cafeWithoutDepth = { ...city[0], model_depth_scale: undefined }
  assert.ok(onSidewalk(cafeWithoutDepth, randomGroundPoint(cafeWithoutDepth, () => 0.45).y))
  assert.equal(parkView(game, 'host', 0).mapId, 'city')
  assert.equal(equippedAttackRange(blowgunItem, 0, undefined, 'city'), city[0].width * 0.85)
  const respawning = game.players.get('host')
  Object.assign(respawning, { life: 'respawning', respawnAt: 5000 })
  stepPark(game, 50, 5000)
  assert.equal(respawning.life, 'alive')
  assert.ok(onSidewalk(city[respawning.area], respawning.y))
})

test('City players can cross both road lanes and keep their street position at area exits', () => {
  const game = createParkSession(roster, () => 0.5, 'Hitman', 0, 'city')
  const actor = game.players.get('host')
  Object.assign(actor, { area: 0, x: 275, y: 283 })
  let now = 0
  const tick = (x, y, sprint = false) => {
    now += 50
    setParkInput(actor, { x, y, sprint }, now)
    stepPark(game, 50, now)
  }
  const scales = []
  for (let frame = 0; frame < 37; frame++) {
    tick(0, -1)
    scales.push(modelScaleAt(city[0], actor.y))
  }
  assert.ok(scales.every((scale, index) => !index || scale <= scales[index - 1]))
  assert.ok(scales.some((scale) => scale > 0.75 && scale < 0.875))
  assert.ok(scales.some((scale) => scale > 0.875 && scale < 1))
  assert.equal(scales.at(-1), 0.75)
  for (let frame = 0; frame < 15; frame++) tick(0, 1, true)
  assert.equal(modelScaleAt(city[0], actor.y), 1)

  for (const [fromY, expected] of [[151, 'far'], [211, 'road'], [283, 'near']]) {
    Object.assign(actor, { area: 0, x: city[0].right - 1, y: fromY })
    tick(1, 0)
    assert.equal(actor.area, 1)
    const { far, near } = city[1].model_depth_scale
    assert.equal(actor.y < far.y ? 'far' : actor.y > near.y ? 'near' : 'road', expected)
    assert.equal(modelScaleAt(city[1], actor.y), modelScaleAt(city[0], fromY))
  }
})

test('City changes areas at the white guide strips and stops at the ends of the route', () => {
  const game = createParkSession(roster, () => 0.5, 'Hitman', 0, 'city')
  const actor = game.players.get('host')
  const exitEdges = [[4, 538], [15, 538], [15, 493], [15, 493], [15, 493], [15, 537]]
  let now = 0
  for (const [index, [left, right]] of exitEdges.entries()) {
    const [far, near] = city[index].curbs
    for (const [direction, edge] of [[-1, left], [1, right]]) {
      Object.assign(actor, { area: index, x: edge - direction, y: (far + near) / 2 })
      now += 50
      setParkInput(actor, { x: direction, y: 0, sprint: false }, now)
      stepPark(game, 50, now)
      const destination = city[index + direction]
      assert.equal(actor.area, destination ? index + direction : index)
      assert.equal(actor.x, destination ? direction > 0 ? destination.left + 4 : destination.right - 4 : edge)
      assert.equal(modelScaleAt(city[actor.area], actor.y), 0.875)
    }
  }
})

test('City blocks unmarked gaps even at sprint speed and leaves the curb approaches connected', () => {
  const game = createParkSession(roster, () => 0.5, 'Hitman', 0, 'city')
  const actor = game.players.get('host')
  let now = 0
  const step = (x, y, elapsed = 100, sprint = true) => {
    now += elapsed
    setParkInput(actor, { x, y, sprint }, now)
    stepPark(game, elapsed, now)
  }
  Object.assign(actor, { area: 1, x: 120, y: 303 })
  step(0, -1, 250)
  assert.equal(actor.y, 297)
  step(0, -1, 250)
  assert.equal(actor.y, 297)
  Object.assign(actor, { x: 245, y: 303 })
  step(0, -1, 250)
  assert.ok(actor.y < 269)
  Object.assign(actor, { area: 4, x: 250, y: 175 })
  step(1, 0)
  assert.equal(actor.x, 265)
  step(1, 1, 150)
  assert.equal(actor.x, 265)
  assert.ok(actor.y >= 189)
  step(1, 0)
  assert.ok(actor.x > 265)
})

test('City NPCs and bots follow connected regions around a blocked sidewalk segment', () => {
  const game = createParkSession(roster, () => 0.5, 'Hitman', 0, 'city')
  game.npcs.clear()
  const area = city[4]
  const npc = { id: 'walker', mapId: 'city', area: 4, color: 'green', x: 250, y: 175, facing: 1, pose: 'walk', mode: 'free' }
  const slot = { area: 4, actor: npc, direction: 1, routeY: 175, visit: null, resumeAt: null, respawnAt: null }
  game.npcs.set(npc.id, npc)
  game.walkers = [slot]
  let sawDetour = false
  for (let now = 50; now <= 10_000 && slot.actor; now += 50) {
    stepParkNpcs(game, 50, now)
    assert.deepEqual(constrain(area, npc.x, npc.y), { x: npc.x, y: npc.y })
    if (npc.x > 265 && npc.x < 374 && npc.y >= 189) sawDetour = true
  }
  assert.ok(sawDetour)
  assert.equal(slot.actor, null)

  const actor = game.players.get('host')
  Object.assign(actor, { area: 4, x: 250, y: 175 })
  const goal = { x: 400, y: 175 }
  for (let now = 10_050; now <= 25_000 && Math.hypot(actor.x - goal.x, actor.y - goal.y) > 4; now += 50) {
    setParkInput(actor, steerParkBot(actor, { point: goal }, 50), now)
    stepPark(game, 50, now)
    assert.deepEqual(constrain(area, actor.x, actor.y), { x: actor.x, y: actor.y })
  }
  assert.ok(Math.hypot(actor.x - goal.x, actor.y - goal.y) <= 4)
})

test('City food, benches, Art Painting, and placeholder interactions open their respective modes', () => {
  for (const [index, area] of city.entries()) {
    for (const spot of area.spots) {
      const game = createParkSession(roster, () => 0.5, 'Hitman', 0, 'city')
      const actor = game.players.get('host')
      const [left, , width] = spot.rect
      Object.assign(actor, { area: index, stamina: 60 }, constrain(area, left + width / 2, spot.y))
      assert.equal(parkView(game, 'host', 0).spotId, spot.id, spot.name)
      assert.equal(interactInPark(game, 'host', 50), undefined)
      if (spot.placeholder || isArtSpot(spot)) {
        assert.equal(actor.mode, isArtSpot(spot) ? 'art' : 'inspect')
        assert.equal(interactInPark(game, 'host', 100), undefined)
        assert.equal(actor.mode, 'free')
      } else if (spot.consumptionPose) {
        assert.equal(actor.pose, 'consume')
        assert.equal(actor.stamina, 70)
      } else {
        assert.equal(actor.pose, 'sit')
        assert.equal(actor.y, spot.y)
        assert.ok(actor.seatSlot < spot.seat_slots)
        assert.equal(modelScaleAt(area, actor.y), 0.75)
      }
    }
  }
})

test('City traffic observes the lane settings and shares only active vehicles in the viewed area', () => {
  const game = createParkSession(roster, () => 0.5, 'Hitman', 0, 'city')
  assert.deepEqual(city.map(({ trafficLanes }) => trafficLanes), [[1, 2], [1], [1, 2], [1, 2], [1, 2], [1, 2]])
  assert.deepEqual([0, 0.5, 0.99].map((roll) => createCityTraffic(city, 50, () => roll)[0].nextAt), [10_050, 15_050, 20_050])
  const route = game.traffic[0]
  const rolls = [0.99, 0, 0, 0, 0.99, 0.2, 0, 0.99]
  stepCityTraffic([route], 15_000, () => rolls.shift())
  assert.equal(route.nextAt, 25_000)
  assert.deepEqual(route.vehicles.map(({ lane, startedAt }) => [lane, startedAt]), [[1, 15_000], [2, 15_800], [1, 16_600]])
  const host = game.players.get('host')
  const guest = game.players.get('guest')
  host.area = guest.area = 0
  assert.equal(parkView(game, 'host', 15_799).vehicles.length, 1)
  const now = 16_900
  const vehicles = parkView(game, 'host', now).vehicles
  assert.deepEqual(vehicles, parkView(game, 'guest', now).vehicles)
  for (const vehicle of vehicles) {
    const before = vehiclePosition(city[0], vehicle, now - 100)
    const after = vehiclePosition(city[0], vehicle, now)
    assert.equal(Math.sign(after.x - before.x), vehicle.lane === 1 ? -1 : 1)
    assert.equal(vehiclePosition(city[0], vehicle, vehicle.startedAt + vehicleTravelMs(city[0], vehicle) + 1), null)
  }
  guest.area = 1
  stepCityTraffic([game.traffic[1]], 15_000, () => 0.99)
  assert.deepEqual(parkView(game, 'guest', 18_000).vehicles.map(({ lane, startedAt }) => [lane, startedAt]),
    [[1, 15_000], [1, 16_500], [1, 18_000]])
  assert.equal(parkView(game, 'host', 24_000).vehicles.length, 0)
})

test('every City vehicle fits its updated lane guide and cannot hit outside the lane entrance', () => {
  for (const area of city) {
    for (const lane of area.trafficLanes) {
      const [left, top, right, bottom] = area.lanes[lane]
      for (const art of vehicleArt) {
        const vehicle = { lane, art, startedAt: 0 }
        const car = vehiclePosition(area, vehicle, 0)
        assert.ok(car.tireTop >= top - 0.001)
        assert.ok(car.tireBottom < bottom)
        const atlas = atlases[`vehicle-${art}`]
        const aspect = atlas.width / atlas.height
        const originalWidth = lane === 1 ? 176.4 : 208.8
        const originalHeight = Math.min(originalWidth / aspect, 2 * (bottom - top - 4))
        assert.ok(Math.abs(car.width - originalHeight * aspect * 1.3 * 1.3) < 0.001)
        assert.ok(car.width <= right - left)
        assert.ok(car.height > originalHeight && car.height <= originalHeight * 1.3 * 1.3 + 0.001)
        assert.ok(Math.abs(car.x + car.facing * car.width / 2 - (lane === 1 ? right : left)) < 0.001)
        const sidewalk = { x: lane === 1 ? right + 1 : left - 1, y: (car.tireTop + car.tireBottom) / 2 }
        assert.equal(cityVehicleImpact({ area, vehicles: [vehicle] }, sidewalk, sidewalk, 10, 10), null)
      }
    }
  }
})

test('large City vehicles leave clearance when they spawn in the same lane', () => {
  const area = city.at(-1)
  const [route] = createCityTraffic([area], 0, () => 0)
  stepCityTraffic([route], 10_000, () => 0.99)
  assert.deepEqual(route.vehicles.map(({ lane }) => lane), [2, 2, 2])
  for (let index = 1; index < route.vehicles.length; index++) {
    const previous = route.vehicles[index - 1]
    const current = route.vehicles[index]
    const { width } = vehiclePosition(area, previous, current.startedAt)
    const headway = current.startedAt - previous.startedAt
    assert.ok(headway > 1500)
    assert.ok(headway * vehicleSpeed / 1000 - width >= 18 - 0.001)
  }
})

test('City potholes do not prompt interactions and trip sprinting players for one second', () => {
  const game = createParkSession(roster, () => 0.5, 'Hitman', 0, 'city')
  const actor = game.players.get('host')
  const potholes = city[5].potholes
  assert.equal(potholes.length, 3)
  for (const [index, { rect: [left, top, width, height] }] of potholes.entries()) {
    const now = 100 + index * 2000
    const midpoint = top + height / 2
    Object.assign(actor, { area: 5, x: left + 2, y: midpoint })
    assert.equal(parkView(game, 'host', now).spotId, null)
    interactInPark(game, 'host', now)
    assert.equal(actor.mode, 'free')
    setParkInput(actor, { x: 1, y: 0, sprint: false }, now)
    stepPark(game, 100, now + 100)
    assert.ok(actor.x > left + 2)
    assert.equal(actor.pose, 'walk')

    Object.assign(actor, { x: left - 5 })
    setParkInput(actor, { x: 1, y: 0, sprint: true }, now + 150)
    stepPark(game, 500, now + 200)
    assert.deepEqual([actor.x, actor.y, actor.pose], [left - 1, midpoint, 'bump-back'])
    assert.equal(game.soundEvents.get(5)[index].kind, 'quick-stun')
    assert.deepEqual(actor.combat, { startedAt: now + 200, endsAt: now + 1200, launchFrom: { x: left - 3, y: midpoint } })
    setParkInput(actor, { x: 1, y: 0, sprint: false }, now + 1100)
    stepPark(game, 50, now + 1199)
    assert.equal(actor.x, left - 1)
    assert.equal(actor.pose, 'bump-back')
    stepPark(game, 50, now + 1200)
    assert.equal(actor.pose, 'idle')
    setParkInput(actor, { x: 1, y: 0, sprint: true }, now + 1201)
    stepPark(game, 100, now + 1300)
    assert.ok(actor.x > left && actor.x < left + width)
    assert.equal(actor.pose, 'sprint')
  }
})

test('City traffic hits standing players and intercepts movement across its front or sides', () => {
  const area = city[5]
  for (const lane of [1, 2]) {
    const vehicle = { lane, startedAt: 0, art: '1_car_blue' }
    const route = { area, vehicles: [vehicle] }
    const now = 1850
    const elapsed = 100
    const car = vehiclePosition(area, vehicle, now)
    const nose = car.x + car.facing * car.width / 2
    const y = car.tireBottom - 2
    const waiting = { x: nose - car.facing * 5, y }
    const approaching = { x: nose + car.facing * 9, y }
    assert.ok(cityVehicleImpact(route, waiting, waiting, now, elapsed))
    assert.ok(cityVehicleImpact(route, approaching, approaching, now, elapsed))
    assert.ok(cityVehicleImpact(route, approaching, waiting, now, elapsed))
    const clearOfCar = { x: nose + car.facing * 12, y }
    assert.equal(cityVehicleImpact(route, clearOfCar, clearOfCar, now, elapsed), null)
    const justBeyondLane = { x: approaching.x, y: car.bottom + 1 }
    assert.equal(cityVehicleImpact(route, justBeyondLane, justBeyondLane, now, elapsed), null)
    for (const [outside, acrossY, edge] of [[car.top - 5, car.bottom + 5, car.top], [car.bottom + 5, car.top - 5, car.bottom]]) {
      const beside = { x: car.x, y: outside }
      assert.equal(cityVehicleImpact(route, beside, beside, now, elapsed), null)
      const across = { x: car.x, y: acrossY }
      const impact = cityVehicleImpact(route, beside, across, now, elapsed)
      assert.equal(impact.y, edge)
    }
  }
})

test('City traffic hits inside its tire footprint, plays directional bump deaths, and respawns without credit', () => {
  for (const [mode, lane, pose, direction] of [
    ['Hitman', 2, 'bump-back', 1], ['last_man_standing', 1, 'bump-front', -1],
  ]) {
    const game = createParkSession(roster, () => 0.5, mode, 0, 'city')
    const host = game.players.get('host')
    const guest = game.players.get('guest')
    const route = game.traffic[5]
    route.vehicles = [{ lane, startedAt: 0, art: '1_car_blue' }]
    const now = 1850
    const car = vehiclePosition(route.area, route.vehicles[0], now)
    const x = car.x - 20
    Object.assign(host, { area: 5, x, y: car.top - 9, facing: 1 })
    Object.assign(guest, { area: 5, x, y: car.top - 3, deaths: 2, kills: 3, score: 40 })
    host.deaths = 1
    host.penaltyUntil = now + 10_000
    host.penaltyReason = 'You killed a police officer.'
    host.penaltySound = { id: 1, variant: 0 }
    game.penaltyNotices.push({ id: 1, playerId: host.id, expiresAt: host.penaltyUntil })
    setParkInput(host, { x: 0, y: 1, sprint: true }, now - 50)
    stepPark(game, 100, now)

    assert.equal(guest.life, 'alive')
    assert.equal(host.life, 'dying')
    assert.equal(host.pose, pose)
    assert.ok(Math.abs(host.x - (x + direction * 24)) < 0.001)
    assert.ok(Math.abs(host.y - car.top) < 0.001)
    assert.equal(host.combat.launchFrom.x, x)
    assert.equal(host.respawnAt - host.combat.startedAt, respawnDelayMs)
    assert.equal(game.result, null)
    assert.deepEqual([host.deaths, guest.deaths, guest.kills, guest.score], [1, 2, 3, 40])
    assert.equal(parkView(game, 'host', now).victimCue.killerName, 'a car...idiot')
    const deathSounds = game.soundEvents.get(5).filter(({ kind }) => kind === 'kill' || kind === 'vehicle-death')
    assert.deepEqual(deathSounds.map(({ kind, listenerId }) => [kind, listenerId]),
      [['kill', undefined], ['vehicle-death', undefined]])
    assert.ok(deathSounds.every(({ variant }) => variant >= 0 && variant < 1))
    assert.equal(parkView(game, 'guest', now).victimCue, undefined)
    assert.deepEqual(parkView(game, 'guest', now).combatFeed.map(({ kind, actor, target }) => ({ kind, actor, target })), [
      { kind: 'vehicle-death', actor: { name: 'A car', color: undefined }, target: { name: host.name, color: host.color } },
    ])
    assert.equal(parkView(game, 'guest', now).actors.find(({ id }) => id === host.id).pose, pose)
    if (mode === 'last_man_standing') assert.equal(game.targets.get(guest.id), host.id)

    assert.equal(deathOpacity(host, host.combat.startedAt + 999), 1)
    assert.equal(deathOpacity(host, host.vanishesAt - 150), 0.5)
    const vanishAt = host.vanishesAt
    const respawnAt = host.respawnAt
    stepPark(game, 50, vanishAt)
    assert.equal(host.life, 'respawning')
    assert.equal(game.soundEvents.get(5).filter(({ kind }) => kind === 'vehicle-death').length, 1)
    assert.ok(!parkView(game, 'guest', vanishAt).actors.some(({ id }) => id === host.id))
    stepPark(game, 50, respawnAt)
    assert.equal(host.life, 'alive')
    assert.ok(onSidewalk(city[host.area], host.y))
    const respawned = parkView(game, 'host', respawnAt)
    assert.equal(respawned.penaltyUntil, undefined)
    assert.equal(respawned.penaltyFadeAt, undefined)
    assert.equal(respawned.penaltySounds, undefined)
    assert.equal(host.penaltyReason, undefined)
    assert.equal(parkView(game, 'guest', respawnAt).penaltyNotices.length, 0)
  }
})
