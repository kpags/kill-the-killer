import atlases from '../assets/gameplay/atlases.json' with { type: 'json' }
import { flashbangItem, inventory, itemCooldownMs, smokeItem, tearGasItem } from './inventory.js'
import { metersToMapPixels } from './park.js'

export { smokeItem } from './inventory.js'
export const smokeCooldownMs = itemCooldownMs[smokeItem]
export const smokeDurationMs = 10_000
export const smokeFadeMs = 3000
export const smokeViewTransitionMs = 300
export const smokePlaybackRate = 2
export const smokeWidth = Number.parseFloat(inventory.smoke.width)
export const smokeHeight = Number.parseFloat(inventory.smoke.height)
export const tearGasExposureMs = 3000
export const tearGasAccidentalRespawnMs = 3000
export const flashbangBlindMs = 5000
export const flashbangFadeMs = 600
export const flashbangRadius = metersToMapPixels(inventory[flashbangItem].radius_in_meters)
export const flashbangSpriteMs = atlases['flashbang-used']?.durations.reduce((sum, duration) => sum + duration, 0) ?? 300
export const utilitySizes = {
  [smokeItem]: { width: smokeWidth, height: smokeHeight },
  [tearGasItem]: { width: Number.parseFloat(inventory[tearGasItem].width), height: Number.parseFloat(inventory[tearGasItem].height) },
  [flashbangItem]: { width: Number.parseFloat(inventory[flashbangItem].width), height: Number.parseFloat(inventory[flashbangItem].height) },
}
