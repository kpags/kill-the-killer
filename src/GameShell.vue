<script setup>
import { computed, nextTick, onMounted, onUnmounted, ref, shallowRef, watch } from 'vue'
import { normalizeInviteCode } from '../shared/lobbyRules.js'
import { freeInventoryIds, inventory, normalizeInventorySlots, unlockedInventorySlots } from '../shared/inventory.js'
import { freePerkIds, normalizePerkSlots, perkCatalog, unlockedPerkSlots } from '../shared/perks.js'
import RoomLobby from './RoomLobby.vue'
import RoomBrowser from './RoomBrowser.vue'
import ParkGame from './ParkGame.vue'
import AudioSettings from './AudioSettings.vue'
import CareerPage from './CareerPage.vue'
import PerksInventory from './PerksInventory.vue'
import CurrencyAmounts from './CurrencyAmounts.vue'
import { createRoomConnection } from './roomConnection.js'
import { createParkArtLoader } from './parkArtLoader.js'
import { useGameAudio } from './menuAudio.js'

const props = defineProps({
  accountId: { type: String, required: true }, isGuest: Boolean, economy: Object,
  purchase: { type: Function, required: true },
})
const emit = defineEmits(['logout', 'check-session'])
const actions = ['Play', ...(props.isGuest ? [] : ['Career']), 'Perks & Inventory', 'Settings']
const roomListRefreshMs = 1500
const audioStorageKey = 'kill-the-killer-audio-settings'
const perkStorageKey = 'kill-the-killer-perks'
const inventoryStorageKey = 'kill-the-killer-inventory'
const accountInventoryKey = `${inventoryStorageKey}:${props.accountId}`
const guestLoadoutKey = 'kill-the-killer-guest-loadout'
const defaultAudioLevel = 20
const lobby = ref(null)
const game = ref(null)
const home = ref(null)
const browser = ref(null)
const browserOpen = ref(false)
const publicRooms = ref(null)
const roomListError = ref('')
const browserError = ref('')
const joinFormOpen = ref(false)
const joinDialog = ref(null)
const joinInput = ref(null)
const joinError = ref('')
const inviteCode = ref('')
const pending = ref(false)
const homeError = ref('')
const homeSettingsOpen = ref(false)
const homeSettings = ref(null)
const homeSettingsButton = ref(null)
const homePerksOpen = ref(false)
const homePerksButton = ref(null)
const careerOpen = ref(false)
const career = ref(null)
const careerButton = ref(null)
const unlockedPerkIds = computed(() => props.isGuest ? Object.keys(perkCatalog) : props.economy?.unlockedPerkIds ?? freePerkIds)
const savedPerks = loadLoadout(perkStorageKey, 'perks')
const equippedPerks = ref(props.isGuest ? normalizePerkSlots(savedPerks) : unlockedPerkSlots(savedPerks, unlockedPerkIds.value))
const unlockedItemIds = computed(() => props.isGuest ? Object.keys(inventory) : props.economy?.unlockedItemIds ?? freeInventoryIds)
const savedInventory = loadInventory()
const equippedInventory = ref(props.isGuest ? normalizeInventorySlots(savedInventory)
  : unlockedInventorySlots(savedInventory, unlockedItemIds.value))
const audioSettings = ref(loadAudioSettings())
const mobileQuery = window.matchMedia('(hover: none) and (any-pointer: coarse)')
const portraitQuery = window.matchMedia('(orientation: portrait)')
const displayPrompt = ref(null)
const displayDialog = ref(null)
const fullscreenButton = ref(null)
const fullscreenAvailable = document.fullscreenEnabled && typeof document.documentElement.requestFullscreen === 'function'
const fullscreenPending = ref(false)
const fullscreenError = ref(false)
let fullscreenSkipped = false

function updateDisplayPrompt() {
  if (!mobileQuery.matches) displayPrompt.value = null
  else if (portraitQuery.matches) displayPrompt.value = 'landscape'
  else displayPrompt.value = document.fullscreenElement || fullscreenSkipped ? null : 'fullscreen'
}

watch(displayPrompt, (prompt) => {
  const dialog = displayDialog.value
  if (!prompt) dialog.close()
  else {
    if (!dialog.open) dialog.showModal()
    if (prompt === 'fullscreen') fullscreenButton.value?.focus()
  }
}, { flush: 'post' })

async function enterFullscreen() {
  if (!fullscreenAvailable || fullscreenPending.value) return
  fullscreenPending.value = true
  fullscreenError.value = false
  try {
    await document.documentElement.requestFullscreen({ navigationUI: 'hide' })
    updateDisplayPrompt()
  } catch {
    fullscreenError.value = true
  } finally {
    fullscreenPending.value = false
  }
}

function continueWithoutFullscreen() {
  fullscreenSkipped = true
  updateDisplayPrompt()
}

function loadAudioSettings() {
  const normalize = (value) => Number.isFinite(value) ? Math.min(100, Math.max(0, Math.round(value))) : defaultAudioLevel
  try {
    const saved = JSON.parse(window.localStorage.getItem(audioStorageKey))
    return { sfx: normalize(saved?.sfx), music: normalize(saved?.music) }
  } catch {
    return { sfx: defaultAudioLevel, music: defaultAudioLevel }
  }
}

function loadLoadout(storageKey, field) {
  try {
    if (!props.isGuest) return JSON.parse(window.localStorage.getItem(storageKey))
    const saved = JSON.parse(window.sessionStorage.getItem(guestLoadoutKey))
    if (saved?.id === props.accountId) return saved[field]
  } catch {}
}

function loadInventory() {
  if (props.isGuest) return loadLoadout(accountInventoryKey, 'inventory')
  try {
    const saved = window.localStorage.getItem(accountInventoryKey)
    if (saved !== null) return JSON.parse(saved)
    if (props.economy?.legacyInventory) {
      const legacy = window.localStorage.getItem(inventoryStorageKey)
      if (legacy !== null) {
        const slots = unlockedInventorySlots(JSON.parse(legacy), unlockedItemIds.value)
        window.localStorage.setItem(accountInventoryKey, JSON.stringify(slots))
        window.localStorage.removeItem(inventoryStorageKey)
        return slots
      }
    }
  } catch {}
}

function saveLoadout(storageKey, value) {
  try {
    if (props.isGuest) {
      window.sessionStorage.setItem(guestLoadoutKey, JSON.stringify({
        id: props.accountId, perks: equippedPerks.value, inventory: equippedInventory.value,
      }))
    } else {
      window.localStorage.setItem(storageKey, JSON.stringify(value))
    }
  } catch {}
}

if (!props.isGuest && Array.isArray(savedPerks) && (savedPerks.length !== equippedPerks.value.length
  || equippedPerks.value.some((perk, index) => perk !== savedPerks[index]))) {
  saveLoadout(perkStorageKey, equippedPerks.value)
}
watch(equippedPerks, (perks) => saveLoadout(perkStorageKey, perks), { flush: 'sync' })
watch(equippedInventory, (items) => saveLoadout(accountInventoryKey, items), { flush: 'sync' })

watch(audioSettings, (levels) => {
  try {
    window.localStorage.setItem(audioStorageKey, JSON.stringify(levels))
  } catch {
    // The sliders still apply for this session if storage is unavailable.
  }
}, { flush: 'sync' })

const connection = createRoomConnection(async (reason) => {
  homeError.value = reason
  await focusPlay()
}, (sounds) => playCombatSounds(sounds), { accountId: props.accountId, onSessionCheck: () => emit('check-session') })
const { room, playerId, park, reconnecting } = connection
const artLoader = shallowRef(null)
watch(() => room.value?.selectedMapId, (mapId, _, onCleanup) => {
  const loader = mapId ? createParkArtLoader(mapId) : null
  artLoader.value = loader
  if (loader) onCleanup(() => loader.dispose())
}, { flush: 'sync' })
watch(() => room.value?.phase === 'lobby' ? artLoader.value : null, (loader) => {
  loader?.preload()
}, { flush: 'post' })
const menuActive = computed(() => room.value?.phase !== 'park')
const { playCombatSounds, getFireworksSceneTime } = useGameAudio(audioSettings, menuActive, park)

watch(room, (value, previous) => {
  if (value && !previous && !joinFormOpen.value) lobby.value?.focusHeading()
  if (!value && previous?.phase === 'park') emit('check-session')
}, { flush: 'post' })

watch(() => browserOpen.value && !room.value, (active, _, onCleanup) => {
  if (!active) return
  let stopped = false
  let timer
  onCleanup(() => {
    stopped = true
    clearTimeout(timer)
  })

  async function refreshRooms() {
    try {
      const { rooms } = await connection.command('list_rooms')
      if (!stopped) {
        publicRooms.value = rooms
        roomListError.value = ''
      }
    } catch (error) {
      if (!stopped) roomListError.value = error.message
    } finally {
      if (!stopped) timer = setTimeout(refreshRooms, roomListRefreshMs)
    }
  }

  refreshRooms()
})

async function showRoomBrowser() {
  homeError.value = ''
  browserError.value = ''
  roomListError.value = ''
  publicRooms.value = null
  browserOpen.value = true
  await nextTick()
  browser.value?.focusHeading()
}

async function closeRoomBrowser() {
  browserOpen.value = false
  await focusPlay()
}

async function openRoom(type, fields) {
  if (pending.value || reconnecting.value) return
  const errorMessage = type === 'join' ? joinError : browserError
  errorMessage.value = ''
  pending.value = true
  try {
    await connection.command(type, { ...fields, perks: equippedPerks.value, inventory: equippedInventory.value })
    const cameFromPrompt = joinFormOpen.value
    if (cameFromPrompt) joinDialog.value.close()
    joinFormOpen.value = false
    inviteCode.value = ''
    browserOpen.value = false
    if (cameFromPrompt) {
      await nextTick()
      lobby.value?.focusHeading()
    }
  } catch (error) {
    errorMessage.value = error.message
  } finally {
    pending.value = false
  }
}

function joinWithCode() {
  const code = normalizeInviteCode(inviteCode.value)
  if (!code) {
    joinError.value = 'Enter a six-character room code using letters or digits.'
    joinInput.value?.focus()
    return
  }
  return openRoom('join', { code })
}

async function showJoinForm() {
  browserError.value = ''
  joinError.value = ''
  joinFormOpen.value = true
  joinDialog.value.showModal()
  await nextTick()
  joinInput.value?.focus()
}

async function cancelJoin() {
  if (pending.value) return
  joinDialog.value.close()
  joinFormOpen.value = false
  joinError.value = ''
  await nextTick()
  browser.value?.focusJoin()
}

async function focusPlay() {
  await nextTick()
  window.scrollTo(0, 0)
  home.value?.querySelector('#play')?.focus({ preventScroll: true })
}

async function leaveRoom() {
  await connection.leave()
  await focusPlay()
}

async function openHomeSettings() {
  homeError.value = ''
  homeSettingsOpen.value = true
  await nextTick()
  homeSettings.value?.focusHeading()
}

async function closeHomeSettings() {
  homeSettingsOpen.value = false
  await nextTick()
  homeSettingsButton.value?.focus()
}

async function closeHomePerks() {
  homePerksOpen.value = false
  await nextTick()
  homePerksButton.value?.focus()
}

function openHomePerks() {
  homePerksOpen.value = true
  emit('check-session')
}

async function closeCareer() {
  careerOpen.value = false
  await nextTick()
  careerButton.value?.focus()
}

function preventDrag(event) {
  event.preventDefault()
}

onMounted(() => {
  updateDisplayPrompt()
  mobileQuery.addEventListener('change', updateDisplayPrompt)
  portraitQuery.addEventListener('change', updateDisplayPrompt)
  document.addEventListener('fullscreenchange', updateDisplayPrompt)
  document.addEventListener('dragstart', preventDrag)
  window.addEventListener('pagehide', connection.leaveHostPage)
  connection.restore()
  window.render_game_to_text = () => JSON.stringify(game.value?.readState() ?? lobby.value?.readState() ?? career.value?.readState() ?? {
    screen: browserOpen.value ? (joinFormOpen.value ? 'join' : 'lobby') : homePerksOpen.value ? 'perks' : homeSettingsOpen.value ? 'settings' : 'home',
    actions,
    perks: equippedPerks.value,
    ...(browserOpen.value && { publicRooms: publicRooms.value }),
    notice: (browserOpen.value ? joinError.value || browserError.value || roomListError.value : homeError.value) || null,
  })
})

onUnmounted(() => {
  mobileQuery.removeEventListener('change', updateDisplayPrompt)
  portraitQuery.removeEventListener('change', updateDisplayPrompt)
  document.removeEventListener('fullscreenchange', updateDisplayPrompt)
  document.removeEventListener('dragstart', preventDrag)
  window.removeEventListener('pagehide', connection.leaveHostPage)
  connection.dispose()
  delete window.render_game_to_text
})
</script>

<template>
  <ParkGame
    v-if="room?.phase === 'loading' || room?.phase === 'park'"
    :key="room.loadingId"
    ref="game"
    v-model:audio-settings="audioSettings"
    :state="park"
    :map-id="room.selectedMapId"
    :art-loader="artLoader"
    :loading-id="room.phase === 'loading' ? room.loadingId : undefined"
    :loading-progress="room.loadingProgress"
    :ranked="room.roomType === 'ranked'"
    :host="room.hostId === playerId"
    :player-id="playerId"
    :reconnecting="reconnecting"
    :screen-blocked="Boolean(displayPrompt)"
    :input="connection.input"
    :command="connection.command"
    :leave="leaveRoom"
    :play-sounds="playCombatSounds"
    :get-fireworks-scene-time="getFireworksSceneTime"
  />
  <div v-else class="menu-shell" :class="{ 'menu-with-wallet': economy }">
    <CurrencyAmounts v-if="economy" class="menu-wallet" :amounts="economy.wallet" />
    <RoomLobby v-if="room" ref="lobby" :room="room" :player-id="playerId" :reconnecting="reconnecting"
      :command="connection.command" :leave="leaveRoom" />
    <RoomBrowser v-else-if="browserOpen" ref="browser" :rooms="publicRooms" :pending="pending" :notice="browserError || roomListError"
      @back="closeRoomBrowser" @create="openRoom('create')" @join-code="showJoinForm" @join-room="openRoom('join_public', { roomId: $event })" />
    <PerksInventory v-else-if="homePerksOpen" v-model="equippedPerks" v-model:items="equippedInventory"
      :unlocked-item-ids="unlockedItemIds" :unlocked-perk-ids="unlockedPerkIds"
      :purchase="purchase" class="game-scene" @back="closeHomePerks" />
    <CareerPage v-else-if="careerOpen && !isGuest" ref="career" class="game-scene" @back="closeCareer" @check-session="emit('check-session')" />
    <main v-else ref="home" class="home game-scene" :class="{ 'home-settings-open': homeSettingsOpen }">
      <section class="home-menu" aria-labelledby="game-title">
        <h1 id="game-title">Kill the Killer</h1>

        <AudioSettings v-if="homeSettingsOpen" ref="homeSettings" v-model="audioSettings"
          @back="closeHomeSettings" @keydown.esc.prevent="closeHomeSettings" />
        <div v-else class="menu-actions">
          <button id="play" class="glass-button" type="button" :disabled="pending || reconnecting" @click="showRoomBrowser">Play</button>
          <button v-if="!isGuest" ref="careerButton" class="glass-button" type="button" :disabled="pending || reconnecting"
            @click="careerOpen = true">Career</button>
          <button ref="homePerksButton" class="glass-button" type="button" :disabled="pending || reconnecting"
            @click="openHomePerks">Perks &amp; Inventory</button>
          <button ref="homeSettingsButton" class="glass-button" type="button" :disabled="pending || reconnecting"
            @click="openHomeSettings">Settings</button>
          <button class="glass-button" type="button" @click="emit('logout')">{{ isGuest ? 'Back to login' : 'Log out' }}</button>
        </div>
        <p class="menu-notice" role="status" aria-live="polite" aria-atomic="true">
          <span v-if="homeError || reconnecting">{{ homeError || 'Reconnecting to your room…' }}</span>
        </p>
      </section>
    </main>
  </div>
  <dialog ref="joinDialog" class="join-dialog" aria-labelledby="join-code-label" @cancel.prevent="cancelJoin">
    <form class="join-form" @submit.prevent="joinWithCode">
      <label id="join-code-label" for="join-code">Invite Code</label>
      <input
        id="join-code"
        ref="joinInput"
        v-model="inviteCode"
        maxlength="6"
        autocomplete="off"
        autocapitalize="characters"
        spellcheck="false"
        :disabled="pending"
        @input="joinError = ''"
      />
      <div class="join-actions">
        <button class="glass-button" type="submit" :disabled="pending">Join Room</button>
        <button class="glass-button" type="button" :disabled="pending" @click="cancelJoin">Back</button>
      </div>
      <p v-if="joinError" class="join-error" role="alert">{{ joinError }}</p>
    </form>
  </dialog>
  <dialog ref="displayDialog" class="display-prompt" aria-labelledby="display-prompt-message" @cancel.prevent>
    <div class="display-prompt-content">
      <p id="display-prompt-message">{{ displayPrompt === 'landscape' ? 'Turn to landscape for better experience' : 'Make it fullscreen' }}</p>
      <template v-if="displayPrompt === 'fullscreen'">
        <button v-if="fullscreenAvailable" ref="fullscreenButton" type="button" class="glass-button"
          :disabled="fullscreenPending" @click="enterFullscreen">Go fullscreen</button>
        <p v-if="!fullscreenAvailable || fullscreenError" class="display-prompt-status" role="status">
          {{ fullscreenError ? 'The browser did not enter fullscreen.' : 'Fullscreen is unavailable in this browser.' }}
        </p>
        <button v-if="!fullscreenAvailable || fullscreenError" type="button" class="glass-button"
          @click="continueWithoutFullscreen">Continue without fullscreen</button>
      </template>
    </div>
  </dialog>
</template>

<style>
:root {
  font-family: system-ui, sans-serif;
  color: #fff7ed;
  background-color: #44271f;
}

* {
  box-sizing: border-box;
}

body {
  margin: 0;
  -webkit-user-select: none;
  user-select: none;
  -webkit-touch-callout: none;
}

input:not([type="range"]), textarea {
  -webkit-user-select: text;
  user-select: text;
}

body:has(.display-prompt[open]) { overflow: hidden; }

.display-prompt[open] {
  position: fixed;
  inset: 0;
  display: grid;
  place-items: center;
  width: 100%;
  height: 100%;
  max-width: none;
  max-height: none;
  margin: 0;
  padding: 24px;
  border: 0;
  background: #000;
  color: #fff;
  text-align: center;
  font-size: clamp(1.125rem, 5vw, 1.5rem);
  font-weight: 700;
  touch-action: manipulation;
}

.display-prompt::backdrop { background: #000; }
.display-prompt-content { display: grid; justify-items: center; gap: 10px; }
.display-prompt p { max-width: 24ch; margin: 0; }
.display-prompt .display-prompt-status { font-size: 0.875rem; font-weight: 400; }

.game-scene {
  --scene-art: url('../assets/images/background/desktop.png');

  min-height: 100vh;
  min-height: 100dvh;
  background-image: var(--scene-tint, linear-gradient(transparent, transparent)), var(--scene-art);
  background-position: center;
  background-size: cover;
  background-repeat: no-repeat;
}

.menu-shell { position: relative; }
.menu-wallet {
  position: absolute;
  z-index: 2;
  inset-block-start: max(8px, env(safe-area-inset-top));
  inset-inline-end: max(12px, env(safe-area-inset-right));
}
.menu-with-wallet .room { padding-block-start: max(48px, clamp(20px, 5vw, 58px)); }
.menu-with-wallet .room-browser { padding-block-start: 46px; }

@media (max-width: 540px) {
  .menu-with-wallet :is(.perks-screen, .career, .home-settings-open) { padding-block-start: 46px; }
}

.home {
  display: grid;
  place-items: center;
  padding: 60px 16px;
}

.home-settings-open { padding-block: 16px; }

.home-menu {
  position: relative;
  display: grid;
  justify-items: center;
  gap: clamp(24px, 4vmin, 40px);
  width: 100%;
  text-align: center;
}

.home-menu h1 {
  margin: 0;
  font-family: Impact, 'Arial Narrow', system-ui, sans-serif;
  font-size: clamp(2.65rem, 7.5vw, 5.5rem);
  font-weight: 900;
  line-height: 1.06;
  letter-spacing: 0.035em;
  text-transform: uppercase;
  text-wrap: balance;
  -webkit-text-stroke: 0.045em #412118;
  paint-order: stroke fill;
  text-shadow: 0 0.055em #412118, 0 0.095em 0.2em #30160fb0;
}

.menu-actions {
  display: grid;
  gap: 12px;
  width: min(100%, clamp(13rem, 22vw, 16rem));
}

.join-dialog {
  width: min(calc(100% - 24px), 21rem);
  padding: 18px;
  border: 1px solid #ffdfba80;
  border-radius: 24px;
  background: #41241deb;
  backdrop-filter: blur(16px);
  box-shadow: inset 0 1px 0 #fff4e459, 0 10px 28px #20100c55;
  color: inherit;
}

.join-dialog::backdrop { background: #170f18a8; }
.join-form { display: grid; gap: 10px; text-align: left; }
.join-error { margin: 0; color: #ffd6bf; font-size: 0.875rem; }

.join-form label {
  font-weight: 700;
}

.join-form input {
  width: 100%;
  min-height: 44px;
  padding: 8px 12px;
  border: 1px solid #ffd5ad80;
  border-radius: 12px;
  background: #2d1715;
  color: inherit;
  font: 700 1rem ui-monospace, monospace;
  letter-spacing: 0.12em;
  text-transform: uppercase;
}

.join-form input:focus-visible {
  outline: 2px solid #fff6e5;
  outline-offset: 2px;
}

.join-actions {
  display: grid;
  grid-template-columns: 1fr auto;
  gap: 8px;
}

.glass-button:disabled {
  opacity: 0.65;
  cursor: wait;
}

.glass-button {
  min-height: 56px;
  padding: 12px 20px;
  border: 1px solid #fff1dc94;
  border-bottom-color: #ffd1aa66;
  border-radius: 21px;
  background:
    radial-gradient(ellipse at 27% 0%, #fff5df55, transparent 67%),
    linear-gradient(180deg, #733f2afa, #432319f5);
  box-shadow:
    inset 0 1px 0 #fff4e4b0,
    inset 0 -3px 8px #ffceaa28,
    0 5px 14px #2f160e55;
  color: inherit;
  font: 700 1.05rem / 1.25 system-ui, sans-serif;
  letter-spacing: 0.02em;
  text-shadow: 0 1px 3px #311710;
  cursor: pointer;
  -webkit-tap-highlight-color: transparent;
  transition: box-shadow 160ms ease, transform 160ms ease;
}

@supports ((backdrop-filter: blur(1px)) or (-webkit-backdrop-filter: blur(1px))) {
  .glass-button {
    background:
      radial-gradient(ellipse at 27% 0%, #fff5df52, transparent 67%),
      linear-gradient(180deg, #512a21b8, #361810d1);
    -webkit-backdrop-filter: blur(16px) saturate(145%);
    backdrop-filter: blur(16px) saturate(145%);
  }
}

@media (hover: hover) {
  .glass-button:hover {
    box-shadow:
      inset 0 2px 0 #fff4e4dc,
      inset 0 -4px 10px #ffceaa50,
      0 8px 17px #2f160e70;
    transform: translateY(-2px);
  }
}

.glass-button:active {
  transform: translateY(1px);
}

.glass-button:focus-visible {
  outline: 3px solid #fff6e5;
  outline-offset: 3px;
}

.menu-notice {
  position: absolute;
  inset: calc(100% + 14px) 0 auto;
  margin: 0;
  font-size: 0.875rem;
  font-weight: 600;
  line-height: 1.4;
  pointer-events: none;
}

.menu-notice span {
  display: inline-block;
  padding: 7px 14px;
  border-radius: 2rem;
  background: #342018ed;
  box-shadow: 0 3px 12px #2f160e55;
}

@media (orientation: portrait) {
  .game-scene {
    --scene-art: url('../assets/images/background/mobile.png');
  }
}

@media (max-height: 500px) {
  .home-settings-open { padding-block: 12px; }
  .home-settings-open .home-menu { gap: 10px; }
  .home-settings-open .home-menu h1 { font-size: clamp(1.75rem, 7dvh, 2.5rem); }
}

@media (prefers-reduced-motion: reduce) {
  .glass-button {
    transition: none;
  }
}
</style>
