import { vehicleArt, vehicleDimensions, vehiclePosition, vehicleSpeed, vehicleTravelMs } from '../shared/cityTraffic.js'

const intervals = [10_000, 15_000, 20_000]
const staggerMs = 800
const sameLaneGapMs = 1500
const sameLaneClearance = 18
const bumperClearance = 4
const footHalfWidth = 7
const tireReach = 2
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
    route.vehicles = route.vehicles.filter((vehicle) => now - elapsedMs < vehicle.startedAt + vehicleTravelMs(area, vehicle))
    if (now < route.nextAt) continue
    const count = 1 + Math.floor(random() * 3)
    let startedAt = now
    route.nextAt = now + choose(intervals, random)
    const lastByLane = new Map()
    for (let index = 0; index < count; index++) {
      const lane = choose(area.trafficLanes, random)
      const previous = lastByLane.get(lane)
      if (previous) {
        const { width } = vehicleDimensions(area, previous)
        const clearanceMs = (width + sameLaneClearance) * 1000 / vehicleSpeed
        startedAt = Math.max(startedAt, previous.startedAt + Math.max(sameLaneGapMs, clearanceMs))
      }
      const vehicle = { lane, art: choose(vehicleArt, random), startedAt }
      route.vehicles.push(vehicle)
      lastByLane.set(lane, vehicle)
      startedAt += staggerMs
    }
  }
}

export function visibleCityTraffic(route, now) {
  return route?.vehicles.filter((vehicle) => vehicle.startedAt <= now && now < vehicle.startedAt + vehicleTravelMs(route.area, vehicle))
}

function contactTime(axes) {
  let enter = 0
  let leave = 1
  for (const [from, to, min, max] of axes) {
    if (from === to) {
      if (from < min || from > max) return null
      continue
    }
    const first = (min - from) / (to - from)
    const second = (max - from) / (to - from)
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
    const until = Math.min(now, vehicle.startedAt + vehicleTravelMs(route.area, vehicle))
    if (until < from || (firstHit && firstHit.at <= from)) continue
    const car = vehiclePosition(route.area, vehicle, from)
    if (!car) continue
    const startFraction = elapsedMs ? (from - tickStart) / elapsedMs : 0
    const endFraction = elapsedMs ? (until - tickStart) / elapsedMs : 1
    const startX = previous.x + dx * startFraction
    const finishX = previous.x + dx * endFraction
    const x = startX - car.x
    const y = previous.y + dy * startFraction
    const endX = finishX - car.x - (until - from) * vehicleSpeed * car.facing / 1000
    const endY = previous.y + dy * endFraction
    // Sweep the tire footprint and the bumper margin without extending either onto the sidewalk.
    const reach = car.width / 2 + bumperClearance + footHalfWidth
    const top = Math.max(car.top, car.tireTop - tireReach)
    const bottom = Math.min(car.bottom, car.tireBottom + tireReach)
    const contact = contactTime([[x, endX, -reach, reach], [y, endY, top, bottom],
      [startX, finishX, car.left, car.right]])
    if (contact == null) continue
    const at = from + (until - from) * contact
    if (firstHit && at >= firstHit.at) continue
    const fraction = startFraction + (endFraction - startFraction) * contact
    firstHit = { x: previous.x + dx * fraction, y: previous.y + dy * fraction, direction: car.facing, at }
  }
  return firstHit
}
