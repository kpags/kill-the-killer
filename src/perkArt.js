const images = import.meta.glob('../assets/images/perks/*.png', { eager: true, import: 'default', query: '?url' })

export function perkIcon(perk) {
  return perk && images[`../assets/images/perks/${perk.replaceAll(' ', '_')}.png`]
}

export function perkName(perk) {
  return perk?.replace('x-ray', 'X-Ray').split(/[_ ]/).map((part) => part[0].toUpperCase() + part.slice(1)).join(' ')
}
