<script setup>
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { rankAnimationMs } from '../shared/ranking.js'
import RankProgress from './RankProgress.vue'

const props = defineProps({
  result: { type: Object, required: true },
  serverTime: { type: Number, required: true },
  reconnecting: Boolean,
  exiting: Boolean,
  error: String,
})
const emit = defineEmits(['exit'])
const clock = ref(props.serverTime)
const heading = ref(null)
const exitButton = ref(null)
const motion = window.matchMedia('(prefers-reduced-motion: reduce)')
const reducedMotion = ref(motion.matches)
let serverReceivedAt = performance.now()
let frameId

const saved = computed(() => props.result.startsAt != null)
const complete = computed(() => !saved.value || clock.value >= props.result.startsAt + rankAnimationMs)
const seconds = computed(() => Math.max(0, Math.ceil((props.result.endsAt - clock.value) / 1000)))
const displayedElo = computed(() => {
  const { before, after, startsAt } = props.result
  if (complete.value || reducedMotion.value) return after
  const amount = Math.max(0, Math.min(1, (clock.value - startsAt) / rankAnimationMs))
  return before + (after - before) * amount
})
const delta = computed(() => props.result.after - props.result.before)
const deltaText = computed(() => delta.value ? `${delta.value > 0 ? '+' : '−'}${Math.abs(delta.value)} Elo` : 'No Elo change')

function updateClock(now) {
  clock.value = Math.max(clock.value, props.serverTime + now - serverReceivedAt)
  frameId = requestAnimationFrame(updateClock)
}

function updateMotion(event) {
  reducedMotion.value = event.matches
}

watch(() => props.serverTime, () => { serverReceivedAt = performance.now() }, { flush: 'sync' })
watch(complete, async (ready) => {
  if (!ready) return
  await nextTick()
  exitButton.value?.focus({ preventScroll: true })
})
onMounted(() => {
  heading.value?.focus({ preventScroll: true })
  motion.addEventListener('change', updateMotion)
  frameId = requestAnimationFrame(updateClock)
})
onUnmounted(() => {
  motion.removeEventListener('change', updateMotion)
  cancelAnimationFrame(frameId)
})
</script>

<template>
  <section class="rank-result" aria-labelledby="rank-result-title">
    <h1 id="rank-result-title" ref="heading" tabindex="-1">Ranked Result</h1>
    <template v-if="saved">
      <RankProgress :elo="displayedElo" :animated="!complete" />
      <p class="rank-delta" :class="{ 'rank-loss': delta < 0 }" role="status">{{ deltaText }}</p>
    </template>
    <p v-else role="status">Saving rank…</p>
    <div v-if="complete" class="rank-exit">
      <button ref="exitButton" type="button" class="glass-button" :disabled="exiting || reconnecting" @click="emit('exit')">Exit</button>
      <p>{{ reconnecting ? 'Reconnecting…' : `Returning to Home in ${seconds}s` }}</p>
      <p v-if="error" role="status">{{ error }}</p>
    </div>
  </section>
</template>

<style scoped>
.rank-result {
  display: grid;
  width: min(100%, 39rem);
  min-height: min(240px, 75dvh);
  align-content: center;
  gap: 10px;
  padding: clamp(14px, 5vmin, 28px);
  border: 1px solid #c1dcff4d;
  border-radius: 22px;
  background: #101729f5;
  box-shadow: 0 18px 50px #05071280;
}
h1, p { margin: 0; }
h1 { font-size: clamp(1.15rem, 5vmin, 1.65rem); }
.rank-delta { color: #a9e0ff; font-size: 1.3rem; font-weight: 800; }
.rank-loss { color: #ffb4a8; }
.rank-exit { display: grid; justify-items: center; gap: 6px; font-size: 0.85rem; }
.rank-exit button { width: min(100%, 10rem); min-height: 42px; }
</style>
