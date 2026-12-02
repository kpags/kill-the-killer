import metadata from '../assets/gameplay/atlases.json'
import { areas, areasFor, playableMapIds, designHeight, designWidth, gameplayFeedbackMs, hidingPose, modelScaleAt, standingHeight } from '../shared/park.js'
import { vehiclePosition } from '../shared/cityTraffic.js'
import { blowgunTraceFadeMs, bumpMomentumMs, combatCueFadeMs, combatFeedbackDuration, combatPlaybackRate, deathOpacity, knifeBlinkOpacity,
  knifeImpactMs, oneShotPoses,
  npcPenaltyMs, penaltyFadeMs, poisonBlink, rockSize, targetKilledSlideMs } from '../shared/combat.js'
import { frameAt, hoverOpacity, pickModel } from './parkPicking.js'
import { flashbangItem, pistolItem, smokeItem, tearGasItem } from '../shared/inventory.js'
import { smokeDurationMs, smokeFadeMs, smokePlaybackRate, smokeViewTransitionMs, utilitySizes } from '../shared/smoke.js'

const atlasUrls = import.meta.glob('../assets/gameplay/*.webp', { eager: true, import: 'default', query: '?url' })
const atlasScale = standingHeight / 120
const crowdPlaybackRate = 0.8
const footRow = 132
const playerShadowColors = ['#ff7096', '#ffd568', '#8cefaf', '#74dfff', '#b69bff']
const narrowViewport = window.matchMedia('(max-width: 640px)')
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)')
const feedbackColors = {
  rating: '#ffffff', stun: '#ffe452', 'target-killed': '#ffffff', 'not-the-target': '#ff9f43',
  information: '#ffffff', antidote: '#BCFF47', helmet: '#96F5FF', dodge: '#96F5FF',
}
const perkFeedbackKinds = new Set(['antidote', 'helmet', 'dodge'])
const outlinePadding = 22
const penaltyGlowColor = '#ff1737'
const penaltyOutlineWidth = 4
const playerOutlineColor = '#ffffff'
const playerOutlineWidth = 3
const meleeOutlineColor = '#FF735C'
const meleeOutlineWidth = 2
const blowgunHeadHeight = standingHeight * 0.81
const blowgunImpactMs = 220
const preyColors = [[110, 110, 110], [51, 51, 51]] // #6E6E6E to #333333
const predatorColors = [[255, 102, 102], [255, 71, 71]] // #FF6666 to #FF4747

function instinctColor({ prey, predator, intensity }, now) {
  const showPredator = predator && (!prey || reducedMotion.matches || Math.floor(now / 1000) % 2 === 0)
  const [far, near] = showPredator ? predatorColors : preyColors
  return `rgb(${far.map((channel, index) => Math.round(channel + (near[index] - channel) * intensity)).join(', ')})`
}

function paintFeedback(ctx, feedback, head, now, width) {
  const hasInformation = feedback.some(({ kind }) => kind === 'information' || perkFeedbackKinds.has(kind))
  const hasTwoLines = feedback.some(({ kind, points }) => kind === 'target-killed' || points != null)
  const stackSpacing = hasTwoLines ? 42 : hasInformation ? 22 : 16
  let feedbackTop = null
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.lineJoin = 'round'
  ctx.strokeStyle = '#000'
  const filter = ctx.filter
  for (const [index, { kind, text, startedAt, points }] of feedback.entries()) {
    const age = Math.max(0, now - startedAt)
    const information = kind === 'information'
    const perkFeedback = perkFeedbackKinds.has(kind)
    const duration = information ? gameplayFeedbackMs : combatFeedbackDuration(kind)
    if (age >= duration) continue
    const targetKilled = kind === 'target-killed'
    const scoredKill = kind === 'rating' && points != null
    const lines = targetKilled ? text.split('\n') : scoredKill ? [`+${points}`, text] : [text]
    const lineSpacing = targetKilled ? 23 : 18
    const slide = reducedMotion.matches ? 1 : Math.min(1, age / targetKilledSlideMs)
    const progress = age / duration
    const lift = reducedMotion.matches ? 0 : 30 * (1 - (1 - progress) ** 2)
    const top = targetKilled ? head.y + 12 - 56 * slide : head.y - 44 - lift
    const stack = (feedback.length - index - 1) * stackSpacing
    const y = Math.max(12, top - stack - (scoredKill ? lineSpacing : 0))
    if (targetKilled || hasInformation) feedbackTop = Math.min(feedbackTop ?? Infinity, y - 15)
    ctx.font = targetKilled ? '800 18px system-ui, sans-serif' : '800 15px system-ui, sans-serif'
    // The fill covers the inner half of a centered stroke.
    ctx.lineWidth = targetKilled ? 10 : information ? 6 : perkFeedback ? 4 : 3
    ctx.globalAlpha = targetKilled || information ? Math.min(1, (duration - age) / combatCueFadeMs) : 1 - progress
    ctx.fillStyle = feedbackColors[kind]
    ctx.filter = perkFeedback ? 'none' : filter
    const maxTextWidth = Math.max(1, width - ctx.lineWidth - 4)
    const textWidth = Math.min(maxTextWidth, Math.max(...lines.map((line) => ctx.measureText(line).width)))
    const inset = (textWidth + ctx.lineWidth) / 2 + 2
    const x = Math.max(inset, Math.min(width - inset, head.x))
    for (const [lineIndex, line] of lines.entries()) ctx.strokeText(line, x, y + lineIndex * lineSpacing, maxTextWidth)
    for (const [lineIndex, line] of lines.entries()) ctx.fillText(line, x, y + lineIndex * lineSpacing, maxTextWidth)
  }
  ctx.filter = filter
  return feedbackTop
}

function paintRangedTraces(ctx, art, traces, now, area) {
  for (const { from, to, startedAt, hitAt, itemId, shooterColor } of traces) {
    if (now < startedAt || now >= hitAt + blowgunTraceFadeMs) continue
    const fromScale = modelScaleAt(area, from.y)
    const toScale = modelScaleAt(area, to.y)
    const modelScale = atlasScale * fromScale
    const phase = Math.min(1, (now - startedAt) / (hitAt - startedAt))
    const pistol = itemId === pistolItem
    const tail = pistol ? 0 : Math.max(0, phase - 0.38)
    const muzzle = pistol ? art[`${shooterColor}-pistol`]?.muzzle : null
    const x = from.x + from.facing * (muzzle ? muzzle[0] * modelScale : Math.min(13 * fromScale, Math.abs(to.x - from.x) / 2))
    const y = from.y + (muzzle ? muzzle[1] * modelScale : -blowgunHeadHeight * fromScale)
    const dx = to.x - x
    const dy = to.y - blowgunHeadHeight * toScale - y
    ctx.save()
    ctx.globalAlpha = 1 - Math.max(0, now - hitAt) / blowgunTraceFadeMs
    ctx.strokeStyle = pistol ? '#fff6d4' : '#ffdc88'
    ctx.lineWidth = 2 * fromScale
    ctx.lineCap = 'round'
    ctx.beginPath()
    ctx.moveTo(x + dx * tail, y + dy * tail)
    ctx.lineTo(x + dx * phase, y + dy * phase)
    ctx.stroke()
    ctx.restore()
  }
}

function paintBlowgunImpact(ctx, x, y, scale, age) {
  const progress = age / blowgunImpactMs
  const radius = 5 + 12 * (reducedMotion.matches ? 0.35 : progress)
  ctx.save()
  ctx.translate(x, y - blowgunHeadHeight * scale)
  ctx.scale(scale, scale)
  ctx.globalAlpha = 1 - progress
  ctx.fillStyle = '#fff6d4'
  ctx.beginPath()
  ctx.arc(0, 0, 3, 0, Math.PI * 2)
  ctx.fill()
  ctx.strokeStyle = '#ffdc88'
  ctx.lineWidth = 2
  ctx.lineCap = 'round'
  ctx.beginPath()
  for (let ray = 0; ray < 6; ray++) {
    const angle = (ray + 0.3) * Math.PI / 3
    const dx = Math.cos(angle)
    const dy = Math.sin(angle)
    const reach = radius + 5 + ray % 2 * 3
    ctx.moveTo(dx * radius, dy * radius)
    ctx.lineTo(dx * reach, dy * reach)
  }
  ctx.stroke()
  ctx.restore()
}

function paintFrame(ctx, atlas, index, x = 0, y = 0, drawWidth = atlas.width, drawHeight = atlas.height) {
  const { width, height, columns, image } = atlas
  ctx.drawImage(image, index % columns * width, Math.floor(index / columns) * height, width, height, x, y, drawWidth, drawHeight)
}

function paintStabImpact(ctx, atlas, age, duration, x, y, size) {
  const scale = size / Math.max(atlas.width, atlas.height)
  const width = scale * atlas.width
  const height = scale * atlas.height
  paintFrame(ctx, atlas, frameAt(atlas, age * atlas.duration / duration, true),
    x - width / 2, y - height / 2, width, height)
}

function frontHand({ points, head }) {
  const arms = points.filter(([, y]) => y >= head.y + 37 && y <= head.y + 77)
  const reach = arms.reduce((right, [x]) => Math.max(right, x), -Infinity)
  const hand = arms.filter(([x]) => x >= reach - 9)
  if (!hand.length) return { x: 12, y: -61 }
  const [x, y] = hand.reduce(([sumX, sumY], [px, py]) => [sumX + px, sumY + py], [0, 0])
  return { x: x / hand.length + 2, y: y / hand.length }
}

function paintRockThrows(ctx, atlas, throws, now, area) {
  for (const { from, to, startedAt, hitAt } of throws) {
    if (now < startedAt || now >= hitAt) continue
    const fromScale = modelScaleAt(area, from.y)
    const toScale = modelScaleAt(area, to.y)
    const phase = (now - startedAt) / (hitAt - startedAt)
    const fromX = from.x + from.facing * Math.min(14 * fromScale, Math.abs(to.x - from.x) / 2)
    const x = fromX + (to.x - fromX) * phase
    const handScale = fromScale + (toScale - fromScale) * phase
    const y = from.y + (to.y - from.y) * phase - standingHeight * handScale * 0.67 - 22 * Math.sin(Math.PI * phase)
    paintFrame(ctx, atlas, frameAt(atlas, now - startedAt, true), x - rockSize / 2, y - rockSize / 2, rockSize, rockSize)
  }
}

function paintSpearThrows(ctx, atlas, throws, now, area) {
  for (const { from, to, startedAt, hitAt } of throws) {
    if (now < startedAt || now >= hitAt) continue
    const fromScale = modelScaleAt(area, from.y)
    const toScale = modelScaleAt(area, to.y)
    const scale = 64 * fromScale / Math.max(atlas.width, atlas.height)
    const age = now - startedAt
    const phase = age / (hitAt - startedAt)
    const x = from.x + from.facing * Math.min(14 * fromScale, Math.abs(to.x - from.x) / 2)
    const y = from.y - standingHeight * fromScale * 0.67
    const dx = to.x - x
    const dy = to.y - blowgunHeadHeight * toScale - y
    const frame = frameAt(atlas, age, true)
    const [tipX, tipY] = atlas.tips[frame]
    ctx.save()
    ctx.translate(x + dx * phase, y + dy * phase)
    ctx.rotate(Math.atan2(dy, dx))
    paintFrame(ctx, atlas, frame, -tipX * scale, -tipY * scale, atlas.width * scale, atlas.height * scale)
    ctx.restore()
  }
}

function paintSmokeClouds(ctx, art, clouds, now) {
  const fadeAt = smokeDurationMs - smokeFadeMs
  for (const { x, y, startedAt, endsAt, transparent, itemId = smokeItem } of clouds) {
    if (now >= endsAt) continue
    const { width, height } = utilitySizes[itemId]
    const expansion = art[`${itemId}-start`]
    const drift = art[`${itemId}-hold`]
    const dissipation = art[`${itemId}-end`]
    const holdAt = expansion.duration
    const age = now - startedAt
    const atlas = age < holdAt ? expansion : age < fadeAt ? drift : dissipation
    const phaseAge = atlas === expansion ? age : atlas === drift ? (age - holdAt) * smokePlaybackRate
      : (age - fadeAt) * dissipation.duration / smokeFadeMs * smokePlaybackRate
    if (transparent) ctx.globalAlpha = 0.18
    paintFrame(ctx, atlas, frameAt(atlas, phaseAge, atlas !== drift), x - width / 2, y - height, width, height)
    if (transparent) ctx.globalAlpha = 1
  }
}

function paintSmokeHaze(ctx, art, itemId, age, width, height, opacity) {
  const fadeAge = age - (smokeDurationMs - smokeFadeMs)
  const fading = fadeAge >= 0
  const atlas = art[`${itemId}-${fading ? 'end' : 'hold'}`]
  const phaseAge = fading ? fadeAge * atlas.duration / smokeFadeMs : age * smokePlaybackRate
  ctx.resetTransform()
  ctx.globalAlpha = opacity
  ctx.fillStyle = itemId === tearGasItem ? '#5d942f' : '#ababb3'
  ctx.fillRect(0, 0, width, height)
  ctx.globalAlpha = opacity * 0.46
  paintFrame(ctx, atlas, frameAt(atlas, phaseAge, fading), -width * 0.25, -height * 0.65, width * 1.5, height * 2.3)
  ctx.globalAlpha = 1
}

function penaltyGlowStrength(until, now) {
  if (reducedMotion.matches) return 1
  const age = now - (until - npcPenaltyMs)
  return 0.6 + 0.4 * Math.cos(2 * Math.PI * age / 1000)
}

function distortScene(ctx, atlas, frame, strength, time) {
  const { image, width, height, columns } = atlas
  if (ctx.canvas.width !== width) ctx.canvas.width = width
  if (ctx.canvas.height !== height) ctx.canvas.height = height
  const sourceX = frame % columns * width
  const sourceY = Math.floor(frame / columns) * height
  const phase = reducedMotion.matches ? 0 : time / 360
  const rows = 12
  const margin = 4 * strength
  for (let row = 0; row < rows; row++) {
    const top = Math.floor(row * height / rows)
    const bandHeight = Math.floor((row + 1) * height / rows) - top
    const offset = 3.5 * strength * Math.sin(phase + row * 0.68)
    ctx.drawImage(image, sourceX + margin - offset, sourceY + top, width - margin * 2, bandHeight, 0, top, width, bandHeight)
  }
}

function createSpriteOutline(atlas, frame, color, radius) {
  const outline = document.createElement('canvas')
  const padding = Math.max(outlinePadding, Math.ceil(radius))
  outline.width = atlas.width + padding * 2
  outline.height = atlas.height + padding * 2
  const ctx = outline.getContext('2d')
  const diagonal = Math.round(radius / Math.SQRT2)
  for (const [x, y] of [[-radius, 0], [radius, 0], [0, -radius], [0, radius],
    [-diagonal, -diagonal], [diagonal, -diagonal], [-diagonal, diagonal], [diagonal, diagonal]]) {
    paintFrame(ctx, atlas, frame, padding + x, padding + y)
  }
  ctx.globalCompositeOperation = 'source-in'
  ctx.fillStyle = color
  ctx.fillRect(0, 0, outline.width, outline.height)
  ctx.globalCompositeOperation = 'destination-out'
  paintFrame(ctx, atlas, frame, padding, padding)
  return { canvas: outline, padding, radius }
}

function createPlayerShadow() {
  const shadow = document.createElement('canvas')
  const size = 64
  const center = size / 2
  shadow.width = size
  shadow.height = size
  const ctx = shadow.getContext('2d')
  const gradient = ctx.createLinearGradient(0, 0, size, 0)
  playerShadowColors.forEach((color, index) => gradient.addColorStop(index / (playerShadowColors.length - 1), color))
  ctx.fillStyle = gradient
  ctx.fillRect(0, 0, size, size)

  const fade = ctx.createRadialGradient(center, center, 0, center, center, center)
  fade.addColorStop(0, '#000b')
  fade.addColorStop(0.45, '#0009')
  fade.addColorStop(1, '#0000')
  ctx.globalCompositeOperation = 'destination-in'
  ctx.fillStyle = fade
  ctx.fillRect(0, 0, size, size)
  return shadow
}

function polygon(points) {
  const shape = new Path2D()
  shape.moveTo(...points[0])
  for (const point of points.slice(1)) shape.lineTo(...point)
  shape.closePath()
  return shape
}

function contains(points, x, y) {
  let inside = false
  let [previousX, previousY] = points.at(-1)
  for (const [currentX, currentY] of points) {
    if ((currentY > y) !== (previousY > y)
      && x < currentX + (previousX - currentX) * (y - currentY) / (previousY - currentY)) inside = !inside
    previousX = currentX
    previousY = currentY
  }
  return inside
}

function matchPurpleIdle(image) {
  const canvas = document.createElement('canvas')
  canvas.width = image.naturalWidth
  canvas.height = image.naturalHeight
  const ctx = canvas.getContext('2d')
  ctx.drawImage(image, 0, 0)
  const frame = ctx.getImageData(0, 0, canvas.width, canvas.height)
  const { data } = frame
  for (let i = 0; i < data.length; i += 4) {
    const red = data[i]
    const green = data[i + 1]
    const blue = data[i + 2]
    // Match the walking fill (#9800fd) while retaining the outline and the alpha mask.
    const tint = Math.min(1, Math.max(0, Math.min(red, blue) - green) / 167)
    data[i] = red - 20 * tint
    data[i + 1] = green - 5 * tint
    data[i + 2] = blue + 17 * tint
  }
  ctx.putImageData(frame, 0, 0)
  return canvas
}

export async function loadParkArt(mapId) {
  const otherScenes = new Set(playableMapIds.filter((id) => id !== (mapId ?? 'park'))
    .flatMap((id) => areasFor(id).map(({ art }) => art)))
  const selectedArt = Object.entries(metadata).filter(([name]) => !otherScenes.has(name)
    && (mapId === 'city' || (!name.startsWith('vehicle-') && !name.startsWith('police-') && !name.includes('-bump-'))))
  const entries = await Promise.all(selectedArt.map(async ([name, atlas]) => {
    const image = new Image()
    image.src = atlasUrls[`../assets/gameplay/${name}.webp`]
    await image.decode()
    return [name, {
      ...atlas,
      image: name === 'purple-idle' ? matchPurpleIdle(image) : image,
      duration: atlas.durations.reduce((sum, ms) => sum + ms, 0),
      silhouettes: new Map(),
    }]
  }))
  return Object.fromEntries(entries)
}

export function createParkRenderer(canvas, art, getFireworksSceneTime, mapAreas = areas) {
  const ctx = canvas.getContext('2d')
  const playerShadow = createPlayerShadow()
  const distortionCtx = document.createElement('canvas').getContext('2d')
  const grayscaleCtx = document.createElement('canvas').getContext('2d')
  grayscaleCtx.canvas.width = 160
  grayscaleCtx.canvas.height = 136
  const instinctCtx = document.createElement('canvas').getContext('2d')
  instinctCtx.canvas.width = 160
  instinctCtx.canvas.height = 136
  const sampleCanvas = document.createElement('canvas')
  sampleCanvas.width = 160
  sampleCanvas.height = 136
  const sampleCtx = sampleCanvas.getContext('2d', { willReadFrequently: true })
  const foregroundLayers = mapAreas.map((area) => area.foreground.map((region) => ({
    region, path: polygon(region), depth: Math.max(...region.map(([, y]) => y)),
    left: Math.min(...region.map(([x]) => x)), right: Math.max(...region.map(([x]) => x)),
  })))
  let visible = new Map()
  let lastArea = null
  let snapshot = null
  let snapshotReceivedAt = 0
  let lastServerNow = 0
  let smokeOpacity = 0
  let smokeUntil = 0
  let smokeItemId = smokeItem
  let lastSmokeFrameAt = null
  let hoveredId = null
  let hoverStartedAt = 0
  const tints = new Map()
  const outlines = new WeakMap()

  function paintOutline({ atlas, frame }, color, radius) {
    let frames = outlines.get(atlas)
    if (!frames) {
      frames = new Map()
      outlines.set(atlas, frames)
    }
    const key = `${frame}:${color}`
    let outline = frames.get(key)
    if (outline?.radius !== radius) {
      outline = createSpriteOutline(atlas, frame, color, radius)
      frames.set(key, outline)
    }
    ctx.drawImage(outline.canvas, -80 - outline.padding, -footRow - outline.padding)
  }

  function paintPenaltyGlow(actor, strength, radius) {
    ctx.save()
    ctx.globalAlpha *= strength
    ctx.shadowColor = penaltyGlowColor
    ctx.shadowBlur = 12
    paintOutline(actor, penaltyGlowColor, radius)
    ctx.restore()
  }

  function paintPlayerShadow(x, y, radius) {
    const depth = radius * 0.3
    ctx.drawImage(playerShadow, x - radius, y - depth, radius * 2, depth * 2)
  }

  function silhouette(atlas, index) {
    if (!atlas.silhouettes.has(index)) {
      sampleCtx.clearRect(0, 0, 160, 136)
      paintFrame(sampleCtx, atlas, index)
      const { data } = sampleCtx.getImageData(0, 0, 160, 136)
      const points = []
      let halfWidth = 0
      for (let y = 0; y < 136; y += 3) {
        for (let x = 0; x < 160; x += 3) {
          if (data[(y * 160 + x) * 4 + 3] > 100) {
            points.push([x - 80, y - footRow])
            halfWidth = Math.max(halfWidth, Math.abs(x - 80))
          }
        }
      }
      const top = points[0]?.[1] ?? -120
      let left = Infinity
      let right = -Infinity
      for (const [x, y] of points) {
        if (y > top + 12) break
        left = Math.min(left, x)
        right = Math.max(right, x)
      }
      // The seated atlas has a gap between the legs. Trace up it to the pelvis.
      let seatRow = footRow
      while (seatRow > 0 && data[((seatRow - 1) * 160 + 80) * 4 + 3] < 128) seatRow--
      atlas.silhouettes.set(index, {
        data,
        points,
        head: { x: points.length ? (left + right) / 2 : 0, y: top },
        width: halfWidth * 2 + 6,
        height: -top + 3,
        seatOffset: seatRow ? footRow - seatRow : 0,
      })
    }
    return atlas.silhouettes.get(index)
  }

  function alphaAt(actor, x, y) {
    return silhouette(actor.atlas, actor.frame).data[(y * 160 + x) * 4 + 3]
  }

  function withinPose(actor, x, y) {
    const { atlas, pose, frame } = actor
    const currentSeatOffset = pose === 'sit' ? silhouette(atlas, frame).seatOffset : 0
    return atlas.durations.some((_, index) => {
      if (index === frame) return false
      const shape = silhouette(atlas, index)
      const frameY = pose === 'sit' ? y + currentSeatOffset - shape.seatOffset : y
      return frameY >= 0 && frameY < 136 && shape.data[(frameY * 160 + x) * 4 + 3] > 100
    })
  }

  function hidingPreview(area, actor, spotId, time) {
    const spot = area.spots.find(({ id, hiding }) => id === spotId && hiding)
    if (!spot) return null

    const [x, y, width, height] = spot.rect
    const modelScale = atlasScale * modelScaleAt(area, y + height)
    const atlas = art[`${actor.color}-${hidingPose(area, spot)}`]
    const frame = frameAt(atlas, time)
    const shape = silhouette(atlas, frame)
    const inset = Math.min(1, width / 10, height / 10)
    return {
      ...actor,
      x: x + width / 2,
      y: y + height - inset,
      atlas,
      frame,
      scale: Math.min(modelScale, (width - inset * 2) / shape.width, (height - inset * 2) / shape.height),
    }
  }

  return function draw(state, time, playerId, {
    showPrompt = false, pointer = null, pickAttack = false, gameplayNotice = null, attackRange = 0, meleeTargetId = null,
    aimingKnife = false,
  }) {
    const area = mapAreas[state.area]
    const ratio = Math.min(2, window.devicePixelRatio || 1)
    const width = Math.round(canvas.clientWidth * ratio)
    const height = Math.round(canvas.clientHeight * ratio)
    if (width < 1 || height < 1) return { faded: 0, head: null, hoveredId: null, attackId: null, serverNow: state.serverTime }
    if (canvas.width !== width) canvas.width = width
    if (canvas.height !== height) canvas.height = height
    const viewWidth = state.spectating ? area.width : narrowViewport.matches ? mapAreas[0].width : designWidth
    const scale = Math.min(width / viewWidth, height / designHeight)
    const mapPixelsPerCssPixel = ratio / scale
    if (snapshot !== state) {
      snapshot = state
      snapshotReceivedAt = time
    }
    const serverNow = Math.max(lastServerNow, (state.serverTime ?? 0) + Math.max(0, time - snapshotReceivedAt))
    lastServerNow = serverNow
    const previousSmokeFrameAt = lastSmokeFrameAt ?? time
    const smokeDelta = Math.max(0, time - previousSmokeFrameAt) / smokeViewTransitionMs
    lastSmokeFrameAt = Math.max(time, previousSmokeFrameAt)
    if (state.smokeObscured) {
      smokeUntil = state.smokeUntil
      smokeItemId = state.smokeItem ?? smokeItem
      smokeOpacity = Math.min(1, smokeOpacity + smokeDelta)
    } else {
      smokeOpacity = Math.max(0, smokeOpacity - smokeDelta)
    }
    smokeOpacity = Math.min(smokeOpacity, Math.max(0, (smokeUntil - serverNow) / smokeFadeMs))
    const smokeAge = serverNow - (smokeUntil - smokeDurationMs)
    const penaltyActive = state.penaltyUntil > serverNow
    const wanted = state.wantedSeconds > 0
    const penaltyEnd = state.penaltyUntil ?? state.penaltyFadeAt ?? -Infinity
    const penaltyStrength = wanted ? 0 : Math.min(1, Math.max(0, (penaltyEnd + penaltyFadeMs - serverNow) / penaltyFadeMs))
    const penaltyFilter = penaltyStrength ? `grayscale(${penaltyStrength})` : 'none'

    ctx.resetTransform()
    ctx.filter = penaltyFilter
    ctx.fillStyle = '#101728'
    ctx.fillRect(0, 0, width, height)
    ctx.filter = 'none'

    if (lastArea !== state.area) {
      visible.clear()
      hoveredId = null
      lastArea = state.area
    }
    if (smokeOpacity === 1) {
      visible.clear()
      hoveredId = null
      paintSmokeHaze(ctx, art, smokeItemId, smokeAge, width, height, smokeOpacity)
      return { faded: 0, head: null, hoveredId, attackId: null, serverNow, penaltyActive, penaltyStrength, smokeOpacity }
    }
    const actors = state.actors.filter((actor) => !actor.hidden && deathOpacity(actor, serverNow) > 0).map((actor) => {
      const previous = visible.get(actor.id)
      const groundPose = actor.groundPose ?? actor.pose
      const poseTime = previous?.groundPose === groundPose ? previous.poseTime : time - (actor.animationOffset ?? 0)
      const knifeReacting = actor.knifeImpact?.endsAt > serverNow && !['pre-stun', 'stun'].includes(actor.pose)
      const spearReacting = actor.spearImpact?.endsAt > serverNow
      const impact = knifeReacting ? actor.knifeImpact
        : spearReacting ? actor.spearImpact : { ...actor.poisonImpact, startedAt: actor.poisonedAt }
      const impactAge = serverNow - impact.startedAt
      const impactPose = impact.pose ?? 'head-hit'
      const impactAtlas = art[`${actor.color}-${impactPose}`]
      const launch = actor.combat?.launchFrom
      const reacting = !launch && impactAge >= 0 && impactAge < impactAtlas.duration
      const helmetReacting = !actor.combat && actor.helmetReaction?.endsAt > serverNow
      const pose = reacting ? impactPose : helmetReacting ? 'pre-stun' : actor.pose
      const isSeated = pose === 'sit'
      const atlas = art[`${actor.color}-${pose}`]
      const playbackRate = actor.pose === 'talk' || actor.pose.startsWith('phone-') ? crowdPlaybackRate : 1
      let age = (time - poseTime) * playbackRate
      if (reacting) age = impactAge
      else if (actor.combat) age = (serverNow - actor.combat.startedAt) * combatPlaybackRate(pose)
      else if (helmetReacting) age = serverNow - actor.helmetReaction.startedAt
      else if (actor.actionStartedAt != null) age = serverNow - actor.actionStartedAt
      const frame = frameAt(atlas, age, actor.oneShot || oneShotPoses.has(pose))
      const canInterpolate = previous && previous.pose !== 'sit' && !isSeated
        && !previous.combat && !actor.combat && previous.generation === actor.generation
      const remainingMomentum = launch ? Math.max(0, 1 - Math.max(0, serverNow - actor.combat.startedAt) / bumpMomentumMs) ** 2 : 0
      const renderedGroundY = launch ? actor.y + (launch.y - actor.y) * remainingMomentum
        : canInterpolate ? previous.y + (actor.y - previous.y) * 0.42 : actor.y
      const renderedX = launch ? actor.x + (launch.x - actor.x) * remainingMomentum
        : canInterpolate ? previous.x + (actor.x - previous.x) * 0.42 : actor.x
      const spriteScale = atlasScale * modelScaleAt(area, renderedGroundY)
      const seatOffset = isSeated ? silhouette(atlas, frame).seatOffset * spriteScale : 0
      return {
        ...actor,
        facing: reacting ? impact.facing ?? actor.facing : actor.facing,
        pose,
        groundPose,
        poseTime,
        atlas,
        frame,
        scale: spriteScale,
        seatOffset,
        groundX: actor.x,
        groundY: actor.y,
        opacity: deathOpacity(actor, serverNow) * knifeBlinkOpacity(actor.teleportBlinkAt, serverNow, reducedMotion.matches),
        x: renderedX,
        y: renderedGroundY + seatOffset,
      }
    })
    if (state.smokeOpaque) {
      // Fade over the last visible actors while the server withholds live positions.
      for (const actor of visible.values()) if (actor.id !== playerId) actors.push(actor)
    }
    actors.sort((first, second) => first.y - second.y)
    visible = new Map(actors.map((actor) => [actor.id, actor]))
    const local = state.actors.find((actor) => actor.id === playerId)
    const preview = local?.hidden ? hidingPreview(area, local, state.spotId, time) : null
    const player = preview ?? visible.get(playerId) ?? local
    const sceneWidth = area.width * scale
    const offsetX = sceneWidth > width
      ? Math.max(width - sceneWidth, Math.min(0, width / 2 - (player?.x ?? area.width / 2) * scale))
      : (width - sceneWidth) / 2
    const offsetY = (height - area.height * scale) / 2
    const worldPointer = pointer && !state.matchEnded && !state.smokeObscured ? {
      x: (pointer.x * width / canvas.clientWidth - offsetX) / scale,
      y: (pointer.y * height / canvas.clientHeight - offsetY) / scale,
    } : null
    const canPick = attackRange > 0 || aimingKnife
    const nextHovered = canPick ? pickModel(actors, local, worldPointer, atlasScale, alphaAt,
      hoveredId ? { id: hoveredId, contains: withinPose } : null, attackRange, aimingKnife) : null
    const attackId = pickAttack && canPick
      ? pickModel(actors, local, worldPointer, atlasScale, alphaAt, null, attackRange, aimingKnife) : null
    if (hoveredId !== nextHovered) {
      hoveredId = nextHovered
      hoverStartedAt = time
    }
    ctx.setTransform(scale, 0, 0, scale, offsetX, offsetY)
    const scene = art[area.art]
    const sceneTime = area.id === 'fireworks' ? getFireworksSceneTime() ?? time : time
    const sceneFrame = frameAt(scene, sceneTime)
    if (penaltyStrength) {
      distortScene(distortionCtx, scene, sceneFrame, penaltyStrength, time)
      ctx.filter = penaltyFilter
      ctx.drawImage(distortionCtx.canvas, 0, 0)
      ctx.filter = 'none'
    } else {
      paintFrame(ctx, scene, sceneFrame)
    }
    paintRangedTraces(ctx, art, state.blowgunTraces ?? [], serverNow, area)

    const instinctModels = state.instinctCues && new Map(state.instinctCues.map((cue) => [cue.id, cue]))
    function paintActor(actor) {
      const modelScale = actor.scale / atlasScale
      const shadowRadius = 19 * modelScale
      const shadow = ctx.createRadialGradient(actor.x, 0, modelScale, actor.x, 0, shadowRadius)
      shadow.addColorStop(0, '#030611b8')
      shadow.addColorStop(1, '#03061100')
      ctx.save()
      ctx.globalAlpha = actor.opacity
      ctx.translate(0, actor.y - actor.seatOffset + modelScale)
      ctx.scale(1, 0.33)
      ctx.fillStyle = shadow
      ctx.fillRect(actor.x - shadowRadius, -shadowRadius, shadowRadius * 2, shadowRadius * 2)
      ctx.restore()

      if (actor.id === playerId) {
        ctx.save()
        ctx.globalAlpha = actor.opacity
        ctx.filter = penaltyFilter
        paintPlayerShadow(actor.x, actor.y + 3 * modelScale, 17 * modelScale)
        ctx.restore()
      }
      ctx.save()
      ctx.globalAlpha = actor.opacity
      ctx.translate(actor.x, actor.y)
      ctx.scale(actor.facing * actor.scale, actor.scale)
      const glowUntil = actor.id === playerId ? (wanted ? 0 : state.penaltyUntil) : actor.penaltyGlowUntil
      if (glowUntil > serverNow) {
        ctx.filter = 'none'
        paintPenaltyGlow(actor, penaltyGlowStrength(glowUntil, serverNow), penaltyOutlineWidth * mapPixelsPerCssPixel / actor.scale)
      }
      if (actor.exposed) paintOutline(actor, '#ffd070', 3 * mapPixelsPerCssPixel / actor.scale)
      if (actor.id === playerId) {
        paintOutline(actor, playerOutlineColor, playerOutlineWidth * mapPixelsPerCssPixel / actor.scale)
      } else if (actor.id === meleeTargetId) {
        paintOutline(actor, meleeOutlineColor, meleeOutlineWidth * mapPixelsPerCssPixel / actor.scale)
      }
      if (penaltyStrength && !(penaltyActive && actor.id === playerId)) {
        // Apply the color filter on a sprite-sized canvas to keep the fade responsive.
        grayscaleCtx.clearRect(0, 0, 160, 136)
        grayscaleCtx.filter = penaltyFilter
        paintFrame(grayscaleCtx, actor.atlas, actor.frame)
        ctx.drawImage(grayscaleCtx.canvas, -80, -footRow)
      } else {
        paintFrame(ctx, actor.atlas, actor.frame, -80, -footRow)
      }
      const instinct = instinctModels?.get(actor.id)
      if (instinct) {
        instinctCtx.clearRect(0, 0, 160, 136)
        paintFrame(instinctCtx, actor.atlas, actor.frame)
        instinctCtx.globalCompositeOperation = 'source-in'
        instinctCtx.fillStyle = instinctColor(instinct, serverNow)
        instinctCtx.fillRect(0, 0, 160, 136)
        instinctCtx.globalCompositeOperation = 'source-over'
        const pulse = hoverOpacity(serverNow, reducedMotion.matches)
        ctx.globalAlpha = actor.opacity * pulse * (0.45 + 0.5 * instinct.intensity)
        ctx.drawImage(instinctCtx.canvas, -80, -footRow)
      }
      const hitAge = serverNow - actor.knifeHitAt
      const hitBlink = hitAge >= 0 && hitAge < knifeImpactMs && (reducedMotion.matches || Math.floor(hitAge / 100) % 2 === 0)
      const blinking = hitBlink || poisonBlink(actor, serverNow, reducedMotion.matches)
      if (blinking || actor.id === hoveredId) {
        const tintColor = blinking ? '#ff203b' : '#910123'
        const key = `${actor.color}-${actor.pose}:${actor.frame}:${tintColor}`
        if (!tints.has(key)) {
          const tint = document.createElement('canvas')
          tint.width = 160
          tint.height = 136
          const tintCtx = tint.getContext('2d')
          paintFrame(tintCtx, actor.atlas, actor.frame)
          tintCtx.globalCompositeOperation = 'source-in'
          tintCtx.fillStyle = tintColor
          tintCtx.fillRect(0, 0, 160, 136)
          tints.set(key, tint)
        }
        ctx.globalAlpha = actor.opacity * (blinking ? 0.75 : hoverOpacity(time - hoverStartedAt, reducedMotion.matches))
        if (penaltyStrength) ctx.filter = penaltyFilter
        ctx.drawImage(tints.get(key), -80, -footRow)
      }
      const stabAge = serverNow - actor.knifeAttackAt
      if (stabAge >= 0 && stabAge < knifeImpactMs) {
        const shape = silhouette(actor.atlas, actor.frame)
        const { x, y } = shape.hand ??= frontHand(shape)
        ctx.globalAlpha = actor.opacity
        paintStabImpact(ctx, art['knife-hand-impact'], stabAge, knifeImpactMs, x, y, 24)
      }
      const pistolAge = serverNow - actor.pistolImpactAt
      const pistolDuration = actor.combat?.endsAt - actor.pistolImpactAt
      if (actor.id !== playerId && pistolAge >= 0 && pistolAge < pistolDuration) {
        const { head } = silhouette(actor.atlas, actor.frame)
        ctx.globalAlpha = actor.opacity
        paintStabImpact(ctx, art['knife-hand-impact'], pistolAge, pistolDuration, head.x, head.y + 25, 64)
      }
      ctx.restore()
      const impactAge = serverNow - actor.poisonedAt
      if (impactAge >= 0 && impactAge < blowgunImpactMs) {
        paintBlowgunImpact(ctx, actor.x, actor.y, modelScale, impactAge)
      }
    }

    let faded = 0
    function paintForeground({ region, path, depth, left, right }) {
      const overlaps = actors.some((actor) => {
        if (actor.y >= depth) return false
        const reach = 55 * actor.scale / atlasScale
        return actor.x >= left - reach && actor.x <= right + reach
          && silhouette(actor.atlas, actor.frame).points.some(([x, y]) => (
            contains(region, actor.x + actor.facing * x * actor.scale, actor.y + y * actor.scale)
          ))
      })
      ctx.save()
      ctx.clip(path)
      if (overlaps) {
        ctx.globalAlpha = 0.8
        faded++
      }
      if (penaltyStrength) {
        ctx.filter = penaltyFilter
        ctx.drawImage(distortionCtx.canvas, 0, 0)
      } else {
        paintFrame(ctx, scene, sceneFrame)
      }
      ctx.restore()
    }

    function paintVehicle({ atlas, x, y, width, height, left, right, age, facing }) {
      const frame = frameAt(atlas, age)
      ctx.save()
      ctx.beginPath()
      ctx.rect(left, 0, right - left, area.height)
      ctx.clip()
      ctx.filter = penaltyFilter
      ctx.translate(x, y)
      ctx.scale(facing, 1)
      paintFrame(ctx, atlas, frame, -width / 2, -height / 2, width, height)
      ctx.restore()
    }

    const vehicles = (state.vehicles ?? []).flatMap((vehicle) => {
      const position = vehiclePosition(area, vehicle, serverNow)
      return position ? [{ ...position, depth: (position.tireTop + position.tireBottom) / 2, atlas: art[`vehicle-${vehicle.art}`] }] : []
    })
    // At equal depths, paint the object first so feet on its front edge stay visible.
    const layers = [...foregroundLayers[state.area], ...vehicles, ...actors.map((actor) => ({ depth: actor.y, actor }))]
    layers.sort((first, second) => first.depth - second.depth)
    for (const layer of layers) {
      if (layer.actor) paintActor(layer.actor)
      else if (layer.region) paintForeground(layer)
      else paintVehicle(layer)
    }

    if (state.rockThrows?.length) paintRockThrows(ctx, art['rock-projectile'], state.rockThrows, serverNow, area)
    if (state.spearThrows?.length) paintSpearThrows(ctx, art['spear-projectile'], state.spearThrows, serverNow, area)
    if (preview) {
      ctx.save()
      ctx.globalAlpha = 0.6
      ctx.filter = penaltyFilter
      paintPlayerShadow(preview.x, preview.y + modelScaleAt(area, preview.y), 17 * preview.scale / atlasScale)
      ctx.globalAlpha = 0.45
      ctx.translate(preview.x, preview.y)
      ctx.scale(preview.facing * preview.scale, preview.scale)
      if (penaltyActive && !wanted) {
        ctx.filter = 'none'
        paintPenaltyGlow(preview, penaltyGlowStrength(state.penaltyUntil, serverNow), penaltyOutlineWidth * mapPixelsPerCssPixel / preview.scale)
      }
      paintOutline(preview, playerOutlineColor, playerOutlineWidth * mapPixelsPerCssPixel / preview.scale)
      paintFrame(ctx, preview.atlas, preview.frame, -80, -footRow)
      ctx.restore()
    }
    const revealed = state.xrayReveal && hidingPreview(area, state.xrayReveal, state.xrayReveal.spotId, time)
    if (revealed) {
      ctx.save()
      ctx.globalAlpha = 0.65
      ctx.translate(revealed.x, revealed.y)
      ctx.scale(revealed.facing * revealed.scale, revealed.scale)
      paintOutline(revealed, '#aeeaff', 2 * mapPixelsPerCssPixel / revealed.scale)
      paintFrame(ctx, revealed.atlas, revealed.frame, -80, -footRow)
      ctx.restore()
    }
    if (state.smokeClouds?.length) paintSmokeClouds(ctx, art, state.smokeClouds, serverNow)
    for (const { x, y, startedAt, endsAt } of state.flashbangs ?? []) {
      if (serverNow >= endsAt) continue
      const atlas = art['flashbang-used']
      const { width, height } = utilitySizes[flashbangItem]
      paintFrame(ctx, atlas, frameAt(atlas, serverNow - startedAt, true), x - width / 2, y - height, width, height)
    }

    function screenHead(subject) {
      const subjectScale = subject.scale ?? atlasScale * modelScaleAt(area, subject.y)
      const atlas = subject.atlas ?? art[`${subject.color}-idle`]
      const headOffset = silhouette(atlas, subject.frame ?? 0).head
      return {
        x: (offsetX + (subject.x + subject.facing * headOffset.x * subjectScale) * scale) * canvas.clientWidth / width,
        y: (offsetY + (subject.y + headOffset.y * subjectScale) * scale) * canvas.clientHeight / height,
      }
    }

    const { consumption } = state
    const feedback = []
    const actorFeedback = []
    for (const event of state.combatFeedback ?? []) {
      if (event.actorId) actorFeedback.push(event)
      else feedback.push(event)
    }
    if (consumption || gameplayNotice) {
      if (consumption) feedback.push({
        kind: 'information', text: `${consumption.item} consumed`, startedAt: consumption.startedAt,
      })
      if (gameplayNotice) feedback.push({
        kind: 'information', text: gameplayNotice.text, startedAt: serverNow - (time - gameplayNotice.startedAt),
      })
    }
    let head = null
    if (player && !state.smokeObscured && (showPrompt || feedback.length)) {
      head = screenHead(player)
    }
    let feedbackTop = null
    let notTargetFeedbackAt
    const hunters = actors.filter(({ hunterMarkedUntil }) => hunterMarkedUntil > serverNow)
    if (!state.smokeObscured && ((head && feedback.length) || actorFeedback.length || hunters.length)) {
      ctx.save()
      ctx.setTransform(width / canvas.clientWidth, 0, 0, height / canvas.clientHeight, 0, 0)
      if (hunters.length) {
        ctx.save()
        ctx.font = '900 26px system-ui, sans-serif'
        ctx.textAlign = 'center'
        ctx.textBaseline = 'bottom'
        ctx.lineJoin = 'round'
        ctx.lineWidth = 6
        ctx.strokeStyle = '#ff283d'
        ctx.fillStyle = '#ffdf38'
        const blink = reducedMotion.matches || Math.floor(serverNow / 250) % 2 === 0
        for (const hunter of hunters) {
          const { x, y } = screenHead(hunter)
          if (x < 0 || x > canvas.clientWidth) continue
          const baseline = Math.max(32, y - 6)
          ctx.globalAlpha = blink ? 1 : 0.25
          ctx.strokeText('!', x, baseline)
          ctx.globalAlpha = 1
          ctx.fillText('!', x, baseline)
        }
        ctx.restore()
      }
      ctx.filter = penaltyFilter
      if (head && feedback.length) {
        feedbackTop = paintFeedback(ctx, feedback, head, serverNow, canvas.clientWidth)
        notTargetFeedbackAt = feedback.findLast(({ kind }) => kind === 'not-the-target')?.startedAt
      }
      for (const event of actorFeedback) {
        const subject = visible.get(event.actorId)
        if (!subject) continue
        const anchor = screenHead(subject)
        if (anchor.x >= 0 && anchor.x <= canvas.clientWidth) {
          paintFeedback(ctx, [event], anchor, serverNow, canvas.clientWidth)
          if (event.kind === 'not-the-target') {
            notTargetFeedbackAt = Math.max(notTargetFeedbackAt ?? -Infinity, event.startedAt)
          }
        }
      }
      ctx.restore()
    }
    ctx.filter = 'none'
    if (smokeOpacity > 0) paintSmokeHaze(ctx, art, smokeItemId, smokeAge, width, height, smokeOpacity)
    return { faded, head, hoveredId, attackId, serverNow, feedbackTop, notTargetFeedbackAt, penaltyActive, penaltyStrength, smokeOpacity }
  }
}
