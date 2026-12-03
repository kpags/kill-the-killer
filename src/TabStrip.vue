<script setup>
import { nextTick, ref } from 'vue'

const props = defineProps({
  baseId: { type: String, required: true },
  label: { type: String, required: true },
  tabs: { type: Object, required: true },
  disabledTabs: { type: Array, default: () => [] },
})
const selected = defineModel({ type: String, required: true })
const list = ref(null)

async function navigate(event) {
  const keys = Object.keys(props.tabs).filter((key) => !props.disabledTabs.includes(key))
  const current = keys.indexOf(selected.value)
  let index
  switch (event.key) {
    case 'ArrowLeft': index = (current + keys.length - 1) % keys.length; break
    case 'ArrowRight': index = (current + 1) % keys.length; break
    case 'Home': index = 0; break
    case 'End': index = keys.length - 1; break
    default: return
  }
  event.preventDefault()
  selected.value = keys[index]
  await nextTick()
  list.value?.querySelector('[aria-selected="true"]')?.focus()
}
</script>

<template>
  <div ref="list" class="tab-strip" role="tablist" :aria-label="label" @keydown="navigate">
    <button v-for="(name, key) in tabs" :id="`${baseId}-tab-${key}`" :key="key" type="button" role="tab"
      :aria-selected="selected === key" :aria-controls="disabledTabs.includes(key) ? undefined : `${baseId}-panel-${key}`"
      :disabled="disabledTabs.includes(key)" :tabindex="selected === key ? 0 : -1" @click="selected = key">
      {{ name }}
      <small v-if="disabledTabs.includes(key)">Coming soon</small>
    </button>
  </div>
</template>

<style scoped>
.tab-strip {
  display: flex;
  gap: 4px;
  padding: 4px;
  border-radius: 12px;
  background: var(--tab-track, #f0f2f5);
}

.tab-strip button {
  flex: 1;
  min-height: 36px;
  padding: 4px 12px;
  border: 0;
  border-radius: 9px;
  background: transparent;
  color: inherit;
  font: inherit;
  font-weight: 700;
  cursor: pointer;
}

.tab-strip button[aria-selected="true"] {
  background: var(--tab-active, #fff);
  box-shadow: 0 1px 4px #0002;
}

.tab-strip button:focus-visible { outline: 2px solid currentColor; outline-offset: -3px; }
.tab-strip button:disabled { opacity: 0.62; cursor: default; }
.tab-strip small { display: block; font-size: 0.7rem; font-weight: 500; }
</style>
