<script setup>
import { onMounted, onUnmounted, ref } from 'vue'
import { Toaster, toast } from 'vue-sonner'
import 'vue-sonner/style.css'
import AccountKeyPage from './AccountKeyPage.vue'
import AuthPage from './AuthPage.vue'
import GameShell from './GameShell.vue'
import { accountRequest } from './accountApi.js'

const user = ref(null)
const economy = ref(null)
const checking = ref(true)
const sessionUnavailable = ref(false)
const issuedKey = ref(null)
const slideToLogin = ref(false)
let sessionRequest
let sessionExpiry
let revision = 0
let disposed = false
let logoutPending = false

function setSession(session) {
  revision++
  clearTimeout(sessionExpiry)
  user.value = session?.user ?? null
  economy.value = session?.economy ?? null
  const expiresAt = Date.parse(session?.expiresAt)
  if (user.value && Number.isFinite(expiresAt)) {
    sessionExpiry = setTimeout(() => setSession(null), Math.max(0, expiresAt - Date.now()))
  }
}

function checkSession(refresh = false) {
  if (sessionRequest && refresh !== true) return sessionRequest
  if (refresh === true) revision++
  const requestedRevision = revision
  if (sessionUnavailable.value) {
    checking.value = true
    sessionUnavailable.value = false
    toast.dismiss('account-session')
  }
  const request = accountRequest('session').then((session) => {
    if (!disposed && revision === requestedRevision) setSession(session)
  }).catch((error) => {
    if (disposed || revision !== requestedRevision) return
    if (error.status === 401) setSession(null)
    else if (!user.value) {
      sessionUnavailable.value = true
      toast.error('Could not reach the account service.', { id: 'account-session', duration: Infinity })
    }
  }).finally(() => {
    if (sessionRequest === request) {
      sessionRequest = null
      if (!disposed) checking.value = false
    }
  })
  sessionRequest = request
  return request
}

async function purchase(id, kind) {
  const accountId = user.value?.id
  try {
    const result = kind === 'perk' ? await accountRequest('purchase-perk', { perkId: id })
      : await accountRequest('purchase-item', { itemId: id })
    if (!disposed && user.value?.id === accountId) {
      revision++
      economy.value = result.economy
    }
    return result.chargedAmount
  } catch (error) {
    if (!disposed && user.value?.id === accountId) checkSession(true)
    throw error
  }
}

function login(session) {
  if (session.accountKey) issuedKey.value = { value: session.accountKey, continueToGame: true }
  setSession(session)
}

function showKey(accountKey) {
  issuedKey.value = { value: accountKey, continueToGame: false }
  setSession(null)
}

async function logout() {
  if (logoutPending) return
  logoutPending = true
  try {
    await accountRequest('logout', {})
    slideToLogin.value = Boolean(user.value)
      && window.matchMedia('(hover: hover) and (pointer: fine) and (prefers-reduced-motion: no-preference)').matches
    setSession(null)
    toast.dismiss('account-logout')
  } catch {
    toast.error('Could not log out. Try again.', { id: 'account-logout' })
  } finally {
    logoutPending = false
  }
}

function deactivateOutgoingPage(page) {
  if (slideToLogin.value) page.inert = true
}

function checkWhenVisible() {
  if (document.visibilityState === 'visible') checkSession()
}

onMounted(() => {
  checkSession()
  window.addEventListener('pageshow', checkSession)
  document.addEventListener('visibilitychange', checkWhenVisible)
})

onUnmounted(() => {
  disposed = true
  clearTimeout(sessionExpiry)
  window.removeEventListener('pageshow', checkSession)
  document.removeEventListener('visibilitychange', checkWhenVisible)
})
</script>

<template>
  <Toaster position="top-right" theme="dark" rich-colors close-button />
  <AccountKeyPage v-if="issuedKey" :account-key="issuedKey.value" :continue-to-game="issuedKey.continueToGame"
    @continue="issuedKey = null" />
  <div v-else-if="user || (!checking && !sessionUnavailable)" class="account-flow" :class="{ 'account-flow-sliding': slideToLogin }">
    <Transition name="logout-slide" :css="slideToLogin" :duration="300" @before-leave="deactivateOutgoingPage"
      @after-enter="slideToLogin = false" @enter-cancelled="slideToLogin = false">
      <div v-if="user" :key="user.id">
        <GameShell :account-id="user.id" :is-guest="user.isGuest" :economy="economy" :purchase="purchase"
          @logout="logout" @check-session="checkSession(true)" />
      </div>
      <AuthPage v-else key="login" @login="login" @show-key="showKey" />
    </Transition>
  </div>
  <main v-else class="account-screen">
    <section class="account-card">
      <h1>Kill the Killer</h1>
      <p v-if="checking" role="status">Checking your session…</p>
      <button v-else class="glass-button" type="button" @click="checkSession">Try again</button>
    </section>
  </main>
</template>

<style>
.account-flow { position: relative; }
.account-flow-sliding { overflow: clip; isolation: isolate; }

.logout-slide-enter-active {
  position: relative;
  z-index: 1;
  transition: transform 300ms ease-out;
}

.logout-slide-enter-from { transform: translateX(-100%); }
.logout-slide-leave-active { position: absolute; inset: 0; }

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
