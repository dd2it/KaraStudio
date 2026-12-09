import test from 'node:test'
import assert from 'node:assert/strict'
import { authHeaders, clearSession, loadSession, saveSession, secondsLeft } from './partyClient.mjs'

const memory = () => { const data = new Map(); return { getItem: k => data.get(k) ?? null, setItem: (k, v) => data.set(k, v), removeItem: k => data.delete(k) } }
const room = 'a'.repeat(32), key = 'b'.repeat(32)

test('host and guest send different credentials', () => {
  assert.deepEqual(authHeaders({ role: 'host', presenter: key }), { 'X-Karaoke-Presenter': key })
  assert.deepEqual(authHeaders({ role: 'guest', guestToken: key }), { 'X-Karaoke-Guest': key })
  assert.deepEqual(authHeaders(null), {})
})

test('saved session is reused only for the same TV code and when well formed', () => {
  const storage = memory()
  saveSession({ code: 'ABCDEF', room, role: 'host', presenter: key }, storage)
  assert.equal(loadSession('ABCDEF', storage).role, 'host')
  assert.equal(loadSession('ZZZZZZ', storage), null)
  saveSession({ code: 'ABCDEF', room, role: 'host', presenter: 'nope' }, storage)
  assert.equal(loadSession('ABCDEF', storage), null)
  saveSession({ code: 'ABCDEF', room, role: 'guest', guestToken: key }, storage)
  assert.equal(loadSession('ABCDEF', storage).role, 'guest')
  clearSession(storage)
  assert.equal(loadSession('ABCDEF', storage), null)
})

test('countdown follows the time elapsed since the server answer', () => {
  assert.equal(secondsLeft(4.2, 1000, 1000), 5)
  assert.equal(secondsLeft(4.2, 1000, 3500), 2)
  assert.equal(secondsLeft(1, 1000, 9000), 0)
})
