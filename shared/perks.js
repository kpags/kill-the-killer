import perkCatalog from '../data/perks.json' with { type: 'json' }

export { perkCatalog }
export const perkDescriptions = Object.fromEntries(Object.entries(perkCatalog).map(([id, { effect }]) => [id, effect]))
export const freePerkIds = Object.keys(perkCatalog).filter((id) => perkCatalog[id].price?.value == null)
export const xrayVisionPerk = 'x_ray_vision'

export function normalizePerkSlots(value) {
  const slots = [null, null]
  if (!Array.isArray(value)) return slots
  for (let index = 0; index < slots.length; index++) {
    const perk = value[index] === 'x-ray vision' ? xrayVisionPerk : value[index]
    if (typeof perk === 'string' && Object.hasOwn(perkCatalog, perk) && !slots.includes(perk)) slots[index] = perk
  }
  return slots
}

export function unlockedPerkSlots(value, unlockedPerkIds = freePerkIds) {
  return normalizePerkSlots(value).map((perk) => unlockedPerkIds.includes(perk) ? perk : null)
}

export function hasPerk(actor, name) {
  return actor.perks?.includes(name) ?? false
}
