<script setup>
import { computed, ref } from 'vue'

const props = defineProps({
  name: { type: String, required: true },
  label: { type: String, required: true },
  autocomplete: { type: String, required: true },
  hintId: String,
  disabled: Boolean,
})
const password = defineModel({ type: String, required: true })
const visible = ref(false)
const inputId = computed(() => `account-${props.name}`)
const toggleLabel = computed(() => `${visible.value ? 'Hide' : 'Show'} ${props.label.toLowerCase()}`)
</script>

<template>
  <div class="password-field">
    <label :for="inputId">{{ label }}</label>
    <div class="password-entry">
      <input :id="inputId" v-model="password" class="password-input" :type="visible ? 'text' : 'password'"
        :name="name" :autocomplete="autocomplete" autocapitalize="off" spellcheck="false"
        minlength="8" maxlength="128" pattern="[\x21-\x7E]{8,128}" title="Use 8–128 letters, digits, or symbols without spaces"
        :aria-describedby="hintId" required :disabled="disabled" />
      <button class="password-toggle" type="button" :aria-label="toggleLabel" :title="toggleLabel"
        :aria-controls="inputId" :disabled="disabled" @click="visible = !visible">
        <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" fill="none" stroke="currentColor"
          stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">
          <path d="M2 12s3.6-6 10-6 10 6 10 6-3.6 6-10 6-10-6-10-6Z" />
          <circle cx="12" cy="12" r="2.7" />
          <template v-if="visible">
            <path class="password-toggle-gap" d="M4 4l16 16" />
            <path d="M4 4l16 16" />
          </template>
        </svg>
      </button>
    </div>
  </div>
</template>

<style scoped>
.password-field {
  display: grid;
  gap: 4px;
}

.password-entry { position: relative; }
.password-input::-ms-reveal { display: none; }

.password-toggle {
  position: absolute;
  inset: 1px 1px 1px auto;
  display: grid;
  place-items: center;
  width: 42px;
  padding: 0;
  border: 0;
  border-radius: 7px;
  background: transparent;
  color: #e0c4b1;
  cursor: pointer;
}

.password-toggle:hover { color: #fff7ed; }
.password-toggle:disabled { opacity: .6; cursor: default; }
.password-toggle:focus-visible { outline: 2px solid #f1bb77; outline-offset: -3px; }
.password-toggle svg { width: 20px; height: 20px; }
.password-toggle-gap { stroke: #181319; stroke-width: 4; }
</style>
