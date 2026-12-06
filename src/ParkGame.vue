<script setup>
import { computed, nextTick, onMounted, onUnmounted, reactive, ref, watch } from 'vue'
import { areasFor, gameplayFeedbackMs, modelScaleAt } from '../shared/park.js'
import { combatCueFadeMs, equippedAttackRange, equippedStunRange, isFatalCue, killFlashMs,
  poisonBlink, poisonBlinkMs, respawnFadeMs, skillHoldMs, victimCueFadeAt } from '../shared/combat.js'
import { maxProfile, profileBarSize, profileBars, profileFill } from '../shared/profile.js'
import killedCueArt from '../assets/animation/killed/sprite_sheet.webp'
import bustedCueArt from '../assets/animation/busted/sprite_sheet.webp'
import stunnedCueArt from '../assets/animation/stunned/sprite_sheet.webp'
import actionsIcon from '../assets/images/controls/mobile/actions.webp'
import attackIcon from '../assets/images/controls/mobile/attack.webp'
import interactIcon from '../assets/images/controls/mobile/interact.webp'
import scoreboardIcon from '../assets/images/controls/mobile/scoreboard.webp'
import sprintIcon from '../assets/images/controls/mobile/sprint.webp'
import stunIcon from '../assets/images/controls/mobile/stun.webp'
import AudioSettings from './AudioSettings.vue'
import ArtPainting from './ArtPainting.vue'
import BasketballGame from './BasketballGame.vue'
import ControlGuide from './ControlGuide.vue'
import FiringRangeGame from './FiringRangeGame.vue'
import RankMatchResult from './RankMatchResult.vue'
import RankedStopVote from './RankedStopVote.vue'
import { mapName } from '../shared/lobbyRules.js'
import { isBasketballSpot } from '../shared/basketball.js'
import { isFiringRangeSpot } from '../shared/firingRange.js'
import { isArtSpot } from '../shared/parkActivity.js'
import './parkActivity.css'
import { createParkRenderer } from './parkRenderer.js'
import { createParkArtLoader } from './parkArtLoader.js'
import { nearestModel } from './parkPicking.js'
import { perkIcon, perkName } from './perkArt.js'
import { normalizePerkSlots, perkDescriptions } from '../shared/perks.js'
import { deployedUtilityIds, inventory, itemCooldownMs, itemSkillCooldownMs, knifeItem, matchInventoryIds } from '../shared/inventory.js'
import { inventoryIcon } from './inventoryArt.js'
import { flashbangFadeMs } from '../shared/smoke.js'

const audioSettings = defineModel('audioSettings', { type: Object, required: true })
const props = defineProps({
  state: Object,
  mapId: { type: String, default: 'park' },
  loadingId: String,
  loadingProgress: Object,
  ranked: Boolean,
  host: Boolean,
  playerId: { type: String, required: true },
  reconnecting: Boolean,
  screenBlocked: Boolean,
  input: { type: Function, required: true },
  command: { type: Function, required: true },
  leave: { type: Function, required: true },
  playSounds: { type: Function, required: true },
  getFireworksSceneTime: { type: Function, required: true },
})

const mapLabel = computed(() => mapName(props.mapId))
const artLoader = createParkArtLoader(props.mapId)
const stopVote = computed(() => props.state?.stopVote)
const exitLocked = computed(() => props.ranked && !props.host)
const actionSlots = ['Phone', 'Talk', 'Dance', 'Scream', null, null]
const inventorySlots = computed(() => (props.state?.inventory ?? matchInventoryIds).map((id) => [id, inventory[id]]))
const playerNameColors = {
  blue: '#0169fd', green: '#20fb63', orange: '#fd6e00', purple: '#9800fd', red: '#fd0000', yellow: '#fddb00',
}
const hitmanColumns = [
  { key: 'score', label: 'Score' },
  { key: 'kills', label: 'Kills' },
  { key: 'deaths', label: 'Deaths' },
  { key: 'penalties', label: 'Penalties' },
]
const equippedItem = computed(() => props.state?.equippedItem === undefined ? 'fist' : props.state.equippedItem)
const equippedPerks = computed(() => normalizePerkSlots(props.state?.perks))
const slotTooltip = ref(null)
let slotHoldTimer
let slotTouch
const intimidated = computed(() => props.state?.intimidatedUntil > props.state?.serverTime)
const touchLandscape = window.matchMedia('(hover: none) and (any-pointer: coarse) and (orientation: landscape)')
const mobileLandscape = ref(touchLandscape.matches)
const touchMelee = computed(() => mobileLandscape.value && inventory[equippedItem.value]?.type.sub === 'melee')
const deployingUtility = computed(() => deployedUtilityIds.includes(equippedItem.value))
const currentAttackRange = computed(() => equippedAttackRange(equippedItem.value, props.state?.area, props.state?.perks, props.mapId))
const currentStunRange = computed(() => equippedStunRange(equippedItem.value, props.state?.area, props.state?.perks, props.mapId))
const cooldownItems = Object.keys({ ...itemSkillCooldownMs, ...itemCooldownMs })
const itemCooldownSweeps = reactive({})
const skillCooldownSweeps = reactive({})
const cooldownSeconds = reactive({})
const itemOnCooldown = computed(() => itemCooldownSweeps[equippedItem.value] > 0)
const skillProgress = ref(0)
const chargingItem = computed(() => props.state?.skillActivation?.itemId)
const skillDisarming = computed(() => props.state?.skillActivation?.disarmAt != null)
const equippedSkillProgress = computed(() => chargingItem.value === equippedItem.value ? skillProgress.value : 0)
const skillArmed = computed(() => equippedSkillProgress.value === 1
  || (skillDisarming.value && equippedSkillProgress.value > 0))
const skillOutlineStyle = computed(() => ({ '--skill-sweep': `${skillProgress.value * 360}deg` }))
const knifeSkillArmed = computed(() => equippedItem.value === knifeItem && skillArmed.value)
let skillHoldSource = null
let touchAttackPointer = null
let touchSkillHoldStartedAt = null
const itemsDisabled = computed(() => props.state?.penaltyUntil != null)
const victimCueArt = { killed: killedCueArt, busted: bustedCueArt, stunned: stunnedCueArt }
const victimCueLabels = { killed: 'Killed', busted: 'Busted', stunned: 'Stunned' }
const loadedCueArt = reactive({})
const cueKind = computed(() => props.state?.victimCue?.kind)
const cueUrl = computed(() => loadedCueArt[cueKind.value])
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)')
const idleSprites = import.meta.glob('../assets/gameplay/*-idle.webp', { eager: true, import: 'default', query: '?url' })
const pressed = new Set()
const joystick = ref({ x: 0, y: 0 })
let joystickPointer = null
let sprintPointer = null
const movement = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ShiftLeft'])
const canvas = ref(null)
const overheadPrompt = ref(null)
const victimCueElement = ref(null)
const artReady = ref(false)
const loadedImages = ref(0)
const totalImages = ref(0)
const penaltyActive = ref(false)
const penaltyStrength = ref(0)
const wanted = computed(() => props.state?.wantedSeconds > 0)
const flashOpacity = ref(0)
const poisonEdgeVisible = ref(false)
const heartbeatOpacity = ref(0)
const stunnedView = ref(false)
const smudgeWidth = computed(() => stunnedView.value ? 5.5 : 3.2 * penaltyStrength.value)
const killerCredit = computed(() => {
  const cue = props.state?.victimCue
  if (cue?.kind !== 'killed' || !cue.killerName) return ''
  return cue.accidentalTearGas ? `by ${cue.killerName} using tear gas...accidentally` : `By ${cue.killerName}`
})
const respawnCurtain = ref(null)
const loadError = ref('')
const loadingNotice = computed(() => {
  if (loadError.value) return loadError.value
  if (props.reconnecting) return 'Reconnecting…'
  if (!artReady.value) {
    const progress = totalImages.value ? ` · ${loadedImages.value}/${totalImages.value}` : ''
    return `Loading ${mapLabel.value}${progress}`
  }
  const players = props.loadingProgress
  return players ? `Waiting for players · ${players.ready}/${players.total} ready` : `Loading ${mapLabel.value}`
})
const pauseError = ref('')
const gameplayNotice = ref(null)
const pauseScreen = ref(null)
const pauseDialog = ref(null)
const controlsHeading = ref(null)
const playerListOpen = ref(null)
const scoreboardButton = ref(null)
const scoreboardCloseButton = ref(null)
const actionsOpen = ref(false)
const actionsDialog = ref(null)
const resumeButton = ref(null)
const settingsButton = ref(null)
const controlsButton = ref(null)
const settingsPanel = ref(null)
const exiting = ref(false)
const focusPanel = ref(null)
const mapAreas = computed(() => areasFor(props.mapId))
const area = computed(() => mapAreas.value[props.state?.area])
const matchClock = computed(() => {
  const state = props.state
  if (!state || !Number.isFinite(state.matchEndsAt) || state.matchEnded) return null
  const seconds = Math.max(0, Math.ceil((state.matchEndsAt - state.serverTime) / 1000))
  return `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`
})
const winners = computed(() => props.state?.result?.winners ?? [])
const singleWinner = computed(() => winners.value.length === 1 ? winners.value[0] : null)
const stamina = computed(() => props.state?.stamina ?? 100)
const profile = computed(() => props.state?.profile ?? profileBarSize)
const profileFills = computed(() => Array.from({ length: profileBars }, (_, index) => profileFill(profile.value, index)))
const profileLabel = computed(() => profile.value >= maxProfile ? 'Max' : `${Math.floor(profile.value * 10) / 10}%`)
const target = computed(() => props.state?.target ?? null)
const targetSearching = computed(() => props.state?.targetReadyAt != null)
const purplePortrait = ref(null)
const targetSprite = computed(() => {
  const color = target.value?.color
  if (color === 'purple' && purplePortrait.value) return purplePortrait.value
  return color ? idleSprites[`../assets/gameplay/${color}-idle.webp`] : null
})
const spot = computed(() => area.value?.spots.find(({ id }) => id === props.state?.spotId))
const hidden = computed(() => props.state?.mode === 'hide')
const hideCooldown = computed(() => !hidden.value && spot.value?.hiding
  ? Math.ceil((props.state.hidingCooldownMs ?? 0) / 1000) : 0)
const inspecting = computed(() => props.state?.mode === 'inspect' && spot.value)
const playingActivity = computed(() => Boolean(props.state?.basketball || props.state?.firingRange
  || props.state?.artRevision != null))
const alive = computed(() => props.state?.life === 'alive')
const blackout = computed(() => ['dying', 'respawning'].includes(props.state?.life))
const canAct = computed(() => alive.value && !stopVote.value && !props.state?.matchEnded && !playingActivity.value && playerListOpen.value !== 'touch'
  && !['combat', 'consume'].includes(props.state?.mode))
const canEquip = computed(() => canAct.value && artReady.value && !props.screenBlocked && !props.reconnecting
  && !pauseScreen.value && !actionsOpen.value)
const canMove = computed(() => canAct.value && ['free', 'action'].includes(props.state?.mode))
const movementBlocked = computed(() => props.screenBlocked || props.reconnecting || !artReady.value || !canMove.value
  || Boolean(pauseScreen.value) || actionsOpen.value)
const canFight = computed(() => canEquip.value && !itemsDisabled.value)
const canAttack = computed(() => canFight.value && !itemOnCooldown.value && equippedItem.value
  && (deployingUtility.value || !props.state?.flashExposure?.length))
const canStun = computed(() => canFight.value && !props.state?.flashExposure?.length && !props.state?.smokeObscured)
const hasActiveItemSkill = computed(() => inventory[equippedItem.value]?.active_skill?.type === 'active')
const canChargeSkill = computed(() => canAttack.value && hasActiveItemSkill.value && !skillCooldownSweeps[equippedItem.value])
const meleeTargetId = computed(() => {
  if (!touchMelee.value || !canAttack.value || knifeSkillArmed.value || props.state.smokeObscured) return null
  const { actors } = props.state
  const local = actors.find(({ id }) => id === props.playerId)
  return nearestModel(actors, local, currentAttackRange.value)
})
const stunTargetId = computed(() => {
  if (!mobileLandscape.value || !equippedItem.value || touchMelee.value || !canStun.value) return null
  const { actors } = props.state
  const local = actors.find(({ id }) => id === props.playerId)
  return nearestModel(actors, local, currentStunRange.value)
})
const lifecycleNotice = computed(() => {
  if (props.state?.result || isFatalCue(props.state?.victimCue)) return null
  if (props.state?.respawnMs) return `Respawning in ${Math.ceil(props.state.respawnMs / 1000)}s`
  if (props.state?.spectating) return 'Spectating'
  if (props.state && !alive.value) return 'You were eliminated.'
  return null
})
const prompt = computed(() => {
  if (!canAct.value) return null
  switch (props.state?.mode) {
    case 'hide': return `Leave hiding · ${Math.ceil(props.state.hidingMs / 1000)}s`
    case 'sit': return 'Stand up'
    case 'dance': return 'Stop dancing'
    case 'inspect': return 'Close'
    default: {
      const nearby = spot.value
      if (!nearby) return props.state?.mode === 'action' ? 'Stop action' : null
      if (nearby.hiding) return hideCooldown.value ? `Hide available in ${hideCooldown.value}s` : 'Hide'
      if (nearby.consumptionPose === 'drink') return 'Drink'
      if (nearby.consumptionPose === 'consume') return nearby.consumable ? nearby.name : 'Eat'
      if (nearby.type.main === 'sitting') return 'Sit'
      if (nearby.type.sub === 'music') return 'Dance'
      if (isBasketballSpot(nearby)) return 'Play basketball'
      if (isFiringRangeSpot(nearby)) return 'Play firing range'
      if (isArtSpot(nearby)) return 'Paint'
      return 'Inspect'
    }
  }
})

let draw
let frameId
let noticeTimeout
let repeatInput
let disposed = false
let fadedForeground = 0
let activeCommand = false
let pointer = null
let hoveredActorId = null
let smokeViewOpacity = 0
let heartbeatPhase = 0
let lastHeartbeatFrame
let lastDamageBeat
let lastNotTargetFeedbackAt = -Infinity
let pausedAt
let pausedDuration = 0

function sceneTime(now = performance.now()) {
  return (pausedAt ?? now) - pausedDuration
}

function transmit() {
  const x = Number(pressed.has('KeyD')) - Number(pressed.has('KeyA'))
  const y = Number(pressed.has('KeyS')) - Number(pressed.has('KeyW'))
  const axes = x || y ? { x, y } : joystick.value
  const inDeadZone = Math.hypot(axes.x, axes.y) < 0.15
  const blocked = movementBlocked.value
  props.input({
    x: blocked || inDeadZone ? 0 : axes.x,
    y: blocked || inDeadZone ? 0 : axes.y,
    sprint: !blocked && (pressed.has('ShiftLeft') || sprintPointer !== null),
  })
}

function release() {
  pointer = null
  hoveredActorId = null
  releaseMovement()
  clearTouchAttack()
  endSkillHold()
}

function clearHeldControls() {
  playerListOpen.value = null
  clearSlotTooltip()
  release()
}

function showSlotTooltip(slot, name, effect) {
  const rect = slot.getBoundingClientRect()
  const inHud = Boolean(slot.closest('.park-hud'))
  slotTooltip.value = { name, effect, x: rect.left + rect.width / 2,
    edge: inHud ? 'top' : 'bottom', offset: inHud ? rect.bottom + 8 : window.innerHeight - rect.top + 8 }
}

function clearSlotTooltip() {
  clearTimeout(slotHoldTimer)
  slotTouch = null
  slotTooltip.value = null
}

function hoverSlot(event, name, effect) {
  if (event.pointerType === 'mouse') showSlotTooltip(event.currentTarget, name, effect)
}

function focusSlot(event, name, effect) {
  if (event.currentTarget.matches(':focus-visible')) showSlotTooltip(event.currentTarget, name, effect)
}

function startSlotHold(event, name, effect) {
  if (event.pointerType !== 'touch' || slotTouch) return
  event.preventDefault()
  const slot = event.currentTarget
  slot.setPointerCapture(event.pointerId)
  slotTouch = { id: event.pointerId, x: event.clientX, y: event.clientY, held: false, moved: false }
  slotHoldTimer = setTimeout(() => {
    slotTouch.held = true
    showSlotTooltip(slot, name, effect)
  }, 450)
}

function moveSlotHold(event) {
  if (event.pointerId === slotTouch?.id && Math.hypot(event.clientX - slotTouch.x, event.clientY - slotTouch.y) > 10) {
    slotTouch.moved = true
    clearTimeout(slotHoldTimer)
    slotTooltip.value = null
  }
}

function endSlotHold(event) {
  if (event.pointerId !== slotTouch?.id) return false
  const inspected = slotTouch.held || slotTouch.moved
  clearSlotTooltip()
  return inspected
}

function tapInventorySlot(event, itemId) {
  if (!endSlotHold(event) && isTouchReleaseInButton(event)) equipItem(itemId)
}

function releaseMovement() {
  pressed.clear()
  joystickPointer = null
  joystick.value = { x: 0, y: 0 }
  sprintPointer = null
  transmit()
}

function showGameplayNotice(text) {
  if (disposed) return
  clearTimeout(noticeTimeout)
  gameplayNotice.value = { text, startedAt: sceneTime() }
  noticeTimeout = setTimeout(() => { gameplayNotice.value = null }, gameplayFeedbackMs)
}

async function interact() {
  if (pauseScreen.value || actionsOpen.value || stopVote.value || activeCommand || props.reconnecting
    || hideCooldown.value || (!prompt.value && !playingActivity.value)) return
  activeCommand = true
  release()
  try {
    await props.command('interact')
  } catch (failure) {
    showGameplayNotice(failure.message)
  } finally {
    activeCommand = false
  }
}

function shootBasketball(launch) {
  return props.command('basketball_shot', { launch })
}

function lockFiringRange(aimedAt) {
  return props.command('firing_range_lock', { aimedAt })
}

function closeActions() {
  if (!actionsOpen.value) return
  actionsDialog.value.close()
  actionsOpen.value = false
  if (inspecting.value) focusPanel.value?.focus()
  else refocus()
}

function toggleActions() {
  if (actionsOpen.value) {
    closeActions()
    return
  }
  if (!canAct.value || !artReady.value || props.reconnecting || pauseScreen.value) return
  actionsOpen.value = true
  clearHeldControls()
  actionsDialog.value.showModal()
}

async function equipItem(itemId) {
  if (itemId === equippedItem.value || activeCommand || !canEquip.value) return
  activeCommand = true
  try {
    await props.command('equip_item', { itemId })
  } catch (failure) {
    showGameplayNotice(failure.message)
  } finally {
    activeCommand = false
  }
}

function cycleInventory(step) {
  const available = inventorySlots.value.map(([id]) => id).filter(Boolean)
  if (!available.length) return
  const current = available.indexOf(equippedItem.value)
  const next = (current + step + available.length) % available.length
  equipItem(available[next])
}

function isTouchReleaseInButton(event) {
  if (event.pointerType !== 'touch') return false
  const { left, right, top, bottom } = event.currentTarget.getBoundingClientRect()
  return event.clientX >= left && event.clientX <= right && event.clientY >= top && event.clientY <= bottom
}

function preventContextMenu(event) {
  if (!pauseScreen.value && !actionsOpen.value) event.preventDefault()
}

async function selectAction(label) {
  if (!actionsOpen.value || !canAct.value || activeCommand || props.reconnecting) return
  activeCommand = true
  closeActions()
  try {
    await props.command('play_action', { action: label.toLowerCase() })
  } catch (failure) {
    showGameplayNotice(failure.message)
  } finally {
    activeCommand = false
  }
}

function pointAt(event) {
  const rect = canvas.value.getBoundingClientRect()
  return { x: event.clientX - rect.left, y: event.clientY - rect.top }
}

function hover(event) {
  pointer = pointAt(event)
}

function clearHover() {
  pointer = null
  hoveredActorId = null
}

function attack(event) {
  const useSkill = knifeSkillArmed.value
  if (event.button !== 0 || !canAttack.value || activeCommand || (touchMelee.value && !useSkill)) return
  if (deployingUtility.value) {
    performAttack()
    return
  }
  if ((!currentAttackRange.value && !useSkill) || props.state.smokeObscured) return
  pointer = pointAt(event)
  const { attackId } = draw(props.state, sceneTime(), props.playerId, {
    pointer, pickAttack: true, attackRange: currentAttackRange.value, aimingKnife: useSkill,
  })
  if (attackId) performAttack(attackId, useSkill)
}

function attackClosest() {
  if (meleeTargetId.value && !activeCommand) performAttack(meleeTargetId.value, false, true)
}

function stun(event) {
  if (event.button !== 2 || mobileLandscape.value || !canStun.value || activeCommand) return
  pointer = pointAt(event)
  const { attackId } = draw(props.state, sceneTime(), props.playerId, {
    pointer, pickAttack: true, attackRange: currentStunRange.value,
  })
  if (attackId) performCombat('stun', { actorId: attackId })
}

function stunClosest() {
  if (stunTargetId.value && !activeCommand) performCombat('stun', { actorId: stunTargetId.value })
}

function startSkillHold(source) {
  if (!canChargeSkill.value || skillHoldSource !== null || activeCommand) return false
  skillHoldSource = source
  props.command('begin_item_skill').catch((failure) => showGameplayNotice(failure.message))
  return true
}

function endSkillHold(source = skillHoldSource) {
  if (skillHoldSource === null || skillHoldSource !== source) return
  skillHoldSource = null
  props.command('end_item_skill').catch(() => {})
}

function startTouchAttack(event) {
  if (event.pointerType !== 'touch' || event.button !== 0 || touchAttackPointer !== null) return
  event.currentTarget.setPointerCapture(event.pointerId)
  touchAttackPointer = event.pointerId
  touchSkillHoldStartedAt = startSkillHold('touch') ? performance.now() : null
}

function clearTouchAttack() {
  touchAttackPointer = null
  touchSkillHoldStartedAt = null
  endSkillHold('touch')
}

function cancelTouchAttack(event) {
  if (event.pointerId === touchAttackPointer) clearTouchAttack()
}

function finishTouchAttack(event) {
  if (event.pointerId !== touchAttackPointer) return
  const completedHold = touchSkillHoldStartedAt !== null && performance.now() - touchSkillHoldStartedAt >= skillHoldMs
  clearTouchAttack()
  if (!completedHold && !skillArmed.value && isTouchReleaseInButton(event)) attackClosest()
}

function performAttack(actorId, useSkill, allowMeleeStun = false) {
  const itemId = equippedItem.value
  if (deployingUtility.value) return performCombat('use_utility', { itemId })
  return performCombat('attack', { actorId, itemId, useSkill, allowMeleeStun })
}

async function performCombat(type, payload) {
  activeCommand = true
  releaseMovement()
  refocus()
  try {
    await props.command(type, payload)
  } catch (failure) {
    showGameplayNotice(failure.message)
  } finally {
    activeCommand = false
  }
}

function selectSpectatorArea(event) {
  const field = event.currentTarget
  const nextArea = Number(field.value)
  field.value = String(props.state.area)
  watchArea(nextArea)
}

async function watchArea(nextArea) {
  if (!props.state?.spectating || props.state.result || !mapAreas.value[nextArea] || nextArea === props.state.area
    || activeCommand || pauseScreen.value || stopVote.value || props.reconnecting) return
  activeCommand = true
  try {
    await props.command('spectate_area', { area: nextArea })
  } catch (failure) {
    showGameplayNotice(failure.message)
  } finally {
    activeCommand = false
  }
}

async function toggleTouchScoreboard() {
  if (playerListOpen.value === 'touch') {
    playerListOpen.value = null
    await nextTick()
    scoreboardButton.value?.focus({ preventScroll: true })
    return
  }
  if (!props.state || props.state.matchEnded || props.reconnecting || pauseScreen.value || stopVote.value
    || actionsOpen.value || playingActivity.value) return
  clearHeldControls()
  playerListOpen.value = 'touch'
  await nextTick()
  scoreboardCloseButton.value?.focus({ preventScroll: true })
}

function keyDown(event) {
  if (!props.state || props.loadingId || stopVote.value || props.screenBlocked || props.state.result || playingActivity.value) return
  if (event.code === 'KeyP' && !event.repeat) {
    event.preventDefault()
    openPause()
    return
  }
  if (playerListOpen.value === 'touch') {
    if (event.code === 'Escape') {
      event.preventDefault()
      toggleTouchScoreboard()
    }
    return
  }
  if (pauseScreen.value) return
  if (props.state?.spectating && !actionsOpen.value && !playerListOpen.value
    && !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey
    && (event.code === 'ArrowLeft' || event.code === 'ArrowRight')) {
    event.preventDefault()
    if (!event.repeat) watchArea(props.state.area + (event.code === 'ArrowLeft' ? -1 : 1))
    return
  }
  if (event.code === 'Tab' && !actionsOpen.value && props.state && !props.reconnecting
    && !event.shiftKey && !event.ctrlKey && !event.metaKey && !event.altKey) {
    event.preventDefault()
    if (!event.repeat) playerListOpen.value = 'hold'
    return
  }
  if (event.code === 'KeyF') {
    event.preventDefault()
    if (!event.repeat) toggleActions()
    return
  }
  if (actionsOpen.value) return
  if (event.code === 'KeyG' && hasActiveItemSkill.value && !event.ctrlKey && !event.metaKey && !event.altKey) {
    event.preventDefault()
    if (!event.repeat) startSkillHold('keyboard')
    return
  }
  const itemId = /^Digit[1-4]$/.test(event.code) ? inventorySlots.value[Number(event.code.at(-1)) - 1]?.[0] : null
  if (itemId && !event.ctrlKey && !event.metaKey && !event.altKey) {
    event.preventDefault()
    if (!event.repeat) equipItem(itemId)
    return
  }
  if (movement.has(event.code)) {
    event.preventDefault()
    if (event.repeat) return
    pressed.add(event.code)
    transmit()
  } else if (event.code === 'KeyE' && !event.repeat) {
    event.preventDefault()
    interact()
  }
}

function keyUp(event) {
  if (event.code === 'KeyG') {
    endSkillHold('keyboard')
    return
  }
  if (event.code === 'Tab') {
    if (playerListOpen.value === 'hold') playerListOpen.value = null
    return
  }
  if (!pressed.delete(event.code)) return
  event.preventDefault()
  transmit()
}

function startJoystick(event) {
  if (movementBlocked.value || joystickPointer !== null || event.button !== 0) return
  event.currentTarget.setPointerCapture(event.pointerId)
  joystickPointer = event.pointerId
  moveJoystick(event)
}

function moveJoystick(event) {
  if (joystickPointer !== event.pointerId) return
  const { left, top, width, height } = event.currentTarget.getBoundingClientRect()
  const x = event.clientX - left - width / 2
  const y = event.clientY - top - height / 2
  const radius = Math.max(width * 0.3, Math.hypot(x, y))
  joystick.value = { x: x / radius, y: y / radius }
  transmit()
}

function releaseJoystick(event) {
  if (joystickPointer !== event.pointerId) return
  joystickPointer = null
  joystick.value = { x: 0, y: 0 }
  transmit()
}

function holdSprint(event) {
  if (movementBlocked.value || sprintPointer !== null || event.button !== 0) return
  event.currentTarget.setPointerCapture(event.pointerId)
  sprintPointer = event.pointerId
  transmit()
}

function releaseSprint(event) {
  if (sprintPointer !== event.pointerId) return
  sprintPointer = null
  transmit()
}

function refocus() {
  canvas.value?.focus({ preventScroll: true })
}

watch(inspecting, (value, previous) => {
  if (pauseScreen.value || actionsOpen.value) return
  if (value) focusPanel.value?.focus()
  else if (previous) refocus()
}, { flush: 'post' })

watch(playingActivity, (value) => {
  if (value) clearHeldControls()
  else refocus()
}, { flush: 'post' })

watch(() => props.reconnecting, (value) => {
  if (value) {
    closeActions()
    clearHeldControls()
  }
})
watch(() => props.screenBlocked, (value) => { if (value) clearHeldControls() })
watch(canAct, (value) => {
  if (value) return
  closeActions()
})
watch(canMove, (value) => { if (!value) releaseMovement() })
watch(equippedItem, clearTouchAttack)
watch(() => touchMelee.value && canAttack.value, (available) => { if (!available) clearTouchAttack() })
watch(() => props.state?.matchEnded, (value) => { if (value) clearHeldControls() })
watch(() => Boolean(stopVote.value), async (open) => {
  if (open) {
    pausedAt = performance.now()
    if (pauseDialog.value?.open) pauseDialog.value.close()
    pauseScreen.value = null
    closeActions()
    clearHeldControls()
  } else if (pausedAt != null) {
    pausedDuration += performance.now() - pausedAt
    pausedAt = undefined
    await nextTick()
    if (!playingActivity.value && !props.state?.result) {
      if (inspecting.value) focusPanel.value?.focus()
      else refocus()
    }
  }
}, { immediate: true })

watch([artReady, loadError, () => props.loadingId, () => props.reconnecting],
  ([ready, error, loadingId, reconnecting], _, onCleanup) => {
    if (!loadingId || reconnecting || (!ready && !error)) return
    let active = true
    let retry
    onCleanup(() => {
      active = false
      clearTimeout(retry)
    })
    async function report() {
      try {
        await props.command(error ? 'map_failed' : 'map_ready', { loadingId })
      } catch {
        if (active) retry = setTimeout(report, 750)
      }
    }
    report()
  })

function loadCue(kind, urgent) {
  if (!victimCueArt[kind] || loadedCueArt[kind]) return
  artLoader.cue(victimCueArt[kind], urgent).then((url) => {
    if (!disposed) loadedCueArt[kind] = url
  }).catch((error) => {
    if (!disposed) console.warn(`Optional ${kind} artwork did not load.`, error)
  })
}

watch([artReady, () => Boolean(props.state && !props.loadingId)], ([ready, playing]) => {
  if (ready && playing) for (const kind of Object.keys(victimCueArt)) loadCue(kind, kind === cueKind.value)
})
watch(cueKind, (kind) => {
  if (artReady.value) loadCue(kind, true)
})
watch(() => Boolean(props.state?.result), (showWinner) => {
  if (!showWinner) return
  if (pauseDialog.value?.open) pauseDialog.value.close()
  pauseScreen.value = null
  playerListOpen.value = null
})

async function openPause() {
  if (!props.state || props.loadingId || stopVote.value || pauseScreen.value || props.state.result) return
  closeActions()
  pauseScreen.value = 'pause'
  pauseError.value = ''
  clearHeldControls()
  pauseDialog.value.showModal()
  await nextTick()
  resumeButton.value?.focus()
}

function resume() {
  if (exiting.value) return
  pauseScreen.value = null
  pauseDialog.value.close()
  if (inspecting.value) focusPanel.value?.focus()
  else refocus()
}

async function openPauseSettings() {
  pauseScreen.value = 'settings'
  await nextTick()
  settingsPanel.value?.focusHeading()
}

async function openPauseControls() {
  pauseScreen.value = 'controls'
  await nextTick()
  controlsHeading.value?.focus({ preventScroll: true })
}

async function backToPause() {
  const trigger = pauseScreen.value === 'controls' ? controlsButton : settingsButton
  pauseScreen.value = 'pause'
  await nextTick()
  trigger.value?.focus()
}

function cancelPause() {
  if (pauseScreen.value === 'settings' || pauseScreen.value === 'controls') backToPause()
  else resume()
}

async function exitGame() {
  if (exiting.value || props.reconnecting) return
  exiting.value = true
  pauseError.value = ''
  release()
  try {
    await props.leave()
  } catch (failure) {
    pauseError.value = failure.message
  } finally {
    exiting.value = false
  }
}

async function exitFromPause() {
  if (!props.ranked) return exitGame()
  if (exitLocked.value || exiting.value || props.reconnecting) return
  exiting.value = true
  pauseError.value = ''
  try {
    await props.command('begin_stop_vote')
  } catch (failure) {
    pauseError.value = failure.message
  } finally {
    exiting.value = false
  }
}

function updateThreatEffects(now, serverNow, self, notTargetFeedbackAt) {
  const sounds = []
  const interval = props.reconnecting ? null : props.state.heartbeatIntervalMs
  if (interval) {
    const phase = heartbeatPhase + (now - (lastHeartbeatFrame ?? now)) / interval
    if (lastHeartbeatFrame == null || phase >= 1) sounds.push({ kind: 'heartbeat', maxDurationMs: interval })
    lastHeartbeatFrame = now
    heartbeatPhase = phase % 1
    heartbeatOpacity.value = reducedMotion.matches ? 1 : Math.max(0, 1 - heartbeatPhase / 0.34)
  } else {
    lastHeartbeatFrame = undefined
    heartbeatPhase = 0
    heartbeatOpacity.value = 0
  }

  poisonEdgeVisible.value = poisonBlink(self, serverNow, reducedMotion.matches)
  if (props.reconnecting) return
  if (poisonBlink(self, serverNow, false)) {
    const cycle = poisonBlinkMs * 2
    const beat = self.poisonedAt + Math.floor((serverNow - self.poisonedAt) / cycle) * cycle
    if (beat !== lastDamageBeat) {
      sounds.push({ kind: 'blowgun-damage', maxDurationMs: cycle })
      lastDamageBeat = beat
    }
  }
  if (notTargetFeedbackAt > lastNotTargetFeedbackAt) {
    sounds.push({ kind: 'blowgun-not-target' })
    lastNotTargetFeedbackAt = notTargetFeedbackAt
  }
  if (sounds.length) props.playSounds(sounds)
}

function render(frameTime) {
  if (props.state && !stopVote.value) {
    const now = sceneTime(frameTime)
    const label = overheadPrompt.value
    const canPoint = canAttack.value && (!touchMelee.value || knifeSkillArmed.value)
      || canStun.value && !mobileLandscape.value
    const { faded, head, hoveredId, serverNow, feedbackTop, notTargetFeedbackAt, smokeOpacity = 0,
      penaltyActive: penalized = false, penaltyStrength: strength = 0 } =
      draw(props.state, now, props.playerId, {
        showPrompt: Boolean(label),
        pointer: canPoint ? pointer : null,
        gameplayNotice: gameplayNotice.value,
        attackRange: Math.max(canAttack.value ? currentAttackRange.value : 0,
          canStun.value && !mobileLandscape.value ? currentStunRange.value : 0),
        meleeTargetId: meleeTargetId.value ?? stunTargetId.value,
        aimingKnife: knifeSkillArmed.value,
      })
    const activation = props.state.skillActivation
    const filledSkillMs = activation?.disarmAt != null ? activation.disarmAt - serverNow
      : activation ? serverNow - activation.startedAt : 0
    skillProgress.value = Math.max(0, Math.min(1, filledSkillMs / skillHoldMs))
    for (const item of cooldownItems) {
      const itemRemaining = Math.max(0, (props.state.itemReadyAt?.[item] ?? serverNow) - serverNow)
      const skillRemaining = Math.max(0, (props.state.skillReadyAt?.[item] ?? serverNow) - serverNow)
      const itemDuration = props.state.cooldownDurationMs?.[item] ?? itemCooldownMs[item] ?? 1
      const skillDuration = props.state.skillCooldownDurationMs?.[item] ?? itemSkillCooldownMs[item] ?? 1
      itemCooldownSweeps[item] = Math.ceil(Math.min(1, itemRemaining / itemDuration) * 360)
      skillCooldownSweeps[item] = Math.ceil(Math.min(1, skillRemaining / skillDuration) * 360)
      cooldownSeconds[item] = Math.ceil(Math.max(itemRemaining, skillRemaining) / 1000)
    }
    const self = props.state.actors.find(({ id }) => id === props.playerId)
    updateThreatEffects(now, serverNow, self, notTargetFeedbackAt)
    penaltyActive.value = penalized
    penaltyStrength.value = strength
    flashOpacity.value = Math.max(0, ...(props.state.flashExposure ?? []).map(({ intensity, endsAt }) =>
      intensity * Math.max(0, Math.min(1, (endsAt - serverNow) / flashbangFadeMs))))
    fadedForeground = faded
    smokeViewOpacity = smokeOpacity
    hoveredActorId = hoveredId
    canvas.value.style.cursor = hoveredId && canAct.value ? 'pointer' : 'default'
    if (label && head) {
      const inset = 5
      const x = Math.max(inset, Math.min(
        canvas.value.clientWidth - label.offsetWidth - inset,
        head.x - label.offsetWidth / 2,
      ))
      const promptBottom = Math.min(head.y - 8, (feedbackTop ?? Infinity) - 4)
      const y = Math.max(inset, promptBottom - label.offsetHeight)
      label.style.transform = `translate3d(${x}px, ${y}px, 0)`
      label.style.visibility = 'visible'
    } else if (label) {
      label.style.visibility = 'hidden'
    }
    const cue = props.state.victimCue
    const fadeAt = cue ? victimCueFadeAt(cue) : 0
    stunnedView.value = !blackout.value && cue?.kind === 'stunned' && serverNow < fadeAt
    const cueElement = victimCueElement.value
    if (cue && cueElement) {
      const age = Math.max(0, serverNow - cue.startedAt)
      const opacity = Math.max(0, Math.min(1, (fadeAt + combatCueFadeMs - serverNow) / combatCueFadeMs))
      if (cue.kind === 'busted') {
        // The supplied GIF runs through sixteen 50 ms frames. Hold its readable title pose afterward.
        const frame = reducedMotion.matches || age >= 800 ? 11 : Math.floor(age / 50)
        cueElement.style.backgroundPosition = `${(frame % 4) * 100 / 3}% ${Math.floor(frame / 4) * 100 / 3}%`
      } else {
        const frame = reducedMotion.matches ? 2 : Math.min(2, Math.floor(age / 100))
        cueElement.style.backgroundPosition = `${frame * 50}% center`
      }
      cueElement.style.opacity = opacity
      cueElement.style.visibility = opacity > 0 ? 'visible' : 'hidden'
    }
    if (respawnCurtain.value) {
      const remaining = props.state.respawnedAt + respawnFadeMs - serverNow
      respawnCurtain.value.style.opacity = blackout.value ? '1' : Math.max(0, Math.min(1, remaining / respawnFadeMs))
    }
  }
  frameId = requestAnimationFrame(render)
}

function updateTouchLayout() {
  mobileLandscape.value = touchLandscape.matches
  clearSlotTooltip()
}

onMounted(async () => {
  refocus()
  touchLandscape.addEventListener('change', updateTouchLayout)
  window.addEventListener('keydown', keyDown)
  window.addEventListener('keyup', keyUp)
  window.addEventListener('blur', clearHeldControls)
  document.addEventListener('visibilitychange', clearHeldControls)
  repeatInput = window.setInterval(() => {
    if (pressed.size || joystickPointer !== null || sprintPointer !== null) transmit()
  }, 80)

  try {
    await artLoader.loadRequired((loaded, total) => {
      loadedImages.value = loaded
      totalImages.value = total
    })
    if (disposed) return
    purplePortrait.value = artLoader.atlas('purple-idle').image.toDataURL()
    draw = createParkRenderer(canvas.value, artLoader.atlas, props.getFireworksSceneTime, mapAreas.value)
    artReady.value = true
    frameId = requestAnimationFrame(render)
  } catch (error) {
    if (disposed) return
    artLoader.dispose()
    console.warn(`Could not prepare ${mapLabel.value} gameplay artwork.`, error)
    loadError.value = `${mapLabel.value} artwork could not load.`
  }
})

onUnmounted(() => {
  disposed = true
  artLoader.dispose()
  clearTimeout(noticeTimeout)
  clearSlotTooltip()
  release()
  cancelAnimationFrame(frameId)
  window.clearInterval(repeatInput)
  touchLandscape.removeEventListener('change', updateTouchLayout)
  window.removeEventListener('keydown', keyDown)
  window.removeEventListener('keyup', keyUp)
  window.removeEventListener('blur', clearHeldControls)
  document.removeEventListener('visibilitychange', clearHeldControls)
})

function readState() {
  return {
    screen: props.loadingId ? 'loading' : 'park',
    playerId: props.playerId,
    mapId: props.mapId,
    area: area.value?.id ?? null,
    artReady: artReady.value,
    stamina: stamina.value,
    profile: profile.value,
    score: props.state?.score,
    matchClock: matchClock.value,
    overtimeRound: props.state?.overtimeRound,
    playerList: playerListOpen.value ? props.state?.playerList ?? [] : null,
    combatFeedback: props.state?.combatFeedback,
    combatFeed: props.state?.combatFeed,
    stopVote: stopVote.value,
    crowdReacting: props.state?.crowdReacting ?? false,
    penaltyActive: penaltyActive.value,
    penaltyStrength: penaltyStrength.value,
    stunnedView: stunnedView.value,
    blackout: blackout.value,
    respawnedAt: props.state?.respawnedAt,
    penaltyUntil: props.state?.penaltyUntil,
    penaltyReason: props.state?.penaltyReason,
    wantedSeconds: props.state?.wantedSeconds,
    penaltyNotices: props.state?.penaltyNotices ?? [],
    victimCue: props.state?.victimCue,
    target: target.value,
    targetReadyAt: props.state?.targetReadyAt,
    life: props.state?.life,
    spectating: props.state?.spectating,
    respawnMs: props.state?.respawnMs,
    result: props.state?.result,
    rankResult: props.state?.rankResult,
    hoveredActorId,
    meleeTargetId: meleeTargetId.value,
    modelScale: area.value && modelScaleAt(area.value, props.state?.actors.find(({ id }) => id === props.playerId)?.y ?? 0),
    pause: pauseScreen.value,
    actionsOpen: actionsOpen.value,
    stunTargetId: stunTargetId.value,
    equippedItem: equippedItem.value,
    smokeObscured: props.state?.smokeObscured ?? false,
    smokeUntil: props.state?.smokeUntil ?? 0,
    smokeViewOpacity,
    smokeClouds: props.state?.smokeClouds ?? [],
    flashExposure: props.state?.flashExposure ?? [],
    flashbangs: props.state?.flashbangs ?? [],
    skillActivation: props.state?.skillActivation,
    skillProgress: skillProgress.value,
    cooldownSweeps: Object.fromEntries(cooldownItems.map((item) => [
      item, 360 - Math.max(itemCooldownSweeps[item] ?? 0, skillCooldownSweeps[item] ?? 0),
    ])),
    cooldownSeconds: { ...cooldownSeconds },
    poisonEdgeVisible: poisonEdgeVisible.value,
    heartbeatIntervalMs: props.state?.heartbeatIntervalMs,
    blowgunTraces: props.state?.blowgunTraces ?? [],
    rockThrows: props.state?.rockThrows ?? [],
    spearThrows: props.state?.spearThrows ?? [],
    mode: props.state?.mode,
    spot: spot.value?.name ?? null,
    consumption: props.state?.consumption,
    basketball: props.state?.basketball,
    firingRange: props.state?.firingRange,
    artRevision: props.state?.artRevision,
    hidingMs: props.state?.hidingMs,
    hidingCooldownMs: props.state?.hidingCooldownMs,
    actors: props.state?.actors ?? [],
    vehicles: props.state?.vehicles ?? [],
    fadedForeground,
    reconnecting: props.reconnecting,
  }
}

defineExpose({ readState })
</script>

<template>
  <main class="park-game" :class="{ 'park-penalized': penaltyStrength > 0, 'park-pov-stunned': stunnedView }"
    :style="{ '--penalty-grayscale': penaltyStrength }" @contextmenu="preventContextMenu">
    <header v-if="state && !loadingId" class="park-hud">
      <div class="park-profile">
        <div class="park-profile-track" role="meter" aria-labelledby="park-profile-label"
          aria-valuemin="0" :aria-valuemax="maxProfile" :aria-valuenow="profile" :aria-valuetext="profileLabel">
          <span v-for="(fill, index) in profileFills" :key="index" class="park-profile-segment">
            <span class="park-profile-fill" :style="{ transform: `scaleX(${fill})` }"></span>
          </span>
        </div>
        <span class="park-profile-label"><span id="park-profile-label">Profile Meter</span><span>{{ profileLabel }}</span></span>
        <span v-if="state?.score != null">Score {{ state.score }}</span>
      </div>
      <div class="park-area-heading">
        <h1>{{ area?.name ?? mapLabel }}</h1>
        <div v-if="matchClock" class="park-match-clock" role="timer">
          <span v-if="state.overtimeRound" class="park-overtime">Overtime {{ state.overtimeRound }}</span>
          <span>{{ matchClock }}</span>
        </div>
      </div>
      <div class="park-stamina">
        <span id="park-stamina-label">Stamina</span>
        <div id="park-stamina" class="park-stamina-track" role="meter" aria-labelledby="park-stamina-label"
          aria-valuemin="0" aria-valuemax="100" :aria-valuenow="stamina">
          <span class="park-stamina-fill" :style="{ transform: `scaleX(${stamina / 100})` }"></span>
        </div>
      </div>
      <div class="park-hud-right">
        <button type="button" class="glass-button park-button park-hud-pause" aria-keyshortcuts="P"
          aria-label="Pause" title="Pause" :disabled="Boolean(state?.result)" @click="openPause">
          <svg class="park-control-icon" viewBox="0 0 24 24" aria-hidden="true">
            <path d="M10 3h4l.6 2.4 1.6.9 2.4-.7 2 3.4-1.8 1.7v2.6l1.8 1.7-2 3.4-2.4-.7-1.6.9L14 21h-4l-.6-2.4-1.6-.9-2.4.7-2-3.4 1.8-1.7v-2.6L3.4 9l2-3.4 2.4.7 1.6-.9z" />
            <circle cx="12" cy="12" r="3" />
          </svg>
        </button>
        <div v-show="mobileLandscape" id="park-hud-perks"></div>
        <section class="park-target" aria-label="Target">
          <div class="park-target-text">
            <span v-if="target">Kill</span>
            <strong>{{ targetSearching ? 'Searching…' : target?.name ?? 'No target' }}</strong>
          </div>
          <div class="park-target-frame" aria-hidden="true">
            <span v-if="targetSearching" class="park-target-static"></span>
            <img v-else-if="targetSprite" :src="targetSprite" alt="" />
          </div>
        </section>
      </div>
    </header>

    <div class="park-stage">
      <svg class="park-effect-defs" width="0" height="0" aria-hidden="true" focusable="false">
        <defs>
          <filter id="park-pov-smudge" x="-10%" y="-10%" width="120%" height="120%" color-interpolation-filters="sRGB">
            <feGaussianBlur :stdDeviation="`${smudgeWidth} 0`" edgeMode="duplicate" />
          </filter>
          <filter id="park-target-noise" color-interpolation-filters="sRGB">
            <feTurbulence type="fractalNoise" baseFrequency="0.85" numOctaves="2" seed="9" />
            <feColorMatrix type="saturate" values="0" />
            <feComponentTransfer>
              <feFuncA type="linear" slope="0" intercept="1" />
            </feComponentTransfer>
          </filter>
          <filter id="park-intimidation-rim" color-interpolation-filters="sRGB">
            <feTurbulence type="fractalNoise" baseFrequency="0.014 0.036" numOctaves="3" seed="17" result="roughness" />
            <feDisplacementMap in="SourceGraphic" in2="roughness" scale="46" xChannelSelector="R" yChannelSelector="G" />
          </filter>
          <filter id="park-intimidation-grain" color-interpolation-filters="sRGB">
            <feTurbulence type="fractalNoise" baseFrequency="0.24 0.012" numOctaves="3" seed="13" result="scratches" />
            <feTurbulence type="fractalNoise" baseFrequency="0.72" numOctaves="2" seed="5" result="grain" />
            <feBlend in="scratches" in2="grain" mode="multiply" />
            <feColorMatrix type="saturate" values="0" />
            <feComponentTransfer>
              <feFuncR type="linear" slope="4" intercept="-1.3" />
              <feFuncG type="linear" slope="4" intercept="-1.3" />
              <feFuncB type="linear" slope="4" intercept="-1.3" />
              <feFuncA type="linear" slope="0" intercept="1" />
            </feComponentTransfer>
          </filter>
        </defs>
      </svg>
      <canvas ref="canvas" tabindex="0" :aria-label="mapLabel + ' · ' + (area?.name ?? 'loading')"
        @pointermove="hover" @pointerleave="clearHover" @pointercancel="clearHover" @click="attack" @contextmenu.prevent="stun" />
      <div v-if="intimidated" class="park-intimidation">
        <strong class="park-intimidation-message" role="status">Intimidated</strong>
      </div>
      <div v-if="flashOpacity > 0" class="park-flashbang" :style="{ opacity: flashOpacity }" aria-hidden="true"></div>
      <aside v-if="(!penaltyActive && state?.penaltyNotices?.length) || state?.revealedPlayers?.length"
        class="park-penalty-feed" aria-label="Exposed locations">
        <ul role="log">
          <template v-if="!penaltyActive">
            <li v-for="notice in state.penaltyNotices" :key="notice.id">{{ notice.name }} at {{ mapAreas[notice.area].name }}</li>
          </template>
          <li v-for="player in state.revealedPlayers" :key="player.id">{{ player.name }} revealed at {{ mapAreas[player.area].name }}</li>
        </ul>
      </aside>
      <div class="park-stage-notices">
        <p v-if="wanted" class="park-wanted">Wanted! Run away or hide for {{ state.wantedSeconds }} seconds</p>
        <aside class="park-combat-feed" aria-label="Combat feed">
          <ul role="log">
            <li v-for="entry in state?.combatFeed" :key="entry.id" :class="{ 'park-player-left': entry.kind === 'player-left' }">
              <span :style="{ color: playerNameColors[entry.actor.color] }">{{ entry.actor.name }}</span>
              <template v-if="entry.kind === 'player-left'"> leaves the game</template>
              <template v-else-if="entry.kind === 'startup-disconnect'"> disconnects</template>
              <template v-else-if="entry.kind === 'police-bust'"> is busted</template>
              <template v-else>
                {{ entry.kind === 'killer-stun' ? ' stunned ' : ' killed ' }}
                <span v-if="entry.target" :style="{ color: playerNameColors[entry.target.color] }">{{ entry.target.name }}</span>
                <span v-else>an NPC</span>
              </template>
            </li>
          </ul>
        </aside>
        <p v-if="loadError || reconnecting || loadingId || !state || !artReady" class="park-notice" role="status">
          {{ loadingNotice }}
        </p>
        <div v-if="penaltyActive && !wanted" class="park-penalty-status" role="status">
          <p class="park-penalty-title">IN PENALTY</p>
          <ul class="park-penalty-effects">
            <li v-if="state?.penaltyReason">{{ state.penaltyReason }}</li>
            <li>Blurred/Distorted Vision</li>
            <li>Location Exposed to All</li>
            <li>Items Disabled</li>
          </ul>
        </div>
      </div>
      <div class="park-feedback-status" role="status" aria-atomic="false" aria-relevant="additions">
        <span v-for="feedback in state?.combatFeedback" :key="feedback.startedAt">{{ feedback.text }}</span>
        <span v-if="state?.consumption" :key="state.consumption.startedAt">{{ state.consumption.item }} consumed</span>
        <span v-if="gameplayNotice && !state?.spectating" :key="gameplayNotice.startedAt">{{ gameplayNotice.text }}</span>
      </div>
      <section v-if="inspecting" ref="focusPanel" class="park-panel" tabindex="-1" :aria-label="spot.name">
        <h2>{{ spot.name }}</h2>
        <p>{{ spot.placeholder ? 'Coming soon.' : spot.effect }}</p>
        <button type="button" class="glass-button park-button" @click="interact">Close</button>
      </section>
      <div v-else-if="prompt && artReady" ref="overheadPrompt" class="park-prompt" :class="{ 'park-hidden': hidden }">
        <kbd v-if="!hideCooldown">E</kbd><span v-if="!hideCooldown" class="park-touch-label">Interact</span><span>{{ prompt }}</span>
      </div>
      <section v-if="lifecycleNotice" class="park-lifecycle" aria-label="Match status">
        <strong role="status">{{ lifecycleNotice }}</strong>
        <label v-if="state.spectating" for="spectator-area">Watch area</label>
        <select v-if="state.spectating" id="spectator-area" :value="state.area" aria-keyshortcuts="ArrowLeft ArrowRight"
          :disabled="reconnecting || Boolean(pauseScreen) || Boolean(stopVote)" @change="selectSpectatorArea">
          <option v-for="(place, index) in mapAreas" :key="place.id" :value="index">{{ place.name }}</option>
        </select>
        <span v-if="state.spectating && gameplayNotice" role="status">{{ gameplayNotice.text }}</span>
      </section>
    </div>

    <footer v-if="state && !loadingId" class="park-controls">
      <div class="park-joystick" role="group" aria-label="Movement joystick" :aria-disabled="movementBlocked"
        @pointerdown.prevent="startJoystick" @pointermove="moveJoystick" @pointerup="releaseJoystick"
        @pointercancel="releaseJoystick" @lostpointercapture="releaseJoystick">
        <span class="park-joystick-thumb" aria-hidden="true"
          :style="{ '--joystick-x': `${joystick.x * 30}%`, '--joystick-y': `${joystick.y * 30}%` }"></span>
      </div>

      <div class="park-loadout">
        <button v-if="mobileLandscape" type="button" class="park-inventory-arrow park-inventory-prev"
          aria-label="Equip previous item" :disabled="!canEquip"
          @pointerup="isTouchReleaseInButton($event) && cycleInventory(-1)"
          @click="$event.pointerType !== 'touch' && cycleInventory(-1)"></button>
        <ol class="park-inventory-bar" aria-label="Inventory slots">
          <li v-for="([key, item], index) in inventorySlots" :key="index">
            <button type="button" class="park-inventory-slot" :aria-pressed="Boolean(key && key === equippedItem)"
              :aria-label="item ? `Equip ${item.name}` : 'Empty inventory slot'" :aria-description="item?.effect"
              :disabled="!item || !canEquip"
              @pointerenter="item && hoverSlot($event, item.name, item.effect)" @pointerleave="$event.pointerType === 'mouse' && clearSlotTooltip()"
              @focus="item && focusSlot($event, item.name, item.effect)" @blur="clearSlotTooltip"
              @pointerdown="item && startSlotHold($event, item.name, item.effect)" @pointermove="moveSlotHold"
              @pointerup="tapInventorySlot($event, key)" @pointercancel="endSlotHold" @lostpointercapture="endSlotHold"
              @click="$event.pointerType !== 'touch' && equipItem(key)">
              <img v-if="item" :src="inventoryIcon(key)" alt="" draggable="false" />
              <span v-if="itemCooldownSweeps[key] > 0" class="park-inventory-cooldown"
                :style="{ '--cooldown-sweep': `${360 - itemCooldownSweeps[key]}deg` }" role="img" aria-label="Recharging"></span>
              <span v-if="skillCooldownSweeps[key] > 0" class="park-skill-outline"
                :style="{ '--skill-sweep': `${skillCooldownSweeps[key]}deg` }" role="img" aria-label="Skill recharging"></span>
              <span v-if="key && key === chargingItem && skillProgress > 0" class="park-skill-outline"
                :style="skillOutlineStyle" role="img"
                :aria-label="skillDisarming ? 'Deactivating skill' : skillProgress === 1 ? 'Skill ready' : 'Activating skill'"></span>
            </button>
          </li>
        </ol>
        <button v-if="mobileLandscape" type="button" class="park-inventory-arrow park-inventory-next"
          aria-label="Equip next item" :disabled="!canEquip"
          @pointerup="isTouchReleaseInButton($event) && cycleInventory(1)"
          @click="$event.pointerType !== 'touch' && cycleInventory(1)"></button>
        <Teleport defer to="#park-hud-perks" :disabled="!mobileLandscape">
          <ul class="park-perk-bar" aria-label="Perk slots">
            <li v-for="(perk, index) in equippedPerks" :key="index" class="park-perk-slot"
              :class="{ 'park-perk-active': perk && state?.activePerks?.includes(perk) }"
              :tabindex="perk ? 0 : undefined" :aria-label="perk ? undefined : 'Empty perk slot'"
              :aria-description="perk ? perkDescriptions[perk] : undefined"
              @pointerenter="perk && hoverSlot($event, perkName(perk), perkDescriptions[perk])"
              @pointerleave="$event.pointerType === 'mouse' && clearSlotTooltip()"
              @focus="perk && focusSlot($event, perkName(perk), perkDescriptions[perk])" @blur="clearSlotTooltip"
              @pointerdown="perk && startSlotHold($event, perkName(perk), perkDescriptions[perk])" @pointermove="moveSlotHold"
              @pointerup="endSlotHold" @pointercancel="endSlotHold" @lostpointercapture="endSlotHold" @contextmenu.prevent>
              <span v-if="!perk" class="park-perk-placeholder" aria-hidden="true">?</span>
              <img v-else-if="perkIcon(perk)" :src="perkIcon(perk)" :alt="perkName(perk)" draggable="false" />
              <span v-else>{{ perkName(perk) }}</span>
            </li>
          </ul>
        </Teleport>
      </div>

      <div class="park-touch-actions" role="group" aria-label="Touch controls">
        <button type="button" class="glass-button park-button park-touch-button park-touch-sprint" aria-label="Sprint"
          :disabled="movementBlocked" @pointerdown.prevent="holdSprint" @pointerup="releaseSprint"
          @pointercancel="releaseSprint" @lostpointercapture="releaseSprint">
          <img class="park-touch-icon" :src="sprintIcon" alt="" draggable="false" />
        </button>
        <button type="button" class="glass-button park-button park-touch-button park-touch-interact" aria-label="Interact"
          :disabled="!prompt || Boolean(hideCooldown) || reconnecting" @click="interact">
          <img class="park-touch-icon" :src="interactIcon" alt="" draggable="false" />
        </button>
        <button v-if="touchMelee" type="button" class="glass-button park-button park-touch-button park-touch-attack"
          aria-label="Attack closest model"
          :aria-description="hasActiveItemSkill ? 'Hold to arm or disarm the skill. Tap a model to use the armed skill.' : undefined"
          :disabled="!meleeTargetId && !canChargeSkill"
          @pointerdown="startTouchAttack"
          @pointerup="finishTouchAttack" @pointercancel="cancelTouchAttack" @lostpointercapture="cancelTouchAttack"
          @click="$event.pointerType !== 'touch' && attackClosest()">
          <img class="park-touch-icon" :src="attackIcon" alt="" draggable="false" />
          <span v-if="skillCooldownSweeps[equippedItem] > 0" class="park-skill-outline"
            :style="{ '--skill-sweep': `${skillCooldownSweeps[equippedItem]}deg` }" aria-hidden="true"></span>
          <span v-if="equippedSkillProgress > 0" class="park-skill-outline" :style="skillOutlineStyle" aria-hidden="true"></span>
        </button>
        <button v-else-if="mobileLandscape && equippedItem" type="button"
          class="glass-button park-button park-touch-button park-touch-stun" aria-label="Stun closest model"
          :disabled="!stunTargetId" @click="stunClosest">
          <img class="park-touch-icon" :src="stunIcon" alt="" draggable="false" />
        </button>
        <button type="button" class="glass-button park-button park-touch-button park-touch-wheel" aria-label="Actions" aria-haspopup="dialog"
          :disabled="!canAct || !artReady || reconnecting" @click="toggleActions">
          <img class="park-touch-icon" :src="actionsIcon" alt="" draggable="false" />
        </button>
        <button ref="scoreboardButton" type="button" class="glass-button park-button park-touch-button park-touch-scoreboard" aria-label="Scoreboard"
          aria-haspopup="dialog" :aria-expanded="playerListOpen === 'touch'" :disabled="!state || state.matchEnded || reconnecting"
          @click="toggleTouchScoreboard">
          <img class="park-touch-icon" :src="scoreboardIcon" alt="" draggable="false" />
        </button>
      </div>
    </footer>
    <div v-if="slotTooltip && !state?.result" class="park-slot-tooltip" role="tooltip"
      :style="{ '--slot-tooltip-x': `${slotTooltip.x}px`, [slotTooltip.edge]: `${slotTooltip.offset}px` }">
      <strong>{{ slotTooltip.name }}</strong>
      <p>{{ slotTooltip.effect }}</p>
    </div>

    <dialog ref="actionsDialog" class="park-actions-dialog" aria-label="Actions"
      @cancel.prevent="closeActions" @click.self="closeActions">
      <div class="park-actions-wheel">
        <template v-for="(label, index) in actionSlots" :key="index">
          <button v-if="label" type="button" class="park-action-slice"
            :style="{ '--turn': `${index * 60}deg` }" @click="selectAction(label)">
            <span>{{ label }}</span>
          </button>
          <div v-else class="park-action-slice park-action-blank" aria-hidden="true"
            :style="{ '--turn': `${index * 60}deg` }"></div>
        </template>
        <button type="button" class="park-action-center" aria-label="Close Actions" @click="closeActions">Actions</button>
      </div>
    </dialog>

    <dialog v-if="playerListOpen" open class="park-player-list"
      :class="{ 'park-player-list-touch': playerListOpen === 'touch', 'park-player-list-hitman': state.score != null }"
      aria-labelledby="park-player-list-title">
      <h2 id="park-player-list-title">Scoreboard</h2>
      <div class="park-scoreboard-table">
        <table>
          <thead>
            <tr>
              <th scope="col">Name</th>
              <template v-if="state.score != null">
                <th v-for="{ key, label } in hitmanColumns" :key="key" scope="col">{{ label }}</th>
              </template>
              <th v-else scope="col">Status</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="(player, index) in state.playerList" :key="index" :class="{ eliminated: player.eliminated }">
              <th scope="row">{{ player.name }}</th>
              <template v-if="state.score != null">
                <td v-for="{ key } in hitmanColumns" :key="key">{{ player[key] }}</td>
              </template>
              <td v-else>{{ player.respawning ? 'Respawning' : player.eliminated ? 'Eliminated' : 'Alive' }}</td>
            </tr>
          </tbody>
        </table>
      </div>
      <button v-if="playerListOpen === 'touch'" ref="scoreboardCloseButton" type="button"
        class="glass-button park-button park-scoreboard-close" @click="toggleTouchScoreboard">Close</button>
    </dialog>

    <BasketballGame v-if="state?.basketball && !pauseScreen" :round="state.basketball" :shoot="shootBasketball"
      :play-sounds="playSounds" :reconnecting="reconnecting" :paused="Boolean(stopVote)" @close="interact" />
    <FiringRangeGame v-if="state?.firingRange && !pauseScreen" :round="state.firingRange" :server-time="state.serverTime"
      :lock-aim="lockFiringRange" :play-sounds="playSounds" :reconnecting="reconnecting" :paused="Boolean(stopVote)" @close="interact" />
    <ArtPainting v-if="state?.artRevision != null && !pauseScreen" :revision="state.artRevision"
      :command="command" :reconnecting="reconnecting" @close="interact" />
    <dialog ref="pauseDialog" class="park-pause-dialog"
      :class="{ 'park-settings-dialog': pauseScreen === 'settings', 'park-controls-dialog': pauseScreen === 'controls' }"
      :aria-label="pauseScreen === 'settings' ? 'Settings' : pauseScreen === 'controls' ? 'Controls' : 'Pause menu'"
      @cancel.prevent="cancelPause">
      <AudioSettings v-if="pauseScreen === 'settings'" ref="settingsPanel" v-model="audioSettings" @back="backToPause" />
      <section v-else-if="pauseScreen === 'controls'" class="park-pause-menu park-controls-panel">
        <h2 ref="controlsHeading" tabindex="-1">Controls</h2>
        <ControlGuide />
        <button type="button" class="glass-button park-button" @click="backToPause">Back</button>
      </section>
      <section v-else class="park-pause-menu">
        <h2>Paused</h2>
        <button ref="resumeButton" type="button" class="glass-button park-button" :disabled="exiting" @click="resume">Resume</button>
        <button ref="settingsButton" type="button" class="glass-button park-button" :disabled="exiting"
          @click="openPauseSettings">Settings</button>
        <button ref="controlsButton" type="button" class="glass-button park-button park-controls-button"
          :disabled="exiting" @click="openPauseControls">Controls</button>
        <span v-if="exitLocked" class="park-exit-locked" tabindex="0" aria-label="Exit unavailable"
          aria-describedby="park-exit-tooltip">
          <button type="button" class="glass-button park-button" disabled>Exit</button>
          <span id="park-exit-tooltip" role="tooltip">Only host can initiate</span>
        </span>
        <button v-else type="button" class="glass-button park-button" :disabled="exiting || reconnecting"
          @click="exitFromPause">Exit</button>
        <p v-if="pauseError || reconnecting" class="park-pause-status" role="status">{{ pauseError || 'Reconnecting…' }}</p>
      </section>
    </dialog>

    <RankedStopVote v-if="stopVote" :key="stopVote.id" :vote="stopVote" :command="command" :reconnecting="reconnecting" />

    <div v-if="state?.activePerks?.includes('gluttony') && !reconnecting" class="park-rage-edge" aria-hidden="true"></div>
    <div v-if="heartbeatOpacity > 0" class="park-heartbeat-edge" :style="{ opacity: heartbeatOpacity }" aria-hidden="true"></div>
    <div v-if="state?.killFlashAt != null && !reconnecting" :key="state.killFlashAt"
      class="park-kill-flash" :style="{ '--flash-duration': `${killFlashMs}ms` }" aria-hidden="true"></div>
    <div v-if="poisonEdgeVisible" class="park-poison-edge" aria-hidden="true"></div>
    <div v-if="wanted" class="park-wanted-edge" aria-hidden="true"></div>
    <div v-if="blackout || state?.respawnedAt != null" ref="respawnCurtain" class="park-blackout" aria-hidden="true"></div>
    <div v-if="state?.victimCue && !state.result" :key="state.victimCue.startedAt" ref="victimCueElement"
      class="park-victim-cue" :class="{ 'park-busted-cue': state.victimCue.kind === 'busted', 'park-cue-fallback': !cueUrl }"
      :style="{ backgroundImage: cueUrl ? `url(${cueUrl})` : undefined }">
      <span class="park-feedback-status" role="status">{{ victimCueLabels[state.victimCue.kind] }}</span>
      <p v-if="killerCredit" class="park-killer-credit">
        {{ killerCredit }}<span aria-hidden="true">{{ killerCredit }}</span>
      </p>
    </div>
    <div v-if="state?.result" class="park-winner">
      <RankMatchResult v-if="state.rankResult" :result="state.rankResult" :server-time="state.serverTime"
        :play-sounds="playSounds" :reconnecting="reconnecting" :exiting="exiting" :error="pauseError" @exit="exitGame" />
      <div v-else class="park-victory" role="status">
        <p class="park-victory-title">{{ singleWinner ? 'Winner:' : winners.length ? 'Winners:' : 'Draw' }}</p>
        <p v-if="singleWinner" class="park-victory-name">{{ singleWinner.name }}</p>
        <ul v-else-if="winners.length" class="park-victory-names">
          <li v-for="winner in winners" :key="winner.id">{{ winner.name }}</li>
        </ul>
        <dl v-if="singleWinner?.score != null" class="park-victory-stats">
          <div v-for="{ key, label } in hitmanColumns" :key="key">
            <dt>{{ label }}</dt>
            <dd>{{ singleWinner[key] }}</dd>
          </div>
        </dl>
      </div>
    </div>
  </main>
</template>

<style scoped>
.park-game {
  position: relative;
  display: flex;
  flex-direction: column;
  height: 100vh;
  height: 100dvh;
  min-height: 315px;
  background: #101728;
}

.park-hud {
  --park-profile-width: 124px;
  display: grid;
  grid-template-areas: "profile area stamina pause target";
  grid-template-columns: minmax(var(--park-profile-width), 1fr) auto minmax(70px, 170px) auto minmax(120px, 1fr);
  align-items: center;
  gap: clamp(8px, 3vw, 28px);
  padding: 10px clamp(10px, 3vw, 34px);
  background: #201e28;
  border-bottom: 1px solid #ffdfba40;
}

.park-hud-right { display: contents; }

.park-area-heading {
  grid-area: area;
}

.park-area-heading h1 {
  margin: 0;
  font-size: clamp(1.1rem, 3vw, 1.65rem);
  line-height: 1.1;
}

.park-match-clock {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 0 0.4em;
  margin-top: 3px;
  font-size: clamp(0.75rem, 2vw, 1rem);
  font-weight: 800;
  font-variant-numeric: tabular-nums;
}

.park-overtime { color: #ffdb81; }

.park-stamina {
  grid-area: stamina;
  display: grid;
  gap: 1px;
  width: 100%;
  max-width: 170px;
  font-size: 0.75rem;
  font-weight: 700;
}

.park-stamina-track {
  width: 100%;
  height: 0.625rem;
  overflow: hidden;
  border: 1px solid #7399c17a;
  border-radius: 1rem;
  background: #11192b;
}

.park-stamina-fill {
  display: block;
  width: 100%;
  height: 100%;
  border-radius: inherit;
  background: linear-gradient(90deg, #2f78e9, #7acaff);
  transform-origin: left center;
  transition: transform 200ms linear;
}

.park-button.park-hud-pause {
  grid-area: pause;
  justify-self: end;
  display: grid;
  place-items: center;
  width: 44px;
  padding: 0;
}

.park-control-icon {
  display: block;
  width: 24px;
  height: 24px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.8;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.park-profile {
  grid-area: profile;
  display: grid;
  gap: 4px;
  width: var(--park-profile-width);
  font-size: 0.75rem;
  font-weight: 700;
}

.park-profile-track {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 2px;
  width: 100px;
  height: 15px;
}

.park-profile-label {
  display: grid;
  grid-template-columns: 1fr 6ch;
  gap: 4px;
  font-size: 0.6875rem;
  white-space: nowrap;
}

.park-profile-label > :last-child {
  text-align: right;
  font-variant-numeric: tabular-nums;
}

.park-profile-segment {
  overflow: hidden;
  border: 1px solid #7399c17a;
  border-radius: 3px;
  background: #11192b;
}

.park-profile-fill {
  display: block;
  width: 100%;
  height: 100%;
  background: #2158bd;
  transform-origin: left center;
  transition: transform 200ms linear;
}

.park-profile-segment:nth-child(2) .park-profile-fill { background: #3989ee; }
.park-profile-segment:nth-child(3) .park-profile-fill { background: #88d7ff; }

.park-target {
  grid-area: target;
  display: flex;
  align-items: center;
  justify-content: end;
  gap: 8px;
  min-width: 0;
  text-align: right;
}

.park-target-text {
  display: grid;
  gap: 2px;
  min-width: 0;
  overflow-wrap: anywhere;
}

.park-target-text span {
  color: #ffb4b1;
  font-size: 0.75rem;
  font-weight: 800;
}

.park-target-text strong {
  font-size: 0.875rem;
  line-height: 1.1;
}

.park-target-frame {
  position: relative;
  flex: none;
  width: 48px;
  aspect-ratio: 1;
  overflow: hidden;
  border: 1px solid #ffdfba65;
  border-radius: 8px;
  background: #11192b;
}

.park-target-frame img {
  position: absolute;
  /* Crop the 48px square at (56, 8) from the 160px idle sprite. */
  width: calc(100% * 160 / 48);
  max-width: none;
  top: calc(-100% * 8 / 48);
  left: calc(-100% * 56 / 48);
}

.park-target-static {
  position: absolute;
  inset: -50%;
  background: #888;
  filter: url(#park-target-noise) contrast(2.5);
  animation: park-target-static 240ms steps(1) infinite;
}

@keyframes park-target-static {
  25% { transform: translate(18%, -16%); }
  50% { transform: translate(-20%, 11%); }
  75% { transform: translate(9%, 22%); }
}

@media (max-width: 640px) {
  .park-hud {
    grid-template-areas: "profile target target" "area stamina pause";
    grid-template-columns: var(--park-profile-width) minmax(0, 1fr) auto;
    gap: 8px;
    padding-block: 8px;
  }

  .park-hud h1 {
    overflow-wrap: anywhere;
  }

  .park-target-frame { width: 40px; }
  .park-target-text strong { font-size: 0.75rem; }
}

@media (prefers-reduced-motion: reduce) {
  .park-stamina-fill,
  .park-profile-fill {
    transition: none;
  }

  .park-target-static { animation: none; }
}

.park-stage {
  position: relative;
  flex: 1;
  min-height: 0;
}

.park-stage canvas {
  display: block;
  width: 100%;
  height: 100%;
  touch-action: none;
}

.park-wanted {
  width: max-content;
  max-width: calc(100% - 24px);
  margin: 0;
  color: #fff;
  font-size: clamp(0.9rem, 2vw, 1.3rem);
  font-weight: 900;
  text-align: center;
  -webkit-text-stroke: 4px #000;
  paint-order: stroke fill;
  animation: park-penalty-blink 1.2s step-end infinite;
}

.park-controls {
  flex: none;
  border-top: 1px solid #ffdfba40;
  background: #201e28;
}

.park-loadout {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 30px;
  padding: 7px 10px max(7px, env(safe-area-inset-bottom));
}

.park-inventory-bar,
.park-perk-bar {
  display: flex;
  gap: clamp(6px, 1.5vw, 10px);
  margin: 0;
  padding: 0;
  list-style: none;
}

.park-inventory-slot,
.park-perk-slot {
  position: relative;
  display: grid;
  place-items: center;
  width: clamp(42px, 11vw, 58px);
  aspect-ratio: 1;
  padding: 5px;
  border: 1px solid #ffdfba55;
  border-radius: 12px;
  background: #312b39;
  overflow: hidden;
}

.park-inventory-slot { touch-action: manipulation; }
.park-perk-slot {
  text-align: center;
  font-size: 0.65rem;
  overflow-wrap: anywhere;
  touch-action: none;
  pointer-events: auto;
}

.park-perk-placeholder {
  color: #fff;
  opacity: 0.35;
  font-size: 1.5rem;
  font-weight: 700;
  line-height: 1;
}

.park-slot-tooltip {
  --tooltip-width: min(16rem, calc(100vw - 16px));
  --tooltip-inset: calc(var(--tooltip-width) / 2 + 8px);
  position: fixed;
  z-index: 3;
  left: clamp(var(--tooltip-inset), var(--slot-tooltip-x), calc(100vw - var(--tooltip-inset)));
  width: var(--tooltip-width);
  padding: 8px 10px;
  transform: translateX(-50%);
  border: 1px solid #e8b583;
  border-radius: 10px;
  background: #2b1819;
  color: #fff7ed;
  font-size: 0.84rem;
  line-height: 1.35;
  pointer-events: none;
}

.park-slot-tooltip p { margin: 4px 0 0; }

.park-inventory-slot[aria-pressed="true"],
.park-perk-active {
  outline: 4px solid #ffda42;
  outline-offset: -4px;
}

.park-inventory-slot img,
.park-perk-slot img {
  width: 100%;
  height: 100%;
  object-fit: contain;
}

.park-inventory-cooldown {
  position: absolute;
  inset: 4px;
  border-radius: 8px;
  background: #16141c55;
  backdrop-filter: grayscale(1) brightness(0.5);
  mask-image: conic-gradient(transparent var(--cooldown-sweep), black 0);
  pointer-events: none;
}

.park-skill-outline {
  position: absolute;
  inset: 0;
  padding: 3px;
  border-radius: inherit;
  background: conic-gradient(#63f579 var(--skill-sweep), transparent 0);
  -webkit-mask: linear-gradient(#fff 0 0) content-box, linear-gradient(#fff 0 0);
  -webkit-mask-composite: xor;
  mask-composite: exclude;
  pointer-events: none;
}

.park-inventory-slot[aria-pressed="true"]:has(.park-skill-outline) {
  outline-color: transparent;
}

.park-game.park-penalized {
  background: color-mix(in srgb, #171717 calc(var(--penalty-grayscale) * 100%), #101728);
}

.park-penalized > :not(.park-stage, .park-victim-cue, .park-winner, .park-poison-edge, .park-heartbeat-edge, .park-rage-edge),
.park-penalized .park-stage > :not(canvas, .park-stage-notices, .park-intimidation),
.park-penalized .park-notice,
.park-penalized dialog::backdrop {
  filter: grayscale(var(--penalty-grayscale));
}

.park-effect-defs {
  position: absolute;
  pointer-events: none;
}

.park-intimidation {
  position: absolute;
  inset: 0;
  z-index: 1;
  display: grid;
  place-items: center;
  overflow: hidden;
  background: radial-gradient(ellipse at 51% 46%, #e7e5e324 12%, #d6d2d180 48%, #262427d9 76%, #010102 100%);
  backdrop-filter: grayscale(0.85) blur(3px) contrast(1.15);
  pointer-events: none;
}

.park-intimidation::before,
.park-intimidation::after {
  content: '';
  position: absolute;
  inset: 0;
}

.park-intimidation::before {
  background: #aaa;
  filter: url(#park-intimidation-grain);
  mask-image: radial-gradient(ellipse at 51% 46%, transparent 8%, #0008 42%, #000 65%, transparent 99%);
  opacity: 0.52;
  mix-blend-mode: multiply;
}

.park-intimidation::after {
  inset: -24px;
  background: radial-gradient(ellipse at 51% 46%, transparent 48%, #0005 61%, #000 84%);
  filter: url(#park-intimidation-rim);
}

.park-intimidation-message {
  position: relative;
  z-index: 1;
  color: #750000;
  -webkit-text-stroke: 4px #000;
  paint-order: stroke fill;
  font-size: clamp(1.25rem, 5vmin, 2.75rem);
  font-weight: 900;
}

.park-flashbang {
  position: absolute;
  inset: 0;
  z-index: 1;
  background: #fff;
  pointer-events: none;
}

.park-pov-stunned .park-stage canvas {
  filter: blur(6px) url(#park-pov-smudge);
}

.park-penalized:not(.park-pov-stunned) .park-stage canvas {
  filter: blur(calc(1.3px * var(--penalty-grayscale))) url(#park-pov-smudge);
}

.park-blackout {
  position: fixed;
  inset: 0;
  z-index: 2;
  background: #000;
  pointer-events: none;
}

.park-stage-notices {
  position: absolute;
  inset: 12px 0 auto;
  z-index: 1;
  display: grid;
  justify-items: center;
  gap: 8px;
  pointer-events: none;
}

.park-game:has(.park-winner) .park-stage-notices { z-index: 5; }
.park-game:has(.park-winner) .park-stage-notices > :not(.park-combat-feed),
.park-game:has(.park-winner) .park-combat-feed li:not(.park-player-left) { display: none; }

.park-penalty-status {
  max-width: calc(100% - 24px);
  margin: 0;
  display: grid;
  gap: 5px;
  color: #fff;
  text-align: center;
}

.park-penalty-title {
  margin: 0;
  font-size: clamp(1.75rem, 5vw, 3rem);
  font-weight: 900;
  line-height: 1.1;
  -webkit-text-stroke: clamp(5px, 0.9vw, 9px) #000;
  paint-order: stroke fill;
  animation: park-penalty-blink 1.2s step-end infinite;
}

.park-penalty-effects {
  display: grid;
  gap: 2px;
  margin: 0;
  padding: 0;
  list-style: none;
  color: #b8b8b8;
  font-size: clamp(0.8125rem, 2.8vw, 1.0625rem);
  font-weight: 700;
  line-height: 1.2;
  -webkit-text-stroke: 3px #000;
  paint-order: stroke fill;
}

@keyframes park-penalty-blink {
  0%, 100% { opacity: 1; }
  65% { opacity: 0; }
}

@media (prefers-reduced-motion: reduce) {
  .park-penalty-title, .park-wanted { animation: none; }
}

.park-penalty-feed {
  position: absolute;
  top: 12px;
  left: max(12px, env(safe-area-inset-left));
  z-index: 1;
  max-width: min(24%, 17rem);
  pointer-events: none;
}

.park-penalty-feed ul {
  display: grid;
  gap: 4px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.park-penalty-feed li {
  width: fit-content;
  padding: 4px 8px;
  border: 1px solid #ffdfba65;
  border-radius: 8px;
  background: #251e25ec;
  font-size: 0.8125rem;
  font-weight: 700;
  overflow-wrap: anywhere;
}

.park-combat-feed {
  width: max-content;
  max-width: 48%;
  pointer-events: none;
  color: #fff;
  text-align: center;
  font-size: clamp(0.8125rem, 1.7vw, 1rem);
  font-weight: 800;
  line-height: 1.25;
  -webkit-text-stroke: 3px #000;
  paint-order: stroke fill;
  overflow-wrap: anywhere;
}

.park-combat-feed:not(:has(li)) { position: absolute; }

.park-combat-feed ul {
  display: grid;
  gap: 2px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.park-lifecycle {
  position: absolute;
  bottom: 12px;
  left: 50%;
  transform: translateX(-50%);
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  align-items: center;
  gap: 8px 12px;
  width: max-content;
  max-width: calc(100% - 24px);
  padding: 12px;
  border: 1px solid #ffdfba65;
  border-radius: 12px;
  background: #251e25ee;
  text-align: center;
}

.park-lifecycle select {
  min-width: 0;
  max-width: 100%;
  min-height: 44px;
  padding: 6px 10px;
  border: 1px solid #ffdfba65;
  border-radius: 8px;
  background: #382820;
  color: inherit;
  font: inherit;
  color-scheme: dark;
}

.park-stage canvas:focus {
  outline: none;
}

.park-kill-flash,
.park-poison-edge,
.park-heartbeat-edge,
.park-rage-edge,
.park-wanted-edge {
  position: fixed;
  inset: 0;
  z-index: 2;
  pointer-events: none;
}

.park-heartbeat-edge {
  box-shadow: inset 0 0 clamp(24px, 6vmin, 66px) clamp(4px, 1vmin, 12px) #ed1e3538;
}

.park-kill-flash {
  box-shadow: inset 0 0 clamp(30px, 8vmin, 85px) clamp(10px, 2vmin, 24px) #ed1e35e6;
  animation: park-kill-flash var(--flash-duration) ease-out both;
}

.park-poison-edge {
  box-shadow: inset 0 0 clamp(28px, 7vmin, 72px) clamp(5px, 1.3vmin, 14px) #ff203bbf;
}

.park-rage-edge {
  box-shadow: inset 0 0 clamp(54px, 14vmin, 132px) clamp(14px, 4.2vmin, 42px) #ee1738d9;
  animation: park-rage-pulse 1.2s ease-in-out infinite;
}

.park-wanted-edge::before,
.park-wanted-edge::after {
  content: '';
  position: absolute;
  inset: 0;
  background:
    radial-gradient(ellipse at 0 0, var(--siren-color), transparent 32%),
    radial-gradient(ellipse at 0 100%, var(--siren-color), transparent 32%),
    linear-gradient(to right, var(--siren-color), transparent 9%);
  animation: park-siren-pulse 1.2s linear infinite;
}

.park-wanted-edge::before { --siren-color: #ff243a9c; }

.park-wanted-edge::after {
  --siren-color: #2976ffb8;
  transform: scaleX(-1);
  animation-delay: -0.6s;
}

@keyframes park-siren-pulse {
  0%, 38%, 100% { opacity: 0.12; }
  12%, 24% { opacity: 0.82; }
}

@media (prefers-reduced-motion: reduce) {
  .park-wanted-edge::before,
  .park-wanted-edge::after { animation: none; opacity: 0.35; }
}

.park-victim-cue {
  position: fixed;
  top: 50%;
  left: 50%;
  z-index: 3;
  width: min(60vw, 48dvh, 320px);
  aspect-ratio: 1;
  transform: translate(-50%, -50%);
  background-size: 300% 100%;
  background-repeat: no-repeat;
  pointer-events: none;
  visibility: hidden;
}

.park-busted-cue { background-size: 400% 400%; }

.park-cue-fallback { display: grid; place-items: center; }
.park-cue-fallback .park-feedback-status {
  position: static;
  width: auto;
  height: auto;
  clip-path: none;
  color: #fff;
  font-size: clamp(1.5rem, 7vmin, 3rem);
  font-weight: 900;
  text-shadow: 2px 2px #000;
}

.park-winner {
  position: fixed;
  inset: 0;
  z-index: 4;
  display: grid;
  place-items: center;
  padding: 16px;
  background: #08090f80;
  color: #fff;
  text-align: center;
}

.park-victory {
  max-width: 100%;
}

.park-victory :is(p, ul, dl, dd) { margin: 0; }

.park-victory-title,
.park-victory-name,
.park-victory-names {
  margin: 0;
  font-size: clamp(2.75rem, 10vmin, 7rem);
  font-weight: 900;
  line-height: 1.1;
  overflow-wrap: anywhere;
  -webkit-text-stroke: clamp(5px, 1.3vmin, 12px) #000;
  paint-order: stroke fill;
}

.park-victory-names {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 0.18em 0.6em;
  max-width: 45rem;
  padding: 0;
  list-style: none;
  font-size: clamp(1.5rem, 6vmin, 4rem);
}

.park-victory-stats {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 8px 18px;
  padding-top: 12px;
  font-size: clamp(0.875rem, 3vmin, 1.125rem);
  font-weight: 800;
  -webkit-text-stroke: 3px #000;
  paint-order: stroke fill;
}

.park-victory-stats dd { font-size: 1.2em; }

.park-killer-credit {
  position: absolute;
  top: 98%;
  left: 50%;
  width: max-content;
  max-width: 88vw;
  margin: 0;
  transform: translateX(-50%);
  color: #fff;
  font-size: clamp(1.125rem, 3.6vw, 1.75rem);
  font-weight: 900;
  line-height: 1.2;
  overflow-wrap: anywhere;
  text-align: center;
  -webkit-text-stroke: 5px #303038;
  paint-order: stroke fill;
}

.park-killer-credit span {
  position: absolute;
  inset: 0;
  color: transparent;
  background: linear-gradient(#d5d5d5, #fff 48%);
  background-clip: text;
  -webkit-text-stroke: 0;
}

@keyframes park-kill-flash {
  0% { opacity: 0.85; }
  100% { opacity: 0; }
}

@keyframes park-rage-pulse {
  0%, 100% { opacity: 0.22; }
  50% { opacity: 0.9; }
}

@media (prefers-reduced-motion: reduce) {
  .park-kill-flash {
    animation: none;
    opacity: 0.38;
  }

  .park-rage-edge {
    animation: none;
    opacity: 0.55;
  }
}

.park-button {
  min-height: 44px;
  padding: 6px 12px;
  border-radius: 12px;
  font-size: 0.9rem;
  touch-action: none;
  user-select: none;
}

.park-prompt,
.park-notice {
  position: absolute;
  display: flex;
  align-items: center;
  gap: 8px;
  width: max-content;
  max-width: calc(100% - 20px);
  margin: 0;
  padding: 7px 12px;
  border: 1px solid #ffdfba65;
  border-radius: 12px;
  background: #251e25ee;
  font-size: 0.875rem;
}

.park-feedback-status {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
  pointer-events: none;
}

.park-prompt {
  top: 0;
  left: 0;
  visibility: hidden;
  pointer-events: none;
}

.park-notice {
  position: static;
}

.park-prompt kbd,
.park-touch-label {
  font: inherit;
  font-weight: 800;
}

.park-touch-label {
  display: none;
}

.park-hidden {
  border-color: #9bd2f6;
}

.park-panel {
  position: absolute;
  inset: 50% auto auto 50%;
  width: min(340px, calc(100% - 24px));
  padding: 16px;
  border: 1px solid #ffdfba80;
  border-radius: 15px;
  background: #382820f2;
  transform: translate(-50%, -50%);
}

.park-panel h2 {
  margin: 0;
  font-size: 1.12rem;
}

.park-panel p {
  margin: 9px 0 12px;
  font-size: 0.9rem;
}

.park-actions-dialog {
  width: min(19rem, calc(100vw - 24px), calc(100dvh - 24px));
  max-width: none;
  max-height: none;
  padding: 0;
  border: 0;
  overflow: visible;
  background: transparent;
  color: inherit;
}

.park-actions-dialog::backdrop {
  background: #101728b8;
}

.park-actions-wheel {
  position: relative;
  width: 100%;
  aspect-ratio: 1;
  border-radius: 50%;
  background: #171624;
  box-shadow: 0 8px 34px #090915c7, inset 0 0 0 1px #ffdfba42;
}

.park-action-slice {
  --slice: #785345;
  position: absolute;
  inset: 0;
  padding: 0;
  border: 0;
  border-radius: 50%;
  clip-path: polygon(38.1% 27.8%, 23.4% 0, 76.6% 0, 61.9% 27.8%);
  background: conic-gradient(from -28deg, var(--slice) 56deg, transparent 56deg);
  mask-image: radial-gradient(circle closest-side, transparent 53%, #000 54%, #000 99%, transparent 100%);
  color: #fff4e8;
  font: inherit;
  font-weight: 750;
  cursor: pointer;
  transform: rotate(var(--turn));
}

.park-action-slice:hover,
.park-action-slice:focus-visible {
  --slice: #ffc15c;
  color: #211413;
}

.park-action-slice span {
  position: absolute;
  top: 12%;
  left: 50%;
  transform: translate(-50%, -50%) rotate(calc(0deg - var(--turn)));
}

.park-action-blank {
  --slice: #383143;
  pointer-events: none;
}

.park-action-center {
  position: absolute;
  inset: 27%;
  z-index: 1;
  padding: 0;
  border: 1px solid #ffdfba54;
  border-radius: 50%;
  background: #201e28;
  color: inherit;
  font: inherit;
  font-weight: 800;
  cursor: pointer;
}

.park-action-center:focus-visible {
  outline: 2px solid #ffc15c;
  outline-offset: 2px;
}

.park-player-list {
  position: fixed;
  inset: 0;
  z-index: 4;
  width: min(calc(100% - 28px), 22rem);
  max-height: calc(100dvh - 24px);
  margin: auto;
  padding: clamp(12px, 3vmin, 20px);
  border: 1px solid #ffdfba80;
  border-radius: 20px;
  background: #251e25e8;
  color: inherit;
  backdrop-filter: blur(12px);
  box-shadow: inset 0 1px 0 #fff4e459, 0 12px 38px #08090d80;
  pointer-events: none;
}

.park-player-list h2 {
  margin: 0 0 8px;
  font-size: 1.25rem;
}

.park-player-list-hitman { width: min(calc(100% - 20px), 30rem); }
.park-player-list-touch { pointer-events: auto; }
.park-scoreboard-table { overflow-x: auto; }
.park-scoreboard-close { margin-top: 10px; }

.park-player-list table {
  width: 100%;
  border-collapse: collapse;
  font-size: 0.9rem;
  text-align: left;
}

.park-player-list th,
.park-player-list td {
  padding: 6px 4px;
}

.park-player-list thead {
  color: #e5ccbe;
}

.park-player-list tbody tr {
  border-top: 1px solid #ffdfba35;
}

.park-player-list tbody tr.eliminated {
  color: #b5aeb7;
}

.park-player-list :is(th, td):not(:first-child) {
  text-align: right;
  font-variant-numeric: tabular-nums;
}

.park-pause-dialog {
  width: min(calc(100% - 28px), 20rem);
  max-height: calc(100dvh - 28px);
  padding: 0;
  border: 0;
  border-radius: 24px;
  background: transparent;
  color: inherit;
}

.park-pause-dialog::backdrop {
  background: #101728b8;
}

.park-pause-menu {
  display: grid;
  gap: 10px;
  padding: 18px;
  border: 1px solid #ffdfba80;
  border-radius: 24px;
  background: #382820f2;
  box-shadow: inset 0 1px 0 #fff4e459;
}

.park-exit-locked {
  position: relative;
  display: grid;
  border-radius: 12px;
}

.park-exit-locked button { pointer-events: none; }

.park-exit-locked [role="tooltip"] {
  position: absolute;
  z-index: 1;
  bottom: calc(100% + 6px);
  justify-self: center;
  padding: 6px 10px;
  border-radius: 8px;
  background: #18121c;
  color: #fff4e4;
  white-space: nowrap;
  visibility: hidden;
}

.park-exit-locked:is(:hover, :focus-visible) [role="tooltip"] { visibility: visible; }

.park-pause-menu h2 {
  margin: 0 0 4px;
}

.park-controls-dialog { width: min(calc(100% - 28px), 29rem); }
.park-settings-dialog { width: min(calc(100% - 28px), 30rem); }

.park-pause-status {
  margin: 0;
  font-size: 0.875rem;
}

.park-joystick,
.park-touch-actions {
  display: none;
}

@media (hover: none) and (any-pointer: coarse) {
  .park-controls-button { display: none; }
  .park-prompt kbd { display: none; }
  .park-touch-label { display: inline; }
}

@media (hover: none) and (any-pointer: coarse) and (orientation: landscape) {
  .park-game {
    --park-inventory-inset: max(8px, env(safe-area-inset-bottom));
    --park-control-inset: max(30px, env(safe-area-inset-bottom));
    --park-left-inset: max(10px, env(safe-area-inset-left));
    --park-right-inset: max(10px, env(safe-area-inset-right));
    /* Fit four inventory slots, five control widths, and their fixed spacing in one row. */
    --park-inventory-size: clamp(44px, min(12dvh,
      (100vw - var(--park-left-inset) - var(--park-right-inset) - 132px) / 9), 60px);
    --park-touch-size: calc(var(--park-inventory-size) + 4px);
    min-height: 0;
  }

  .park-hud {
    --park-profile-width: clamp(90px, 19vw, 124px);
    --park-hud-button-size: 44px;
    grid-template-areas: "profile area stamina status";
    grid-template-columns: minmax(var(--park-profile-width), 1fr) minmax(0, auto) minmax(36px, 140px) minmax(max-content, 1fr);
    gap: clamp(4px, 1.2vw, 16px);
    padding: 5px var(--park-right-inset) 5px var(--park-left-inset);
  }

  .park-hud-right {
    grid-area: status;
    display: flex;
    justify-self: end;
    align-items: center;
    gap: 3px;
  }

  .park-button.park-hud-pause {
    flex: none;
    width: var(--park-hud-button-size);
    height: var(--park-hud-button-size);
    min-height: var(--park-hud-button-size);
  }

  .park-profile-track { max-width: 100%; }
  .park-profile-label { grid-template-columns: 1fr auto; }
  .park-target-text { max-width: min(12vw, 10ch); }

  .park-controls {
    position: absolute;
    inset: auto 0 0;
    z-index: 1;
    display: grid;
    grid-template-areas: "joystick loadout touch-actions";
    grid-template-columns: minmax(max-content, 1fr) auto minmax(max-content, 1fr);
    align-items: end;
    gap: 6px;
    padding: 0 var(--park-right-inset) 0 var(--park-left-inset);
    border: 0;
    background: transparent;
    pointer-events: none;
  }

  .park-joystick,
  .park-touch-button,
  .park-inventory-slot,
  .park-inventory-arrow {
    opacity: 0.62;
    pointer-events: auto;
  }

  .park-joystick[aria-disabled="true"],
  .park-touch-button:disabled,
  .park-inventory-slot:disabled,
  .park-inventory-arrow:disabled {
    opacity: 0.38;
    pointer-events: none;
  }

  .park-joystick {
    grid-area: joystick;
    position: relative;
    display: block;
    justify-self: start;
    width: calc(2 * var(--park-touch-size) + 9px);
    aspect-ratio: 1;
    margin-bottom: var(--park-control-inset);
    border: 2px solid #fff7eda6;
    border-radius: 50%;
    background: #181b2ab3;
    touch-action: none;
    user-select: none;
  }

  .park-joystick-thumb {
    position: absolute;
    top: calc(50% + var(--joystick-y));
    left: calc(50% + var(--joystick-x));
    width: 38%;
    aspect-ratio: 1;
    transform: translate(-50%, -50%);
    border: 2px solid #fff7ed;
    border-radius: 50%;
    background: #fffbef99;
    pointer-events: none;
  }

  .park-loadout {
    grid-area: loadout;
    gap: 3px;
    margin-bottom: var(--park-inventory-inset);
    padding: 0;
  }

  .park-inventory-bar { gap: clamp(3px, 1vw, 8px); }
  .park-perk-bar { gap: 3px; }
  .park-perk-slot { width: var(--park-hud-button-size); padding: 3px; }

  .park-inventory-arrow {
    display: grid;
    place-items: center;
    width: 26px;
    height: var(--park-inventory-size);
    padding: 0;
    border: 0;
    border-radius: 8px;
    background: #181b2ab3;
    color: #fff7ed;
    touch-action: manipulation;
  }

  .park-inventory-arrow::before {
    content: '';
    width: 8px;
    height: 8px;
    border-top: 2px solid currentColor;
    border-right: 2px solid currentColor;
    transform: rotate(45deg);
  }

  .park-inventory-prev::before { transform: rotate(-135deg); }

  .park-inventory-slot {
    width: var(--park-inventory-size);
    padding: 4px;
    touch-action: none;
  }

  .park-touch-actions {
    grid-area: touch-actions;
    display: grid;
    grid-template-areas: ". sprint ." "interact attack actions" ". scoreboard .";
    grid-template-columns: repeat(3, var(--park-touch-size));
    grid-template-rows: repeat(3, var(--park-touch-size));
    gap: 4px;
    place-items: center;
    justify-self: end;
    margin-bottom: var(--park-control-inset);
  }

  .park-touch-sprint { grid-area: sprint; }
  .park-touch-interact { grid-area: interact; }
  .park-touch-attack,
  .park-touch-stun { position: relative; grid-area: attack; touch-action: none; }
  .park-touch-wheel { grid-area: actions; }
  .park-touch-scoreboard { grid-area: scoreboard; }

  .park-touch-button {
    display: grid;
    place-items: center;
    width: var(--park-touch-size);
    height: var(--park-touch-size);
    padding: 0;
    border-radius: 50%;
    background: #181b2ab3;
    box-shadow: none;
    -webkit-backdrop-filter: none;
    backdrop-filter: none;
  }

  .park-touch-icon {
    display: block;
    width: 75%;
    aspect-ratio: 1;
    object-fit: contain;
    pointer-events: none;
  }

  .park-lifecycle { bottom: calc(var(--park-inventory-size) + var(--park-inventory-inset) + 6px); }

  @media (max-width: 580px) {
    .park-hud {
      grid-template-columns: var(--park-profile-width) minmax(0, 1fr) 46px auto;
    }

    .park-hud h1 { font-size: 0.875rem; }
    .park-profile { gap: 2px; }
    .park-profile-track { height: 12px; }
    .park-profile,
    .park-match-clock,
    .park-target-text span { line-height: 1.2; }

    .park-controls {
      grid-template-areas: "joystick touch-actions" "loadout loadout";
      grid-template-columns: 1fr 1fr;
      row-gap: 4px;
    }

    .park-joystick,
    .park-touch-actions { margin-bottom: 0; }
  }

  @media (max-width: 470px) {
    .park-hud {
      grid-template-areas: "profile status" "area stamina";
      grid-template-columns: auto minmax(0, 1fr);
    }

    .park-stamina { justify-self: end; }

    .park-touch-actions {
      --park-touch-size: clamp(32px, (100dvh - 160px) / 3, 48px);
    }
  }
}
</style>
