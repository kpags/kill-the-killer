import { animationDuration, inAttackRange, isLiving } from '../shared/combat.js'
import { areasFor, constrain, sprintSpeed, transitionDepth, walkSpeed } from '../shared/park.js'
import { moveWithinWalkable, walkableWaypoint } from '../shared/walkable.js'

const observationMs = 5000
const blendRange = 36

function stationDoor({ policeSpawn }) {
  const [left, , width] = policeSpawn.rect
  return { x: left + width / 2, y: policeSpawn.y }
}

export function reportCityKill(game, actor, area, now) {
  if (game.mapId !== 'city' || !isLiving(actor) || game.result) return
  const areas = areasFor(game.mapId)
  let officer = game.police
  if (!officer) {
    if (!areas[area].policeSpawn) return
    game.policeSequence = (game.policeSequence ?? 0) + 1
    officer = { id: `police-${game.policeSequence}`, mapId: game.mapId, color: 'police', area, home: area,
      facing: 1, pose: 'idle', mode: 'free', life: 'alive', ...stationDoor(areas[area]) }
    game.police = officer
  } else if (officer.task !== 'return' || officer.area !== area) return

  const duration = areas[officer.home].policeSpawn.chase_duration_in_seconds * 1000
  Object.assign(officer, { task: 'chase', suspectId: actor.id, chaseUntil: now + duration, observeUntil: undefined })
}

function concealed(game, actor, allowSoloActions) {
  if (actor.mode === 'hide') return true
  if (actor.combat || actor.pose === 'sprint') return false
  const pose = actor.pose.split('-')[0]
  if (allowSoloActions && (actor.mode === 'sit' || pose === 'phone')) return true
  return [...game.npcs.values()].some((npc) => {
    if (npc.area !== actor.area || !isLiving(npc) || !inAttackRange(actor, npc, blendRange)) return false
    const npcPose = npc.pose.split('-')[0]
    return (pose === 'idle' && npc.crowd && ['talk', 'phone', 'idle'].includes(npcPose))
      || (['walk', 'talk', 'phone', 'sit', 'dance'].includes(pose) && pose === npcPose)
  })
}

function walkTo(area, officer, goal, step) {
  const waypoint = walkableWaypoint(area, officer, goal)
  const dx = waypoint.x - officer.x
  const dy = waypoint.y - officer.y
  const distance = Math.hypot(dx, dy)
  if (distance) {
    const ratio = Math.min(1, step / distance)
    if (dx) officer.facing = Math.sign(dx)
    Object.assign(officer, moveWithinWalkable(area, officer.x, officer.y, dx * ratio, dy * ratio))
  }
  return Math.hypot(goal.x - officer.x, goal.y - officer.y) < 0.01
}

function moveOfficer(areas, officer, areaIndex, target, elapsedMs, chasing) {
  const area = areas[officer.area]
  const step = (chasing ? sprintSpeed : walkSpeed) * elapsedMs / 1000
  officer.pose = chasing ? 'sprint' : 'walk'
  if (officer.area === areaIndex) return walkTo(area, officer, constrain(area, target.x, target.y), step)
  const rightward = areaIndex > officer.area
  const edge = rightward ? 'right' : 'left'
  const goal = constrain(area, area.exits[edge], officer.y)
  if (!walkTo(area, officer, goal, step)) return false
  const nextArea = officer.area + (rightward ? 1 : -1)
  const destination = areas[nextArea]
  const entryX = rightward ? destination.left + 4 : destination.right - 4
  const entryY = transitionDepth(area, destination, goal.x, entryX, goal.y)
  Object.assign(officer, constrain(destination, entryX, entryY), { area: nextArea })
  return false
}

function sendHome(officer) {
  Object.assign(officer, { task: 'return', suspectId: undefined, combat: null })
}

export function stepCityPolice(game, elapsedMs, now) {
  const officer = game.police
  if (!officer) return
  if (officer.task === 'dying') {
    if (now >= officer.vanishesAt) game.police = null
    return
  }
  if (officer.task === 'attack') {
    if (now < officer.combat.endsAt) return
    sendHome(officer)
  }
  if (game.result && officer.task !== 'return') sendHome(officer)
  const areas = areasFor(game.mapId)
  if (officer.task === 'chase' || officer.task === 'observe') {
    const suspect = game.players.get(officer.suspectId)
    const stillHidden = officer.task === 'observe' && isLiving(suspect) && officer.area === suspect.area
      && concealed(game, suspect, officer.concealedOnArrival)
    if (stillHidden && now < officer.observeUntil) return
    if (!isLiving(suspect) || now >= officer.chaseUntil || stillHidden) {
      sendHome(officer)
    } else {
      officer.task = 'chase'
      const arriving = officer.area !== suspect.area
      if (arriving) {
        moveOfficer(areas, officer, suspect.area, suspect, elapsedMs, true)
        if (officer.area !== suspect.area) return
      }
      if (concealed(game, suspect, arriving)) {
        Object.assign(officer, { task: 'observe', pose: 'idle', observeUntil: now + observationMs, concealedOnArrival: arriving })
        return
      }
      if (!arriving && !inAttackRange(officer, suspect)) moveOfficer(areas, officer, suspect.area, suspect, elapsedMs, true)
      if (!inAttackRange(officer, suspect)) return
      const endsAt = now + animationDuration('police', 'attack')
      Object.assign(officer, { task: 'attack', pose: 'attack', suspectId: undefined,
        facing: Math.sign(suspect.x - officer.x) || officer.facing, combat: { startedAt: now, endsAt } })
      return suspect
    }
  }
  if (moveOfficer(areas, officer, officer.home, stationDoor(areas[officer.home]), elapsedMs, false)) game.police = null
}

export function wantedSeconds(game, actor, now) {
  const officer = game.police
  if (game.result || officer?.suspectId !== actor.id || !isLiving(actor)) return
  return Math.ceil(Math.max(0, (officer.task === 'observe' ? officer.observeUntil : officer.chaseUntil) - now) / 1000)
}
