import { vehicleArt, vehiclePosition, vehicleSpeed, vehicleTravelMs } from '../shared/cityTraffic.js'

const intervals = [10_000, 15_000, 20_000]
const staggerMs = 800
const sameLaneGapMs = 1500
const contactDistance = 2
const choose = (options, random) => options[Math.floor(random() * options.length)]

export function createCityTraffic(areas, now, random) {
  return areas.map((area) => area.trafficLanes.length ? {
    area,
    nextAt: now + choose(intervals, random),
    vehicles: [],
  } : null)
}

export function stepCityTraffic(traffic, now, random, elapsedMs = 0) {
  for (const route of traffic) {
    if (!route) continue
    const { area } = route
    route.vehicles = route.vehicles.filter(({ lane, startedAt }) => now - elapsedMs < startedAt + vehicleTravelMs(area, lane))
    if (now < route.nextAt) continue
    const count = 1 + Math.floor(random() * 3)
    let startedAt = now
    route.nextAt = now + choose(intervals, random)
    const lastByLane = new Map()
    for (let index = 0; index < count; index++) {
      const lane = choose(area.trafficLanes, random)
      startedAt = Math.max(startedAt, (lastByLane.get(lane) ?? -Infinity) + sameLaneGapMs)
      route.vehicles.push({ lane, art: choose(vehicleArt, random), startedAt })
      lastByLane.set(lane, startedAt)
      startedAt += staggerMs
    }
  }
}

export function visibleCityTraffic(route, now) {
  return route?.vehicles.filter(({ lane, startedAt }) => startedAt <= now && now < startedAt + vehicleTravelMs(route.area, lane))
}

function contactTime(fromX, fromY, toX, toY, halfWidth) {
  let enter = 0
  let leave = 1
  // Match the moving car's horizontal centerline against the player's feet.
  for (const [from, to, limit] of [[fromX, toX, halfWidth + contactDistance], [fromY, toY, contactDistance]]) {
    if (from === to) {
      if (Math.abs(from) > limit) return null
      continue
    }
    const first = (-limit - from) / (to - from)
    const second = (limit - from) / (to - from)
    enter = Math.max(enter, Math.min(first, second))
    leave = Math.min(leave, Math.max(first, second))
    if (leave < enter) return null
  }
  return enter
}

export function cityVehicleImpact(route, previous, actor, now, elapsedMs) {
  if (!route) return null
  const tickStart = now - elapsedMs
  const dx = actor.x - previous.x
  const dy = actor.y - previous.y
  let firstHit = null
  for (const vehicle of route.vehicles) {
    const from = Math.max(tickStart, vehicle.startedAt)
    const until = Math.min(now, vehicle.startedAt + vehicleTravelMs(route.area, vehicle.lane))
    if (until < from || (firstHit && firstHit.at <= from)) continue
    const car = vehiclePosition(route.area, vehicle, from)
    if (!car) continue
    const startFraction = elapsedMs ? (from - tickStart) / elapsedMs : 0
    const endFraction = elapsedMs ? (until - tickStart) / elapsedMs : 1
    const x = previous.x + dx * startFraction - car.x
    const y = previous.y + dy * startFraction - car.y
    const endX = previous.x + dx * endFraction - car.x - (until - from) * vehicleSpeed * car.facing / 1000
    const endY = previous.y + dy * endFraction - car.y
    const contact = contactTime(x, y, endX, endY, car.width / 2)
    if (contact == null) continue
    const at = from + (until - from) * contact
    if (firstHit && at >= firstHit.at) continue
    const fraction = startFraction + (endFraction - startFraction) * contact
    firstHit = { x: previous.x + dx * fraction, y: previous.y + dy * fraction, direction: car.facing, at }
  }
  return firstHit
}
