export async function accountRequest(action, body) {
  const response = await fetch('/api/auth/' + action, {
    method: body === undefined ? 'GET' : 'POST',
    credentials: 'same-origin',
    signal: AbortSignal.timeout(8000),
    ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  })
  const data = await response.json().catch(() => null)
  if (!response.ok) {
    throw Object.assign(new Error(data?.error || 'The account service is temporarily unavailable.'), { status: response.status })
  }
  if (response.status !== 204 && !data) throw new Error('The account service is temporarily unavailable.')
  return data
}
