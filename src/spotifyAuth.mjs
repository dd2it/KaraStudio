// Spotify login with PKCE (no client secret). The browser leaves for Spotify
// and comes back to spotifyRedirectUri() with ?code=…&state=… .
export const PKCE_KEY = 'karaoke.spotify.pkce'
export const TOKEN_KEY = 'karaoke.spotify.token'
export const CLIENT_KEY = 'karaoke.spotify.client'
export const RETURN_KEY = 'karaoke.spotify.returnUrl'
export const SCOPES = 'user-read-playback-state user-modify-playback-state'

export const validClientId = value => /^[a-f0-9]{32}$/i.test(String(value || ''))

// Spotify only accepts HTTPS, or HTTP on the loopback IP (not "localhost", not a LAN address).
export function spotifyRedirectIssue(origin) {
  const url = new URL(origin)
  if (url.protocol === 'https:' || ['127.0.0.1', '[::1]'].includes(url.hostname)) return ''
  return `Spotify refuse ${url.origin} : utilisez https://, ou http://127.0.0.1 sur ce PC. Une adresse locale ou « localhost » en HTTP est rejetée.`
}

// One single address, shown in the settings and sent to Spotify: they must match.
export function spotifyRedirectUri(origin, base = '/') {
  return new URL(base || '/', origin).href
}

const encoded = bytes => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '')

const TV_CODE = /^[A-Z0-9]{6}$/

// The TV code rides in `state` (it is public: shown in the QR code) so a phone that comes back
// in another tab or browser (Spotify app, QR scanner) still finds its TV.
export const tvFromState = state => {
  const code = String(state || '').split('.')[1] || ''
  return TV_CODE.test(code) ? code : ''
}

// pendingStorage keeps the login request (verifier, return address): localStorage survives a
// return in a new tab of the same browser; the token itself stays in `storage`.
export async function spotifyAuthorizeUrl({ clientId, redirectUri, returnUrl, storage, pendingStorage = storage, tv = '', cryptoApi = globalThis.crypto }) {
  const verifier = encoded(cryptoApi.getRandomValues(new Uint8Array(64)))
  const digest = await cryptoApi.subtle.digest('SHA-256', new TextEncoder().encode(verifier))
  const state = encoded(cryptoApi.getRandomValues(new Uint8Array(16))) + (TV_CODE.test(tv) ? `.${tv}` : '')
  pendingStorage.setItem(PKCE_KEY, JSON.stringify({ verifier, state, clientId, redirectUri }))
  pendingStorage.setItem(RETURN_KEY, returnUrl)
  const query = new URLSearchParams({ client_id: clientId, response_type: 'code', redirect_uri: redirectUri,
    code_challenge_method: 'S256', code_challenge: encoded(new Uint8Array(digest)), state, scope: SCOPES })
  return `https://accounts.spotify.com/authorize?${query}`
}

// Only a same-origin return address is followed; anything else goes home.
export function safeReturnUrl(value, origin, fallback) {
  try {
    const url = new URL(value || fallback, origin)
    return url.origin === origin ? url.href : new URL(fallback, origin).href
  } catch {
    return new URL(fallback, origin).href
  }
}

const messages = {
  access_denied: 'Vous avez refusé l’accès à Spotify.',
}

// Exchanges the code for a token. Returns { ok, message, returnUrl }.
export async function completeSpotifyLogin({ search, storage, pendingStorage = storage, origin, fallback, fetchApi = globalThis.fetch, now = Date.now }) {
  const query = new URLSearchParams(search)
  let saved = null
  try { saved = JSON.parse(pendingStorage.getItem(PKCE_KEY)) } catch { /* Missing or broken request state. */ }
  const savedReturn = pendingStorage.getItem(RETURN_KEY)
  pendingStorage.removeItem(PKCE_KEY)
  pendingStorage.removeItem(RETURN_KEY)
  // Request lost (other browser): still go back to the TV the phone came from.
  const tv = tvFromState(query.get('state'))
  const tvReturn = tv ? `${new URL(fallback, origin).pathname}?action=control&tv=${tv}` : ''
  const returnUrl = safeReturnUrl(savedReturn || tvReturn, origin, fallback)
  const error = query.get('error')
  if (error) return { ok: false, message: messages[error] || `Spotify a refusé la connexion (${error}).`, returnUrl }
  const code = query.get('code')
  if (!code || !saved || saved.state !== query.get('state') || !validClientId(saved.clientId)) {
    return { ok: false, message: 'Cette connexion Spotify a expiré ou a été lancée depuis un autre onglet. Relancez-la.', returnUrl }
  }
  try {
    const response = await fetchApi('https://accounts.spotify.com/api/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: saved.clientId, grant_type: 'authorization_code', code,
        redirect_uri: saved.redirectUri, code_verifier: saved.verifier }),
    })
    const data = await response.json().catch(() => ({}))
    if (!response.ok || !data.access_token) {
      const detail = data.error_description || data.error
      return { ok: false, message: `Spotify a refusé la connexion${detail ? ` : ${detail}` : ''}.`, returnUrl }
    }
    storage.setItem(TOKEN_KEY, JSON.stringify({ access: data.access_token, refresh: data.refresh_token,
      scope: data.scope, expires: now() + data.expires_in * 1000 }))
    return { ok: true, message: 'Spotify est connecté.', returnUrl }
  } catch {
    return { ok: false, message: 'Impossible de joindre Spotify. Vérifiez la connexion Internet puis relancez.', returnUrl }
  }
}
