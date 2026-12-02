export function createAccountVerifier(apiOrigin) {
  const sessionUrl = new URL('/api/auth/session', apiOrigin)
  return async function verifyAccount(cookie) {
    if (!cookie) return null
    const response = await fetch(sessionUrl, {
      headers: { cookie },
      signal: AbortSignal.timeout(2500),
    })
    if (response.status === 401) return null
    if (!response.ok) throw new Error('Account verification is unavailable.')
    const { user, expiresAt } = await response.json()
    const expires = Date.parse(expiresAt)
    if (!user?.id || !user.username || !Number.isFinite(expires) || expires <= Date.now()) return null
    return { id: user.id, username: user.username, expiresAt: expires }
  }
}
