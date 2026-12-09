// Browser client for the party routes (/api/cast/:room/...).
// Host requests carry the presenter key, guest requests the guest token.
const api = (base, path) => `${base}api/cast/${path}`

export const authHeaders = session => session?.role === 'host'
  ? { 'X-Karaoke-Presenter': session.presenter }
  : session?.guestToken ? { 'X-Karaoke-Guest': session.guestToken } : {}

async function call(url, { method = 'GET', body, headers = {}, signal } = {}) {
  const response = await fetch(url, {
    method, signal, cache: 'no-store',
    headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers },
    ...(body ? { body: JSON.stringify(body) } : {}),
  })
  const data = await response.json().catch(() => ({}))
  if (!response.ok) {
    const error = new Error(data.error || 'Le serveur du karaoké ne répond pas.')
    error.status = response.status
    error.data = data
    throw error
  }
  return data
}

export const claimTv = (base, code) => call(api(base, `pair/${encodeURIComponent(code)}/claim`), { method: 'POST' })
export const joinParty = (base, code, nickname) => call(api(base, `pair/${encodeURIComponent(code)}/guests`), { method: 'POST', body: { nickname } })
export const fetchParty = (base, room, signal) => call(api(base, `${room}/party`), { signal })
export const fetchGuestView = (base, session, signal) => call(api(base, `${session.room}/guest`), { headers: authHeaders(session), signal })
export const sendAnswer = (base, session, key, choice) => call(api(base, `${session.room}/answers`), { method: 'POST', headers: authHeaders(session), body: { key, choice } })
export const proposeSong = (base, session, song) => call(api(base, `${session.room}/proposals`), { method: 'POST', headers: authHeaders(session), body: song })
export const withdrawSong = (base, session, id) => call(api(base, `${session.room}/proposals/${id}`), { method: 'DELETE', headers: authHeaders(session) })
export const decideSong = (base, session, id, status) => call(api(base, `${session.room}/proposals/${id}`), { method: 'PATCH', headers: authHeaders(session), body: { status } })
export const updateParty = (base, session, settings) => call(api(base, `${session.room}/party`), { method: 'PATCH', headers: authHeaders(session), body: settings })
export const removeGuest = (base, session, guestId) => call(api(base, `${session.room}/guests/${guestId}`), { method: 'DELETE', headers: authHeaders(session) })

// Phone sessions survive a reload (localStorage) so the host keeps the remote.
const sessionKey = 'karaoke.party.session'
export function loadSession(code, storage = globalThis.localStorage) {
  try {
    const saved = JSON.parse(storage.getItem(sessionKey) || 'null')
    if (saved?.code !== code || !/^[a-f0-9]{32}$/.test(saved.room || '')) return null
    if (saved.role === 'host' && /^[a-f0-9]{32}$/.test(saved.presenter || '')) return saved
    if (saved.role === 'guest' && /^[a-f0-9]{32}$/.test(saved.guestToken || '')) return saved
  } catch { /* Unreadable: start again. */ }
  return null
}
export function saveSession(session, storage = globalThis.localStorage) {
  try { storage.setItem(sessionKey, JSON.stringify(session)) } catch { /* Storage blocked: session lasts this page. */ }
}
export function clearSession(storage = globalThis.localStorage) {
  try { storage.removeItem(sessionKey) } catch { /* Nothing to clear. */ }
}

// Seconds left, as shown on the phone countdown.
export const secondsLeft = (closesIn, receivedAt, now) => Math.max(0, Math.ceil(closesIn - (now - receivedAt) / 1000))
