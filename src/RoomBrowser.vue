<script setup>
import { ref } from 'vue'
import { capacity, mapName } from '../shared/lobbyRules.js'

defineProps({
  rooms: { type: Array, default: null },
  pending: Boolean,
  notice: { type: String, default: '' },
})
defineEmits(['back', 'create', 'join-code', 'join-room'])

const heading = ref(null)
const joinButton = ref(null)
defineExpose({
  focusHeading: () => heading.value?.focus(),
  focusJoin: () => joinButton.value?.focus(),
})
</script>

<template>
  <main class="room-browser game-scene">
    <div class="directory-layout">
      <header class="directory-header">
        <h1 ref="heading" tabindex="-1">Lobby</h1>
        <button class="glass-button directory-button" type="button" :disabled="pending" @click="$emit('back')">Back</button>
      </header>
      <section class="directory-pane" aria-labelledby="public-rooms-title">
        <div class="directory-actions">
          <button class="glass-button directory-button" type="button" :disabled="pending" @click="$emit('create')">Create</button>
          <button ref="joinButton" class="glass-button directory-button" type="button" :disabled="pending"
            aria-haspopup="dialog" @click="$emit('join-code')">Join</button>
        </div>
        <h2 id="public-rooms-title">Public rooms</h2>
        <ul v-if="rooms?.length" class="directory-list" aria-labelledby="public-rooms-title" tabindex="0">
          <li v-for="room in rooms" :key="room.id" class="directory-row" :class="{ 'directory-row-full': room.playerCount >= capacity }">
            <div class="directory-room">
              <div class="directory-host">
                <strong>{{ room.hostName }}</strong>
                <span class="directory-type" :class="{ 'directory-type-ranked': room.roomType === 'ranked' }">
                  {{ room.roomType === 'ranked' ? 'Ranked' : 'Chill' }}
                </span>
              </div>
              <span>{{ room.playerCount }} / {{ capacity }} players <span aria-hidden="true">·</span> {{ mapName(room.modeId) }}</span>
            </div>
            <button class="glass-button directory-button" type="button" :disabled="pending || room.playerCount >= capacity"
              :aria-label="`Join ${room.hostName}'s room`" @click="$emit('join-room', room.id)">Join</button>
          </li>
        </ul>
        <p v-else class="directory-empty">{{ rooms ? 'No public rooms are open.' : notice ? 'Room list unavailable.' : 'Loading rooms…' }}</p>
        <p v-if="notice" class="directory-notice" role="status">{{ notice }}</p>
      </section>
    </div>
  </main>
</template>

<style scoped>
.room-browser {
  --scene-tint: linear-gradient(135deg, #190f169c, #351d1e70);
  display: grid;
  place-items: center;
  padding: 12px 16px;
}

.directory-layout {
  width: min(37rem, 100%, max(15rem, calc(100dvh - 82px)));
}

.directory-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 8px;
}

.directory-header h1 {
  margin: 0;
  font-size: clamp(1.6rem, 4vw, 2.25rem);
  text-shadow: 0 2px 8px #20100c;
}

.directory-pane {
  display: grid;
  grid-template-rows: auto auto minmax(0, 1fr);
  gap: clamp(9px, 2vmin, 16px);
  aspect-ratio: 1;
  min-height: 0;
  padding: clamp(12px, 3vmin, 22px);
  border: 1px solid #ffdfba86;
  border-radius: clamp(20px, 4vw, 30px);
  background: linear-gradient(155deg, #432a2de6, #241a22ed);
  backdrop-filter: blur(18px) saturate(125%);
  box-shadow: inset 0 1px 0 #fff4e468, 0 16px 42px #150d18a0;
}

.directory-pane h2 {
  margin: 0;
  font-size: 1.05rem;
}

.directory-actions {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 9px;
}

.directory-button {
  min-height: 42px;
  padding: 6px 14px;
  border-radius: 14px;
  font-size: 0.9rem;
}

.directory-button:disabled {
  cursor: not-allowed;
  transform: none;
}

.directory-list {
  display: grid;
  align-content: start;
  gap: 8px;
  min-width: 0;
  margin: 0;
  padding: 2px 3px 4px 1px;
  overflow-y: auto;
  overscroll-behavior: contain;
  scrollbar-color: #ffd9b87d transparent;
  list-style: none;
}

.directory-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: center;
  gap: 10px;
  padding: 8px 9px 8px 12px;
  border: 1px solid #b3ff614a;
  border-radius: 15px;
  background: #b3ff612e;
}

.directory-row-full {
  border-color: #ff7a615c;
  background: #ff7a6136;
}

.directory-room {
  display: grid;
  gap: 3px;
  overflow-wrap: anywhere;
}

.directory-room > span {
  color: #f7e3d6;
  font-size: 0.78rem;
}

.directory-host {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 8px;
}

.directory-type {
  padding: 2px 8px;
  border-radius: 999px;
  background: #dbf3c733;
  color: #edffd8;
  font-size: 0.72rem;
  font-weight: 700;
}

.directory-type-ranked { background: #b5d9ff38; color: #e1f0ff; }

.directory-notice,
.directory-empty {
  margin: 0;
  font-size: 0.88rem;
}

.directory-empty { align-self: center; text-align: center; color: #f7e3d6; }
.directory-notice { color: #ffd6bf; }
</style>
