import test from 'node:test'
import assert from 'node:assert/strict'
import { normalizePublicOrigin, publicKaraokeUrl } from './publicKaraokeUrl.mjs'

const origin = 'https://karaoke.example.test'

test('QR links use the server-configured public origin and app path', () => {
  assert.equal(publicKaraokeUrl('edit', '/dev/', {}, origin), 'https://karaoke.example.test/dev/?action=edit')
  assert.equal(publicKaraokeUrl('settings', '/dev/', {}, origin), 'https://karaoke.example.test/dev/?action=settings')
  assert.equal(publicKaraokeUrl('spotify-auth', '/dev/', {}, origin), 'https://karaoke.example.test/dev/?action=spotify-auth')
  assert.equal(publicKaraokeUrl('control', '/dev/', { code: 'K7M3PQ' }, origin), 'https://karaoke.example.test/dev/?action=control&code=K7M3PQ')
})

test('falls back to the page origin when no public origin is configured', () => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'location')
  Object.defineProperty(globalThis, 'location', { value: { origin: 'http://192.168.1.20:5173' }, configurable: true })
  try {
    assert.equal(publicKaraokeUrl('edit', '/dev/'), 'http://192.168.1.20:5173/dev/?action=edit')
    assert.equal(publicKaraokeUrl('edit', '/dev/', {}, 'not a url'), 'http://192.168.1.20:5173/dev/?action=edit')
  } finally {
    if (previous) Object.defineProperty(globalThis, 'location', previous)
    else delete globalThis.location
  }
})

test('encodes parameter values and keeps falsy-but-meaningful ones', () => {
  const url = new URL(publicKaraokeUrl('control', '/dev/', { code: 'a b&c/d', zero: 0, off: false, empty: '', none: null }, origin))
  assert.equal(url.searchParams.get('code'), 'a b&c/d')
  assert.equal(url.searchParams.get('zero'), '0')
  assert.equal(url.searchParams.get('off'), 'false')
  assert.equal(url.searchParams.has('empty'), false)
  assert.equal(url.searchParams.has('none'), false)
})

test('params cannot override the action', () => {
  assert.equal(publicKaraokeUrl('edit', '/dev/', { action: 'settings' }, origin), 'https://karaoke.example.test/dev/?action=edit')
})

test('base path cannot move the link to another origin', () => {
  assert.throws(() => publicKaraokeUrl('edit', '//evil.example/', {}, origin), /Chemin de base invalide/)
  assert.equal(publicKaraokeUrl('edit', '', {}, origin), 'https://karaoke.example.test/?action=edit')
})

test('normalizePublicOrigin keeps only http(s) origins', () => {
  assert.equal(normalizePublicOrigin(' https://karaoke.example.test/dev/?x=1 '), 'https://karaoke.example.test')
  assert.equal(normalizePublicOrigin('http://192.168.1.20:5173'), 'http://192.168.1.20:5173')
  assert.equal(normalizePublicOrigin(''), '')
  assert.equal(normalizePublicOrigin(undefined), '')
  assert.equal(normalizePublicOrigin('javascript:alert(1)'), '')
  assert.equal(normalizePublicOrigin('ftp://karaoke.example.test'), '')
  assert.equal(normalizePublicOrigin('https://user:pass@karaoke.example.test'), '')
  assert.equal(normalizePublicOrigin('karaoke.example.test'), '')
})
