import { CLIENT_KEY, spotifyAuthorizeUrl, spotifyRedirectUri, validClientId, TOKEN_KEY } from './spotifyAuth.mjs'

// Starts the Spotify login and comes back to the current page (the TV remote included).
export async function startSpotifyLogin(clientId) {
  if (!validClientId(clientId)) {
    location.assign(`${import.meta.env.BASE_URL}?action=settings`)
    return
  }
  localStorage.setItem(CLIENT_KEY, clientId)
  const params = new URLSearchParams(location.search)
  location.assign(await spotifyAuthorizeUrl({
    clientId,
    redirectUri: spotifyRedirectUri(location.origin, import.meta.env.BASE_URL),
    returnUrl: `${location.pathname}${location.search}${location.hash}`,
    storage: sessionStorage,
    pendingStorage: localStorage,
    tv: params.get('action') === 'control' ? (params.get('tv') || '').toUpperCase() : '',
  }))
}

export function hasSpotifyToken() {
  try { const saved = JSON.parse(sessionStorage.getItem(TOKEN_KEY)); return Boolean(saved?.expires > Date.now() || saved?.refresh) } catch { return false }
}
