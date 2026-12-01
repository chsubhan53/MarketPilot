export async function toolFetch(options = {}) {
  const match = window.location.pathname.match(/^\/p\/([^/]+)/)
  if (!match) throw new Error('MarketPilot profile session URL nahi mili. Dashboard ko Command Center se dobara kholein.')

  const profileId = match[1]
  const base = `/p/${profileId}/api`
  const sessionResponse = await fetch(`${base}/session`, {
    method: 'GET',
    credentials: 'same-origin',
    cache: 'no-store',
  })

  const session = await sessionResponse.json()
  if (!sessionResponse.ok || !session.csrf) {
    throw new Error(session.error || 'Dashboard session expire ho gaya. Agent dobara launch karein.')
  }

  const headers = new Headers(options.headers || {})
  headers.set('X-MP-CSRF', session.csrf)

  return fetch(`${base}/tool`, {
    ...options,
    headers,
    credentials: 'same-origin',
  })
}
