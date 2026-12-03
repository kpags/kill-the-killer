<script setup>
import { computed } from 'vue'
import { clampElo, rankForElo } from '../shared/ranking.js'

const props = defineProps({
  elo: { type: Number, required: true },
  animated: Boolean,
})
const points = computed(() => Math.round(clampElo(props.elo)))
const rank = computed(() => rankForElo(points.value))
const fraction = computed(() => Math.max(0, Math.min(1,
  (props.elo - rank.value.min) / (rank.value.max - rank.value.min))))
</script>

<template>
  <div class="rank-progress">
    <h2>{{ rank.name }}</h2>
    <div class="rank-track" role="progressbar" aria-label="Rank progress" :aria-valuemin="rank.min"
      :aria-valuemax="rank.max" :aria-valuenow="points" :aria-valuetext="`${points} of ${rank.max} Elo in ${rank.name}`">
      <div :key="rank.name" class="rank-fill" :class="{ 'rank-fill-animated': animated }"
        :style="{ transform: `scaleX(${fraction})` }"></div>
      <strong class="rank-value" aria-hidden="true">{{ points }}/{{ rank.max }}</strong>
    </div>
  </div>
</template>

<style scoped>
.rank-progress {
  display: grid;
  gap: 8px;
  width: min(100%, 35rem);
  margin-inline: auto;
  text-align: center;
}
h2 {
  margin: 0 0 6px;
  font-size: clamp(1.9rem, 8vmin, 4.5rem);
  font-weight: 900;
  line-height: 1.08;
  color: white;
  -webkit-text-stroke: 0.14em #0e0d12;
  paint-order: stroke fill;
}
.rank-track {
  position: relative;
  height: clamp(20px, 4vmin, 24px);
  overflow: hidden;
  border: 1px solid #e7f2ff7d;
  border-radius: 999px;
  background: #131d32;
}
.rank-fill {
  height: 100%;
  border-radius: inherit;
  background: #86cdff;
  transform-origin: left;
}
.rank-fill-animated { transition: transform 65ms linear; }
.rank-value {
  position: absolute;
  inset: 0;
  display: grid;
  place-items: center;
  color: #fff;
  font-size: 0.75rem;
  font-variant-numeric: tabular-nums;
  -webkit-text-stroke: 2px #131d32;
  paint-order: stroke fill;
}
@media (prefers-reduced-motion: reduce) {
  .rank-fill-animated { transition: none; }
}
</style>
