import test from 'node:test'
import assert from 'node:assert/strict'
import { routeFromSearch } from './appRoute.mjs'

test('phone remote link opens the phone screen, not the editor', () => {
  assert.equal(routeFromSearch('?action=control&tv=K7M3PQ'), 'phone')
})

test('Spotify return is handled by its own screen', () => {
  assert.equal(routeFromSearch('?code=abc&state=xyz'), 'spotify-callback')
  assert.equal(routeFromSearch('?error=access_denied&state=xyz'), 'spotify-callback')
  assert.equal(routeFromSearch('?code=abc'), 'menu')
})

test('a TV opens on the pairing screen by default', () => {
  assert.equal(routeFromSearch('', { tvDefault: true }), 'tv')
  assert.equal(routeFromSearch('', { tvDefault: false }), 'menu')
  assert.equal(routeFromSearch('?action=settings', { tvDefault: true }), 'settings')
  assert.equal(routeFromSearch('?action=tv'), 'tv')
})

test('existing actions keep their screens', () => {
  assert.equal(routeFromSearch('?action=edit'), 'editor')
  assert.equal(routeFromSearch('?action=spotify-auth'), 'editor')
  assert.equal(routeFromSearch('?action=join'), 'player')
  assert.equal(routeFromSearch('?project=abc'), 'player')
  assert.equal(routeFromSearch('?cast=1&room=x'), 'cast')
})
