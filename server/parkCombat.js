import { areasFor, constrain, randomGroundPoint } from '../shared/park.js'
import { animationDuration, batRevealMs, blowgunFlightMs, blowgunItem, canKnifeTeleport,
  blowgunTraceFadeMs, blowgunWindupMs, combatCueFadeMs, combatFeedbackDuration, deathFadeMs, equippedAttackRange, equippedStunRange,
  inAttackRange, isFatalCue, isLiving,
  isRockStunned, isSurvivalContender, knifeSkillMeters, knifeTeleportBlinkMs, meleeSkillEffectMs, npcPenaltyMs,
  penaltyNoticeLimit, pistolShotAt, poisonMs,
  respawnDelayMs, rockFlightMs, rockItem, rockWindupMs,
  skillHoldMs, spearFlightMs, spearSlowMs, stunMs, targetSearchMs, vehicleImpactFadeMs, vehicleImpactHoldMs,
  victimCueEndsAt } from '../shared/combat.js'
import { moveWithinWalkable } from '../shared/walkable.js'
import { adjustProfile, profileBarSize, profileKillAward } from '../shared/profile.js'
import { queueNpcPanic } from './parkNpcs.js'
import { finishHitmanMatch, resolveLastManStanding, resolveParkDeparture } from './parkMatch.js'
import { queueParkSound, setPenaltySound } from './parkSounds.js'
import { isFlashBlinded, smokeObscuredUntil, tearGasDeaths } from './parkSmoke.js'
import { recordHidingExit } from './parkHiding.js'
import { flashPerk, intimidateNearby, resetXray } from './parkPerks.js'
import { hasPerk } from '../shared/perks.js'
import { batItem, inventory, inventoryCategory, itemCooldownMs, itemSkillCooldownMs, knifeItem, pistolItem, spearItem } from '../shared/inventory.js'
import { tearGasAccidentalRespawnMs } from '../shared/smoke.js'
import { reportCityKill } from './cityPolice.js'
import { isModalActivity } from '../shared/parkActivity.js'
import { recordRankedDeath, recordRankedDeparture } from './parkRanking.js'

const stopped = { x: 0, y: 0, sprint: false, until: 0 }
const pick = (values, random) => values[Math.floor(random() * values.length)] ?? null
const combatFeedLimit = 3
const combatFeedMs = 10_000

function addCombatFeed(game, kind, { name, color }, now, target, limit = combatFeedLimit) {
  const entries = (game.combatFeed.get(kind) ?? []).filter(({ expiresAt }) => expiresAt > now)
  entries.push({
    id: ++game.combatFeedSequence,
    kind,
    actor: { name, color },
    ...(target && { target: { name: target.name, color: target.color } }),
    expiresAt: now + combatFeedMs,
  })
  game.combatFeed.set(kind, entries.slice(-limit))
}

export function announceStartupDisconnects(game, names, now) {
  for (const name of names) addCombatFeed(game, 'startup-disconnect', { name }, now, undefined, names.length)
}

export function removeParkPlayer(game, playerId, now) {
  const player = game.players.get(playerId)
  if (!player) return
  recordRankedDeparture(game, player)
  game.players.delete(playerId)
  if (!player.isBot) addCombatFeed(game, 'player-left', player, now)
  if (!game.stopVote) resolveParkDeparture(game, now)
}

function addCombatFeedback(actor, kind, text, now, { points, subject = actor } = {}) {
  const feedback = (actor.combatFeedback ?? []).filter(({ kind, startedAt }) => now - startedAt < combatFeedbackDuration(kind))
  feedback.push({ kind, text, startedAt: now, area: subject.area,
    ...(points != null ? { points } : {}), ...(subject !== actor ? { actorId: subject.id } : {}) })
  actor.combatFeedback = feedback
}

function addPerkFeedback(game, victim, attackerId, kind, text, now) {
  addCombatFeedback(victim, kind, text, now)
  const attacker = game.players.get(attackerId)
  if (attacker) addCombatFeedback(attacker, kind, text, now, { subject: victim })
}

function applyNpcPenalty(game, actor, now, reason) {
  cancelPendingSkill(actor, now)
  if (game.modeId === 'Hitman') actor.penalties++
  actor.penaltyUntil = now + npcPenaltyMs
  actor.penaltyReason = reason
  game.penaltyNotices = game.penaltyNotices
    .filter(({ playerId, expiresAt }) => expiresAt > now && game.players.has(playerId))
    .slice(1 - penaltyNoticeLimit)
  game.penaltyNotices.push({ id: ++game.penaltySequence, playerId: actor.id, expiresAt: actor.penaltyUntil })
  setPenaltySound(game, actor)
}

function setTarget(game, actor, targetId, initial = false) {
  const previousTargetId = game.targets.get(actor.id) ?? actor.previousTargetId
  if (!initial && targetId && previousTargetId !== targetId) actor.profile = 0
  game.targets.set(actor.id, targetId)
  actor.targetReadyAt = undefined
  actor.previousTargetId = undefined
}

function startTargetSearch(game, actor, now, previousTargetId) {
  game.targets.set(actor.id, null)
  actor.targetReadyAt = now + targetSearchMs
  actor.previousTargetId = previousTargetId
}

export function refreshParkTargets(game, now, initial = false) {
  const living = [...game.players.values()].filter(isLiving)
  const hitman = game.modeId === 'Hitman'
  const order = hitman ? [] : game.targetOrder.filter((id) => isSurvivalContender(game.players.get(id)))
  for (const actor of game.players.values()) {
    if (game.result || !(hitman ? isLiving(actor) : isSurvivalContender(actor))) {
      setTarget(game, actor, null)
      continue
    }
    if (actor.targetReadyAt > now) continue
    if (hitman) {
      const target = game.players.get(game.targets.get(actor.id))
      if (isLiving(target) && target !== actor) continue
      const candidates = living.filter((other) => other !== actor)
      const differentTargets = candidates.filter(({ id }) => id !== actor.previousTargetId)
      const next = pick(differentTargets.length ? differentTargets : candidates, game.random)
      setTarget(game, actor, next?.id ?? null, initial)
    } else {
      const index = order.indexOf(actor.id)
      const targetId = index >= 0 && order.length > 1 ? order[(index + 1) % order.length] : null
      setTarget(game, actor, targetId, initial)
    }
  }
  for (const id of game.targets.keys()) {
    if (!game.players.has(id)) game.targets.delete(id)
  }
}

function releaseActivity(actor) {
  Object.assign(actor, { spotId: null, seatSlot: null, hideUntil: 0, actionStartedAt: null,
    basketball: null, firingRange: null, artUpload: null, input: stopped })
}

function beginCombat(actor, pose, now, { startedAt = now, endsAt = startedAt + animationDuration(actor.color, pose), ...extra } = {}) {
  cancelPendingSkill(actor, now)
  recordHidingExit(actor, now)
  releaseActivity(actor)
  actor.mode = 'combat'
  actor.gluttonyServings = 0
  actor.pose = pose
  actor.combat = { startedAt, endsAt, ...extra }
}

function finishCombat(actor) {
  Object.assign(actor, constrain(areasFor(actor.mapId)[actor.area], actor.x, actor.y))
  Object.assign(actor, { mode: 'free', pose: 'idle', combat: null, input: stopped })
}

function bumpInPark(actor, pose, dx, dy, now) {
  const area = areasFor(actor.mapId)[actor.area]
  const launchFrom = { x: actor.x, y: actor.y }
  Object.assign(actor, moveWithinWalkable(area, actor.x, actor.y, dx, dy))
  beginCombat(actor, pose, now, { endsAt: now + vehicleImpactHoldMs, launchFrom })
}

export function stumbleInPark(game, actor, dx, dy, now) {
  const distance = Math.hypot(dx, dy)
  bumpInPark(actor, 'bump-back', dx * 2 / distance, dy * 2 / distance, now)
  queueParkSound(game, actor.area, 'quick-stun')
}

export function hitByCityVehicle(game, actor, impact) {
  const area = areasFor(actor.mapId)[actor.area]
  Object.assign(actor, constrain(area, impact.x, impact.y))
  killModel(game, actor, { vehicleDirection: impact.direction, killerName: 'a car...idiot' }, impact.at)
}

export function bustCityPlayer(game, suspect, now) {
  killModel(game, suspect, { busted: true }, now)
}

function combatModel(game, id) {
  return game.players.get(id) ?? game.npcs.get(id) ?? (game.police?.id === id ? game.police : undefined)
}

function killCityOfficer(game, officer, attacker, now) {
  beginCombat(officer, 'death', now)
  Object.assign(officer, { task: 'dying', life: 'dying', suspectId: undefined, vanishesAt: officer.combat.endsAt + deathFadeMs })
  queueParkSound(game, officer.area, 'kill')
  if (isLiving(attacker)) {
    adjustProfile(attacker, -20)
    applyNpcPenalty(game, attacker, now, 'You killed a police officer.')
  }
}

function rechargeItemSkill(actor, itemId, now) {
  const duration = itemSkillCooldownMs[itemId]
  actor.skillReadyAt[itemId] = now + duration
  actor.skillCooldownDurationMs[itemId] = duration
}

function activateMeleeKillSkill(actor, itemId, now) {
  if (inventory[itemId]?.active_skill?.type !== 'passive' || (itemId !== 'fist' && itemId !== batItem)) return
  if (actor.skillReadyAt[itemId] > now) return
  rechargeItemSkill(actor, itemId, now)
  if (itemId === 'fist') actor.fistSpeedUntil = now + meleeSkillEffectMs
  else actor.batRevealUntil = now + batRevealMs
}

function killModel(game, victim, { actor, attackerId = actor?.id, isTarget, killerName, killerColor, covert, itemId,
  gas = false, teleport = false, busted = false,
  vehicleDirection }, now) {
  const isNpc = game.npcs.has(victim.id)
  const hitman = game.modeId === 'Hitman'
  const accidentalTearGas = gas && !isTarget
  const temporaryGasDeath = accidentalTearGas && !hitman
  const vehicleDeath = vehicleDirection != null
  const respawnAt = hitman || vehicleDeath || busted
    ? now + respawnDelayMs
    : temporaryGasDeath ? now + tearGasAccidentalRespawnMs : null
  let awardedPoints = 0
  if (!isNpc && hitman && !vehicleDeath) victim.deaths++
  victim.poison = null
  victim.spearImpact = null
  victim.skillActivation = null
  victim.knifeTeleport = null
  victim.teleportBlinkAt = undefined
  victim.knifeAttackAt = undefined
  if (itemId !== knifeItem || teleport) victim.knifeImpact = null
  if (vehicleDeath) {
    const pose = victim.facing === vehicleDirection ? 'bump-back' : 'bump-front'
    bumpInPark(victim, pose, vehicleDirection * 24, 0, now)
  } else {
    beginCombat(victim, 'death', now, { startedAt: victim.knifeImpact?.endsAt ?? now })
  }
  victim.gluttonyUntil = 0
  Object.assign(victim, {
    life: 'dying',
    vehicleDeath,
    pistolImpactAt: itemId === pistolItem ? now : undefined,
    vanishesAt: victim.combat.endsAt + (vehicleDeath ? vehicleImpactFadeMs : deathFadeMs),
    respawnAt: isNpc ? null : respawnAt,
    victimCue: !isNpc && !victim.isBot && (isTarget || gas || teleport || vehicleDeath || busted) ? {
      kind: busted ? 'busted' : 'killed', startedAt: now, killerName,
      ...(accidentalTearGas && { accidentalTearGas: true }),
      ...(temporaryGasDeath && { holdUntil: respawnAt - combatCueFadeMs }),
    } : null,
  })
  if (isNpc || isTarget || vehicleDeath || busted) queueParkSound(game, victim.area, 'kill')
  if (busted && !victim.isBot) queueParkSound(game, victim.area, 'busted', victim.id)
  if (vehicleDeath) queueParkSound(game, victim.area, 'vehicle-death')
  if (game.players.has(victim.id)) {
    if (vehicleDeath) addCombatFeed(game, 'vehicle-death', { name: 'A car' }, now, victim)
    else if (busted) addCombatFeed(game, 'police-bust', victim, now)
  }
  if (isNpc || isTarget) {
    if (actor) actor.killFlashAt = now
    const attacker = { name: killerName, color: killerColor }
    if (isNpc) addCombatFeed(game, 'npc-kill', attacker, now)
    else addCombatFeed(game, 'target-kill', attacker, now, victim)
  }
  if (actor && isNpc) {
    adjustProfile(actor, -20)
    if (!covert && !(actor.gluttonyUntil > now)) applyNpcPenalty(game, actor, now)
  }
  if (actor && isTarget) {
    activateMeleeKillSkill(actor, itemId, now)
    intimidateNearby(game, actor, victim, now)
    if (game.modeId === 'last_man_standing') addCombatFeedback(actor, 'target-killed', 'Target\nKilled', now)
    else if (game.modeId === 'Hitman') {
      const award = profileKillAward(actor.profile)
      awardedPoints = award.points
      actor.kills++
      actor.score += award.points
      addCombatFeedback(actor, 'rating', award.rating, now, { points: award.points })
    }
  }
  recordRankedDeath(game, victim, attackerId, Boolean(actor && isTarget), awardedPoints, respawnAt, now)
  queueNpcPanic(game, victim, victim.combat.endsAt)
  reportCityKill(game, actor, victim.area, now)
  if (!gas) resolveLastManStanding(game, now)
  if (!isNpc && !game.result && (hitman || respawnAt === null)) {
    for (const hunter of game.players.values()) {
      if (isLiving(hunter) && game.targets.get(hunter.id) === victim.id) startTargetSearch(game, hunter, now, victim.id)
    }
  }
  if (!gas) refreshParkTargets(game, now)
}

function fireProjectile(game, actor, victim, isTarget, now) {
  const itemId = actor.equippedItem
  const throwingRock = itemId === rockItem
  const throwing = throwingRock || itemId === spearItem
  const ranged = inventoryCategory(itemId) === 'range'
  const covert = ranged && actor.mode === 'hide' && actor.assassinReady
  const windup = throwing ? rockWindupMs : itemId === pistolItem ? pistolShotAt(actor.color) : blowgunWindupMs
  const flight = itemId === spearItem ? spearFlightMs : throwingRock ? rockFlightMs : blowgunFlightMs
  const startedAt = now + windup
  const pose = throwing ? 'throw' : itemId === pistolItem ? 'pistol' : 'blowgun'
  actor.facing = Math.sign(victim.x - actor.x) || actor.facing
  game.projectiles.push({
    itemId, area: actor.area, attackerId: actor.id, killerName: actor.name, killerColor: actor.color, isTarget,
    victimId: victim.id, generation: victim.generation ?? 0,
    covert,
    from: { x: actor.x, y: actor.y, facing: actor.facing }, to: { x: victim.x, y: victim.y },
    startedAt, hitAt: startedAt + flight,
  })
  const extraAmmo = ranged && hasPerk(actor, 'extra_ammo') && game.random() < 0.25
  const cooldown = extraAmmo ? 3000 : itemCooldownMs[itemId]
  actor.itemReadyAt[itemId] = now + cooldown
  actor.cooldownDurationMs[itemId] = cooldown
  if (itemId === blowgunItem) actor.blowgunCooldownMs = cooldown
  if (extraAmmo) flashPerk(actor, 'extra_ammo', now)
  if (covert) {
    actor.assassinShot = true
    actor.gluttonyServings = 0
    actor.combat = { startedAt: now, endsAt: now + animationDuration(actor.color, pose) }
  } else {
    beginCombat(actor, pose, now)
  }
  if (throwingRock || itemId === blowgunItem) {
    queueParkSound(game, actor.area, throwingRock ? 'rock-used' : 'blowgun-used', covert ? actor.id : undefined)
  }
}

function recordPlayerStun(game, actor, victim, now, defensive) {
  addCombatFeedback(actor, 'stun', 'Stunned', now)
  if (defensive) addCombatFeed(game, 'killer-stun', actor, now, victim)
  adjustProfile(actor, -10)
  if (defensive && game.modeId === 'Hitman') {
    const hasAlternative = [...game.players.values()].some((other) => isLiving(other) && other !== victim && other !== actor)
    if (hasAlternative) startTargetSearch(game, victim, now, actor.id)
  }
}

function helmetBlocksStun(game, victim, attackerId, now) {
  if (!hasPerk(victim, 'helmet') || game.targets.get(victim.id) !== attackerId || game.random() >= 0.3) return false
  flashPerk(victim, 'helmet', now)
  victim.helmetReaction = { startedAt: now, endsAt: now + animationDuration(victim.color, 'pre-stun') }
  addPerkFeedback(game, victim, attackerId, 'helmet', 'Helmet Perk', now)
  return true
}

function dodgeAttack(game, victim, attackerId, now) {
  if (!hasPerk(victim, 'dodgeball_artist') || game.random() >= 0.25) return false
  flashPerk(victim, 'dodgeball_artist', now)
  addPerkFeedback(game, victim, attackerId, 'dodge', 'Dodged 😆', now)
  return true
}

function stunWithRock(game, shot, victim) {
  const { hitAt, attackerId } = shot
  const endsAt = hitAt + stunMs
  queueParkSound(game, victim.area, 'rock-hit')
  if (isRockStunned(victim, hitAt) || (victim.pose === 'stun' && victim.combat?.endsAt > hitAt)) return
  const source = game.players.get(attackerId)
  if (game.npcs.has(victim.id)) {
    victim.rockStunnedUntil = endsAt
    if (source) addCombatFeedback(source, 'stun', 'Stunned', hitAt)
  } else {
    if (helmetBlocksStun(game, victim, attackerId, hitAt)) return
    beginCombat(victim, 'stun', hitAt, { endsAt })
    if (!victim.isBot) victim.victimCue = { kind: 'stunned', startedAt: hitAt, holdUntil: endsAt }
    if (source) recordPlayerStun(game, source, victim, hitAt, game.targets.get(victim.id) === attackerId)
  }
  queueParkSound(game, victim.area, 'full-stun')
}

function finishSpearImpact(actor, now) {
  if (actor.spearImpact?.endsAt <= now) {
    actor.spearSlowUntil = Math.max(actor.spearSlowUntil ?? 0, actor.spearImpact.endsAt + spearSlowMs)
    actor.spearImpact = null
  }
}

function advanceProjectiles(game, now) {
  game.projectiles = game.projectiles.filter((shot) => {
    const { itemId, hitAt } = shot
    const keepUntil = hitAt + ([rockItem, spearItem].includes(itemId) ? 0 : blowgunTraceFadeMs)
    if (shot.resolved) return now < keepUntil
    if (!game.result && itemId === pistolItem && !shot.muzzleSoundQueued && now >= shot.startedAt) {
      shot.muzzleSoundQueued = true
      queueParkSound(game, shot.area, 'pistol-used')
    }
    const victim = combatModel(game, shot.victimId)
    const targetInArea = isLiving(victim) && victim.area === shot.area && (victim.generation ?? 0) === shot.generation
    if (targetInArea && victim.mode !== 'hide') shot.to = { x: victim.x, y: victim.y }
    if (now >= shot.hitAt) {
      shot.resolved = true
      if (game.result || !targetInArea || (itemId === blowgunItem && victim.poison)
        || dodgeAttack(game, victim, shot.attackerId, hitAt)) return now < keepUntil
      if (victim === game.police) killCityOfficer(game, victim, game.players.get(shot.attackerId), hitAt)
      else if (itemId === rockItem) stunWithRock(game, shot, victim)
      else if (itemId === spearItem) {
        queueParkSound(game, victim.area, 'throwing-spear-used')
        finishSpearImpact(victim, hitAt)
        victim.spearImpact = { startedAt: hitAt, endsAt: hitAt + animationDuration(victim.color, 'head-hit'), facing: victim.facing }
      } else if (itemId === pistolItem) {
        const actor = game.players.get(shot.attackerId)
        if (shot.isTarget || game.npcs.has(victim.id)) killModel(game, victim, { ...shot, actor }, hitAt)
        else if (actor) addCombatFeedback(actor, 'not-the-target', 'Not the Target', hitAt, { subject: victim })
      } else {
        const approach = Math.sign(shot.from.x - shot.to.x)
        const pose = approach === victim.facing ? 'face-hit' : 'head-hit'
        victim.poison = { attackerId: shot.attackerId, killerName: shot.killerName, killerColor: shot.killerColor, isTarget: shot.isTarget,
          hitAt: shot.hitAt, endsAt: shot.hitAt + poisonMs, impact: { pose, facing: victim.facing },
          ...(shot.covert && { covert: true }) }
      }
    }
    return !game.result && now < keepUntil
  })

  const actors = [...game.players.values(), ...game.npcs.values()]
  for (const actor of actors) if (isLiving(actor)) finishSpearImpact(actor, now)
  const expired = actors.filter((actor) => actor.poison?.endsAt <= now && isLiving(actor))
    .sort((first, second) => first.poison.endsAt - second.poison.endsAt)
  for (const victim of expired) {
    if (game.result) break
    const { attackerId, isTarget, killerName, killerColor, endsAt, covert } = victim.poison
    const actor = game.players.get(attackerId)
    if (isTarget || game.npcs.has(victim.id)) {
      if (isTarget && hasPerk(victim, 'antidote') && game.random() < 0.5) {
        victim.poison = null
        flashPerk(victim, 'antidote', endsAt)
        addPerkFeedback(game, victim, attackerId, 'antidote', 'Antidote Applied', endsAt)
        continue
      }
      killModel(game, victim, { actor, attackerId, isTarget, killerName, killerColor, covert }, endsAt)
      if (isTarget && !victim.isBot) queueParkSound(game, victim.area, 'blowgun-death', victim.id)
    } else {
      victim.poison = null
      addCombatFeedback(victim, 'not-the-target', 'Not the Target', endsAt)
      if (actor) addCombatFeedback(actor, 'not-the-target', 'Not the Target', endsAt, { subject: victim })
    }
  }
}

function completeSkillDisarm(actor, now) {
  if (actor?.skillActivation?.disarmAt <= now) actor.skillActivation = null
}

function cancelPendingSkill(actor, now) {
  completeSkillDisarm(actor, now)
  const activation = actor?.skillActivation
  if (!activation) return
  if (activation.readyAt > now) actor.skillActivation = null
  else delete activation.disarmAt
}

export function startParkItemSkill(game, playerId, now) {
  const actor = game.players.get(playerId)
  if (!isLiving(actor) || actor.combat || actor.mode === 'consume' || isModalActivity(actor.mode) || game.result) {
    return 'You cannot activate an item skill right now.'
  }
  if (actor.penaltyUntil > now) return 'Items are disabled during a penalty.'
  const itemId = actor.equippedItem
  if (inventory[itemId]?.active_skill?.type !== 'active') return 'This item has no active skill.'
  if (actor.skillReadyAt[itemId] > now) return 'The item skill is recharging.'
  completeSkillDisarm(actor, now)
  if (actor.skillActivation?.itemId === itemId) {
    if (actor.skillActivation.readyAt <= now) actor.skillActivation.disarmAt ??= now + skillHoldMs
    return
  }
  actor.skillActivation = { itemId, startedAt: now, readyAt: now + skillHoldMs }
}

export function stopParkItemSkill(game, playerId, now) {
  cancelPendingSkill(game.players.get(playerId), now)
}

export function equipParkItem(game, playerId, itemId, now = performance.now()) {
  const actor = game.players.get(playerId)
  if (!isLiving(actor) || actor.combat || actor.mode === 'consume' || isModalActivity(actor.mode) || game.result) {
    return 'You cannot equip an item right now.'
  }
  if (typeof itemId !== 'string' || !actor.inventory.includes(itemId)) return 'That item is unavailable.'
  if (actor.equippedItem !== itemId) cancelPendingSkill(actor, now)
  actor.equippedItem = itemId
}

function attackBlock(game, actor, now) {
  if (!isLiving(actor)) return 'You cannot attack right now.'
  if (game.result) return 'The match has ended.'
  if (actor.penaltyUntil > now) return 'Items are disabled during a penalty.'
  if (actor.combat || actor.mode === 'consume' || isModalActivity(actor.mode)) return 'Wait for your current action to finish.'
}

function attackVisionBlock(game, actor, now) {
  if (smokeObscuredUntil(actor, game.smokeClouds, now) > now) return 'The smoke is blocking your view.'
  if (isFlashBlinded(actor, now)) return 'The flashbang is blocking your view.'
}

function attackVictim(game, actor, actorId) {
  if (typeof actorId !== 'string') return
  const victim = combatModel(game, actorId)
  if (isLiving(victim) && victim !== actor && victim.mode !== 'hide' && victim.area === actor.area) return victim
}

function punchPlayer(game, actor, victim, now) {
  if (['pre-stun', 'stun'].includes(victim.pose)) return 'That player is already reacting to a punch.'
  const defensive = game.targets.get(victim.id) === actor.id
  actor.facing = Math.sign(victim.x - actor.x) || actor.facing
  beginCombat(actor, 'punch', now)
  if (!inAttackRange(actor, victim, equippedStunRange(actor.equippedItem, actor.area, undefined, actor.mapId))) flashPerk(actor, 'gomu_gomu', now)
  if (dodgeAttack(game, victim, actor.id, now) || helmetBlocksStun(game, victim, actor.id, now)) return
  victim.facing = -actor.facing
  beginCombat(victim, 'pre-stun', now, { stun: defensive })
  queueParkSound(game, actor.area, 'pre-stun')
  if (!defensive) queueParkSound(game, actor.area, 'quick-stun')
  if (!victim.isBot && (game.modeId === 'last_man_standing' || defensive)) {
    victim.victimCue = { kind: 'stunned', startedAt: now }
    if (defensive) victim.victimCue.holdUntil = victim.combat.endsAt + stunMs
  }
  recordPlayerStun(game, actor, victim, now, defensive)
}

export function stunInPark(game, playerId, actorId, now) {
  const actor = game.players.get(playerId)
  const blocked = attackBlock(game, actor, now) ?? attackVisionBlock(game, actor, now)
  if (blocked) return blocked
  const victim = attackVictim(game, actor, actorId)
  if (!victim) return 'That model is unavailable.'
  if (victim === game.police) return 'Use a ranged weapon against the police officer.'
  const range = equippedStunRange(actor.equippedItem, actor.area, actor.perks, actor.mapId)
  if (!inAttackRange(actor, victim, range)) return `Move within ${range} pixels of that model.`
  if (game.npcs.has(victim.id)) {
    addCombatFeedback(actor, 'information', 'NPC', now, { subject: victim })
    return
  }
  refreshParkTargets(game, now)
  return punchPlayer(game, actor, victim, now)
}

export function attackInPark(game, playerId, actorId, now, itemId, useSkill, allowMeleeStun = false) {
  const actor = game.players.get(playerId)
  const blocked = attackBlock(game, actor, now)
  if (blocked) return blocked
  if (itemId !== undefined && itemId !== actor.equippedItem) return 'Equip that item first.'
  itemId = actor.equippedItem
  const range = equippedAttackRange(itemId, actor.area, actor.perks, actor.mapId)
  if (!range) return 'That item cannot attack.'
  const visionBlocked = attackVisionBlock(game, actor, now)
  if (visionBlocked) return visionBlocked
  if (actor.itemReadyAt[actor.equippedItem] > now) return `The ${inventory[actor.equippedItem].name} is recharging.`
  const victim = attackVictim(game, actor, actorId)
  if (!victim) return 'That model is unavailable.'
  if (victim === game.police && inventoryCategory(itemId) !== 'range') return 'Use a ranged weapon against the police officer.'
  refreshParkTargets(game, now)
  const isNpc = game.npcs.has(actorId)
  const isTarget = game.targets.get(actor.id) === victim.id
  const inRange = inAttackRange(actor, victim, range)
  completeSkillDisarm(actor, now)
  const knifeArmed = itemId === knifeItem && actor.skillActivation?.itemId === itemId && actor.skillActivation.readyAt <= now
    && !(actor.skillReadyAt[itemId] > now)
  const teleport = useSkill === true || (useSkill !== false && knifeArmed)
  if (teleport && (!knifeArmed || !canKnifeTeleport(actor, victim))) {
    return `The skill needs an armed Butterfly Knife and a visible target within ${knifeSkillMeters} meters.`
  }
  if (!inRange && !teleport) return `Move within ${range} pixels of that model.`
  if (inventoryCategory(itemId) === 'range' || itemId === rockItem) {
    if (itemId === blowgunItem && victim.poison) return 'That model is already poisoned.'
    fireProjectile(game, actor, victim, isTarget, now)
    return
  }
  if (!teleport && !isNpc && !isTarget && victim.mode !== 'sit') {
    if (allowMeleeStun) return punchPlayer(game, actor, victim, now)
    return 'Use Stun to punch this player.'
  }
  actor.facing = Math.sign(victim.x - actor.x) || actor.facing
  if (teleport) {
    actor.skillActivation = null
    rechargeItemSkill(actor, itemId, now)
    const arrivesAt = now + knifeTeleportBlinkMs
    actor.knifeTeleport = { victim, generation: victim.generation, arrivesAt }
    actor.teleportBlinkAt = now
    beginCombat(actor, 'idle', now, { endsAt: arrivesAt })
    return
  }
  const knife = itemId === knifeItem
  const bat = itemId === batItem
  beginCombat(actor, knife ? 'stab' : bat ? 'bat-swing' : 'kill', now)
  if (knife) {
    actor.knifeAttackAt = now
    queueParkSound(game, actor.area, 'butterfly-knife-used')
  }
  if (bat) queueParkSound(game, actor.area, 'spiked-bat-used')
  if (!inAttackRange(actor, victim, equippedAttackRange(itemId, actor.area, undefined, actor.mapId))) flashPerk(actor, 'gomu_gomu', now)
  if (dodgeAttack(game, victim, actor.id, now)) return
  if (knife) {
    victim.knifeHitAt = now
    const approach = Math.sign(actor.x - victim.x) || -actor.facing
    const impactPose = approach === victim.facing ? 'face-hit' : 'head-hit'
    victim.knifeImpact = { pose: impactPose, facing: victim.facing, startedAt: now,
      endsAt: now + animationDuration(victim.color, impactPose) }
    const hits = victim.knifeHits ??= new Map()
    const count = (hits.get(actor.id) ?? 0) + 1
    if (count < inventory[itemId].hits_to_kill) {
      hits.set(actor.id, count)
      addCombatFeedback(actor, 'information', `${count} / ${inventory[itemId].hits_to_kill} hits`, now)
      return
    }
  }
  killModel(game, victim, { actor, isTarget, itemId, killerName: actor.name, killerColor: actor.color }, now)
}

function respawn(game, actor, now) {
  const areas = areasFor(game.mapId)
  const area = Math.floor(game.random() * areas.length)
  releaseActivity(actor)
  Object.assign(actor, {
    area, ...randomGroundPoint(areas[area], game.random),
    life: 'alive', pose: 'idle', mode: 'free', combat: null, helmetReaction: null,
    vanishesAt: null, respawnAt: null, respawnedAt: now, stamina: 100, profile: profileBarSize, profileHideMs: 0,
    vehicleDeath: false, stumbledPothole: null,
    recoveryMs: 0, exhausted: false, generation: (actor.generation ?? 0) + 1,
    gluttonyServings: 0, gluttonyUntil: 0, intimidatedUntil: 0, assassinRevealUntil: 0, perkUseUntil: {},
    fistSpeedUntil: 0, batRevealUntil: 0, spearSlowUntil: 0, spearImpact: null, pistolImpactAt: undefined,
    flashExposure: null, knifeHits: null, knifeHitAt: undefined, knifeImpact: null,
    penaltyUntil: undefined, penaltyReason: undefined, penaltySound: null,
  })
  resetXray(actor, now)
  game.penaltyNotices = game.penaltyNotices.filter(({ playerId }) => playerId !== actor.id)
}

function advanceKnifeTeleports(game, now) {
  const arriving = [...game.players.values()].filter((actor) => isLiving(actor) && actor.knifeTeleport?.arrivesAt <= now)
    .sort((first, second) => first.knifeTeleport.arrivesAt - second.knifeTeleport.arrivesAt)
  for (const actor of arriving) {
    if (game.result) break
    if (!actor.knifeTeleport) continue
    const { victim, generation, arrivesAt } = actor.knifeTeleport
    actor.knifeTeleport = null
    const currentVictim = game.players.get(victim.id) ?? game.npcs.get(victim.id)
    const isTarget = game.targets.get(actor.id) === victim.id
    if (currentVictim !== victim || victim.generation !== generation || !canKnifeTeleport(actor, victim)) {
      addCombatFeedback(actor, 'information', 'Target moved out of reach', arrivesAt)
      continue
    }
    actor.facing = Math.sign(victim.x - actor.x) || actor.facing
    Object.assign(actor, constrain(areasFor(actor.mapId)[actor.area], victim.x - actor.facing * 8, victim.y))
    actor.teleportBlinkAt = now
    beginCombat(actor, 'stab', arrivesAt)
    actor.knifeAttackAt = now
    queueParkSound(game, actor.area, 'butterfly-knife-used')
    victim.knifeHitAt = arrivesAt
    killModel(game, victim, { actor, isTarget, teleport: true, itemId: knifeItem,
      killerName: actor.name, killerColor: actor.color }, arrivesAt)
  }
}

function advanceTearGas(game, now) {
  const batches = new Map()
  for (const [victim, { cloud, at }] of tearGasDeaths(game, now)) {
    if (!batches.has(at)) batches.set(at, [])
    batches.get(at).push({ victim, cloud })
  }
  for (const [at, casualties] of batches) {
    if (game.result) break
    const attacks = casualties.map(({ victim, cloud }) => {
      const actor = game.players.get(cloud.ownerId)
      const isTarget = Boolean(actor && game.targets.get(actor.id) === victim.id)
      return { victim, actor, attackerId: cloud.ownerId, isTarget, gas: true,
        killerName: cloud.ownerName, killerColor: cloud.ownerColor }
    })
    for (const { victim, ...attack } of attacks) {
      killModel(game, victim, attack, at)
    }
    resolveLastManStanding(game, at)
    refreshParkTargets(game, at)
  }
}

export function advanceParkCombat(game, now) {
  if (!game.result) {
    const timeExpired = game.modeId === 'Hitman' && now >= game.matchEndsAt
    const cutoff = timeExpired ? game.matchEndsAt : now
    advanceProjectiles(game, cutoff)
    if (!game.result) advanceKnifeTeleports(game, cutoff)
    if (!game.result) advanceTearGas(game, cutoff)
    if (timeExpired) finishHitmanMatch(game)
  }
  const respawned = []
  for (const actor of [...game.players.values(), ...game.npcs.values()]) {
    completeSkillDisarm(actor, now)
    const waitingToSpectate = actor.respawnAt === null
      && isFatalCue(actor.victimCue) && now < victimCueEndsAt(actor.victimCue)
    if (actor.life === 'dying' && now >= actor.vanishesAt && !waitingToSpectate) {
      actor.life = actor.respawnAt !== null ? 'respawning' : 'eliminated'
      actor.mode = actor.life
      actor.combat = null
      actor.pose = 'idle'
    }
    if (!game.result && actor.life === 'respawning' && now >= actor.respawnAt) {
      respawn(game, actor, now)
      respawned.push(actor)
    }
    if (!isLiving(actor) || !actor.combat || now < actor.combat.endsAt) continue
    if (actor.pose === 'pre-stun' && actor.combat.stun) {
      actor.pose = 'stun'
      actor.combat = { startedAt: actor.combat.endsAt, endsAt: actor.combat.endsAt + stunMs }
      if (now < actor.combat.endsAt) {
        queueParkSound(game, actor.area, 'full-stun')
        continue
      }
    }
    if (actor.mode === 'hide') actor.combat = null
    else finishCombat(actor)
  }
  resolveLastManStanding(game, now)
  refreshParkTargets(game, now)
  // A respawn starts with one bar, even when it receives a fresh target.
  for (const actor of respawned) actor.profile = profileBarSize
  return new Set(respawned.map((actor) => actor.id))
}

export function spectateInPark(game, playerId, area) {
  const actor = game.players.get(playerId)
  if (game.modeId !== 'last_man_standing' || actor?.life !== 'eliminated') return 'You are not spectating.'
  if (!Number.isInteger(area) || !areasFor(game.mapId)[area]) return 'That area is unavailable.'
  actor.spectatorArea = area
}
