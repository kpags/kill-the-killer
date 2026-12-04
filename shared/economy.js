export const startingWallet = Object.freeze({ ripc: 500, kb: 5 })
export const currencyNames = Object.freeze({ ripc: 'R.I.P Coins', kb: 'Kill Bills' })

const placements = {
  Hitman: [350, 200, 150, 100, 80, 50],
  last_man_standing: [200, 150, 110, 90, 75, 50],
}

export function matchCurrency(modeId, roomType, { placement, kills }) {
  const base = placements[modeId][placement - 1]
  const tenthKills = Math.floor(kills / 10)
  const fifthKills = Math.floor(kills / 5) - tenthKills
  const hitman = modeId === 'Hitman'
  return {
    ripc: base + Math.round(base * (roomType === 'ranked' ? 20 : 10) / 100) + kills,
    kb: fifthKills * (hitman ? 1 : 2) + tenthKills * (hitman ? 2 : 3),
  }
}
