<script setup>
import { onMounted, ref } from 'vue'
import { toast } from 'vue-sonner'

const props = defineProps({
  accountKey: { type: String, required: true },
  continueToGame: Boolean,
})
const emit = defineEmits(['continue'])
const heading = ref(null)

onMounted(() => heading.value?.focus())

async function copyKey() {
  try {
    await navigator.clipboard.writeText(props.accountKey)
    toast.success('Recovery key copied.', { id: 'account-key-copy' })
  } catch {
    toast.warning('Select and copy the key manually.', { id: 'account-key-copy' })
  }
}
</script>

<template>
  <main class="account-screen">
    <section class="account-card" aria-labelledby="account-key-heading">
      <h1 id="account-key-heading" ref="heading" tabindex="-1">Save your recovery key</h1>
      <p>Keep this key somewhere safe. You’ll need it and your email if you forget your password.</p>
      <code class="account-key">{{ accountKey }}</code>
      <div class="account-key-buttons">
        <button class="glass-button" type="button" @click="copyKey">Copy key</button>
        <button class="glass-button" type="button" @click="emit('continue')">
          {{ continueToGame ? 'Continue to game' : 'Back to login' }}
        </button>
      </div>
    </section>
  </main>
</template>

<style scoped>
.account-key {
  display: block;
  padding: 10px 12px;
  border: 1px solid #ac8877;
  border-radius: 8px;
  background: #181319;
  overflow-wrap: anywhere;
  user-select: text;
}

.account-key-buttons {
  display: grid;
  gap: 12px;
  margin-top: 16px;
}
</style>
