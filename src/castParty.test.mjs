import test from 'node:test'
import assert from 'node:assert/strict'
import express from 'express'
import { once } from 'node:events'
import { registerCastSync } from '../castSync.mjs'
import { addGuest, addProposal, createParty, decideProposal, findGuest, guestView, openQuestion, orderQueue,
  publicView, recordAnswer, removeGuest, syncRound, withdrawProposal, LIMITS } from '../castParty.mjs'

// One quiz line: the word "nuit" is hidden between 2 s and 4 s (*cache:…* markup).
const lyrics = [
  { start: 0, end: 4, text: 'Dans la *cache:nuit*', gameModes: { isMissingWord: true, muteDuration: 2, multipleChoices: ['lune', 'mer'] } },
  { start: 4, end: 20, text: 'Une phrase sans question' },
]
const room = (time, playing = false) => ({ time, rate: 1, playing, updatedAt: 0, lyrics })

const containsSecret = (value, secrets) => {
  const text = JSON.stringify(value)
  return secrets.some(secret => text.includes(secret))
}

test('guests get unique nicknames and a token that only matches them', () => {
  const party = createParty('ABCDEF', 0)
  const a = addGuest(party, '  Léa  ')
  const b = addGuest(party, 'léa')
  assert.equal(a.nickname, 'Léa')
  assert.equal(b.nickname, 'léa 2')
  assert.equal(findGuest(party, a.token).guestId, a.guestId)
  assert.equal(findGuest(party, 'f'.repeat(32)), null)
  assert.throws(() => addGuest(party, '   '), /pseudo/)
  assert.throws(() => addGuest(party, '\u0000\u0007'), /pseudo/)
  assert.equal(addGuest(party, 'x'.repeat(50)).nickname.length, LIMITS.nickname)
})

test('guest limit and closed registrations are enforced', () => {
  const party = createParty('ABCDEF', 0)
  for (let i = 0; i < LIMITS.maxGuests; i++) addGuest(party, `Invité ${i}`)
  assert.throws(() => addGuest(party, 'Un de trop'), error => error.status === 409)
  const closed = createParty('ABCDEF', 0)
  closed.settings.joinOpen = false
  assert.throws(() => addGuest(closed, 'Tom'), error => error.status === 403)
})

test('quiz: guests answer once, inside the window, with a known choice', () => {
  const party = createParty('ABCDEF', 0)
  syncRound(party, lyrics)
  const guest = addGuest(party, 'Tom')
  assert.equal(openQuestion(party, room(1)), null)
  const open = openQuestion(party, room(2.5))
  assert.equal(open.question.key, '0:1')
  assert.deepEqual([...open.choices].sort(), ['lune', 'mer', 'nuit'])
  assert.throws(() => recordAnswer(party, room(2.5), guest.guestId, '0:1', 'soleil'), error => error.status === 400)
  assert.deepEqual(recordAnswer(party, room(2.5), guest.guestId, '0:1', 'nuit'), { correct: true })
  assert.throws(() => recordAnswer(party, room(2.6), guest.guestId, '0:1', 'nuit'), error => error.status === 409)
  assert.equal(party.guests.get(guest.guestId).score, 1)
  // Grace period after the end of the question (end 4 s + 1 s), then closed.
  const late = addGuest(party, 'Zoé')
  assert.deepEqual(recordAnswer(party, room(4.5), late.guestId, '0:1', 'mer'), { correct: false })
  assert.throws(() => recordAnswer(party, room(5.5), late.guestId, '0:1', 'nuit'), error => error.status === 409)
  // The host can play too.
  recordAnswer(party, room(3), 'host', '0:1', 'nuit')
  assert.equal(party.hostScore, 1)
})

test('quiz: choices are the same for everyone and the view hides the answer', () => {
  const party = createParty('ABCDEF', 0)
  syncRound(party, lyrics)
  const guest = party.guests.get(addGuest(party, 'Tom').guestId)
  const first = guestView(party, room(2.5), guest, 0)
  const second = guestView(party, room(3), guest, 0)
  assert.deepEqual(first.quiz.choices, second.quiz.choices)
  assert.equal('answer' in first.quiz, false)
  assert.equal(first.pollMs, 300)
  assert.equal(guestView(party, room(10), guest, 0).quiz, null)
})

test('a new song starts a new round: answers reset, scores stay', () => {
  const party = createParty('ABCDEF', 0)
  syncRound(party, lyrics)
  const guest = addGuest(party, 'Tom')
  recordAnswer(party, room(2.5), guest.guestId, '0:1', 'nuit')
  // Same lyrics sent again (reconnection): same round, no replay.
  syncRound(party, structuredClone(lyrics))
  assert.equal(party.round.id, 1)
  assert.throws(() => recordAnswer(party, room(2.5), guest.guestId, '0:1', 'nuit'), error => error.status === 409)
  syncRound(party, [...lyrics, { start: 20, end: 22, text: 'Autre chanson' }])
  assert.equal(party.round.id, 2)
  assert.deepEqual(recordAnswer(party, room(2.5), guest.guestId, '0:1', 'nuit'), { correct: true })
  assert.equal(party.guests.get(guest.guestId).score, 2)
})

test('proposals: quotas, cooldown, duplicates and ownership', () => {
  const party = createParty('ABCDEF', 0)
  const tom = addGuest(party, 'Tom')
  const zoe = addGuest(party, 'Zoé')
  const first = addProposal(party, tom.guestId, { title: 'Chanson inventée', artist: 'Groupe fictif' }, 0)
  assert.throws(() => addProposal(party, tom.guestId, { title: 'Autre' }, 1000), error => error.status === 429)
  assert.throws(() => addProposal(party, zoe.guestId, { title: 'CHANSON INVENTÉE', artist: 'groupe fictif' }, 0), error => error.status === 409)
  addProposal(party, tom.guestId, { projectId: 'c'.repeat(32), title: 'Titre bibliothèque' }, 30000)
  addProposal(party, tom.guestId, { title: 'Trois' }, 60000)
  assert.throws(() => addProposal(party, tom.guestId, { title: 'Quatre' }, 90000), /3 propositions/)
  assert.throws(() => addProposal(party, tom.guestId, { projectId: '..' }, 90000), error => error.status === 400)
  assert.throws(() => withdrawProposal(party, zoe.guestId, first.id), error => error.status === 403)
  withdrawProposal(party, tom.guestId, first.id)
  assert.throws(() => withdrawProposal(party, tom.guestId, first.id), error => error.status === 409)
  // The host is not limited and decides.
  const hostOne = addProposal(party, 'host', { title: 'Hôte 1' }, 90000)
  addProposal(party, 'host', { title: 'Hôte 2' }, 90001)
  decideProposal(party, hostOne.id, 'accepted', 90002)
  assert.throws(() => decideProposal(party, hostOne.id, 'pending'), error => error.status === 409)
  decideProposal(party, hostOne.id, 'played', 90003)
  assert.deepEqual(party.history, [hostOne.id])
})

test('a silent host freezes the quiz clock', () => {
  const party = createParty('ABCDEF', 0)
  syncRound(party, lyrics)
  const live = { time: 2.5, rate: 1, playing: true, updatedAt: 0, lyrics }
  assert.ok(openQuestion(party, live, 500))
  assert.equal(openQuestion(party, live, 10000), null)
  // Spotify keeps playing while the host phone is in the background.
  assert.equal(openQuestion(party, { ...live, time: 0, source: 'spotify', duration: 180 }, 3500)?.question.key, '0:1')
})

test('removed guests are forgotten', () => {
  const party = createParty('ABCDEF', 0)
  const tom = addGuest(party, 'Tom')
  removeGuest(party, tom.guestId)
  assert.equal(party.guests.size, 0)
  assert.equal(findGuest(party, tom.token), null)
})

test('queue order: arrival by default, votes ready for later', () => {
  const a = { createdAt: 2, votes: new Set(['x']) }
  const b = { createdAt: 1, votes: new Set() }
  const c = { createdAt: 3, votes: new Set(['x', 'y']) }
  assert.deepEqual(orderQueue([a, b, c]), [b, a, c])
  assert.deepEqual(orderQueue([a, b, c], 'votes'), [c, a, b])
})

test('public view never exposes tokens, hashes or answers', () => {
  const party = createParty('ABCDEF', 0)
  const guest = addGuest(party, 'Tom')
  addProposal(party, guest.guestId, { title: 'Titre' }, 0)
  const view = publicView(party)
  assert.equal(containsSecret(view, [guest.token]), false)
  assert.equal(JSON.stringify(view).includes('tokenHash'), false)
  assert.equal(view.guests[0].nickname, 'Tom')
  assert.equal(view.proposals[0].title, 'Titre')
})

async function serve(t, options) {
  const app = express()
  registerCastSync(app, options)
  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => { server.closeAllConnections(); server.close() })
  return `http://127.0.0.1:${server.address().port}/api/cast`
}
const json = (method, body, headers = {}) => ({ method, headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) })

test('HTTP: a guest who knows the code cannot take the TV room', async t => {
  const base = await serve(t)
  const { code, room } = await (await fetch(`${base}/pair`, { method: 'POST' })).json()
  const state = { sequence: 1, time: 0, rate: 1, playing: false, answers: [], lyrics }
  // Before and after the claim, a made-up key is refused.
  assert.equal((await fetch(`${base}/${room}`, json('PUT', state, { 'X-Karaoke-Presenter': 'e'.repeat(32) }))).status, 403)
  const host = await (await fetch(`${base}/pair/${code}/claim`, { method: 'POST' })).json()
  assert.equal((await fetch(`${base}/${room}`, json('PUT', state, { 'X-Karaoke-Presenter': 'e'.repeat(32) }))).status, 403)
  assert.equal((await fetch(`${base}/${room}`, json('PUT', state, { 'X-Karaoke-Presenter': host.presenter }))).status, 200)
})

test('HTTP: second phone joins as guest, never receives the host key', async t => {
  const base = await serve(t)
  const { code, room } = await (await fetch(`${base}/pair`, { method: 'POST' })).json()
  assert.equal((await fetch(`${base}/pair/${code}/guests`, json('POST', { nickname: 'Tôt' }))).status, 409)
  const host = await (await fetch(`${base}/pair/${code}/claim`, { method: 'POST' })).json()
  const second = await fetch(`${base}/pair/${code}/claim`, { method: 'POST' })
  assert.equal(second.status, 409)
  assert.equal((await second.json()).canJoin, true)
  const joined = await fetch(`${base}/pair/${code}/guests`, json('POST', { nickname: 'Tom' }))
  assert.equal(joined.status, 201)
  const guest = await joined.json()
  assert.equal(guest.room, room)
  assert.equal(containsSecret(guest, [host.presenter]), false)
  // The guest token is not a host key.
  assert.equal((await fetch(`${base}/${room}/party`, json('PATCH', { joinOpen: false }, { 'X-Karaoke-Presenter': guest.guestToken }))).status, 403)
  assert.equal((await fetch(`${base}/${room}/party`, json('PATCH', { joinOpen: false }, { 'X-Karaoke-Guest': guest.guestToken }))).status, 403)
  // Guest view works with the guest token only.
  assert.equal((await fetch(`${base}/${room}/guest`)).status, 401)
  const view = await (await fetch(`${base}/${room}/guest`, { headers: { 'X-Karaoke-Guest': guest.guestToken } })).json()
  assert.equal(view.me.nickname, 'Tom')
  // Proposal, then the host accepts it; the TV view lists it without secrets.
  assert.equal((await fetch(`${base}/${room}/proposals`, json('POST', { title: 'Titre', artist: 'Artiste' }, { 'X-Karaoke-Guest': guest.guestToken }))).status, 201)
  const listed = await (await fetch(`${base}/${room}/party`)).json()
  const id = listed.proposals[0].id
  assert.equal((await fetch(`${base}/${room}/proposals/${id}`, json('PATCH', { status: 'accepted' }, { 'X-Karaoke-Guest': guest.guestToken }))).status, 403)
  assert.equal((await fetch(`${base}/${room}/proposals/${id}`, json('PATCH', { status: 'accepted' }, { 'X-Karaoke-Presenter': host.presenter }))).status, 200)
  const party = await (await fetch(`${base}/${room}/party`)).json()
  assert.equal(party.proposals[0].status, 'accepted')
  assert.equal(containsSecret(party, [host.presenter, guest.guestToken]), false)
  // Kicked guest loses access everywhere.
  assert.equal((await fetch(`${base}/${room}/guests/${guest.guestId}`, { method: 'DELETE', headers: { 'X-Karaoke-Presenter': host.presenter } })).status, 200)
  assert.equal((await fetch(`${base}/${room}/guest`, { headers: { 'X-Karaoke-Guest': guest.guestToken } })).status, 401)
  // Closed registrations.
  await fetch(`${base}/${room}/party`, json('PATCH', { joinOpen: false }, { 'X-Karaoke-Presenter': host.presenter }))
  assert.equal((await fetch(`${base}/pair/${code}/guests`, json('POST', { nickname: 'Zoé' }))).status, 403)
})

test('HTTP: guests answer the quiz from the TV clock', async t => {
  let clock = 1000
  const base = await serve(t, { now: () => clock })
  const { code, room } = await (await fetch(`${base}/pair`, { method: 'POST' })).json()
  const host = await (await fetch(`${base}/pair/${code}/claim`, { method: 'POST' })).json()
  const guest = await (await fetch(`${base}/pair/${code}/guests`, json('POST', { nickname: 'Tom' }))).json()
  await fetch(`${base}/${room}`, json('PUT', { sequence: 1, time: 2, rate: 1, playing: true, answers: [], lyrics }, { 'X-Karaoke-Presenter': host.presenter }))
  clock += 500 // song time 2.5 s
  const view = await (await fetch(`${base}/${room}/guest`, { headers: { 'X-Karaoke-Guest': guest.guestToken } })).json()
  assert.equal(view.quiz.key, '0:1')
  const answer = await fetch(`${base}/${room}/answers`, json('POST', { key: '0:1', choice: 'nuit' }, { 'X-Karaoke-Guest': guest.guestToken }))
  assert.deepEqual(await answer.json(), { correct: true })
  const party = await (await fetch(`${base}/${room}/party`)).json()
  assert.equal(party.guests[0].score, 1)
})

test('HTTP: an active pairing survives past one hour, an idle one expires', async t => {
  let clock = 0
  const base = await serve(t, { now: () => clock })
  const unused = (await (await fetch(`${base}/pair`, { method: 'POST' })).json()).code
  const { code } = await (await fetch(`${base}/pair`, { method: 'POST' })).json()
  await fetch(`${base}/pair/${code}/claim`, { method: 'POST' })
  clock += 11 * 60000
  assert.equal((await fetch(`${base}/pair/${unused}`)).status, 404) // never scanned: 10 min
  for (let i = 0; i < 3; i++) {
    clock += 40 * 60000
    assert.equal((await fetch(`${base}/pair/${code}`)).status, 200)
  }
  clock += 61 * 60000
  assert.equal((await fetch(`${base}/pair/${code}`)).status, 404)
})
