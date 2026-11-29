<script setup>
import { computed, nextTick, onMounted, onUnmounted, ref } from 'vue'
import { perkDescriptions } from '../shared/perks.js'
import { perkIcon as imageOf, perkName as nameOf } from './perkArt.js'

const slots = defineModel({ type: Array, required: true })
const emit = defineEmits(['back'])
const perksTab = ref(null)
const carouselWindow = ref(null)
const carouselTrack = ref(null)
const selectedSlot = ref(0)
const tooltip = ref(null)
const tooltipPanel = ref(null)
const firstVisible = ref(0)
const visibleCount = ref(1)
const dragOffset = ref(0)
let cardStep = 0
let resizeObserver
let touch
let holdTimer
let suppressTap = false

const perkNames = Object.keys(perkDescriptions)
const lastStart = computed(() => Math.max(0, perkNames.length - visibleCount.value))

function isVisible(index) {
  return index >= firstVisible.value && index < firstVisible.value + visibleCount.value
}

function measureCarousel() {
  const card = carouselTrack.value.firstElementChild
  if (!card) return
  const gap = parseFloat(getComputedStyle(carouselTrack.value).columnGap)
  const width = card.getBoundingClientRect().width
  cardStep = width + gap
  const space = carouselWindow.value.getBoundingClientRect().width
  visibleCount.value = Math.max(1, Math.min(perkNames.length, Math.floor((space + gap + 0.01) / cardStep)))
  firstVisible.value = Math.min(firstVisible.value, lastStart.value)
  tooltip.value = null
}

function equip(perk) {
  const next = [...slots.value]
  const current = selectedSlot.value
  const previous = next.indexOf(perk)
  if (previous === current) next[current] = null
  else {
    if (previous !== -1) next[previous] = next[current]
    next[current] = perk
  }
  slots.value = next
}

async function browse(direction, event) {
  tooltip.value = null
  const index = Number(event?.target.dataset.perkIndex)
  if (Number.isInteger(index)) {
    const next = Math.max(0, Math.min(index + direction, perkNames.length - 1))
    if (next < firstVisible.value) firstVisible.value = next
    else if (!isVisible(next)) firstVisible.value = next - visibleCount.value + 1
    await nextTick()
    carouselTrack.value.children[next]?.focus({ preventScroll: true })
    return
  }
  firstVisible.value = Math.max(0, Math.min(firstVisible.value + direction, lastStart.value))
}

async function showTooltip(perk, card) {
  if (!perk) return
  const rect = card.getBoundingClientRect()
  tooltip.value = { perk, x: rect.left + rect.width / 2, y: rect.top }
  const shown = tooltip.value
  await nextTick()
  if (tooltip.value !== shown || !tooltipPanel.value) return
  const height = tooltipPanel.value.offsetHeight
  const above = rect.top - height - 6
  const top = above >= 8 ? above : rect.bottom + 6
  shown.y = Math.max(8, Math.min(top, window.innerHeight - height - 8))
}

function mouseTooltip(event, perk) {
  if (event.pointerType === 'mouse') showTooltip(perk, event.currentTarget)
}

function focusTooltip(event, perk) {
  if (event.currentTarget.matches(':focus-visible')) showTooltip(perk, event.currentTarget)
}

function startTouch(event) {
  if (touch) return
  suppressTap = false
  if (event.pointerType !== 'touch') return
  const card = event.target.closest('.perk-box')
  const swipeable = Boolean(event.target.closest('.perk-viewport'))
  if (!card && !swipeable) return
  touch = { id: event.pointerId, x: event.clientX, y: event.clientY, card, swipeable, held: false }
  if (card?.dataset.perk) {
    holdTimer = setTimeout(() => {
      touch.held = true
      suppressTap = true
      showTooltip(card.dataset.perk, card)
    }, 450)
  }
}

function moveTouch(event) {
  if (event.pointerId !== touch?.id || touch.held) return
  const dx = event.clientX - touch.x
  const dy = event.clientY - touch.y
  if (Math.hypot(dx, dy) <= 10) return
  clearTimeout(holdTimer)
  suppressTap = true
  tooltip.value = null
  if (touch.swipeable && Math.abs(dx) > Math.abs(dy)) {
    const left = firstVisible.value < lastStart.value ? -cardStep : 0
    const right = firstVisible.value > 0 ? cardStep : 0
    dragOffset.value = Math.max(left, Math.min(dx, right))
  }
}

function endTouch(event) {
  if (event.pointerId !== touch?.id) return
  clearTimeout(holdTimer)
  const dx = event.clientX - touch.x
  const dy = event.clientY - touch.y
  if (event.type === 'pointerup') {
    if (touch.swipeable && !touch.held && Math.abs(dx) >= 32 && Math.abs(dx) > Math.abs(dy)) {
      suppressTap = true
      browse(dx < 0 ? 1 : -1)
    } else if (touch.card && !suppressTap && Math.hypot(dx, dy) <= 10) {
      // A touch that finishes on a card can equip even when the browser suppresses its click after a swipe.
      suppressTap = true
      if (touch.swipeable) equip(touch.card.dataset.perk)
      else selectedSlot.value = Number(touch.card.dataset.slotIndex)
    }
  }
  touch = null
  dragOffset.value = 0
  tooltip.value = null
}

function preventGestureClick(event) {
  if (!suppressTap || event.detail === 0) return
  suppressTap = false
  event.stopPropagation()
  event.preventDefault()
}

onMounted(() => {
  measureCarousel()
  resizeObserver = new ResizeObserver(measureCarousel)
  resizeObserver.observe(carouselWindow.value)
  if (carouselTrack.value.firstElementChild) resizeObserver.observe(carouselTrack.value.firstElementChild)
  perksTab.value.focus()
})

onUnmounted(() => {
  clearTimeout(holdTimer)
  resizeObserver?.disconnect()
})
</script>

<template>
  <main class="perks-screen" aria-label="Perks and Inventory" @keydown.esc.prevent="emit('back')"
    @pointerdown="startTouch" @pointermove="moveTouch" @pointerup="endTouch" @pointercancel="endTouch"
    @click.capture="preventGestureClick">
    <header class="perks-header">
      <button type="button" class="glass-button perks-back" @click="emit('back')">Back</button>
      <div class="perks-tabs" role="tablist" aria-label="Perks and Inventory">
        <button id="perks-tab" ref="perksTab" class="glass-button is-selected" type="button" role="tab"
          aria-selected="true" aria-controls="perks-panel">Perks</button>
        <button class="glass-button" type="button" role="tab" aria-selected="false" disabled>Inventory</button>
      </div>
    </header>

    <section id="perks-panel" class="perks-panel" role="tabpanel" aria-labelledby="perks-tab">
      <div class="perk-loadout" role="group" aria-label="Equipped perks">
        <template v-for="(perk, index) in slots" :key="index">
          <div class="perk-equipped" :class="index === 0 ? 'perk-equipped-left' : 'perk-equipped-right'">
            <button type="button" class="glass-button perk-box perk-slot" :class="{ 'is-selected': selectedSlot === index }"
              :data-perk="perk" :data-slot-index="index" :aria-label="`${index === 0 ? 'Left' : 'Right'} slot: ${nameOf(perk) ?? 'Empty'}`"
              :aria-pressed="selectedSlot === index" :aria-describedby="perk ? `equipped-perk-description-${index}` : undefined"
              @pointerenter="mouseTooltip($event, perk)" @pointerleave="tooltip = null"
              @focus="focusTooltip($event, perk)" @blur="tooltip = null" @contextmenu.prevent @click="selectedSlot = index">
              <img v-if="imageOf(perk)" :src="imageOf(perk)" alt="" draggable="false" />
              <span v-else class="perk-empty" aria-hidden="true">{{ perk ? '—' : '+' }}</span>
            </button>
            <span class="perk-name">{{ nameOf(perk) }}</span>
          </div>
          <p v-if="perk" :id="`equipped-perk-description-${index}`" class="perk-description"
            :class="index === 0 ? 'perk-description-left' : 'perk-description-right'">{{ perkDescriptions[perk] }}</p>
        </template>
      </div>

      <div class="perk-picker">
        <p class="perk-instructions">Choose a slot, then a perk. Choose it again to clear the slot.</p>
        <div class="perk-carousel" role="group" aria-label="Available perks" :style="{ '--visible-perks': visibleCount }"
          @keydown.left.prevent="browse(-1, $event)" @keydown.right.prevent="browse(1, $event)">
          <button type="button" class="glass-button perk-arrow" aria-label="Previous perk" :aria-disabled="firstVisible === 0"
            @click="browse(-1)">
            <svg viewBox="0 0 12 12" aria-hidden="true"><path d="M7.5 3 4.5 6l3 3" /></svg>
          </button>
          <div ref="carouselWindow" class="perk-carousel-window">
            <div class="perk-viewport">
              <div ref="carouselTrack" class="perk-track" :class="{ 'is-dragging': dragOffset !== 0 }"
                :style="{ '--perk-start': firstVisible, '--drag-offset': `${dragOffset}px` }">
                <button v-for="(perk, index) in perkNames" :key="perk" type="button" class="glass-button perk-box perk-card"
                  :class="{ 'is-selected': slots[selectedSlot] === perk }" :aria-pressed="slots[selectedSlot] === perk"
                  :aria-label="nameOf(perk)" :aria-description="perkDescriptions[perk]"
                  :inert="!isVisible(index)" :data-perk="perk" :data-perk-index="index"
                  @pointerenter="mouseTooltip($event, perk)" @pointerleave="tooltip = null" @focus="focusTooltip($event, perk)"
                  @blur="tooltip = null" @contextmenu.prevent @click="equip(perk)">
                  <img v-if="imageOf(perk)" :src="imageOf(perk)" alt="" draggable="false" />
                  <span v-else class="perk-art-fallback">{{ nameOf(perk) }}</span>
                </button>
              </div>
            </div>
          </div>
          <button type="button" class="glass-button perk-arrow" aria-label="Next perk" :aria-disabled="firstVisible === lastStart"
            @click="browse(1)">
            <svg viewBox="0 0 12 12" aria-hidden="true"><path d="M4.5 3 7.5 6l-3 3" /></svg>
          </button>
        </div>
      </div>
    </section>
    <div v-if="tooltip" ref="tooltipPanel" class="perk-tooltip" role="tooltip"
      :style="{ '--perk-tooltip-x': `${tooltip.x}px`, '--perk-tooltip-y': `${tooltip.y}px` }">
      <strong>{{ nameOf(tooltip.perk) }}</strong>
      <p>{{ perkDescriptions[tooltip.perk] }}</p>
    </div>
  </main>
</template>

<style scoped>
.perks-screen {
  --scene-tint: linear-gradient(#241617db, #1a1112eb);
  --perk-size: clamp(64px, min(15vw, 24dvh), 112px);
  --perk-gap: 8px;
  display: grid;
  align-content: stretch;
  grid-template-rows: auto 1fr;
  gap: clamp(10px, 3dvh, 28px);
  padding: clamp(10px, 4dvh, 32px) clamp(12px, 4vw, 44px);
}

.perks-header {
  display: grid;
  grid-template-columns: 1fr auto 1fr;
  align-items: center;
  gap: 10px;
}

.perks-header button { min-height: 40px; padding: 7px 14px; }
.perks-back { justify-self: start; }
.perks-tabs { display: flex; gap: 6px; }
.perks-tabs [disabled] { cursor: default; opacity: 0.4; }

.perks-panel {
  display: grid;
  grid-template-rows: 1fr auto;
  gap: clamp(12px, 4dvh, 32px);
  width: min(100%, 900px);
  min-width: 0;
  margin-inline: auto;
}

.perk-loadout {
  display: grid;
  grid-template-columns: minmax(0, 1fr) var(--perk-size) 50px var(--perk-size) minmax(0, 1fr);
  grid-template-areas: "left-description left-slot . right-slot right-description";
  align-content: center;
  align-items: center;
}

.perk-equipped {
  display: grid;
  grid-template-rows: var(--perk-size) minmax(2.6em, auto);
  gap: 6px;
  min-width: 0;
}

.perk-equipped-left { grid-area: left-slot; }
.perk-equipped-right { grid-area: right-slot; }

.perk-description {
  max-width: 32ch;
  margin: 0;
  padding-inline: clamp(6px, 2vw, 18px);
  color: #ffe8d4;
  font-size: clamp(0.69rem, 1.65vw, 0.94rem);
  line-height: 1.4;
  overflow-wrap: anywhere;
}

.perk-description-left { grid-area: left-description; justify-self: end; text-align: right; }
.perk-description-right { grid-area: right-description; justify-self: start; }

.perk-box {
  display: grid;
  grid-template: minmax(0, 1fr) / minmax(0, 1fr);
  place-items: center;
  width: var(--perk-size);
  height: var(--perk-size);
  min-height: 0;
  padding: 6px;
  border-radius: 12px;
  touch-action: pan-y;
}

.perk-box img {
  width: 100%;
  height: 100%;
  min-height: 0;
  object-fit: contain;
  pointer-events: none;
}

.perk-empty { color: #ffdfbaa6; font-size: 1.6rem; }
.perk-art-fallback { font-size: 0.74rem; overflow-wrap: anywhere; }

.perk-name {
  overflow-wrap: anywhere;
  color: #ffe8d4;
  font-size: clamp(0.72rem, 1.7vw, 0.95rem);
  text-align: center;
}

.perk-picker { min-width: 0; }
.perk-instructions { margin: 0 0 7px; text-align: center; color: #ffe8d4; font-size: 0.78rem; }
.perk-carousel {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) auto;
  align-items: center;
  gap: 8px;
}

.perk-carousel-window { min-width: 0; }

.perk-viewport {
  width: calc(var(--visible-perks) * (var(--perk-size) + var(--perk-gap)) - var(--perk-gap));
  max-width: 100%;
  margin-inline: auto;
  padding-block: 4px;
  overflow: clip;
  touch-action: pan-y;
}

.perk-track {
  display: flex;
  width: max-content;
  gap: var(--perk-gap);
  transform: translateX(calc(var(--drag-offset) - var(--perk-start) * (var(--perk-size) + var(--perk-gap))));
  transition: transform 220ms ease;
}

.perk-track.is-dragging { transition: none; }
.perk-card:focus-visible { outline-offset: -4px; }

.perk-arrow {
  display: grid;
  place-items: center;
  width: 32px;
  min-height: 44px;
  padding: 0;
  border-radius: 12px;
}

.perk-arrow svg {
  display: block;
  width: 14px;
  height: 14px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.6;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.perk-arrow[aria-disabled="true"] { opacity: 0.45; cursor: default; }
.is-selected { border-color: #ffdc83; background: #784629; }

.perk-tooltip {
  --tooltip-width: min(250px, calc(100vw - 16px));
  --tooltip-inset: calc(var(--tooltip-width) / 2 + 8px);
  position: fixed;
  z-index: 1;
  top: var(--perk-tooltip-y);
  left: clamp(var(--tooltip-inset), var(--perk-tooltip-x), calc(100vw - var(--tooltip-inset)));
  width: var(--tooltip-width);
  margin: 0;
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

.perk-tooltip p { margin: 3px 0 0; color: #ffe8d4; }

@media (prefers-reduced-motion: reduce) {
  .perk-track { transition: none; }
}
</style>
