import inventory from '../data/inventory.json' with { type: 'json' }

export { inventory }
export const blowgunItem = 'poisoned_blowgun'
export const rockItem = 'rock'
export const smokeItem = 'smoke'
export const matchInventoryIds = ['fist', blowgunItem, smokeItem, rockItem]
export const inventorySlotTypes = ['melee', 'range', 'utility', 'utility']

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
