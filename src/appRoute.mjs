// Chooses the first screen from the page address. Pure so it can be tested.
// `tvDefault` is true when the device is a TV (user agent or saved TV mode):
// the TV then opens on the pairing screen with its QR code.
export function routeFromSearch(search = '', { tvDefault = false } = {}) {
  const params = new URLSearchParams(search)
  const action = params.get('action')
  if (params.get('cast') === '1') return 'cast'
  if (action === 'control') return 'phone'
  if (action === 'tv') return 'tv'
  if (action === 'edit' || action === 'spotify-auth') return 'editor'
  if (action === 'settings') return 'settings'
  if (action === 'join' || params.has('project') || params.has('lyrics')) return 'player'
  // Spotify sends the browser back with ?code=…&state=… (or ?error=…).
  if (!action && params.has('state') && (params.has('code') || params.has('error'))) return 'spotify-callback'
  if (tvDefault && !action) return 'tv'
  return 'menu'
}
