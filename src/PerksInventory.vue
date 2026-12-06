<script setup>
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { toast } from 'vue-sonner'
import { currencyNames } from '../shared/economy.js'
import { inventory, inventoryCategory, inventorySlotTypes } from '../shared/inventory.js'
import { perkCatalog, perkDescriptions } from '../shared/perks.js'
import { inventoryIcon } from './inventoryArt.js'
import { perkIcon, perkName } from './perkArt.js'
import { currencyIcons } from './currencyArt.js'

const props = defineProps({
  unlockedItemIds: { type: Array, required: true },
  unlockedPerkIds: { type: Array, required: true },
  purchase: { type: Function, required: true },
})
const perkSlots = defineModel({ type: Array, required: true })
const itemSlots = defineModel('items', { type: Array, required: true })
const emit = defineEmits(['back'])
const tabs = [['perks', 'Perks'], ['inventory', 'Inventory']]
const activeTab = ref('perks')
const tablist = ref(null)
const isInventory = computed(() => activeTab.value === 'inventory')
const slots = computed({
  get: () => isInventory.value ? itemSlots.value : perkSlots.value,
  set(next) {
    if (isInventory.value) itemSlots.value = next
    else perkSlots.value = next
  },
})
const carousel = ref(null)
const carouselTrack = ref(null)
const selectedSlots = ref({ perks: 0, inventory: 0 })
const selectedSlot = computed(() => selectedSlots.value[activeTab.value])
const tooltip = ref(null)
const tooltipPanel = ref(null)
const firstVisible = ref(0)
const visibleCount = ref(1)
const dragOffset = ref(0)
const purchasePending = ref(null)
const purchaseFeedback = ref(null)
let purchaseFeedbackId = 0
let cardStep = 0
let resizeObserver
let touch
let holdTimer
let suppressTap = false

const perkNames = Object.keys(perkDescriptions)
const inventoryIds = Object.keys(inventory)
const unlockedChoices = computed(() => new Set(isInventory.value ? props.unlockedItemIds : props.unlockedPerkIds))
const inventoryLabels = ['Melee', 'Ranged', 'Utility 1', 'Utility 2']
const inventoryType = computed(() => inventorySlotTypes[selectedSlot.value])
const choices = computed(() => isInventory.value
  ? inventoryIds.filter((id) => inventoryCategory(id) === inventoryType.value)
  : perkNames)
const lastStart = computed(() => Math.max(0, choices.value.length - visibleCount.value))
const slotCards = computed(() => slots.value.map((id, index) => ({
  id, index, row: Math.floor(index / 2) + 1, side: index % 2 === 0 ? 'left' : 'right',
  label: isInventory.value ? inventoryLabels[index] : index === 0 ? 'Left slot' : 'Right slot',
})))

function nameOf(id) {
  return isInventory.value ? inventory[id]?.name : perkName(id)
}

function imageOf(id) {
  return isInventory.value ? inventoryIcon(id) : perkIcon(id)
}

function priceOf(id) {
  return (isInventory.value ? inventory : perkCatalog)[id]?.price
}

function isLocked(id) {
  return priceOf(id)?.value != null && !unlockedChoices.value.has(id)
}

function choiceLabel(id) {
  if (!isLocked(id)) return nameOf(id)
  const { value, currency } = priceOf(id)
  return `Buy ${nameOf(id)} for ${value} ${currencyNames[currency]}`
}

function itemDetails(id) {
  const item = inventory[id]
  const cooldown = item.cooldown_in_seconds ?? item.active_skill?.cooldown_in_seconds
  return [
    ['Effect', item.effect],
    [item.active_skill?.type === 'passive' ? 'Passive skill' : 'Active skill', item.active_skill?.effect],
    ['Cooldown', cooldown == null ? null : `${cooldown} ${cooldown === 1 ? 'second' : 'seconds'}`],
    ['Downside', item.downside],
  ].filter(([, value]) => value)
}

function selectSlot(index) {
  selectedSlots.value[activeTab.value] = index
}

async function switchTab() {
  activeTab.value = isInventory.value ? 'perks' : 'inventory'
  await nextTick()
  tablist.value?.querySelector('[aria-selected="true"]')?.focus()
}

function isVisible(index) {
  return index >= firstVisible.value && index < firstVisible.value + visibleCount.value
}

function measureCarousel() {
  const group = carousel.value
  const card = carouselTrack.value?.firstElementChild
  if (!group || !card) return
  const gap = parseFloat(getComputedStyle(carouselTrack.value).columnGap)
  const width = card.getBoundingClientRect().width
  cardStep = width + gap
  const arrowGap = parseFloat(getComputedStyle(group).columnGap)
  const arrowWidth = group.firstElementChild.offsetWidth + group.lastElementChild.offsetWidth
  const space = group.getBoundingClientRect().width - arrowWidth - 2 * arrowGap
  visibleCount.value = Math.max(1, Math.min(choices.value.length, Math.floor((space + gap + 0.01) / cardStep)))
  firstVisible.value = Math.min(firstVisible.value, lastStart.value)
  tooltip.value = null
}

function equip(id) {
  if (!choices.value.includes(id)) return
  const next = [...slots.value]
  const current = selectedSlot.value
  const previous = next.indexOf(id)
  if (previous === current) next[current] = null
  else {
    if (previous !== -1) next[previous] = null
    next[current] = id
  }
  slots.value = next
}

function showPurchaseFeedback(text, deduction = false) {
  purchaseFeedback.value = { id: ++purchaseFeedbackId, text, deduction }
}

async function selectChoice(id) {
  if (!choices.value.includes(id)) return
  if (!isLocked(id)) return equip(id)
  if (purchasePending.value) return
  const tab = activeTab.value
  purchasePending.value = id
  tooltip.value = null
  try {
    const chargedAmount = await props.purchase(id, tab === 'perks' ? 'perk' : 'item')
    if (carousel.value && activeTab.value === tab && chargedAmount > 0) showPurchaseFeedback(`-${chargedAmount}`, true)
  } catch (error) {
    if (!carousel.value || activeTab.value !== tab) return
    if (error.status === 409) showPurchaseFeedback('Not Enough Money')
    else toast.error(error.message)
  } finally {
    purchasePending.value = null
  }
}

async function browse(direction, event) {
  tooltip.value = null
  const index = Number(event?.target.dataset.choiceIndex)
  if (Number.isInteger(index)) {
    const next = Math.max(0, Math.min(index + direction, choices.value.length - 1))
    if (next < firstVisible.value) firstVisible.value = next
    else if (!isVisible(next)) firstVisible.value = next - visibleCount.value + 1
    await nextTick()
    carouselTrack.value?.children[next]?.focus({ preventScroll: true })
    return
  }
  firstVisible.value = Math.max(0, Math.min(firstVisible.value + direction, lastStart.value))
}

async function showTooltip(id, card) {
  if (!id) return
  const rect = card.getBoundingClientRect()
  tooltip.value = { id, x: rect.left + rect.width / 2, y: rect.top }
  const shown = tooltip.value
  await nextTick()
  if (tooltip.value !== shown || !tooltipPanel.value) return
  const height = tooltipPanel.value.offsetHeight
  const above = rect.top - height - 6
  const top = above >= 8 ? above : rect.bottom + 6
  shown.y = Math.max(8, Math.min(top, window.innerHeight - height - 8))
}

function mouseTooltip(event, id) {
  if (event.pointerType === 'mouse') showTooltip(id, event.currentTarget)
}

function focusTooltip(event, id) {
  if (event.currentTarget.matches(':focus-visible')) showTooltip(id, event.currentTarget)
}

function startTouch(event) {
  if (touch) return
  suppressTap = false
  if (event.pointerType !== 'touch') return
  const card = event.target.closest('.perk-box')
  const swipeable = Boolean(event.target.closest('.perk-viewport'))
  if (!card && !swipeable) return
  touch = { id: event.pointerId, x: event.clientX, y: event.clientY, card, swipeable, held: false }
  if (card?.dataset.choice) {
    holdTimer = setTimeout(() => {
      touch.held = true
      suppressTap = true
      showTooltip(card.dataset.choice, card)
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
      // Handle taps even when the browser suppresses its synthetic click.
      suppressTap = true
      if (touch.swipeable) selectChoice(touch.card.dataset.choice)
      else selectSlot(Number(touch.card.dataset.slotIndex))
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

function observeCarousel() {
  if (!carousel.value || !resizeObserver) return
  resizeObserver.disconnect()
  measureCarousel()
  resizeObserver.observe(carousel.value)
  if (carouselTrack.value.firstElementChild) resizeObserver.observe(carouselTrack.value.firstElementChild)
}

watch(isInventory, () => { purchaseFeedback.value = null })

watch(choices, async () => {
  clearTimeout(holdTimer)
  touch = null
  tooltip.value = null
  firstVisible.value = 0
  dragOffset.value = 0
  await nextTick()
  observeCarousel()
})

onMounted(() => {
  resizeObserver = new ResizeObserver(measureCarousel)
  observeCarousel()
  tablist.value.firstElementChild.focus()
})

onUnmounted(() => {
  clearTimeout(holdTimer)
  resizeObserver?.disconnect()
})
</script>

<template>
  <main class="perks-screen" :class="{ 'inventory-screen': isInventory }" aria-label="Perks and Inventory"
    @keydown.esc.prevent="emit('back')"
    @pointerdown="startTouch" @pointermove="moveTouch" @pointerup="endTouch" @pointercancel="endTouch"
    @click.capture="preventGestureClick">
    <header class="perks-header">
      <button type="button" class="glass-button perks-back" @click="emit('back')">Back</button>
      <div ref="tablist" class="perks-tabs" role="tablist" aria-label="Perks and Inventory"
        @keydown.left.prevent="switchTab" @keydown.right.prevent="switchTab">
        <button v-for="[id, label] in tabs" :id="`${id}-tab`" :key="id" class="glass-button" type="button" role="tab"
          :class="{ 'is-selected': activeTab === id }" :aria-selected="activeTab === id" :tabindex="activeTab === id ? 0 : -1"
          :aria-controls="activeTab === id ? `${id}-panel` : undefined" @click="activeTab = id">{{ label }}</button>
      </div>
    </header>

    <section :id="`${activeTab}-panel`" class="perks-panel" role="tabpanel" :aria-labelledby="`${activeTab}-tab`">
      <div class="perk-loadout" :class="{ 'inventory-loadout': isInventory }" role="group"
        :aria-label="isInventory ? 'Equipped items' : 'Equipped perks'">
        <template v-for="{ id, index, row, side, label } in slotCards" :key="index">
          <div class="perk-equipped" :class="`perk-equipped-${side}`" :data-slot-row="row" :style="{ gridRow: row }">
            <button type="button" class="glass-button perk-box perk-slot" :class="{ 'is-selected': selectedSlot === index }"
              :data-choice="id" :data-slot-index="index" :aria-label="`${label}: ${nameOf(id) ?? 'Empty'}`"
              :aria-pressed="selectedSlot === index" :aria-describedby="id ? `equipped-description-${index}` : undefined"
              @pointerenter="mouseTooltip($event, id)" @pointerleave="tooltip = null"
              @focus="focusTooltip($event, id)" @blur="tooltip = null" @contextmenu.prevent @click="selectSlot(index)">
              <img v-if="imageOf(id)" :src="imageOf(id)" alt="" draggable="false" />
              <span v-else class="perk-empty" aria-hidden="true">{{ id ? '—' : '+' }}</span>
            </button>
            <span class="perk-name">{{ nameOf(id) ?? (isInventory ? label : '') }}</span>
          </div>
          <ul v-if="id && isInventory" :id="`equipped-description-${index}`" :key="id" class="perk-description item-details"
            :class="`perk-description-${side}`" :data-slot-row="row" :style="{ gridRow: row }"
            tabindex="0" :aria-label="`${nameOf(id)} details`">
            <li v-for="[label, text] in itemDetails(id)" :key="label"><strong>{{ label }}</strong> {{ text }}</li>
          </ul>
          <p v-else-if="id" :id="`equipped-description-${index}`" class="perk-description"
            :class="`perk-description-${side}`">{{ perkDescriptions[id] }}</p>
        </template>
      </div>

      <div class="perk-picker">
        <div class="inventory-purchase-feedback" role="status">
          <span v-if="purchaseFeedback" :key="purchaseFeedback.id" class="inventory-purchase-message"
            :class="{ 'is-deduction': purchaseFeedback.deduction }" @animationend.self="purchaseFeedback = null">
            {{ purchaseFeedback.text }}
          </span>
        </div>
        <p class="perk-instructions">Choose a slot, then {{ isInventory ? 'an item' : 'a perk' }}. Choose it again to clear the slot.</p>
        <div ref="carousel" class="perk-carousel" role="group" :aria-label="isInventory ? 'Available items' : 'Available perks'"
          :style="{ '--visible-perks': visibleCount }"
          @keydown.left.prevent="browse(-1, $event)" @keydown.right.prevent="browse(1, $event)">
          <button type="button" class="glass-button perk-arrow" :aria-label="isInventory ? 'Previous item' : 'Previous perk'"
            :aria-disabled="firstVisible === 0"
            @click="browse(-1)">
            <svg viewBox="0 0 12 12" aria-hidden="true"><path d="M7.5 3 4.5 6l3 3" /></svg>
          </button>
          <div class="perk-carousel-window">
            <div class="perk-viewport">
              <div ref="carouselTrack" class="perk-track" :class="{ 'is-dragging': dragOffset !== 0 }"
                :style="{ '--perk-start': firstVisible, '--drag-offset': `${dragOffset}px` }">
                <button v-for="(id, index) in choices" :key="id" type="button" class="glass-button perk-box perk-card"
                  :class="{ 'is-selected': slots[selectedSlot] === id, 'is-locked': isLocked(id) }"
                  :aria-pressed="isLocked(id) ? undefined : slots[selectedSlot] === id"
                  :aria-busy="purchasePending === id" :aria-label="choiceLabel(id)"
                  :aria-description="isInventory ? inventory[id].effect : perkDescriptions[id]"
                  :inert="!isVisible(index)" :data-choice="id" :data-choice-index="index"
                  @pointerenter="mouseTooltip($event, id)" @pointerleave="tooltip = null" @focus="focusTooltip($event, id)"
                  @blur="tooltip = null" @contextmenu.prevent @click="selectChoice(id)">
                  <img v-if="imageOf(id)" :src="imageOf(id)" alt="" draggable="false" />
                  <span v-else class="perk-art-fallback">{{ nameOf(id) }}</span>
                  <span v-if="priceOf(id)?.value != null" class="inventory-price" aria-hidden="true">
                    <img :src="currencyIcons[priceOf(id).currency]" alt="" draggable="false" />
                    {{ priceOf(id).value.toLocaleString() }}
                  </span>
                </button>
              </div>
            </div>
          </div>
          <button type="button" class="glass-button perk-arrow" :aria-label="isInventory ? 'Next item' : 'Next perk'"
            :aria-disabled="firstVisible === lastStart"
            @click="browse(1)">
            <svg viewBox="0 0 12 12" aria-hidden="true"><path d="M4.5 3 7.5 6l-3 3" /></svg>
          </button>
        </div>
      </div>
    </section>
    <div v-if="tooltip" ref="tooltipPanel" class="perk-tooltip" role="tooltip"
      :style="{ '--perk-tooltip-x': `${tooltip.x}px`, '--perk-tooltip-y': `${tooltip.y}px` }">
      <strong>{{ nameOf(tooltip.id) }}</strong>
      <ul v-if="isInventory" class="item-details">
        <li v-for="[label, text] in itemDetails(tooltip.id)" :key="label"><strong>{{ label }}</strong> {{ text }}</li>
      </ul>
      <p v-else>{{ perkDescriptions[tooltip.id] }}</p>
    </div>
  </main>
</template>

<style scoped>
.perks-screen {
  --scene-tint: linear-gradient(#241617db, #1a1112eb);
  --perk-size: clamp(64px, min(15vw, 24dvh), 112px);
  --perk-gap: 8px;
  --loadout-gap: 50px;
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
  grid-template-columns: minmax(0, 1fr) var(--perk-size) var(--loadout-gap) var(--perk-size) minmax(0, 1fr);
  align-content: center;
  align-items: center;
}

.perk-equipped {
  display: grid;
  grid-template-rows: var(--perk-size) minmax(2.6em, auto);
  gap: 6px;
  min-width: 0;
}

.perk-equipped-left { grid-column: 2; }
.perk-equipped-right { grid-column: 4; }

.perk-description {
  max-width: 32ch;
  margin: 0;
  padding-inline: clamp(6px, 2vw, 18px);
  color: #ffe8d4;
  font-size: clamp(0.69rem, 1.65vw, 0.94rem);
  line-height: 1.4;
  overflow-wrap: anywhere;
}

.perk-description-left { grid-column: 1; grid-row: 1; justify-self: end; text-align: right; }
.perk-description-right { grid-column: 5; grid-row: 1; justify-self: start; }

.inventory-loadout { row-gap: var(--loadout-gap); }
.inventory-loadout [data-slot-row="1"] { align-self: end; }
.inventory-loadout [data-slot-row="2"] { align-self: start; }

.inventory-loadout .perk-equipped[data-slot-row="1"] {
  position: relative;
  grid-template-rows: var(--perk-size);
}

/* Top captions use the row gap so the distance between the square buttons stays consistent. */
.inventory-loadout .perk-equipped[data-slot-row="1"] .perk-name {
  position: absolute;
  inset: calc(100% + 6px) 0 auto;
  line-height: 1.25;
}

.item-details {
  text-align: left;
  padding-inline-start: 1em;
}

.perk-description.item-details {
  height: var(--perk-size);
  padding-inline-start: clamp(1.25em, 3vw, 2.4em);
  max-width: 42ch;
  overflow: hidden auto;
}

.item-details.perk-description-left { margin-inline-end: 10px; }
.item-details.perk-description-right { margin-inline-start: 10px; }

.perk-description.item-details::-webkit-scrollbar { width: 4px; }
.perk-description.item-details::-webkit-scrollbar-thumb {
  background: #ffe8d444;
  border-radius: 8px;
}

@supports not selector(::-webkit-scrollbar) {
  .perk-description.item-details {
    scrollbar-width: thin;
    scrollbar-color: #ffe8d444 transparent;
  }
}

.item-details li + li { margin-top: 4px; }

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

.perk-picker { position: relative; min-width: 0; }
.inventory-purchase-feedback {
  position: absolute;
  inset-inline: 0;
  inset-block-end: calc(100% + 4px);
  z-index: 1;
  text-align: center;
  pointer-events: none;
}
.inventory-purchase-message {
  --purchase-rise: -18px;
  display: inline-block;
  color: #fff;
  -webkit-text-stroke: 3px #000;
  paint-order: stroke fill;
  font-size: clamp(1rem, 4vmin, 1.6rem);
  font-weight: 900;
  line-height: 1.1;
  animation: inventory-purchase-float 0.5s ease-out both;
}
.inventory-purchase-message.is-deduction { color: #ff4747; -webkit-text-stroke: 0; }
@keyframes inventory-purchase-float {
  from { opacity: 1; transform: translateY(0); }
  55% { opacity: 1; }
  to { opacity: 0; transform: translateY(var(--purchase-rise)); }
}
.perk-instructions { margin: 0 0 7px; text-align: center; color: #ffe8d4; font-size: 0.78rem; }
.perk-carousel {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) auto;
  align-items: center;
  gap: 8px;
}

.inventory-screen .perk-carousel {
  grid-template-columns: auto minmax(0, max-content) auto;
  justify-content: center;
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
.perk-card { position: relative; }
.perk-card:focus-visible { outline-offset: -4px; }
.perk-card > img { transition: filter 240ms ease; }
.perk-card.is-locked > img { filter: brightness(0.34) grayscale(0.7); }
.inventory-price {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 3px;
  border-radius: inherit;
  background: #08050475;
  color: #ffe6bf;
  font-size: clamp(0.68rem, 2.5vmin, 1rem);
  font-weight: 800;
  opacity: 0;
  pointer-events: none;
  transition: opacity 240ms ease;
}
.is-locked .inventory-price { opacity: 1; }
.inventory-price img { width: clamp(14px, 4vmin, 28px); height: auto; }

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
.perk-tooltip .item-details { margin: 4px 0 0; color: #ffe8d4; }
.inventory-screen .perk-tooltip { --tooltip-width: min(320px, calc(100vw - 16px)); }

@media (orientation: landscape) and (max-height: 470px) {
  .inventory-screen {
    --perk-size: clamp(52px, 17dvh, 80px);
    gap: 10px;
  }

  .inventory-screen .perks-panel { gap: 10px; }
  .inventory-screen .perk-description { font-size: clamp(0.69rem, 2.2vw, 0.8rem); }
  .inventory-screen .perk-name { line-height: 1.25; }
}

@media (prefers-reduced-motion: reduce) {
  .inventory-purchase-message { --purchase-rise: 0px; }
  .perk-track, .perk-card > img, .inventory-price { transition: none; }
}
</style>
