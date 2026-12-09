import test from 'node:test'
import assert from 'node:assert/strict'
import { mergeSpotify, validSpotifyToken } from './searchMerge.mjs'

const lyric = (id, title, artist, duration, synced = true) => ({ title, artist, lyrics_id: id, duration, badges: ['LRCLIB', synced ? 'Paroles synchronisées' : 'Paroles seules'] })
const track = { id: 'a'.repeat(22), name: 'Sous influence', duration_ms: 200000, artists: [{ name: 'Artiste' }] }

test('validSpotifyToken accepte un jeton non expiré seulement', () => {
  assert.equal(validSpotifyToken(JSON.stringify({ access: 'x', expires: 10000 }), 1000), 'x')
  assert.equal(validSpotifyToken(JSON.stringify({ access: 'x', expires: 1000 }), 1000), null)
  assert.equal(validSpotifyToken('pas du json'), null)
  assert.equal(validSpotifyToken(null), null)
})

test('une piste Spotify récupère les paroles correspondantes', () => {
  const out = mergeSpotify([lyric(7, 'Sous  Influence', 'ARTISTE', 201), lyric(8, 'Autre', 'Quelqu’un', 100)], [track], 'sous influence')
  assert.equal(out[0].spotify_id, track.id)
  assert.equal(out[0].lyrics_id, 7)
  assert.deepEqual(out[0].badges, ['Spotify', 'Paroles synchronisées'])
  assert.equal(out.filter(item => item.lyrics_id === 7).length, 1)
  assert.ok(out.some(item => item.lyrics_id === 8))
})

test('durée trop différente : paroles non trouvées', () => {
  const out = mergeSpotify([lyric(7, 'Sous influence', 'Artiste', 260)], [track], 'sous')
  assert.equal(out.find(item => item.spotify_id).lyrics_id, null)
  assert.ok(out.find(item => item.spotify_id).badges.includes('Paroles non trouvées'))
  assert.ok(out.some(item => item.lyrics_id === 7))
})

test('les projets locaux restent en tête et sans piste on garde LRCLIB', () => {
  const project = { project_id: 'b'.repeat(32), title: 'X', badges: [] }
  const out = mergeSpotify([lyric(1, 'A', 'B', 10), project], [], '')
  assert.equal(out[0], project)
  assert.equal(out.length, 2)
  assert.deepEqual(mergeSpotify([], undefined, 'x'), [])
})

test('les pistes sans identifiant Spotify valide sont ignorées', () => {
  assert.equal(mergeSpotify([], [{ id: 'court', name: 'T', artists: [] }], 'T').length, 0)
})
