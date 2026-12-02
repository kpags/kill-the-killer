function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value))
}

// Rectangles include their edges so two regions sharing a curb form one route.
export function walkableRanges(area, coordinate, horizontal = false) {
  const axis = horizontal ? 0 : 1
  const cross = 1 - axis
  const ranges = area.walkable.filter((rect) => coordinate >= rect[cross] && coordinate <= rect[cross + 2])
    .map((rect) => [rect[axis], rect[axis + 2]])
    .sort(([a], [b]) => a - b)
  const merged = []
  for (const [min, max] of ranges) {
    const last = merged.at(-1)
    if (last && min <= last[1]) last[1] = Math.max(last[1], max)
    else merged.push([min, max])
  }
  return merged
}

export function constrainToWalkable(area, x, y) {
  let nearest
  let distance = Infinity
  for (const [left, top, right, bottom] of area.walkable) {
    const minX = Math.max(left, area.left)
    const maxX = Math.min(right, area.right)
    if (minX > maxX) continue
    const point = { x: clamp(x, minX, maxX), y: clamp(y, top, bottom) }
    if (x === point.x && y === point.y) return point
    const offset = (x - point.x) ** 2 + (y - point.y) ** 2
    if (offset < distance) {
      nearest = point
      distance = offset
    }
  }
  return nearest
}

function axisStep(ranges, current, target) {
  const [min, max] = ranges.find(([low, high]) => low <= current && current <= high)
  return clamp(target, min, max)
}

export function moveWithinWalkable(area, x, y, dx, dy) {
  const start = constrainToWalkable(area, x, y)
  const nextX = axisStep(walkableRanges(area, start.y, true), start.x, clamp(x + dx, area.left, area.right))
  const nextY = axisStep(walkableRanges(area, nextX), start.y, y + dy)
  return { x: nextX, y: nextY }
}

function contains([left, top, right, bottom], { x, y }) {
  return x >= left && x <= right && y >= top && y <= bottom
}

function passage(first, second, start) {
  const left = Math.max(first[0], second[0])
  const top = Math.max(first[1], second[1])
  const right = Math.min(first[2], second[2])
  const bottom = Math.min(first[3], second[3])
  if (left > right || top > bottom || (left === right && top === bottom)) return null
  return { x: clamp(start.x, left, right), y: clamp(start.y, top, bottom) }
}

export function walkableWaypoint(area, actor, goal) {
  const start = constrainToWalkable(area, actor.x, actor.y)
  const end = constrainToWalkable(area, goal.x, goal.y)
  const queue = area.walkable.filter((rect) => contains(rect, start)).map((rect) => ({ rect, first: null }))
  const visited = new Set(queue.map(({ rect }) => rect))
  for (const { rect, first } of queue) {
    if (contains(rect, end)) return first ?? goal
    for (const neighbor of area.walkable) {
      if (visited.has(neighbor)) continue
      const connection = passage(rect, neighbor, start)
      if (!connection) continue
      visited.add(neighbor)
      queue.push({ rect: neighbor, first: first ?? connection })
    }
  }
  return start
}
