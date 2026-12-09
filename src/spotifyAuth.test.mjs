import test from 'node:test'
import assert from 'node:assert/strict'
import { webcrypto } from 'node:crypto'
import { completeSpotifyLogin, tvFromState, safeReturnUrl, spotifyAuthorizeUrl, spotifyRedirectUri, PKCE_KEY, TOKEN_KEY, RETURN_KEY } from './spotifyAuth.mjs'

const memory = () => {
  const data = new Map()
  return { getItem: k => data.get(k) ?? null, setItem: (k, v) => data.set(k, String(v)), removeItem: k => data.delete(k), data }
}
const origin = 'https://karaoke.example.test'
const clientId = 'a'.repeat(32)

test('redirect URI is the app base path, the same everywhere', () => {
  assert.equal(spotifyRedirectUri(origin, '/dev/'), 'https://karaoke.example.test/dev/')
  assert.equal(spotifyRedirectUri('http://localhost:5173', '/dev/'), 'http://localhost:5173/dev/')
})

test('authorize URL carries PKCE and stores the request state', async () => {
  const storage = memory()
  const url = new URL(await spotifyAuthorizeUrl({ clientId, redirectUri: `${origin}/dev/`, returnUrl: '/dev/?action=edit', storage, cryptoApi: webcrypto }))
  assert.equal(url.origin, 'https://accounts.spotify.com')
  assert.equal(url.searchParams.get('redirect_uri'), `${origin}/dev/`)
  assert.equal(url.searchParams.get('code_challenge_method'), 'S256')
  const saved = JSON.parse(storage.getItem(PKCE_KEY))
  assert.equal(saved.state, url.searchParams.get('state'))
  assert.equal(saved.redirectUri, `${origin}/dev/`)
  assert.equal(storage.getItem(RETURN_KEY), '/dev/?action=edit')
})

test('return URL never leaves the origin', () => {
  assert.equal(safeReturnUrl('/dev/?action=edit', origin, '/dev/'), `${origin}/dev/?action=edit`)
  assert.equal(safeReturnUrl('https://evil.example/', origin, '/dev/'), `${origin}/dev/`)
  assert.equal(safeReturnUrl('//evil.example/x', origin, '/dev/'), `${origin}/dev/`)
  assert.equal(safeReturnUrl(null, origin, '/dev/'), `${origin}/dev/`)
})

test('successful login stores the token and returns to the starting page', async () => {
  const storage = memory()
  storage.setItem(PKCE_KEY, JSON.stringify({ verifier: 'v', state: 's1', clientId, redirectUri: `${origin}/dev/` }))
  storage.setItem(RETURN_KEY, '/dev/?action=edit')
  let sent
  const fetchApi = async (_url, init) => { sent = Object.fromEntries(init.body); return { ok: true, json: async () => ({ access_token: 'tok', refresh_token: 'ref', scope: 'x', expires_in: 3600 }) } }
  const result = await completeSpotifyLogin({ search: '?code=c1&state=s1', storage, origin, fallback: '/dev/', fetchApi, now: () => 1000 })
  assert.equal(result.ok, true)
  assert.equal(result.returnUrl, `${origin}/dev/?action=edit`)
  assert.equal(sent.redirect_uri, `${origin}/dev/`)
  assert.equal(sent.code_verifier, 'v')
  assert.deepEqual(JSON.parse(storage.getItem(TOKEN_KEY)), { access: 'tok', refresh: 'ref', scope: 'x', expires: 3601000 })
  assert.equal(storage.getItem(PKCE_KEY), null)
})

test('refusal, wrong state and Spotify errors give a readable message', async () => {
  const storage = memory()
  const denied = await completeSpotifyLogin({ search: '?error=access_denied&state=s', storage, origin, fallback: '/dev/' })
  assert.equal(denied.ok, false)
  assert.match(denied.message, /refusé l’accès/)

  storage.setItem(PKCE_KEY, JSON.stringify({ verifier: 'v', state: 'good', clientId, redirectUri: `${origin}/dev/` }))
  const wrong = await completeSpotifyLogin({ search: '?code=c&state=bad', storage, origin, fallback: '/dev/', fetchApi: () => assert.fail('no call') })
  assert.match(wrong.message, /expiré/)

  storage.setItem(PKCE_KEY, JSON.stringify({ verifier: 'v', state: 's', clientId, redirectUri: `${origin}/dev/` }))
  const rejected = await completeSpotifyLogin({ search: '?code=c&state=s', storage, origin, fallback: '/dev/',
    fetchApi: async () => ({ ok: false, json: async () => ({ error: 'invalid_grant', error_description: 'Invalid redirect URI' }) }) })
  assert.equal(rejected.ok, false)
  assert.match(rejected.message, /Invalid redirect URI/)
})

test('a phone coming back in another browser still finds its TV', async () => {
  const pending = new Map(), session = new Map()
  const wrap = map => ({ getItem: key => map.get(key) ?? null, setItem: (key, value) => map.set(key, String(value)), removeItem: key => map.delete(key) })
  const url = new URL(await spotifyAuthorizeUrl({ clientId: 'a'.repeat(32), redirectUri: 'https://app.example/dev/',
    returnUrl: '/dev/?action=control&tv=ABC234', storage: wrap(session), pendingStorage: wrap(pending), tv: 'ABC234', cryptoApi: webcrypto }))
  const state = url.searchParams.get('state')
  assert.equal(tvFromState(state), 'ABC234')
  assert.equal(session.size, 0) // the request waits in the shared storage, not in the tab
  // Other browser: nothing saved, the TV code in `state` leads back to the remote.
  const lost = await completeSpotifyLogin({ search: `?code=c&state=${state}`, storage: wrap(new Map()), origin: 'https://app.example', fallback: '/dev/?action=edit' })
  assert.equal(lost.ok, false)
  assert.equal(lost.returnUrl, 'https://app.example/dev/?action=control&tv=ABC234')
  assert.equal(tvFromState('abc.../x'), '')
})

test('origins Spotify refuses are flagged in the settings', async () => {
  const { spotifyRedirectIssue } = await import('./spotifyAuth.mjs')
  assert.equal(spotifyRedirectIssue('https://app.example'), '')
  assert.equal(spotifyRedirectIssue('http://127.0.0.1:5173'), '')
  assert.match(spotifyRedirectIssue('http://192.168.0.5:5173'), /Spotify refuse/)
  assert.match(spotifyRedirectIssue('http://localhost:5173'), /Spotify refuse/)
})
