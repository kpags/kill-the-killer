import descriptions from '../data/perks.json' with { type: 'json' }

export const perkDescriptions = descriptions
export const xrayVisionPerk = 'x_ray_vision'

export function normalizePerkSlots(value) {
  const slots = [null, null]
  if (!Array.isArray(value)) return slots
  for (let index = 0; index < slots.length; index++) {
    const perk = value[index] === 'x-ray vision' ? xrayVisionPerk : value[index]
    if (typeof perk === 'string' && Object.hasOwn(descriptions, perk) && !slots.includes(perk)) slots[index] = perk
  }
  return slots
}

export function hasPerk(actor, name) {
  return actor.perks?.includes(name) ?? false
}
