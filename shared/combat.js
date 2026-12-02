import atlases from '../assets/gameplay/atlases.json' with { type: 'json' }
import { batItem, blowgunItem, inventory, inventoryCategory, itemCooldownMs, knifeItem, pistolItem, rockItem, spearItem } from './inventory.js'
import { areasFor, constrain, metersToMapPixels } from './park.js'

export { blowgunItem, itemCooldownMs, rockItem }
export const attackRange = 20
export const blowgunRange = (areaIndex, mapId) => (areasFor(mapId)[areaIndex]?.width ?? 0) * 0.85
export const blowgunCooldownMs = itemCooldownMs[blowgunItem]
export const blowgunWindupMs = 250
export const blowgunFlightMs = 120
export const blowgunTraceFadeMs = 100
export const rockCooldownMs = itemCooldownMs[rockItem]
export const rockRange = 100
export const rockWindupMs = 200
export const rockFlightMs = 270
export const rockSize = 30
export const spearFlightMs = atlases['spear-projectile'].durations.reduce((sum, duration) => sum + duration, 0)
export const knifeSkillMeters = inventory[knifeItem].active_skill.range_in_meters
export const knifeSkillRange = metersToMapPixels(knifeSkillMeters)
export const knifeImpactMs = 500
export const knifeTeleportBlinkMs = 140
export const skillHoldMs = 700
export const spearSlowMs = 15_000
export const spearSpeedFactor = 0.2
export const meleeSkillEffectMs = 3000
export const batRevealMs = inventory[batItem].active_skill.duration_in_seconds * 1000
export const poisonMs = 3000
export const poisonBlinkMs = 200
export const poisonSpeedFactor = 0.5
export const deathFadeMs = 2000
export const vehicleImpactHoldMs = 1000
export const vehicleImpactFadeMs = 300
export const bumpMomentumMs = 240
export const respawnDelayMs = 5000
export const stunMs = 3000
export const targetSearchMs = 3000
export const winnerDisplayMs = 3000
export const screamPoses = ['scream-one', 'scream-two', 'scream-three']
export const oneShotPoses = new Set(['kill', 'stab', 'bat-swing', 'punch', 'death', 'pre-stun', 'consume', 'drink', 'blowgun',
  'pistol', 'head-hit', 'face-hit', 'throw', 'bump-back', 'bump-front', 'attack'])
export const killFlashMs = 420
export const combatFeedbackMs = 1200
export const npcPenaltyMs = 10_000
export const penaltyFadeMs = 500
export const respawnFadeMs = 500
export const penaltyNoticeLimit = 3
export const combatCueFadeMs = 300
export const targetKilledSlideMs = 500
export const targetKilledHoldMs = 2000
export const victimCueHoldMs = { killed: 3000, busted: 3000, stunned: 1500 }

export const isFatalCue = (cue) => cue?.kind === 'killed' || cue?.kind === 'busted'

export function combatFeedbackDuration(kind) {
  return kind === 'target-killed' ? targetKilledSlideMs + targetKilledHoldMs + combatCueFadeMs : combatFeedbackMs
}

export function victimCueFadeAt({ kind, startedAt, holdUntil }) {
  return holdUntil ?? startedAt + victimCueHoldMs[kind]
}

export function victimCueEndsAt(cue) {
  return victimCueFadeAt(cue) + combatCueFadeMs
}

export function combatPlaybackRate(pose) {
  return pose === 'kill' || pose === 'death' ? 1.3 : 1
}

export function animationDuration(color, pose) {
  const sourceDuration = atlases[`${color}-${pose}`].durations.reduce((sum, duration) => sum + duration, 0)
  return sourceDuration / combatPlaybackRate(pose)
}

export function pistolShotAt(color) {
  return atlases[`${color}-pistol`].shotAt
}

export function isLiving(actor) {
  return Boolean(actor) && (!actor.life || actor.life === 'alive')
}

export function isSurvivalContender(actor) {
  return isLiving(actor) || actor?.respawnAt != null
}

export function knifeBlinkOpacity(startedAt, now, reducedMotion) {
  const age = now - startedAt
  if (!(age >= 0 && age < knifeTeleportBlinkMs)) return 1
  if (reducedMotion) return 0.65
  return age % (knifeTeleportBlinkMs / 2) < knifeTeleportBlinkMs / 4 ? 0.18 : 1
}

export function isRockStunned(actor, now) {
  return actor.rockStunnedUntil > now
}

export function poisonBlink(actor, now, reducedMotion) {
  return Boolean(actor?.poisonedUntil > now
    && (reducedMotion || Math.floor((now - actor.poisonedAt) / poisonBlinkMs) % 2 === 0))
}

export function equippedAttackRange(item, area, perks, mapId) {
  if (item === blowgunItem) return blowgunRange(area, mapId)
  if (item === rockItem) return rockRange
  if (item === pistolItem || item === spearItem) {
    return (areasFor(mapId)[area]?.width ?? 0) * Number.parseFloat(inventory[item].max_distance) / 100
  }
  if (inventoryCategory(item) !== 'melee') return 0
  if (perks?.includes('gomu_gomu')) return attackRange * 2.2
  return item === 'fist' ? attackRange : Number.parseFloat(inventory[item].max_distance)
}

export function equippedStunRange(item, area, perks, mapId) {
  return equippedAttackRange(inventoryCategory(item) === 'melee' ? item : 'fist', area, perks, mapId)
}

export function canKnifeTeleport(attacker, target) {
  return isLiving(attacker) && isLiving(target) && target.id !== attacker.id
    && !target.hidden && target.mode !== 'hide' && inAttackRange(attacker, target, knifeSkillRange)
}

export function movementItemFactor(actor, now) {
  const equipped = actor.equippedItem === batItem ? inventory[batItem].equipped_speed_multiplier : 1
  return equipped * (actor.fistSpeedUntil > now ? 1.05 : 1) * (actor.spearSlowUntil > now ? spearSpeedFactor : 1)
}

export function inAttackRange(actor, other, range = attackRange) {
  return attackDistance(actor, other) <= range
}

export function attackDistance(actor, other) {
  if (actor.area !== other.area) return Infinity
  // Seats can place a model outside the walkable ground. Measure from its approach point.
  const area = areasFor(actor.mapId)[actor.area]
  const from = actor.pose === 'sit' ? constrain(area, actor.x, actor.y) : actor
  const to = other.pose === 'sit' ? constrain(area, other.x, other.y) : other
  return Math.hypot(from.x - to.x, from.y - to.y)
}

export function deathOpacity(actor, now) {
  return actor.life === 'dying'
    ? Math.max(0, Math.min(1, (actor.vanishesAt - now) / (actor.vehicleDeath ? vehicleImpactFadeMs : deathFadeMs)))
    : 1
}
