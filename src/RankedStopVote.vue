<script setup>
import { computed, onMounted, ref, watch } from 'vue'

const props = defineProps({
  vote: { type: Object, required: true },
  command: { type: Function, required: true },
  reconnecting: Boolean,
})

const dialog = ref(null)
const choice = ref(props.vote.choice)
const pending = ref(false)
const error = ref('')
const options = [{ id: 'stop', name: 'Stop' }, { id: 'continue', name: 'Continue' }]
const seconds = computed(() => Math.ceil(props.vote.remainingMs / 1000))

watch(() => props.vote.choice, (value) => { choice.value = value })

async function cast() {
  if (pending.value || props.reconnecting) return
  pending.value = true
  error.value = ''
  try {
    await props.command('cast_stop_vote', { voteId: props.vote.id, choice: choice.value })
  } catch (failure) {
    choice.value = props.vote.choice
    error.value = failure.message
  } finally {
    pending.value = false
  }
}

onMounted(() => dialog.value.showModal())
</script>

<template>
  <dialog ref="dialog" class="stop-vote" aria-labelledby="stop-vote-title" @cancel.prevent>
    <h2 id="stop-vote-title" tabindex="-1" autofocus>Host initiated to stop the game</h2>
    <fieldset :disabled="reconnecting || pending">
      <legend class="vote-legend">Vote to stop or continue</legend>
      <label v-for="{ id, name } in options" :key="id">
        <input v-model="choice" type="radio" name="stop-vote" :value="id" @change="cast" />
        <span>
          <strong>{{ name }}</strong>
          <small>{{ vote[id] }} {{ vote[id] === 1 ? 'vote' : 'votes' }}</small>
        </span>
      </label>
    </fieldset>
    <p role="status">{{ reconnecting ? 'Reconnecting…' : error }}</p>
    <p role="timer">{{ seconds }}s remaining</p>
  </dialog>
</template>

<style scoped>
.stop-vote {
  box-sizing: border-box;
  width: min(calc(100% - 28px), 25rem);
  max-height: calc(100dvh - 28px);
  padding: clamp(14px, 4vmin, 24px);
  border: 1px solid #ffe0bb80;
  border-radius: 24px;
  background: #382820f5;
  color: #fff4e4;
  box-shadow: inset 0 1px 0 #fff4e459;
}

.stop-vote::backdrop { background: #101728b8; }
.stop-vote h2 { margin: 0 0 16px; font-size: clamp(1.05rem, 4vmin, 1.45rem); }
.stop-vote h2:focus { outline: none; }
.stop-vote fieldset {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
  margin: 0;
  padding: 0;
  border: 0;
}

.vote-legend {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
}

.stop-vote label {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 9px;
  border: 1px solid #ffe0bb45;
  border-radius: 12px;
  cursor: pointer;
}

.stop-vote label:has(:checked) { background: #ffddab26; border-color: #ffe0bb; }
.stop-vote label:has(:focus-visible) { outline: 2px solid #fff4e4; outline-offset: 2px; }
.stop-vote input {
  appearance: none;
  display: grid;
  place-items: center;
  flex: none;
  width: 16px;
  height: 16px;
  margin: 2px 0 0;
  border: 1px solid #ffe0bb;
  border-radius: 4px;
  cursor: inherit;
}

.stop-vote input:checked::after { content: '✓'; font: bold 13px/1 sans-serif; color: #fff4e4; }
.stop-vote small { display: block; margin-top: 3px; color: #e2ccba; }
.stop-vote p { margin: 10px 0 0; font-size: .85rem; }
.stop-vote p:empty { display: none; }
.stop-vote [role="timer"] { color: #e2ccba; font-variant-numeric: tabular-nums; }
</style>
