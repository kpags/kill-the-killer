<script setup>
import { nextTick, onMounted, onUnmounted, ref, shallowRef, useId, watch } from 'vue'
import { artChunkSize, artGalleryLimit, artHeight, artUploadLimit, artWidth } from '../shared/parkActivity.js'
import PaintColor from './PaintColor.vue'
import TabStrip from './TabStrip.vue'

const props = defineProps({
  revision: { type: Number, required: true },
  command: { type: Function, required: true },
  reconnecting: Boolean,
})
const emit = defineEmits(['close'])
const id = useId()
const tabs = { arts: 'Arts', paint: 'Paint' }
const activeTab = ref('arts')
const dialog = ref(null)
const canvas = ref(null)
const color = ref('#252934')
const paletteOpen = ref(false)
const gallery = shallowRef([])
const galleryError = ref('')
const paintError = ref('')
const loading = ref(false)
const saving = ref(false)
const strokeCount = ref(0)
const strokes = []
let context
let pointerId = null
let loadedRevision = -1
let disposed = false

function drawSegment(brush, from, to) {
  context.lineWidth = 5
  context.lineCap = 'round'
  context.lineJoin = 'round'
  context.strokeStyle = brush
  context.fillStyle = brush
  context.beginPath()
  if (from) {
    context.moveTo(from.x, from.y)
    context.lineTo(to.x, to.y)
    context.stroke()
  } else {
    context.arc(to.x, to.y, context.lineWidth / 2, 0, Math.PI * 2)
    context.fill()
  }
}

function redraw() {
  context.fillStyle = '#ffffff'
  context.fillRect(0, 0, artWidth, artHeight)
  for (const stroke of strokes) {
    stroke.points.forEach((point, index) => drawSegment(stroke.color, stroke.points[index - 1], point))
  }
  strokeCount.value = strokes.length
}

function addPoint(event, bounds) {
  const point = {
    x: Math.min(artWidth, Math.max(0, (event.clientX - bounds.left) / bounds.width * artWidth)),
    y: Math.min(artHeight, Math.max(0, (event.clientY - bounds.top) / bounds.height * artHeight)),
  }
  const stroke = strokes.at(-1)
  const previous = stroke.points.at(-1)
  if (previous && point.x === previous.x && point.y === previous.y) return
  stroke.points.push(point)
  drawSegment(stroke.color, previous, point)
}

function startStroke(event) {
  if (event.button !== 0 || pointerId !== null || saving.value) return
  paletteOpen.value = false
  paintError.value = ''
  pointerId = event.pointerId
  canvas.value.setPointerCapture(pointerId)
  strokes.push({ color: color.value, points: [] })
  strokeCount.value = strokes.length
  addPoint(event, canvas.value.getBoundingClientRect())
}

function continueStroke(event) {
  if (pointerId !== event.pointerId) return
  const bounds = canvas.value.getBoundingClientRect()
  const points = event.getCoalescedEvents?.()
  for (const point of points?.length ? points : [event]) addPoint(point, bounds)
}

function finishStroke(event) {
  if (pointerId !== event.pointerId) return
  if (event.type === 'pointerup') addPoint(event, canvas.value.getBoundingClientRect())
  pointerId = null
}

function reset() {
  pointerId = null
  strokes.length = 0
  paintError.value = ''
  redraw()
}

function undo() {
  pointerId = null
  strokes.pop()
  paintError.value = ''
  redraw()
}

async function loadGallery() {
  if (activeTab.value !== 'arts' || props.reconnecting || loading.value || loadedRevision >= props.revision) return
  loading.value = true
  galleryError.value = ''
  try {
    const { art, revision } = await props.command('gallery_art', { after: loadedRevision })
    if (disposed) return
    gallery.value = [...art, ...gallery.value].slice(0, artGalleryLimit)
    loadedRevision = revision
  } catch (error) {
    galleryError.value = error.message
  } finally {
    loading.value = false
  }
  if (!disposed && !galleryError.value && loadedRevision < props.revision) loadGallery()
}

async function showcase() {
  if (!strokes.length || saving.value || props.reconnecting) return
  pointerId = null
  paletteOpen.value = false
  paintError.value = ''
  saving.value = true
  try {
    const image = canvas.value.toDataURL('image/png').split(',')[1]
    if (!image || image.length > artUploadLimit) throw new Error('This painting is too large to share. Undo some strokes and try again.')
    for (let offset = 0; offset < image.length && !disposed; offset += artChunkSize) {
      await props.command('upload_art', {
        index: offset / artChunkSize,
        chunk: image.slice(offset, offset + artChunkSize),
        final: offset + artChunkSize >= image.length,
      })
    }
    if (disposed) return
    reset()
    activeTab.value = 'arts'
    await nextTick()
    dialog.value?.querySelector('[role="tab"][aria-selected="true"]')?.focus()
  } catch (error) {
    paintError.value = error.message
  } finally {
    saving.value = false
  }
}

function close() {
  if (paletteOpen.value) paletteOpen.value = false
  else if (!props.reconnecting) emit('close')
}

watch([activeTab, () => props.revision, () => props.reconnecting], () => {
  if (activeTab.value === 'arts') paletteOpen.value = false
  loadGallery()
})
onMounted(() => {
  context = canvas.value.getContext('2d', { alpha: false })
  redraw()
  dialog.value.showModal()
  loadGallery()
})
onUnmounted(() => { disposed = true })
</script>

<template>
  <dialog ref="dialog" class="park-activity-dialog art-dialog" aria-label="Art Painting" @cancel.prevent="close">
    <header class="art-header">
      <TabStrip v-model="activeTab" :base-id="id" :tabs="tabs" label="Art Painting" />
      <button v-show="activeTab === 'arts'" type="button" class="paint-icon" aria-label="Close Art Painting"
        title="Close Art Painting" :disabled="reconnecting" @click="emit('close')">×</button>
    </header>
    <section v-show="activeTab === 'arts'" :id="`${id}-panel-arts`" class="art-gallery-panel" role="tabpanel"
      :aria-labelledby="`${id}-tab-arts`" tabindex="0">
      <ul v-if="gallery.length" class="art-gallery">
        <li v-for="painting in gallery" :key="painting.id">
          <figure>
            <img :src="`data:image/png;base64,${painting.image}`" :alt="`Painting by ${painting.artist}`"
              :width="artWidth" :height="artHeight" decoding="async">
            <figcaption>{{ painting.artist }}</figcaption>
          </figure>
        </li>
      </ul>
      <p v-else-if="!galleryError" class="art-empty">
        {{ reconnecting ? 'Reconnecting…' : loading ? 'Loading gallery…' : 'No paintings yet.' }}
      </p>
      <p v-if="galleryError" class="paint-feedback" role="status">{{ galleryError }}</p>
      <button v-if="galleryError" type="button" class="paint-retry" :disabled="reconnecting" @click="loadGallery">Retry</button>
    </section>
    <section v-show="activeTab === 'paint'" :id="`${id}-panel-paint`" role="tabpanel"
      :aria-labelledby="`${id}-tab-paint`">
      <div class="paint-tools" role="group" aria-label="Paint tools">
        <PaintColor v-model="color" v-model:open="paletteOpen" />
        <div class="paint-actions">
          <button type="button" class="paint-icon" aria-label="Reset canvas" title="Reset canvas"
            :disabled="!strokeCount || saving" @click="reset">↻</button>
          <button type="button" class="paint-icon" aria-label="Undo last stroke" title="Undo last stroke"
            :disabled="!strokeCount || saving" @click="undo">◀</button>
          <button type="button" class="paint-icon paint-save" aria-label="Save and showcase" title="Save and showcase"
            :disabled="!strokeCount || saving || reconnecting" @click="showcase">✓</button>
          <button type="button" class="paint-icon" aria-label="Cancel painting and exit" title="Cancel painting and exit"
            :disabled="reconnecting" @click="emit('close')">×</button>
        </div>
      </div>
      <canvas ref="canvas" class="paint-canvas" :width="artWidth" :height="artHeight" aria-label="Painting canvas"
        @pointerdown="startStroke" @pointermove="continueStroke" @pointerup="finishStroke"
        @pointercancel="finishStroke" @lostpointercapture="finishStroke"></canvas>
      <p v-if="paintError || saving || reconnecting" class="paint-feedback" role="status">
        {{ reconnecting ? 'Reconnecting…' : saving ? 'Saving painting…' : paintError }}
      </p>
    </section>
  </dialog>
</template>

<style scoped>
.art-dialog {
  width: min(40rem, calc(100vw - 28px), max(16rem, (100dvh - 146px) * 1.6));
  max-height: calc(100dvh - 24px);
  padding: clamp(10px, 2.5vmin, 16px);
  overflow: auto;
  overscroll-behavior: contain;
}
.art-header, .paint-tools, .paint-actions {
  display: flex;
  align-items: center;
  gap: 6px;
}
.art-header { margin-bottom: 8px; }
.art-header .tab-strip { flex: 1; }
.paint-tools { justify-content: space-between; margin-bottom: 8px; }
.paint-icon, .paint-tools :deep(.paint-icon) {
  display: grid;
  width: 44px;
  height: 44px;
  flex: 0 0 auto;
  place-items: center;
  padding: 0;
  border: 1px solid #dbe0e7;
  border-radius: 10px;
  background: var(--paint-icon-bg, #f0f2f5);
  color: #20252e;
  font: 700 1.28rem/1 system-ui, sans-serif;
  cursor: pointer;
}
.paint-icon:hover:not(:disabled) { border-color: #818e9f; }
.paint-icon:disabled { opacity: 0.45; cursor: default; }
.paint-save { --paint-icon-bg: #dcf6e5; color: #17623d; }
.paint-canvas {
  display: block;
  width: 100%;
  height: auto;
  border-radius: 9px;
  outline: 1px solid #d6dce5;
  outline-offset: -1px;
  background: white;
  touch-action: none;
  cursor: crosshair;
}
.art-gallery {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 8rem), 1fr));
  gap: 10px;
  margin: 0;
  padding: 0;
  list-style: none;
}
.art-gallery figure {
  margin: 0;
  overflow: hidden;
  border: 1px solid #dbe0e7;
  border-radius: 10px;
}
.art-gallery img { display: block; width: 100%; height: auto; }
.art-gallery figcaption {
  padding: 6px 9px;
  border-top: 1px solid #e5e8ef;
  background: #f6f8fa;
  color: #353e4a;
  font-size: 0.82rem;
  font-weight: 700;
  overflow-wrap: anywhere;
}
.art-dialog .art-empty { padding: 12px 0; color: #4e5869; }
.art-dialog .paint-feedback { color: #864015; }
.paint-retry { display: block; margin: 6px auto 0; }
@media (max-width: 330px) or (max-height: 350px) {
  .paint-icon, .paint-tools :deep(.paint-icon) { width: 40px; height: 40px; }
}
</style>
