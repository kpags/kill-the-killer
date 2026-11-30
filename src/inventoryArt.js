import { inventory } from '../shared/inventory.js'

const originalIcons = import.meta.glob([
  '../assets/images/inventory/attack/{fist,poisoned_blowgun}.png',
  '../assets/images/inventory/utilities/{smoke,rock}.png',
], { eager: true, import: 'default', query: '?url' })
const thumbnails = import.meta.glob('../assets/images/inventory/thumbnails/*.webp', {
  eager: true, import: 'default', query: '?url',
})

export function inventoryIcon(id) {
  const item = inventory[id]
  if (!item) return null
  return thumbnails[`../assets/images/inventory/thumbnails/${id}.webp`] ?? originalIcons[`../${item.display_image}`]
}
