export const minimumElo = 1
export const maximumElo = 850
export const rankAnimationMs = 1200
export const rankExitMs = 30_000

const ranks = [
  { name: 'Unpaid Intern', min: 1, max: 100 },
  { name: 'Junior Eliminator', min: 101, max: 200 },
  { name: 'Human Removal Associate', min: 201, max: 300 },
  { name: 'Senior Problem Solver', min: 301, max: 400 },
  { name: 'Termination Manager', min: 401, max: 500 },
  { name: 'Director of Casualties', min: 501, max: 600 },
  { name: 'Chief Elimination Officer', min: 601, max: 700 },
  { name: 'CEO of Death', min: 701, max: 850 },
]

export function clampElo(elo) {
  return Math.max(minimumElo, Math.min(elo, maximumElo))
}

export function rankForElo(elo) {
  return ranks.find(({ max }) => clampElo(elo) <= max)
}

export function eloChange(mode, playerCount, { placement, kills, deaths }) {
  if (playerCount < 2) return 0
  const placementScore = 2 * (playerCount - placement) / (playerCount - 1) - 1
  const score = mode === 'Hitman'
    ? 0.65 * placementScore + 0.35 * (kills - deaths) / Math.max(3, kills + deaths)
    : 0.75 * placementScore + 0.25 * (2 * Math.min(kills / Math.ceil((playerCount - 1) / 2), 1) - 1)
  return score >= 0 ? Math.round(25 * score) : -Math.round(20 * Math.abs(score)) || 0
}
