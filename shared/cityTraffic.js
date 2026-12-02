import atlases from '../assets/gameplay/atlases.json' with { type: 'json' }

export const vehicleArt = ['1_car_blue', '2_car_red', '3_car_yellow', '4_suv_blue', '5_suv_light_blue']
export const vehicleSpeed = 168
const vehicleWidths = { 1: 176.4, 2: 208.8 }
const vehicleScale = 1.3 * 1.3
const tireDepthFraction = 0.46

export function vehicleDimensions(area, { lane, art }) {
  const [left, top, right, bottom] = area.lanes[lane]
  const atlas = atlases[`vehicle-${art}`]
  const aspect = atlas.width / atlas.height
  const previousHeight = Math.min(vehicleWidths[lane] / aspect, 2 * (bottom - top - 4))
  const enlargedHeight = previousHeight * vehicleScale
  const tireBottom = bottom - 1
  const height = Math.min(enlargedHeight, (tireBottom - top) / tireDepthFraction)
  return { left, right, top, bottom, width: Math.min(enlargedHeight * aspect, right - left), height, y: tireBottom - height / 2,
    tireTop: tireBottom - height * tireDepthFraction, tireBottom }
}

export function vehicleTravelMs(area, vehicle) {
  const { left, right, width } = vehicleDimensions(area, vehicle)
  return (right - left + width) * 1000 / vehicleSpeed
}

export function vehiclePosition(area, vehicle, now) {
  const { lane, startedAt } = vehicle
  const age = now - startedAt
  if (age < 0) return null
  const dimensions = vehicleDimensions(area, vehicle)
  const { left, right, width } = dimensions
  const facing = lane === 1 ? -1 : 1
  const distance = age * vehicleSpeed / 1000
  if (distance >= right - left + width) return null
  return { ...dimensions, x: facing === 1 ? left + distance - width / 2 : right + width / 2 - distance, facing, age }
}
