function enqueue(events, key, sound) {
  const sounds = events.get(key) ?? []
  sounds.push(sound)
  events.set(key, sounds)
}

export function queueParkSound(game, area, kind, listenerId) {
  enqueue(game.soundEvents, area, { kind, variant: Math.random(), ...(listenerId ? { listenerId } : {}) })
}

export function setPenaltySound(game, actor) {
  actor.penaltySound = { id: game.penaltySequence, variant: Math.random() }
}

export function penaltySoundsFor(actor, now) {
  const { penaltySound, penaltyUntil } = actor
  if (penaltyUntil > now && penaltySound) return [{ ...penaltySound, expiresAt: penaltyUntil }]
}
