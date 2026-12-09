import test from 'node:test'
import assert from 'node:assert/strict'
import { spotifyTrackId, spotifyTime } from './spotifyRemote.mjs'

test('Spotify track URLs accept locale and sharing parameters, but reject other hosts and resources', () => {
  const id = '3sHa6NoDxdvS7SYApXJUrC'
  assert.equal(spotifyTrackId(`https://open.spotify.com/intl-fr/track/${id}?si=862fad8b08164abe`), id)
  assert.equal(spotifyTrackId(`https://open.spotify.com/track/${id}`), id)
  assert.equal(spotifyTrackId(`https://example.com/track/${id}`), null)
  assert.equal(spotifyTrackId(`https://open.spotify.com/album/${id}`), null)
})

test('remote clock follows playback and freezes on pause', () => {
  const state = { progress_ms: 12000, observedAt: 1000, is_playing: true, item: { duration_ms: 20000 } }
  assert.equal(spotifyTime(state, 3500), 14.5)
  assert.equal(spotifyTime(state, 20000), 20)
  assert.equal(spotifyTime({ ...state, is_playing: false }, 3500), 12)
})

test('pause envoyée depuis l’appli : l’horloge se fige tout de suite et la réponse périmée est ignorée', async () => {
  const { optimisticPlayback, isStalePlayback, spotifyTime } = await import('./spotifyRemote.mjs')
  const state = { is_playing: true, progress_ms: 10000, observedAt: 1000, item: { id: 'abc', duration_ms: 200000 } }
  const paused = optimisticPlayback(state, 'pause', 4000)
  assert.equal(paused.is_playing, false)
  assert.equal(paused.progress_ms, 13000)
  assert.equal(spotifyTime(paused, 60000), 13)
  const expectation = { playing: false, trackId: 'abc', until: 5000 }
  assert.equal(isStalePlayback({ ...state }, expectation, 4500), true) // Spotify répond encore « en lecture »
  assert.equal(isStalePlayback({ ...state, is_playing: false }, expectation, 4500), false)
  assert.equal(isStalePlayback({ ...state }, expectation, 6000), false) // délai dépassé : on fait confiance à Spotify
  assert.equal(isStalePlayback({ ...state, item: { id: 'autre' } }, expectation, 4500), false) // autre morceau : réel
  assert.equal(optimisticPlayback(null, 'pause'), null)
  assert.equal(optimisticPlayback(paused, 'play', 9000).is_playing, true)
  assert.equal(optimisticPlayback(state, 'seek', 5, 42).progress_ms, 42000)
})
