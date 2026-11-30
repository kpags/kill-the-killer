import { attackDistance, canKnifeTeleport, inAttackRange, isLiving } from '../shared/combat.js'

export function frameAt(atlas, ms, once = false) {
  if (once && ms >= atlas.duration) return atlas.durations.length - 1
  let phase = Math.max(0, ms) % atlas.duration
  for (let frame = 0; frame < atlas.durations.length; frame++) {
    if (phase < atlas.durations[frame]) return frame
    phase -= atlas.durations[frame]
  }
  return atlas.durations.length - 1
}

// Actors are in painting order. Only the active hover can bridge gaps in its current frame.
export function pickModel(actors, local, point, scale, alphaAt, retainedHover = null, range, knifeTargetId, aimingKnife = false) {
  if (!isLiving(local) || !point) return null
  for (let index = actors.length - 1; index >= 0; index--) {
    const actor = actors[index]
    if (actor.hidden || actor.opacity <= 0) continue
    const x = Math.floor((point.x - actor.x) / (actor.facing * scale) + 80)
    const y = Math.floor((point.y - actor.y) / scale + 132)
    if (x < 0 || x >= 160) continue
    const opaque = y >= 0 && y < 136 && alphaAt(actor, x, y) > 100
    const retained = retainedHover?.id === actor.id
    if (!opaque && !retained) continue
    const ground = { area: actor.area, pose: actor.groundPose ?? actor.pose, x: actor.groundX ?? actor.x, y: actor.groundY ?? actor.y }
    const inRange = !aimingKnife && inAttackRange(local, ground, range)
    const canTeleport = (aimingKnife || actor.id === knifeTargetId) && canKnifeTeleport(local, ground)
    const eligible = actor.id !== local.id && isLiving(actor) && (inRange || canTeleport)
    if (opaque) return eligible ? actor.id : null
    if (eligible && retainedHover.contains(actor, x, y)) return actor.id
  }
  return null
}

export function hoverOpacity(elapsedMs, reducedMotion) {
  return reducedMotion ? 0.8 : (1 + Math.sin(elapsedMs * Math.PI / 500)) / 2
}

export function nearestModel(actors, local, range) {
  if (!isLiving(local) || !range) return null
  let closest = null
  let closestDistance = Infinity
  for (const actor of actors) {
    if (actor.id === local.id || actor.hidden || !isLiving(actor)) continue
    const ground = { ...actor, pose: actor.groundPose ?? actor.pose }
    const distance = attackDistance(local, ground)
    if (distance <= range && distance < closestDistance) {
      closest = actor.id
      closestDistance = distance
    }
  }
  return closest
}
