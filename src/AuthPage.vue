<script setup>
import { computed, nextTick, ref, watch } from 'vue'
import { toast } from 'vue-sonner'
import { accountRequest } from './accountApi.js'
import PasswordField from './PasswordField.vue'

const props = defineProps({ resetToken: { type: String, default: '' } })
const emit = defineEmits(['login', 'leave-reset'])
const mode = ref(props.resetToken ? 'reset' : 'login')
const heading = ref(null)
const username = ref('')
const email = ref('')
const password = ref('')
const confirmPassword = ref('')
const pending = ref(false)
const notice = ref('')
const formToast = { id: 'account-form' }
const titles = { login: 'Log in', register: 'Create Account', forgot: 'Forgot Password', reset: 'Reset Password' }
const labels = { ...titles, forgot: 'Send reset link', reset: 'Save password' }
const endpoints = { login: 'login', register: 'register', forgot: 'forgot-password', reset: 'reset-password' }
const hasUsername = computed(() => mode.value === 'login' || mode.value === 'register')
const hasConfirmation = computed(() => mode.value === 'register' || mode.value === 'reset')

async function changeForm(next) {
  if (pending.value) return
  if (mode.value === 'reset' && next !== 'reset') emit('leave-reset', false)
  mode.value = next
  password.value = ''
  confirmPassword.value = ''
  toast.dismiss(formToast.id)
  notice.value = ''
  await nextTick()
  heading.value?.focus()
}

watch(() => props.resetToken, (token) => {
  if (token) changeForm('reset')
})

async function submit(event) {
  if (pending.value) return
  notice.value = ''
  const field = event.currentTarget.querySelector('input:invalid')
  if (field) {
    toast.warning(field.validity.patternMismatch && field.title ? field.title : field.validationMessage, formToast)
    field.focus()
    return
  }
  const currentMode = mode.value
  if (hasConfirmation.value && password.value !== confirmPassword.value) {
    toast.warning('The passwords do not match.', formToast)
    return
  }
  const fields = {}
  if (hasUsername.value) fields.username = username.value
  if (currentMode !== 'login') fields.email = email.value
  if (currentMode !== 'forgot') fields.password = password.value
  if (hasConfirmation.value) fields.confirmPassword = confirmPassword.value
  if (currentMode === 'reset') fields.token = props.resetToken

  pending.value = true
  try {
    const data = await accountRequest(endpoints[currentMode], fields)
    toast.dismiss(formToast.id)
    if (currentMode === 'login') {
      emit('login', data)
      return
    }
    if (currentMode === 'register' || currentMode === 'reset') {
      pending.value = false
      if (currentMode === 'reset') {
        mode.value = 'login'
        emit('leave-reset', true)
      }
      await changeForm('login')
    }
    notice.value = data.message
  } catch (failure) {
    toast.error(failure.status ? failure.message : 'Could not reach the account service. Try again.', formToast)
  } finally {
    pending.value = false
  }
}
</script>

<template>
  <main class="account-screen">
    <section class="account-card" aria-labelledby="account-heading">
      <p class="account-title">Kill the Killer</p>
      <h1 id="account-heading" ref="heading" tabindex="-1">{{ titles[mode] }}</h1>
      <form class="account-form" novalidate @submit.prevent="submit">
        <label v-if="hasUsername">
          Username
          <input v-model="username" name="username" autocomplete="username" autocapitalize="off" spellcheck="false"
            maxlength="20" pattern="[\x21-\x7E]{1,20}" title="Use 1–20 letters, digits, or symbols without spaces"
            required :disabled="pending" />
        </label>
        <label v-if="mode !== 'login'">
          Email
          <input v-model="email" type="email" name="email" autocomplete="email" maxlength="254" required :disabled="pending" />
        </label>
        <PasswordField v-if="mode !== 'forgot'" :key="mode" v-model="password" name="password"
          :label="mode === 'reset' ? 'New Password' : 'Password'" :autocomplete="mode === 'login' ? 'current-password' : 'new-password'"
          :hint-id="hasConfirmation ? 'account-password-hint' : undefined" :disabled="pending" />
        <p v-if="hasConfirmation" id="account-password-hint" class="account-hint">Use at least 8 letters, digits, or symbols without spaces.</p>
        <PasswordField v-if="hasConfirmation" :key="`${mode}-confirm`" v-model="confirmPassword" name="confirmPassword"
          label="Confirm Password" autocomplete="new-password" :disabled="pending" />
        <button class="glass-button" type="submit" :disabled="pending">{{ pending ? 'Please wait…' : labels[mode] }}</button>
      </form>
      <p v-if="notice" role="status">{{ notice }}</p>
      <nav class="account-links" :class="{ 'account-links-login': mode === 'login' }" aria-label="Account options">
        <template v-if="mode === 'login'">
          <a href="#create-account" @click.prevent="changeForm('register')">Create Account</a>
          <a href="#forgot-password" @click.prevent="changeForm('forgot')">Forgot Password</a>
        </template>
        <a v-else href="#login" @click.prevent="changeForm('login')">Back to login</a>
      </nav>
    </section>
  </main>
</template>

<style scoped>
.account-title {
  margin: 0 0 6px;
  color: #e0c4b1;
  font-size: .875rem;
}

.account-form {
  display: grid;
  gap: 12px;
}

.account-form label {
  display: grid;
  gap: 4px;
}

.account-form :deep(input) {
  width: 100%;
  padding: 10px 12px;
  border: 1px solid #ac8877;
  border-radius: 8px;
  background: #181319;
  color: inherit;
  font: inherit;
  user-select: text;
}

.account-form :deep(.password-input) { padding-inline-end: 48px; }

.account-form :deep(input:focus-visible) {
  outline: 2px solid #f1bb77;
  outline-offset: 2px;
}

.account-hint {
  margin: -6px 0 0;
  color: #e0c4b1;
  font-size: .875rem;
}

.account-links {
  display: flex;
  flex-wrap: wrap;
  gap: 8px 16px;
  margin-top: 16px;
}

.account-links a { color: #ffd199; }
.account-links-login a:last-child { margin-inline-start: auto; text-align: end; }
</style>
