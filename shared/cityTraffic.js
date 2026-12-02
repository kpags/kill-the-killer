export const vehicleArt = ['1_car_blue', '2_car_red', '3_car_yellow', '4_suv_blue', '5_suv_light_blue']
export const vehicleSpeed = 168
const vehicleWidths = { 1: 176.4, 2: 208.8 }

export function vehicleTravelMs(area, lane) {
  return (area.width + vehicleWidths[lane]) * 1000 / vehicleSpeed
}

export function vehiclePosition(area, { lane, startedAt }, now) {
  const age = now - startedAt
  if (age < 0 || age >= vehicleTravelMs(area, lane)) return null
  const width = vehicleWidths[lane]
  const facing = lane === 1 ? -1 : 1
  const distance = age * vehicleSpeed / 1000
  return { x: facing === 1 ? distance - width / 2 : area.width + width / 2 - distance,
    y: area.laneCenters[lane], facing, width, age }
}
