import { randomInt } from 'node:crypto'
import { areasFor, colors, constrain, gameplayFeedbackMs, nearbySpot, randomGroundPoint, sprintSpeed, transitionDepth, walkSpeed } from '../shared/park.js'
import { moveWithinWalkable } from '../shared/walkable.js'
import { spawnParkNpcs, stepParkNpcs } from './parkNpcs.js'
import { claimSeat } from './parkSeats.js'
import { animationDuration, combatFeedbackDuration, isLiving, isSurvivalContender, killFlashMs, knifeImpactMs, knifeTeleportBlinkMs,
  movementItemFactor, penaltyFadeMs, poisonSpeedFactor,
  respawnFadeMs, rockItem, stunMs, victimCueEndsAt } from '../shared/combat.js'
import { smokeFadeMs } from '../shared/smoke.js'
import { adjustProfile, hideProfileRate, hideTransitionMs, profileBarSize } from '../shared/profile.js'
import { advanceParkCombat, attackInPark, bustCityPlayer, equipParkItem, hitByCityVehicle, refreshParkTargets, stumbleInPark } from './parkCombat.js'
import { stepCityPolice, wantedSeconds } from './cityPolice.js'
import { cityVehicleImpact, createCityTraffic, stepCityTraffic, visibleCityTraffic } from './cityTraffic.js'
import { nearPothole, potholeStumble } from './cityPotholes.js'
import { botDecisionMs, chooseBotIntent, createBotMemory, observeParkBot, randomBotLoadout, steerParkBot } from './parkBots.js'
import { compareHitmanPlayers, hitmanStats, parkMatchMs } from './parkMatch.js'
import { penaltySoundsFor } from './parkSounds.js'
import { isFlashBlinded, isTearGasAffected, obscuringCloud, smokeObscuredUntil, useUtilityInPark } from './parkSmoke.js'
import { blowgunItem, inventory as itemCatalog, normalizeInventorySlots, pistolItem, spearItem, tearGasItem } from '../shared/inventory.js'
import { recordHidingExit } from './parkHiding.js'
import { isBasketballSpot, simulateBasketballShot } from '../shared/basketball.js'
import { isFiringRangeSpot, rangeAttempts, rangeCoordinate, rangePoints, rangeResultMs, rangeShotDelayMs } from '../shared/firingRange.js'
import { isArtSpot, isModalActivity } from '../shared/parkActivity.js'
import { hasPerk, normalizePerkSlots, xrayVisionPerk } from '../shared/perks.js'
import { checkXray, finishGluttonyServing, resetXray, xrayView } from './parkPerks.js'

const staminaLimit = 100
const profileRange = 36
const hideLimit = 10_000
const openingSkillCooldownMs = 5000
const stopped = { x: 0, y: 0, sprint: false, until: 0 }
const parkActions = ['phone', 'talk', 'dance', 'scream']
const actionVariants = ['one', 'two', 'three']

export function createParkSession(players, random = Math.random, modeId = 'last_man_standing', startedAt = 0, mapId = 'park') {
  const areas = areasFor(mapId)
  const palette = [...colors]
  const spawnAreas = areas.map((_, index) => index)
  const roster = new Map(players.map((player) => {
    const [color] = palette.splice(randomInt(palette.length), 1)
    const [area] = spawnAreas.splice(Math.floor(random() * spawnAreas.length), 1)
    const position = randomGroundPoint(areas[area], random)
    const { inventory, perks } = player.isBot ? randomBotLoadout(random) : {
      inventory: normalizeInventorySlots(player.inventory),
      perks: normalizePerkSlots(player.perks),
    }
    const skillItems = inventory.filter((item) => itemCatalog[item]?.active_skill)
    return [player.id, {
      id: player.id,
      name: player.name,
      color,
      isBot: player.isBot,
      mapId,
      perks,
      area,
      ...position,
      facing: 1,
      pose: 'idle',
      mode: 'free',
      life: 'alive',
      inventory,
      equippedItem: inventory.find(Boolean) ?? null,
      itemReadyAt: {},
      cooldownDurationMs: {},
      skillCooldownDurationMs: Object.fromEntries(skillItems.map((item) => [item, openingSkillCooldownMs])),
      skillReadyAt: Object.fromEntries(skillItems.map((item) => [item, startedAt + openingSkillCooldownMs])),
      combat: null,
      generation: 0,
      spotId: null,
      seatSlot: null,
      hideUntil: 0,
      hideReadyAt: 0,
      stamina: staminaLimit,
      profile: profileBarSize,
      profileHideMs: 0,
      score: 0,
      kills: 0,
      deaths: 0,
      penalties: 0,
      recoveryMs: 0,
      exhausted: false,
      input: stopped,
    }]
  }))
  const targetOrder = [...roster.keys()]
  for (let index = targetOrder.length - 1; index > 0; index--) {
    const other = randomInt(index + 1)
    const current = targetOrder[index]
    targetOrder[index] = targetOrder[other]
    targetOrder[other] = current
  }
  const game = {
    mapId, players: roster, targetOrder, targets: new Map(), modeId,
    penaltyNotices: [], penaltySequence: 0,
    combatFeed: new Map(), combatFeedSequence: 0,
    soundEvents: new Map(),
    projectiles: [],
    smokeClouds: [],
    flashbangs: [],
    basketballRecords: new Map(),
    firingRangeRecords: new Map(),
    artGallery: [],
    artRevision: 0,
    initialPlayerCount: players.length, result: null, resultAt: null,
    matchEndsAt: startedAt + parkMatchMs, overtimeRound: 0,
    npcs: new Map(), walkers: [], crowdRespawns: [], npcPanics: new Map(), random,
  }
  for (const actor of roster.values()) resetXray(actor, startedAt)
  refreshParkTargets(game, 0, true)
  spawnParkNpcs(game)
  if (mapId === 'city') game.traffic = createCityTraffic(areas, startedAt, random)
  return game
}

export function setParkInput(actor, input, now) {
  if (!actor?.isBot) applyParkInput(actor, input, now)
}

function applyParkInput(actor, input, now) {
  if (!isLiving(actor) || actor.combat || actor.mode === 'consume') return
  if (!Number.isFinite(input.x) || Math.abs(input.x) > 1
    || !Number.isFinite(input.y) || Math.abs(input.y) > 1 || typeof input.sprint !== 'boolean') return
  actor.input = { x: input.x, y: input.y, sprint: input.sprint, until: now + 300 }
  if (!input.sprint) actor.exhausted = false
}

export function stopParkInput(actor) {
  if (actor) actor.input = stopped
}

function profileRate(game, actor, previous) {
  if (actor.mode === 'sit') return 8
  if (actor.mode === 'dance') return 3
  if (actor.mode !== 'free' && actor.mode !== 'action') return 0
  if (actor.mode === 'action' && actor.pose.startsWith('dance-') && nearbySpot(actor)?.type.sub === 'music') return 3

  const walking = actor.pose === 'walk' || actor.pose === 'sprint'
  const range = profileRange * areasFor(actor.mapId)[actor.area].modelScale
  let nearestBefore = Infinity
  let nearestAfter = Infinity
  for (const npc of game.npcs.values()) {
    if (npc.pose !== 'walk' && npc.pose !== 'talk') continue
    if (npc.area === actor.area) {
      const distance = Math.hypot(npc.x - actor.x, npc.y - actor.y)
      if (distance <= range && npc.pose === (walking ? 'walk' : 'talk')) return walking ? 2 : 5
      nearestAfter = Math.min(nearestAfter, distance)
    }
    if (walking && npc.area === previous.area) {
      nearestBefore = Math.min(nearestBefore, Math.hypot(npc.x - previous.x, npc.y - previous.y))
    }
  }
  if (!walking) return 1
  return nearestAfter > nearestBefore ? -1 : 0
}

function endInteraction(actor, now) {
  if (actor.mode === 'sit') Object.assign(actor, constrain(areasFor(actor.mapId)[actor.area], actor.x, actor.y))
  recordHidingExit(actor, now)
  actor.mode = 'free'
  actor.pose = 'idle'
  actor.spotId = null
  actor.seatSlot = null
  actor.hideUntil = 0
  actor.actionStartedAt = null
  actor.basketball = null
  actor.firingRange = null
  actor.artUpload = null
}

function activityKey(actor) {
  return `${actor.area}:${actor.spotId}`
}

function updateActivityRecord(records, actor, score) {
  const key = activityKey(actor)
  if (score > (records.get(key)?.score ?? 0)) records.set(key, { name: actor.name, score })
}

function activityObscured(game, actor, now) {
  return actor.poison?.endsAt > now || isFlashBlinded(actor, now) || smokeObscuredUntil(actor, game.smokeClouds, now) > now
}

function awardBasketballShot(game, actor, now) {
  const round = actor.basketball
  if (!round.pending || round.pending.at > now) return
  round.score += round.pending.points
  round.pending = null
  updateActivityRecord(game.basketballRecords, actor, round.score)
}

export function shootBasketballInPark(game, playerId, launch, now) {
  const actor = game.players.get(playerId)
  if (!isLiving(actor) || actor.isBot || actor.mode !== 'basketball' || game.result
    || activityObscured(game, actor, now)) {
    return 'Open Basketball Shooting to take a shot.'
  }
  const round = actor.basketball
  if (round.readyAt > now) return 'Wait for the ball to return.'
  const shot = simulateBasketballShot(launch)
  if (!shot) return 'That shot is unavailable.'
  awardBasketballShot(game, actor, now)
  round.readyAt = now + shot.duration
  if (shot.points) round.pending = { points: shot.points, at: now + shot.scoreAt }
}

function awardFiringRangeShot(game, actor, now) {
  const round = actor.firingRange
  const shot = round.lastShot
  if (!shot || shot.points != null || shot.impactAt > now) return
  shot.points = rangePoints(shot.x, shot.y)
  round.attempts++
  round.score += shot.points
  updateActivityRecord(game.firingRangeRecords, actor, round.score)
}

export function lockFiringRangeInPark(game, playerId, now, aimedAt = now) {
  const actor = game.players.get(playerId)
  if (!isLiving(actor) || actor.isBot || actor.mode !== 'firing-range' || game.result || activityObscured(game, actor, now)) {
    return 'Open the Firing Range to take a shot.'
  }
  const round = actor.firingRange
  awardFiringRangeShot(game, actor, now)
  if (round.attempts >= rangeAttempts) return 'You have used all five attempts.'
  if (round.scanAt > now) return 'Wait for the next attempt.'
  const startedAt = round.yScanAt ?? round.scanAt
  // Account for transit time while keeping the lock within the current sweep and a recent server time.
  const lockTime = Number.isFinite(aimedAt) ? Math.max(startedAt, now - 180, Math.min(now, aimedAt)) : now
  if (round.lockedX === null) {
    round.lockedX = rangeCoordinate('x', startedAt, lockTime)
    round.yScanAt = now
    return
  }
  const impactAt = now + rangeShotDelayMs
  round.lastShot = { x: round.lockedX, y: rangeCoordinate('y', startedAt, lockTime), impactAt }
  round.scanAt = impactAt + rangeResultMs
  round.lockedX = null
  round.yScanAt = null
}

export function playParkAction(game, playerId, action, now) {
  const actor = game.players.get(playerId)
  if (!isLiving(actor) || actor.combat || actor.mode === 'consume' || isModalActivity(actor.mode) || game.result) {
    return 'You cannot perform an action right now.'
  }
  if (!parkActions.includes(action)) return 'That action is unavailable.'
  actor.gluttonyServings = 0
  endInteraction(actor, now)
  stopParkInput(actor)
  const variant = actionVariants[Math.floor(game.random() * actionVariants.length)]
  actor.mode = 'action'
  actor.pose = `${action}-${variant}`
  actor.actionStartedAt = now
}

export function interactInPark(game, playerId, now) {
  const actor = game.players.get(playerId)
  if (!actor) return
  if (!isLiving(actor) || actor.combat || actor.mode === 'consume' || game.result) return 'You cannot interact right now.'
  if (actor.mode !== 'free' && actor.mode !== 'action') {
    if (actor.mode === 'basketball') awardBasketballShot(game, actor, now)
    if (actor.mode === 'firing-range') awardFiringRangeShot(game, actor, now)
    endInteraction(actor, now)
    return
  }

  const spot = nearbySpot(actor)
  if (spot?.hiding && actor.hideReadyAt > now) {
    return `You can hide again in ${Math.ceil((actor.hideReadyAt - now) / 1000)}s.`
  }
  if (actor.mode === 'action') endInteraction(actor, now)
  if (!spot) return
  const basketball = isBasketballSpot(spot)
  const firingRange = isFiringRangeSpot(spot)
  const art = isArtSpot(spot)
  if ((basketball || firingRange || art) && activityObscured(game, actor, now)) {
    return 'Wait for the effect to clear before starting this activity.'
  }
  if (spot.consumptionPose) {
    stopParkInput(actor)
    actor.spotId = spot.id
    actor.mode = 'consume'
    actor.pose = spot.consumptionPose
    actor.actionStartedAt = now
    actor.consumption = { item: spot.consumable ?? spot.name, startedAt: now }
    actor.stamina = Math.min(staminaLimit, actor.stamina + 10)
    return
  }
  const isSeat = spot.type.main === 'sitting'
  const seat = isSeat ? claimSeat(game, actor, spot) : null
  if (isSeat && !seat) return `${spot.name} is full.`
  actor.gluttonyServings = 0
  actor.spotId = spot.id
  stopParkInput(actor)
  if (spot.hiding) {
    actor.profileHideMs += hideTransitionMs
    actor.mode = 'hide'
    actor.pose = 'idle'
    actor.hideUntil = now + hideLimit
    actor.assassinReady = hasPerk(actor, 'assassin') && game.random() < 0.3
  } else if (seat) {
    actor.mode = 'sit'
    actor.pose = 'sit'
    actor.recoveryMs = 0
    Object.assign(actor, seat)
  } else if (spot.type.sub === 'music') {
    actor.mode = 'dance'
    actor.pose = 'dance'
  } else if (basketball) {
    actor.mode = 'basketball'
    actor.pose = 'idle'
    actor.basketball = { score: 0, readyAt: 0, pending: null }
  } else if (firingRange) {
    actor.mode = 'firing-range'
    actor.pose = 'idle'
    actor.firingRange = { score: 0, attempts: 0, lockedX: null, scanAt: now, yScanAt: null, lastShot: null }
  } else if (art) {
    actor.mode = 'art'
    actor.pose = 'idle'
  } else {
    actor.mode = 'inspect'
    actor.pose = 'idle'
  }
}

function move(game, actor, dx, dy, sprintFraction, now) {
  const areas = areasFor(actor.mapId)
  const current = areas[actor.area]
  const x = actor.x + dx
  const y = actor.y + dy
  const streetPosition = current.walkable ? moveWithinWalkable(current, actor.x, actor.y, dx, dy) : null
  if (actor.stumbledPothole && !nearPothole(actor.stumbledPothole, actor)) actor.stumbledPothole = null
  if (sprintFraction && current.potholes.length) {
    const sprintEnd = sprintFraction === 1 ? streetPosition
      : moveWithinWalkable(current, actor.x, actor.y, dx * sprintFraction, dy * sprintFraction)
    const stumble = potholeStumble(current.potholes, actor, sprintEnd, actor.stumbledPothole)
    if (stumble) {
      actor.stumbledPothole = stumble.pothole
      Object.assign(actor, constrain(current, stumble.point.x, stumble.point.y))
      stumbleInPark(game, actor, dx, dy, now)
      return true
    }
  }
  const exit = x < current.left && dx < 0 ? 'left' : x > current.right && dx > 0 ? 'right' : null
  if (exit && (!current.exits || current.exits[exit] != null) && (!streetPosition || streetPosition.x === current[exit])) {
    const fromLeft = exit === 'right'
    const next = actor.area + (fromLeft ? 1 : -1)
    const destination = areas[next]
    if (destination) {
      const entryX = fromLeft ? destination.left + 4 : destination.right - 4
      const exitX = current[exit]
      const entryY = transitionDepth(current, destination, exitX, entryX, streetPosition?.y ?? y)
      Object.assign(actor, constrain(destination, entryX, entryY))
      actor.area = next
      actor.stumbledPothole = null
      return true
    }
  }
  if (streetPosition) {
    const moved = streetPosition.x !== actor.x || streetPosition.y !== actor.y
    Object.assign(actor, streetPosition)
    return moved
  }
  const position = constrain(current, x, y)
  if (Math.abs(position.y - actor.y) <= Math.abs(dy) + 0.01) {
    const moved = position.x !== actor.x || position.y !== actor.y
    Object.assign(actor, position)
    return moved
  }
  // Keep the feet on the current side of a step in the playable boundary.
  const alongBoundary = constrain(current, actor.x, y)
  const moved = alongBoundary.y !== actor.y
  actor.y = alongBoundary.y
  return moved
}

function checkCityVehicleImpact(game, actor, previous, elapsedMs, now) {
  const route = game.traffic?.[actor.area]
  if (!route) return
  const sameArea = previous.area === actor.area
  const impact = cityVehicleImpact(route, sameArea ? previous : actor, actor, now, sameArea ? elapsedMs : 0)
  if (impact) hitByCityVehicle(game, actor, impact)
}

function stepParkBots(game, elapsedMs, now, respawned) {
  for (const actor of game.players.values()) {
    if (!actor.isBot) continue
    if (!isLiving(actor) || respawned.has(actor.id)) {
      actor.botMemory = undefined
      continue
    }
    if (game.result) return
    const memory = actor.botMemory ??= createBotMemory(now, game.random, actor.mapId)
    if (actor.combat || actor.mode === 'consume') {
      memory.attack = null
      memory.intent = null
      continue
    }
    const changedArea = memory.observedArea != null && actor.area !== memory.observedArea
    if (now >= memory.nextDecisionAt || changedArea || memory.attack?.at <= now) {
      const observation = observeParkBot(game, actor, now, {
        heartbeat: heartbeatInterval(game, actor),
        smokeObscured: isFlashBlinded(actor, now) || smokeObscuredUntil(actor, game.smokeClouds, now) > now,
        penaltyNotices: penaltyNoticesFor(game, actor, now),
      })
      memory.intent = chooseBotIntent(observation, memory, now, game.random)
      memory.nextDecisionAt = now + botDecisionMs
      const intent = memory.intent
      if (intent.kind === 'interact') interactInPark(game, actor.id, now)
      if (intent.kind === 'action') playParkAction(game, actor.id, intent.action, now)
      if (intent.kind === 'attack' || intent.kind === 'deploy') {
        if (actor.equippedItem === intent.item || !equipParkItem(game, actor.id, intent.item, now)) {
          if (intent.kind === 'attack') attackInPark(game, actor.id, intent.id, now, intent.item, undefined, true)
          else useUtilityInPark(game, actor.id, intent.item, now)
        }
      }
    }
    if (memory.intent?.kind === 'move') {
      if (actor.mode === 'sit' || actor.mode === 'hide') interactInPark(game, actor.id, now)
      applyParkInput(actor, steerParkBot(actor, memory.intent, elapsedMs), now)
    } else {
      stopParkInput(actor)
    }
  }
}

export function stepPark(game, elapsedMs, now) {
  const respawned = advanceParkCombat(game, now)
  if (game.traffic) stepCityTraffic(game.traffic, now, game.random, elapsedMs)
  if (game.smokeClouds.length) game.smokeClouds = game.smokeClouds.filter(({ endsAt }) => endsAt > now)
  if (game.flashbangs.length) game.flashbangs = game.flashbangs.filter(({ endsAt }) => endsAt > now)
  stepParkBots(game, elapsedMs, now, respawned)
  for (const actor of game.players.values()) {
    if (!isLiving(actor) || game.result || respawned.has(actor.id)) continue
    const previous = { area: actor.area, x: actor.x, y: actor.y }
    if (isModalActivity(actor.mode)) {
      if (activityObscured(game, actor, now)) {
        endInteraction(actor, now)
        stopParkInput(actor)
      } else if (actor.mode === 'basketball') awardBasketballShot(game, actor, now)
      else if (actor.mode === 'firing-range') awardFiringRangeShot(game, actor, now)
    }
    if (actor.mode === 'hide' && now >= actor.hideUntil) endInteraction(actor, now)
    if (actor.mode === 'consume' && now - actor.actionStartedAt >= animationDuration(actor.color, actor.pose)) {
      finishGluttonyServing(actor, now)
      endInteraction(actor, now)
    }
    const hidingMs = Math.min(elapsedMs, actor.profileHideMs)
    actor.profileHideMs -= hidingMs
    if (actor.combat) {
      adjustProfile(actor, hideProfileRate * hidingMs / 1000)
      checkCityVehicleImpact(game, actor, previous, elapsedMs, now)
      continue
    }
    const input = actor.input.until >= now ? actor.input : stopped
    if (actor.mode === 'action' && (input.x || input.y || input.sprint)) endInteraction(actor, now)
    const moving = Boolean(input.x || input.y) && actor.mode === 'free'
    const sprinting = moving && input.sprint && !actor.exhausted && actor.stamina > 0
    const athletic = hasPerk(actor, 'athletic')
    const sprintDrain = athletic ? 14 / 1000 : 20 / 1000
    let spentMs = 0
    if (moving) {
      spentMs = sprinting ? Math.min(elapsedMs, actor.stamina / sprintDrain) : 0
      const speedFactor = (actor.poison ? poisonSpeedFactor : 1) * (hasPerk(actor, 'roller_skates') ? 1.5 : 1)
        * movementItemFactor(actor, now)
      const sprintDistance = sprintSpeed * spentMs
      const travel = sprintDistance + walkSpeed * (elapsedMs - spentMs)
      const distance = speedFactor * travel / 1000
      const magnitude = Math.hypot(input.x, input.y)
      if (input.x) actor.facing = Math.sign(input.x)
      if (move(game, actor, distance * input.x / magnitude, distance * input.y / magnitude, sprintDistance / travel, now)) {
        if (!actor.combat) actor.pose = sprinting ? 'sprint' : 'walk'
      } else {
        actor.pose = 'idle'
        spentMs = 0
      }
    } else if (actor.mode === 'free') {
      actor.pose = 'idle'
    }

    if (spentMs) {
      actor.stamina = Math.max(0, actor.stamina - spentMs * sprintDrain)
      if (actor.stamina < 0.001) {
        actor.stamina = 0
        actor.exhausted = true
      }
      actor.recoveryMs = 0
    } else if (actor.mode === 'sit') {
      actor.stamina = Math.min(staminaLimit, actor.stamina + elapsedMs * (athletic ? 45 : 30) / 1000)
    } else if (actor.stamina < staminaLimit) {
      actor.recoveryMs += elapsedMs
      const recoveryInterval = athletic ? 2000 : 3000
      if (actor.recoveryMs >= recoveryInterval) {
        actor.stamina = Math.min(staminaLimit, actor.stamina + 10)
        actor.recoveryMs -= recoveryInterval
      }
    }
    const sprintMs = Math.min(spentMs, elapsedMs - hidingMs)
    const ordinaryMs = elapsedMs - hidingMs - sprintMs
    const profileChange = (profileRate(game, actor, previous) * ordinaryMs - 8 * sprintMs + hideProfileRate * hidingMs) / 1000
    adjustProfile(actor, profileChange)
    checkCityVehicleImpact(game, actor, previous, elapsedMs, now)
  }
  if (!game.result) {
    for (const actor of game.players.values()) if (isLiving(actor)) checkXray(game, actor, now)
  }
  stepParkNpcs(game, elapsedMs, now)
  const busted = stepCityPolice(game, elapsedMs, now)
  if (busted) bustCityPlayer(game, busted, now)
}

function heartbeatInterval(game, actor) {
  if (!isLiving(actor) || game.result) return
  let distance = Infinity
  for (const hunter of game.players.values()) {
    if (hunter.area === actor.area && isLiving(hunter) && game.targets.get(hunter.id) === actor.id) {
      distance = Math.min(distance, Math.hypot(hunter.x - actor.x, hunter.y - actor.y))
    }
  }
  if (Number.isFinite(distance)) return Math.round(500 + 1050 * Math.min(1, distance / areasFor(actor.mapId)[actor.area].width))
}

function penaltyNoticesFor(game, actor, now) {
  if (actor.penaltyUntil > now) return []
  return game.penaltyNotices.flatMap(({ id, playerId, expiresAt }) => {
    const penalized = game.players.get(playerId)
    if (!penalized || expiresAt <= now) return []
    return [{ id, name: penalized.name, area: penalized.area, expiresAt }]
  })
}

function instinctCues(game, viewer, target, visibleActors, smokeObscured) {
  const standingStill = viewer.mode === 'free' && viewer.pose === 'idle'
  if (game.result || smokeObscured || !isLiving(viewer) || (!standingStill && viewer.mode !== 'sit')) return
  const preyInstincts = hasPerk(viewer, 'prey_instincts')
  const predatorInstincts = hasPerk(viewer, 'predator_instincts')
  if (!preyInstincts && !predatorInstincts) return
  return visibleActors.flatMap((other) => {
    if (other === viewer || !isLiving(other)) return []
    const prey = preyInstincts && game.targets.get(other.id) === viewer.id
    const predator = predatorInstincts && other === target
    if (!prey && !predator) return []
    const distance = Math.hypot(viewer.x - other.x, viewer.y - other.y)
    const intensity = 1 - Math.min(1, distance / areasFor(viewer.mapId)[viewer.area].width)
    return [{ id: other.id, prey, predator, intensity }]
  })
}

export function parkView(game, playerId, now) {
  const actor = game.players.get(playerId)
  refreshParkTargets(game, now)
  const target = game.players.get(game.targets.get(playerId))
  const hitman = game.modeId === 'Hitman'
  const spectating = actor.life === 'eliminated' && game.modeId === 'last_man_standing'
  const area = spectating ? actor.spectatorArea ?? actor.area : actor.area
  const cloud = obscuringCloud(actor, game.smokeClouds, now)
  const smokeUntil = cloud?.endsAt ?? 0
  const flashExposure = isLiving(actor) ? actor.flashExposure?.filter(({ endsAt }) => endsAt > now) : undefined
  const gasMask = isLiving(actor) && hasPerk(actor, 'gas_mask')
  const smokeObscured = smokeUntil > now
  const smokeOpaque = smokeUntil - now > smokeFadeMs
  const restricted = !spectating && !isLiving(actor) && game.modeId === 'last_man_standing'
  const { consumption } = actor
  const penaltyUntil = actor.penaltyUntil > now ? actor.penaltyUntil : undefined
  const penaltyNotices = penaltyNoticesFor(game, actor, now)
  const actors = [...game.players.values(), ...game.npcs.values(), ...(game.police ? [game.police] : [])]
    .filter((other) => other.area === area
      && (!smokeOpaque || other === actor)
      && (isLiving(other) || (other.life === 'dying' && now < other.vanishesAt))
      && (other === actor || other.mode !== 'hide')
      && (!restricted || game.npcs.has(other.id) || other === game.police || other === actor
        || other.life === 'dying' || other.combat || other.pose === 'sprint'))
  const projectiles = game.projectiles.filter((shot) => shot.area === area && (!shot.covert || shot.attackerId === playerId))
  const clouds = game.smokeClouds.filter((cloud) => cloud.area === area && cloud.endsAt > now)
  const visionObscured = smokeObscured || Boolean(flashExposure?.length)
  const markHunters = !game.result && isLiving(actor) && actor.batRevealUntil > now
  const instincts = instinctCues(game, actor, target, actors, visionObscured)
  const xrayReveal = !game.result && !visionObscured ? xrayView(game, actor, now) : undefined
  const active = {
    gas_mask: clouds.some(({ ownerId }) => ownerId !== actor.id),
    roller_skates: actor.pose === 'walk' || actor.pose === 'sprint',
    athletic: !actor.combat && (actor.pose === 'sprint' || actor.stamina < staminaLimit),
    prey_instincts: instincts?.some(({ prey }) => prey),
    predator_instincts: instincts?.some(({ predator }) => predator),
    gluttony: actor.gluttonyUntil > now,
    assassin: actor.mode === 'hide' && actor.assassinReady,
    [xrayVisionPerk]: Boolean(xrayReveal),
  }
  const activePerks = !game.result && isLiving(actor)
    ? actor.perks.filter((perk) => perk && (active[perk] || actor.perkUseUntil?.[perk] > now))
    : []
  return {
    mapId: game.mapId,
    area,
    serverTime: now,
    vehicles: visibleCityTraffic(game.traffic?.[area], now),
    wantedSeconds: wantedSeconds(game, actor, now),
    crowdReacting: Boolean(game.npcPanics.get(area)?.hasWitnesses),
    heartbeatIntervalMs: heartbeatInterval(game, actor),
    perks: actor.perks,
    activePerks,
    instinctCues: instincts,
    xrayReveal,
    intimidatedUntil: isLiving(actor) && actor.intimidatedUntil > now ? actor.intimidatedUntil : undefined,
    revealedPlayers: [...game.players.values()]
      .filter((other) => other !== actor && isLiving(other) && other.assassinRevealUntil > now)
      .map(({ id, name, area }) => ({ id, name, area })),
    equippedItem: actor.equippedItem,
    inventory: actor.inventory,
    smokeObscured,
    smokeOpaque,
    smokeUntil,
    smokeItem: cloud?.itemId,
    ...(isTearGasAffected(actor, clouds) && { tearGasAffected: true }),
    smokeClouds: clouds.map(({ x, y, startedAt, endsAt, ownerId, itemId }) => ({
      x, y, startedAt, endsAt, ...(itemId === tearGasItem && { itemId }),
      ...((ownerId === actor.id ? itemId === tearGasItem : gasMask) && { transparent: true }),
    })),
    flashExposure,
    flashbangs: game.flashbangs.filter((flash) => flash.area === area && flash.endsAt > now)
      .map(({ x, y, startedAt, endsAt }) => ({ x, y, startedAt, endsAt })),
    itemReadyAt: { ...actor.itemReadyAt },
    cooldownDurationMs: { ...actor.cooldownDurationMs },
    skillCooldownDurationMs: { ...actor.skillCooldownDurationMs },
    skillReadyAt: { ...actor.skillReadyAt },
    skillActivation: actor.skillActivation ?? undefined,
    blowgunCooldownMs: actor.blowgunCooldownMs,
    blowgunTraces: projectiles.filter(({ itemId }) => itemId === blowgunItem || itemId === pistolItem)
      .map(({ itemId, from, to, startedAt, hitAt, killerColor }) =>
        ({ from, to, startedAt, hitAt, ...(itemId === pistolItem && { itemId, shooterColor: killerColor }) })),
    spearThrows: projectiles.filter(({ itemId }) => itemId === spearItem)
      .map(({ from, to, startedAt, hitAt }) => ({ from, to, startedAt, hitAt })),
    rockThrows: projectiles.filter(({ itemId }) => itemId === rockItem)
      .map(({ from, to, startedAt, hitAt }) => ({ from, to, startedAt, hitAt })),
    penaltyUntil,
    penaltyReason: penaltyUntil ? actor.penaltyReason : undefined,
    penaltySounds: penaltySoundsFor(actor, now),
    penaltyFadeAt: !penaltyUntil && actor.penaltyUntil + penaltyFadeMs > now ? actor.penaltyUntil : undefined,
    penaltyNotices,
    combatFeed: [...game.combatFeed.values()].flat().filter(({ expiresAt }) => expiresAt > now)
      .sort((first, second) => first.id - second.id),
    killFlashAt: actor.killFlashAt != null && now - actor.killFlashAt < killFlashMs ? actor.killFlashAt : undefined,
    life: actor.life,
    spectating,
    respawnMs: actor.respawnAt ? Math.ceil(Math.max(0, actor.respawnAt - now)) : 0,
    respawnedAt: actor.life === 'alive' && actor.respawnedAt + respawnFadeMs > now ? actor.respawnedAt : undefined,
    matchEnded: Boolean(game.result),
    result: game.result && now >= game.resultAt ? game.result : null,
    matchEndsAt: game.matchEndsAt,
    overtimeRound: game.overtimeRound,
    stamina: Math.round(actor.stamina * 10) / 10,
    profile: actor.profile,
    score: hitman ? actor.score : undefined,
    playerList: hitman
      ? [...game.players.values()].sort(compareHitmanPlayers).map((player) => ({ name: player.name, ...hitmanStats(player) }))
      : [...game.players.values()].map((player) => ({ name: player.name, eliminated: !isSurvivalContender(player),
        ...(!isLiving(player) && player.respawnAt != null && { respawning: true }) })),
    victimCue: actor.victimCue && now < victimCueEndsAt(actor.victimCue) ? actor.victimCue : undefined,
    consumption: consumption && isLiving(actor) && !game.result && now - consumption.startedAt < gameplayFeedbackMs
      ? consumption : undefined,
    combatFeedback: actors.includes(actor) ? actor.combatFeedback
      ?.filter(({ area: eventArea, kind, startedAt, actorId }) => eventArea === area
        && now - startedAt < combatFeedbackDuration(kind) && (!actorId || actors.some((other) => other.id === actorId)))
      .map(({ area, ...feedback }) => feedback) : undefined,
    target: target ? { name: target.name, color: target.color } : null,
    targetId: target?.id,
    targetReadyAt: actor.targetReadyAt,
    basketball: actor.mode === 'basketball' && !game.result ? {
      score: actor.basketball.score,
      ballInFlight: actor.basketball.readyAt > now,
      record: game.basketballRecords.get(activityKey(actor)) ?? { name: 'Nobody', score: 0 },
    } : undefined,
    firingRange: actor.mode === 'firing-range' && !game.result ? {
      ...actor.firingRange,
      record: game.firingRangeRecords.get(activityKey(actor)) ?? { name: 'Nobody', score: 0 },
    } : undefined,
    artRevision: actor.mode === 'art' && !game.result ? game.artRevision : undefined,
    mode: actor.mode,
    spotId: isLiving(actor) && !actor.combat && !game.result ? actor.spotId ?? nearbySpot(actor)?.id ?? null : null,
    hidingMs: Math.ceil(Math.max(0, actor.hideUntil - now)),
    hidingCooldownMs: Math.max(0, Math.ceil(actor.hideReadyAt - now)),
    actors: actors.map(({ id, color, area: actorArea, x, y, facing, pose, mode, animationOffset, actionStartedAt,
      life, combat, vanishesAt, vehicleDeath, generation, poison, spearImpact, pistolImpactAt, rockStunnedUntil, helmetReaction,
      knifeAttackAt, knifeHitAt, knifeImpact, teleportBlinkAt,
      penaltyUntil: modelPenaltyUntil, assassinRevealUntil }) => ({
      id, color, area: actorArea, ...(id === playerId && { mapId: game.mapId }), x: Math.round(x * 10) / 10, y: Math.round(y * 10) / 10,
      facing, pose, hidden: mode === 'hide', animationOffset, life: life ?? 'alive',
      combat: combat ? { startedAt: combat.startedAt, endsAt: combat.endsAt,
        ...(combat.launchFrom && { launchFrom: combat.launchFrom }) } : null,
      actionStartedAt: actionStartedAt ?? undefined,
      oneShot: mode === 'panic' && actionStartedAt != null ? true : undefined,
      ...(modelPenaltyUntil > now ? { penaltyGlowUntil: modelPenaltyUntil } : {}),
      ...(id !== playerId && isLiving({ life }) && assassinRevealUntil > now ? { exposed: true } : {}),
      ...(markHunters && isLiving({ life }) && game.targets.get(id) === playerId && { hunterMarkedUntil: actor.batRevealUntil }),
      ...(poison ? { poisonedAt: poison.hitAt, poisonedUntil: poison.endsAt, poisonImpact: poison.impact } : {}),
      ...(spearImpact?.endsAt > now && { spearImpact }),
      ...(id !== playerId && pose === 'death' && pistolImpactAt != null && combat?.endsAt > now && { pistolImpactAt }),
      ...(helmetReaction?.endsAt > now && isLiving({ life }) ? { helmetReaction } : {}),
      ...(now - knifeAttackAt < knifeImpactMs && { knifeAttackAt }),
      ...(now - knifeHitAt < knifeImpactMs && { knifeHitAt }),
      ...(knifeImpact?.endsAt > now && { knifeImpact }),
      ...(now - teleportBlinkAt < knifeTeleportBlinkMs && { teleportBlinkAt }),
      ...(rockStunnedUntil > now && (!life || life === 'alive') ? {
        pose: 'stun', groundPose: pose, combat: { startedAt: rockStunnedUntil - stunMs, endsAt: rockStunnedUntil }, oneShot: undefined,
      } : {}),
      vanishesAt, ...(vehicleDeath && { vehicleDeath }), generation: generation ?? 0,
    })),
  }
}
