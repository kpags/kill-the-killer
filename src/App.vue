<script setup>
import { onMounted, onUnmounted, ref } from 'vue'
import { Toaster, toast } from 'vue-sonner'
import 'vue-sonner/style.css'
import AuthPage from './AuthPage.vue'
import GameShell from './GameShell.vue'
import { accountRequest } from './accountApi.js'

const user = ref(null)
const checking = ref(true)
const sessionUnavailable = ref(false)
const resetToken = ref('')
let sessionRequest
let sessionExpiry
let revision = 0
let disposed = false

function setSession(session) {
  revision++
  clearTimeout(sessionExpiry)
  user.value = session?.user ?? null
  const expiresAt = Date.parse(session?.expiresAt)
  if (user.value && Number.isFinite(expiresAt)) {
    sessionExpiry = setTimeout(() => setSession(null), Math.max(0, expiresAt - Date.now()))
  }
}

function checkSession() {
  if (sessionRequest) return sessionRequest
  const requestedRevision = revision
  if (sessionUnavailable.value) {
    checking.value = true
    sessionUnavailable.value = false
    toast.dismiss('account-session')
  }
  sessionRequest = accountRequest('session').then((session) => {
    if (!disposed && revision === requestedRevision) setSession(session)
  }).catch((error) => {
    if (disposed || revision !== requestedRevision) return
    if (error.status === 401) setSession(null)
    else if (!user.value) {
      sessionUnavailable.value = true
      toast.error('Could not reach the account service.', { id: 'account-session', duration: Infinity })
    }
  }).finally(() => {
    sessionRequest = null
    if (!disposed) checking.value = false
  })
  return sessionRequest
}

function readResetLink() {
  const token = new URLSearchParams(window.location.hash.slice(1)).get('reset')
  if (!token) return
  resetToken.value = token
  window.history.replaceState(window.history.state, '', window.location.pathname + window.location.search)
}

function leaveReset(completed) {
  resetToken.value = ''
  if (completed) setSession(null)
}

async function logout() {
  try {
    await accountRequest('logout', {})
    setSession(null)
    toast.dismiss('account-logout')
  } catch {
    toast.error('Could not log out. Try again.', { id: 'account-logout' })
  }
}

function checkWhenVisible() {
  if (document.visibilityState === 'visible') checkSession()
}

onMounted(() => {
  readResetLink()
  checkSession()
  window.addEventListener('hashchange', readResetLink)
  window.addEventListener('pageshow', checkSession)
  document.addEventListener('visibilitychange', checkWhenVisible)
})

onUnmounted(() => {
  disposed = true
  clearTimeout(sessionExpiry)
  window.removeEventListener('hashchange', readResetLink)
  window.removeEventListener('pageshow', checkSession)
  document.removeEventListener('visibilitychange', checkWhenVisible)
})
</script>

<template>
  <Toaster position="top-right" theme="dark" rich-colors close-button />
  <AuthPage v-if="resetToken || (!checking && !user && !sessionUnavailable)" :reset-token="resetToken"
    @login="setSession" @leave-reset="leaveReset" />
  <GameShell v-else-if="user" :key="user.id" :account-id="user.id" @logout="logout" @check-session="checkSession" />
  <main v-else class="account-screen">
    <section class="account-card">
      <h1>Kill the Killer</h1>
      <p v-if="checking" role="status">Checking your session…</p>
      <button v-else class="glass-button" type="button" @click="checkSession">Try again</button>
    </section>
  </main>
</template>

<style>
.account-screen {
  display: grid;
  place-items: center;
  min-height: 100dvh;
  padding: 20px;
  background: #151218;
  color: #fff7ed;
}

.account-card {
  width: min(100%, 24rem);
  padding: clamp(18px, 5vw, 32px);
  border: 1px solid #ac88777d;
  border-radius: 16px;
  background: #2a2024;
}

.account-card h1,
.account-card h2 {
  margin: 0 0 14px;
  line-height: 1.15;
}

</style>
