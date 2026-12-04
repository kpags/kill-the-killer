import inventory from '../data/inventory.json' with { type: 'json' }

export { inventory }
export const blowgunItem = 'poisoned_blowgun'
export const knifeItem = 'butterfly_knife'
export const batItem = 'spiked_bat'
export const pistolItem = 'pistol'
export const spearItem = 'throwing_spear'
export const rockItem = 'rock'
export const smokeItem = 'smoke'
export const tearGasItem = 'tear_gas'
export const flashbangItem = 'flashbang'
export const matchInventoryIds = ['fist', blowgunItem, smokeItem, rockItem]
export const inventorySlotTypes = ['melee', 'range', 'utility', 'utility']
export const freeInventoryIds = Object.keys(inventory).filter((id) => inventory[id].price?.value == null)
export const deployedUtilityIds = [smokeItem, tearGasItem, flashbangItem]
export const itemCooldownMs = Object.fromEntries(Object.entries(inventory)
  .filter(([, item]) => item.cooldown_in_seconds != null)
  .map(([id, item]) => [id, item.cooldown_in_seconds * 1000]))
export const itemSkillCooldownMs = Object.fromEntries(Object.entries(inventory)
  .filter(([, item]) => item.active_skill?.cooldown_in_seconds != null)
  .map(([id, item]) => [id, item.active_skill.cooldown_in_seconds * 1000]))

export function inventoryCategory(id) {
  if (typeof id !== 'string' || !Object.hasOwn(inventory, id)) return null
  const { main, sub } = inventory[id].type
  return main === 'utilities' ? 'utility' : sub
}

export function normalizeInventorySlots(value) {
  if (!Array.isArray(value)) return [...matchInventoryIds]
  const slots = []
  for (const [index, type] of inventorySlotTypes.entries()) {
    const item = value[index]
    slots.push(inventoryCategory(item) === type && !slots.includes(item) ? item : null)
  }
  return slots
}

export function unlockedInventorySlots(value, unlockedIds = freeInventoryIds) {
  const unlocked = new Set(unlockedIds)
  const slots = normalizeInventorySlots(value)
  const available = new Set(slots.filter((id) => unlocked.has(id)))
  return slots.map((id, index) => {
    if (!id || unlocked.has(id)) return id
    const starter = [matchInventoryIds[index], ...matchInventoryIds].find((candidate) => unlocked.has(candidate)
      && !available.has(candidate) && inventoryCategory(candidate) === inventorySlotTypes[index])
    if (starter) available.add(starter)
    return starter ?? null
  })
}
