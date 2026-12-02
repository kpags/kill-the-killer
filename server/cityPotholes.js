const clearance = 3

export function nearPothole({ rect: [left, top, width, height] }, { x, y }) {
  return x >= left - 5 && x <= left + width + 5 && y >= top - 5 && y <= top + height + 5
}

function firstContact(potholes, axis, from, to, cross, ignored) {
  if (from === to) return null
  const crossAxis = 1 - axis
  const direction = Math.sign(to - from)
  let nearest = null
  for (const pothole of potholes) {
    if (pothole === ignored) continue
    const { rect } = pothole
    if (cross < rect[crossAxis] || cross > rect[crossAxis] + rect[crossAxis + 2]) continue
    const min = rect[axis]
    const max = min + rect[axis + 2]
    const edge = direction > 0 ? min : max
    const inside = from > min && from < max
    if (!inside && ((edge - from) * direction < 0 || (to - edge) * direction < 0)) continue
    const distance = inside ? 0 : Math.abs(edge - from)
    if (nearest && distance >= nearest.distance) continue
    const position = inside ? (from - min <= max - from ? min - clearance : max + clearance) : edge - direction * clearance
    nearest = { distance, pothole, point: axis === 0 ? { x: position, y: cross } : { x: cross, y: position } }
  }
  return nearest
}

// Sweep the same axis segments used by walkable movement, even across long server ticks.
export function potholeStumble(potholes, start, end, ignored) {
  return firstContact(potholes, 0, start.x, end.x, start.y, ignored)
    ?? firstContact(potholes, 1, start.y, end.y, end.x, ignored)
}
