import { isLiving } from '../shared/combat.js'
import { deployedUtilityIds, flashbangItem, inventory, itemCooldownMs, smokeItem, tearGasItem } from '../shared/inventory.js'
import { hasPerk } from '../shared/perks.js'
import { flashbangBlindMs, flashbangRadius, flashbangSpriteMs, smokeDurationMs, tearGasExposureMs, utilitySizes } from '../shared/smoke.js'
import { queueParkSound } from './parkSounds.js'
import { isModalActivity } from '../shared/parkActivity.js'

function inCloud(actor, cloud) {
  if (!isLiving(actor) || actor.area !== cloud.area) return false
  const { width, height } = utilitySizes[cloud.itemId ?? smokeItem]
  return Math.hypot((actor.x - cloud.x) / (width / 2), (actor.y - cloud.y) / (height / 2)) <= 1
}

function inTearGas(actor, cloud) {
  return cloud.ownerId !== actor.id && inCloud(actor, cloud)
}

export function isTearGasAffected(actor, activeClouds) {
  return activeClouds.some((cloud) => cloud.itemId === tearGasItem && inTearGas(actor, cloud))
}

export function obscuringCloud(actor, clouds, now, viewerId = actor?.id) {
  if (!isLiving(actor) || (viewerId === actor.id && hasPerk(actor, 'gas_mask'))) return
  let obscuring
  for (const cloud of clouds) {
    if (cloud.ownerId === viewerId || cloud.endsAt <= now || !inCloud(actor, cloud)) continue
    if (!obscuring || cloud.endsAt > obscuring.endsAt) obscuring = cloud
  }
  return obscuring
}

export function smokeObscuredUntil(actor, clouds, now, viewerId) {
  return obscuringCloud(actor, clouds, now, viewerId)?.endsAt ?? 0
}

export function isFlashBlinded(actor, now) {
  return actor?.flashExposure?.some(({ endsAt }) => endsAt > now) ?? false
}

function deployFlashbang(game, actor, now) {
  game.flashbangs.push({ x: actor.x, y: actor.y, area: actor.area, startedAt: now, endsAt: now + flashbangSpriteMs })
  for (const other of game.players.values()) {
    if (other === actor || !isLiving(other) || other.area !== actor.area) continue
    const distance = Math.hypot(other.x - actor.x, other.y - actor.y)
    if (distance > flashbangRadius) continue
    const intensity = 1 - 0.65 * distance / flashbangRadius
    other.flashExposure = (other.flashExposure ?? []).filter(({ endsAt }) => endsAt > now)
    other.flashExposure.push({ startedAt: now, endsAt: now + flashbangBlindMs, intensity })
  }
}

export function tearGasDeaths(game, now) {
  const kills = new Map()
  for (const cloud of game.smokeClouds) {
    if (cloud.itemId !== tearGasItem) continue
    for (const actor of game.players.values()) {
      if (!inTearGas(actor, cloud)) {
        cloud.exposedAt.delete(actor.id)
        continue
      }
      if (!cloud.exposedAt.has(actor.id) && now < cloud.endsAt) cloud.exposedAt.set(actor.id, now)
      const enteredAt = cloud.exposedAt.get(actor.id)
      if (enteredAt == null) continue
      const at = enteredAt + tearGasExposureMs
      if (at <= Math.min(now, cloud.endsAt) && (!kills.has(actor) || at < kills.get(actor).at)) {
        kills.set(actor, { cloud, at })
      }
    }
  }
  return [...kills].sort(([, first], [, second]) => first.at - second.at)
}

export function useUtilityInPark(game, playerId, itemId, now) {
  if (!deployedUtilityIds.includes(itemId)) return 'That item cannot be deployed.'
  const actor = game.players.get(playerId)
  const { name } = inventory[itemId]
  if (!isLiving(actor) || actor.combat || actor.mode === 'consume' || isModalActivity(actor.mode) || game.result) {
    return `You cannot use ${name} right now.`
  }
  if (actor.penaltyUntil > now) return 'Items are disabled during a penalty.'
  if (actor.equippedItem !== itemId) return `Equip ${name} first.`
  if (actor.itemReadyAt[itemId] > now) return `${name} is recharging.`
  actor.gluttonyServings = 0
  actor.itemReadyAt[itemId] = now + itemCooldownMs[itemId]
  if (itemId === flashbangItem) {
    deployFlashbang(game, actor, now)
    queueParkSound(game, actor.area, 'flashbang-used')
    return
  }
  const cloud = { itemId, x: actor.x, y: actor.y, ownerId: actor.id, ownerName: actor.name, ownerColor: actor.color,
    area: actor.area, startedAt: now, endsAt: now + smokeDurationMs }
  if (itemId === tearGasItem) {
    cloud.exposedAt = new Map()
    for (const other of game.players.values()) {
      if (inTearGas(other, cloud)) cloud.exposedAt.set(other.id, now)
    }
  }
  game.smokeClouds.push(cloud)
  if (itemId === smokeItem) queueParkSound(game, actor.area, 'smoke-used')
  else queueParkSound(game, actor.area, 'tear-gas-used', actor.id)
}

export function useSmokeInPark(game, playerId, now) {
  return useUtilityInPark(game, playerId, smokeItem, now)
}
