<script setup>
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { rankAnimationMs, rankForElo } from '../shared/ranking.js'
import RankProgress from './RankProgress.vue'
import CurrencyAmounts from './CurrencyAmounts.vue'

const props = defineProps({
  result: { type: Object, required: true },
  serverTime: { type: Number, required: true },
  playSounds: { type: Function, required: true },
  reconnecting: Boolean,
  exiting: Boolean,
  error: String,
})
const emit = defineEmits(['exit'])
const clock = ref(props.serverTime)
const panel = ref(null)
const exitButton = ref(null)
const motion = window.matchMedia('(prefers-reduced-motion: reduce)')
const reducedMotion = ref(motion.matches)
let serverReceivedAt = performance.now()
let frameId

const saved = computed(() => props.result.startsAt != null)
const complete = computed(() => !props.result.ranked || !saved.value || clock.value >= props.result.startsAt + rankAnimationMs)
const seconds = computed(() => Math.max(0, Math.ceil((props.result.endsAt - clock.value) / 1000)))
const returnProgress = computed(() => Math.max(0, props.result.endsAt - clock.value))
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
watch(saved, (ready) => {
  if (ready && props.result.ranked && !complete.value && delta.value) {
    props.playSounds([{ kind: delta.value > 0 ? 'elo-gained' : 'elo-lost' }])
  }
}, { immediate: true })
watch(complete, async (ready) => {
  if (!ready) return
  if (saved.value && props.result.ranked && rankForElo(props.result.before) !== rankForElo(props.result.after)) {
    props.playSounds([{ kind: delta.value > 0 ? 'rank-up' : 'rank-down' }])
  }
  await nextTick()
  exitButton.value?.focus({ preventScroll: true })
})
onMounted(() => {
  panel.value?.focus({ preventScroll: true })
  motion.addEventListener('change', updateMotion)
  frameId = requestAnimationFrame(updateClock)
})
onUnmounted(() => {
  motion.removeEventListener('change', updateMotion)
  cancelAnimationFrame(frameId)
})
</script>

<template>
  <section ref="panel" class="rank-result" :aria-label="result.ranked ? 'Ranked result' : 'Match result'" tabindex="-1">
    <template v-if="saved && result.ranked">
      <RankProgress :elo="displayedElo" :animated="!complete" />
      <p class="rank-delta" :class="{ 'rank-loss': delta < 0 }" role="status">{{ deltaText }}</p>
    </template>
    <progress v-else-if="saved" class="match-return-progress" aria-label="Time until returning to Home"
      :max="result.endsAt - result.startsAt" :value="returnProgress" />
    <p v-else role="status">Saving match rewards…</p>
    <CurrencyAmounts v-if="result.currency" class="match-currency" :amounts="result.currency" gains />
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
.rank-result:focus { outline: none; }
p { margin: 0; }
.rank-delta { color: #a9e0ff; font-size: 1.3rem; font-weight: 800; }
.rank-loss { color: #ffb4a8; }
.match-return-progress { width: 100%; height: 12px; accent-color: #edba79; }
.match-currency { justify-content: center; }
.rank-exit { display: grid; justify-items: center; gap: 6px; font-size: 0.85rem; }
.rank-exit button { width: min(100%, 10rem); min-height: 42px; }
</style>
