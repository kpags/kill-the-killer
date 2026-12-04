<script setup>
import { computed, onMounted, onUnmounted, ref, useId } from 'vue'
import { clampElo, rankForElo } from '../shared/ranking.js'
import { accountRequest } from './accountApi.js'
import RankProgress from './RankProgress.vue'
import RankModel from './RankModel.vue'
import TabStrip from './TabStrip.vue'
import { rankArt } from './rankArt.js'

const emit = defineEmits(['back', 'check-session'])
const id = useId()
const tab = ref('rank')
const heading = ref(null)
const loading = ref(true)
const failure = ref('')
const elo = ref(null)
const model = computed(() => elo.value == null ? null : rankArt(rankForElo(elo.value).id))
const tabs = { rank: 'Rank', level: 'Level', missions: 'Past Missions' }
let disposed = false

async function loadRank() {
  loading.value = true
  failure.value = ''
  try {
    const result = await accountRequest('rank')
    if (!Number.isInteger(result.elo) || clampElo(result.elo) !== result.elo) {
      throw new Error('Rank is temporarily unavailable.')
    }
    if (!disposed) elo.value = result.elo
  } catch (error) {
    if (disposed) return
    if (error.status === 401) emit('check-session')
    failure.value = error.message
  } finally {
    if (!disposed) loading.value = false
  }
}

onMounted(() => {
  heading.value?.focus()
  loadRank()
})
onUnmounted(() => { disposed = true })
defineExpose({
  readState: () => ({
    screen: 'career', tab: tab.value, elo: elo.value, rank: elo.value == null ? null : rankForElo(elo.value).name,
    loading: loading.value, notice: failure.value || null,
  }),
})
</script>

<template>
  <main class="career" :aria-labelledby="`${id}-title`" @keydown.esc.prevent="emit('back')">
    <header class="career-header">
      <h1 :id="`${id}-title`" ref="heading" tabindex="-1">Career</h1>
      <TabStrip v-model="tab" :base-id="id" :tabs="tabs" :disabled-tabs="['level', 'missions']" label="Career" />
    </header>
    <section :id="`${id}-panel-rank`" class="career-rank" role="tabpanel" :aria-labelledby="`${id}-tab-rank`">
      <p v-if="loading" role="status">Loading rank…</p>
      <div v-else-if="failure">
        <p role="status">{{ failure }}</p>
        <button type="button" class="glass-button" @click="loadRank">Retry</button>
      </div>
      <div v-else-if="elo != null" class="career-rank-details">
        <RankModel v-if="model" class="career-rank-model" :art="model" />
        <RankProgress :elo="elo" />
      </div>
    </section>
    <button type="button" class="glass-button career-back" @click="emit('back')">Back</button>
  </main>
</template>

<style scoped>
.career {
  --tab-track: #1a1013dd;
  --tab-active: #694939;
  display: grid;
  grid-template-rows: minmax(max-content, 1fr) auto minmax(max-content, 1fr);
  justify-items: center;
  gap: clamp(14px, 4vmin, 32px);
  padding: clamp(16px, 5vmin, 44px);
  color: #fff7ed;
  text-align: center;
}
.career-header { width: min(100%, 35rem); align-self: start; }
h1 { margin: 0 0 12px; font-size: clamp(1.35rem, 5vmin, 2.5rem); }
.career-rank {
  display: grid;
  width: min(100%, 35rem);
  align-items: center;
  justify-items: stretch;
}
.career-rank > div:not(.career-rank-details), .career-rank > p {
  padding: 12px;
  border-radius: 14px;
  background: #160f14da;
}
.career-rank-details {
  display: grid;
  justify-items: center;
  gap: clamp(10px, 2.5dvh, 24px);
}
.career-rank-model {
  width: min(100%, clamp(84px, 29dvh, 232px));
  aspect-ratio: 1;
}
.career-back { width: min(100%, 12rem); align-self: end; }

@media (max-height: 490px) {
  .career { gap: 8px; padding: 12px 16px; }
  .career-header h1 { margin-bottom: 6px; }
  .career-rank-details { gap: 8px; }
  .career-rank-model { width: min(100%, clamp(75px, 25dvh, 130px)); }
  .career-back { min-height: 44px; }
}
</style>
