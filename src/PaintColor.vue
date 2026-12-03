<script setup>
import { computed, ref } from 'vue'

const color = defineModel({ type: String, required: true })
const open = defineModel('open', { type: Boolean, required: true })
const hue = ref(0)
const saturation = ref(0)
const brightness = ref(100)
const marker = computed(() => {
  const radians = hue.value * Math.PI / 180
  const radius = saturation.value / 2
  return { left: `${50 + Math.sin(radians) * radius}%`, top: `${50 - Math.cos(radians) * radius}%` }
})

function updateColor() {
  const value = brightness.value / 100
  const chroma = value * saturation.value / 100
  const component = (offset) => {
    const phase = (hue.value / 60 + offset) % 6
    return Math.round(255 * (value - chroma * Math.max(0, Math.min(phase, 4 - phase, 1))))
      .toString(16).padStart(2, '0')
  }
  color.value = `#${component(5)}${component(3)}${component(1)}`
}

function adjustBrightness(event) {
  brightness.value = event.currentTarget.valueAsNumber
  updateColor()
}

function pick(event) {
  if (event.type === 'pointerdown') {
    if (event.button !== 0) return
    event.currentTarget.setPointerCapture(event.pointerId)
  } else if (!event.currentTarget.hasPointerCapture(event.pointerId)) return
  const bounds = event.currentTarget.getBoundingClientRect()
  const x = event.clientX - bounds.left - bounds.width / 2
  const y = event.clientY - bounds.top - bounds.height / 2
  hue.value = (Math.atan2(x, -y) * 180 / Math.PI + 360) % 360
  saturation.value = Math.min(100, Math.hypot(x, y) / (bounds.width / 2) * 100)
  updateColor()
}
</script>

<template>
  <div class="paint-color">
    <button type="button" class="paint-icon paint-color-toggle" aria-label="Brush color" :aria-expanded="open"
      @click="open = !open">
      <span class="paint-color-preview" :style="{ background: color }"></span>
    </button>
    <div v-if="open" class="paint-palette" role="group" aria-label="Brush color wheel">
      <div class="paint-color-wheel" aria-hidden="true" @pointerdown="pick" @pointermove="pick">
        <span :style="marker"></span>
      </div>
      <label>Brightness <input :value="brightness" type="range" min="0" max="100" @input="adjustBrightness"></label>
      <input v-model="color" type="color" aria-label="Choose a custom brush color">
    </div>
  </div>
</template>

<style scoped>
.paint-color { position: relative; }
.paint-color-toggle {
  --paint-icon-bg: conic-gradient(from 0deg, #f04444, #ffc843, #52b857, #2db5bc, #4773df, #bd59c1, #f04444);
}
.paint-color-preview {
  width: 18px;
  height: 18px;
  border: 2px solid white;
  border-radius: 50%;
  box-shadow: 0 1px 4px #0005;
}
.paint-palette {
  position: absolute;
  z-index: 2;
  top: calc(100% + 6px);
  left: 0;
  display: grid;
  grid-template-columns: 104px 91px;
  align-items: center;
  gap: 5px 10px;
  padding: 8px;
  border: 1px solid #cbd3de;
  border-radius: 12px;
  background: #fff;
  box-shadow: 0 4px 14px #151f3829;
}
.paint-color-wheel {
  position: relative;
  grid-row: span 2;
  width: 104px;
  aspect-ratio: 1;
  border-radius: 50%;
  background: radial-gradient(circle closest-side, white, #fff0),
    conic-gradient(red, yellow, lime, cyan, blue, magenta, red);
  touch-action: none;
  cursor: crosshair;
}
.paint-color-wheel span {
  position: absolute;
  width: 12px;
  height: 12px;
  border: 2px solid white;
  border-radius: 50%;
  box-shadow: 0 0 2px 1px #0008;
  transform: translate(-50%, -50%);
  pointer-events: none;
}
.paint-palette label { font-size: 0.75rem; }
.paint-palette input { max-width: 100%; }
</style>
