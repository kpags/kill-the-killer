import { xrayVisionPerk } from '../shared/perks.js'

const images = import.meta.glob('../assets/images/perks/*.webp', { eager: true, import: 'default', query: '?url' })

export function perkIcon(perk) {
  const filename = perk === xrayVisionPerk ? 'x-ray_vision' : perk
  return filename && images[`../assets/images/perks/${filename}.webp`]
}

export function perkName(perk) {
  if (perk === xrayVisionPerk) return 'X-Ray Vision'
  return perk?.split('_').map((part) => part[0].toUpperCase() + part.slice(1)).join(' ')
}
