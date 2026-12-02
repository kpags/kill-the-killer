import { hasPerk, xrayVisionPerk } from '../shared/perks.js'
import { isLiving } from '../shared/combat.js'
import { areasFor, metersToMapPixels } from '../shared/park.js'

const xrayIntervalMs = 10_000

export function flashPerk(actor, perk, now, duration = 1200) {
  const uses = actor.perkUseUntil ??= {}
  uses[perk] = Math.max(uses[perk] ?? 0, now + duration)
}

export function resetXray(actor, now) {
  if (!hasPerk(actor, xrayVisionPerk)) return
  actor.xrayArea = actor.area
  actor.xrayCheckAt = now + xrayIntervalMs
  actor.xrayReveal = null
}

export function checkXray(game, actor, now) {
  if (!hasPerk(actor, xrayVisionPerk)) return
  if (actor.xrayArea !== actor.area) resetXray(actor, now)
  if (now < actor.xrayCheckAt || !areasFor(actor.mapId)[actor.area].spots.some(({ hiding }) => hiding)) return
  actor.xrayCheckAt = now + xrayIntervalMs
  const hidden = [...game.players.values()].filter((other) => other !== actor && other.area === actor.area
    && isLiving(other) && other.mode === 'hide')
  if (!hidden.length || game.random() >= 0.25) return
  const target = hidden[Math.floor(game.random() * hidden.length)]
  actor.xrayReveal = { id: target.id, hideUntil: target.hideUntil, until: now + 5000 }
}

export function xrayView(game, actor, now) {
  const reveal = actor.xrayReveal
  if (!(reveal?.until > now) || !isLiving(actor)) return
  const target = game.players.get(reveal.id)
  if (target?.area !== actor.area || target.mode !== 'hide' || target.hideUntil !== reveal.hideUntil) return
  return { color: target.color, facing: target.facing, spotId: target.spotId }
}

export function finishGluttonyServing(actor, now) {
  if (!hasPerk(actor, 'gluttony')) return
  actor.gluttonyServings = (actor.gluttonyServings ?? 0) + 1
  if (actor.gluttonyServings < 5) return
  actor.gluttonyServings = 0
  actor.gluttonyUntil = now + 10_000
}

export function intimidateNearby(game, killer, victim, now) {
  if (!hasPerk(killer, 'intimidation')) return
  const affected = [...game.players.values()].filter((other) => other !== killer && other !== victim && isLiving(other)
    && other.area === victim.area && Math.hypot(other.x - victim.x, other.y - victim.y) <= metersToMapPixels(1))
  if (!affected.length) return
  for (const other of affected) other.intimidatedUntil = Math.max(other.intimidatedUntil ?? 0, now + 3000)
  flashPerk(killer, 'intimidation', now, 3000)
}
