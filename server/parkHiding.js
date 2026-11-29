import { hideTransitionMs } from '../shared/profile.js'

const hidingCooldownMs = 5000

export function recordHidingExit(actor, now) {
  if (actor.mode !== 'hide') return
  actor.profileHideMs += hideTransitionMs
  actor.hideReadyAt = now + hidingCooldownMs
}
