export const capacity = 6
export const hostPageExitCode = 4402
export const roomTypes = { ranked: 'Ranked', chill: 'Chill' }
export const guestRoomError = 'Guests can only play in Chill rooms.'
export const guestNameMaxLength = 15
export const guestNameError = `Use 1–${guestNameMaxLength} letters, digits, or symbols without spaces.`

export function roomStartError(slots, roomType = 'chill') {
  const players = slots.filter(Boolean)
  if (roomType === 'ranked' && players.some((player) => player.isGuest)) return guestRoomError
  if (roomType === 'ranked' && players.some((player) => player.isBot)) return 'Ranked rooms are for human players.'
  if (players.length < 2) return roomType === 'ranked'
    ? 'Invite another human player to start a Ranked match.'
    : 'Add a bot or invite another player to start.'
  if (players.some((player) => !player.isBot && (!player.connected || !player.ready))) {
    return 'All human players must be connected and ready.'
  }
  return ''
}

export function mapName(id) {
  return id.split(/[-_\s]+/).filter(Boolean).map((word) => (
    word[0].toUpperCase() + word.slice(1).toLowerCase()
  )).join(' ')
}

export function compareMaps(first, second) {
  return mapName(first).localeCompare(mapName(second))
}

export function normalizeInviteCode(value) {
  if (typeof value !== 'string') return null
  const code = value.trim()
  return /^[A-Za-z0-9]{6}$/.test(code) ? code.toUpperCase() : null
}

export function normalizePlayerName(value) {
  if (typeof value !== 'string') return null
  const name = value.trim()
  return name.length <= 10 && /^[A-Za-z0-9]+(?: +[A-Za-z0-9]+)*$/.test(name) ? name : null
}

export function normalizeGuestName(value) {
  return typeof value === 'string' && value.length > 0 && value.length <= guestNameMaxLength
    && !/[^!-~]/.test(value) ? value : null
}
