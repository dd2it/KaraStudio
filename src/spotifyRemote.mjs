export function spotifyTrackId(value) {
  const input = value.trim()
  if (/^[A-Za-z0-9]{22}$/.test(input)) return input
  try {
    const url = new URL(input)
    if (url.hostname !== 'open.spotify.com') return null
    const parts = url.pathname.split('/').filter(Boolean)
    if (parts[0]?.startsWith('intl-')) parts.shift()
    return parts[0] === 'track' && /^[A-Za-z0-9]{22}$/.test(parts[1]) ? parts[1] : null
  } catch { return null }
}

/**
 * État attendu juste après une commande lecture/pause/position envoyée depuis l'appli.
 * Spotify met un instant à refléter la commande : sans cela, l'horloge des paroles continue d'avancer
 * (jusqu'à 25 s) après une pause. Retourne null si l'état ne peut pas être anticipé.
 */
export function optimisticPlayback(state, kind, now = performance.now(), position = 0) {
  if (!state || !Number.isFinite(state.progress_ms)) return null
  if (kind === 'pause') return { ...state, is_playing: false, progress_ms: Math.round(spotifyTime(state, now) * 1000), observedAt: now }
  if (kind === 'play') return state.is_playing ? null : { ...state, is_playing: true, observedAt: now }
  if (kind === 'seek') return { ...state, progress_ms: Math.round(Math.max(0, position) * 1000), observedAt: now }
  return null
}

/** Une réponse de Spotify qui contredit la commande qu'on vient d'envoyer est périmée : on l'ignore. */
export const isStalePlayback = (next, expectation, now = Date.now()) =>
  Boolean(next && expectation && now < expectation.until && next.item?.id === expectation.trackId && next.is_playing !== expectation.playing)

export function spotifyTime(state, now = performance.now()) {
  if (!state || !Number.isFinite(state.progress_ms)) return 0
  const elapsed = state.is_playing ? Math.min(25000, Math.max(0, now - state.observedAt)) : 0
  return Math.min((state.progress_ms + elapsed) / 1000, (state.item?.duration_ms || Infinity) / 1000)
}
