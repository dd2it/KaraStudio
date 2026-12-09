// The public origin (scheme + host + port) of the karaoke app is a server-side
// setting (PUBLIC_ORIGIN in the server's .env), exposed through /api/config.

// Returns the normalized http(s) origin, or '' when the value is empty or invalid.
export function normalizePublicOrigin(value) {
  if (typeof value !== 'string' || !value.trim()) return ''
  try {
    const url = new URL(value.trim())
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return ''
    if (url.username || url.password) return ''
    return url.origin
  } catch {
    return ''
  }
}

// Builds an absolute app link on the configured public origin, falling back to
// the current page's origin when the server has none configured.
export function publicKaraokeUrl(action, base = '/dev/', params = {}, origin = '') {
  const publicOrigin = normalizePublicOrigin(origin) || globalThis.location?.origin
  if (!publicOrigin) throw new Error('Adresse publique du karaoké inconnue.')
  const url = new URL(base || '/', publicOrigin)
  if (url.origin !== publicOrigin) throw new Error('Chemin de base invalide.')
  if (action) url.searchParams.set('action', action)
  for (const [key, value] of Object.entries(params)) {
    if (key !== 'action' && value !== undefined && value !== null && value !== '') url.searchParams.set(key, value)
  }
  return url.href
}
