import { rankById } from '../shared/ranking.js'

const files = import.meta.glob('../assets/animation/ranks/display/*.{gif,webp}', {
  eager: true, import: 'default', query: '?url',
})
const directory = '../assets/animation/ranks/display'

export function rankArt(id) {
  const rank = rankById(id)
  if (!rank) return null
  const animated = files[`${directory}/${id}.gif`]
  const still = files[`${directory}/${id}.webp`]
  return animated && still ? { name: rank.name, animated, still } : null
}
