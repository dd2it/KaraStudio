import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import express from 'express'
import { registerSearch, normalized, localMatches, lrclibResults, splitTitle } from '../searchService.mjs'

const nextcloudEnv = { NEXTCLOUD_URL: 'http://localhost:8080', NEXTCLOUD_USER: 'karaoke', NEXTCLOUD_APP_PASSWORD: 'test-app-password' }
const project = { timingConvention: 'line-start', songInfo: { title: 'Sous influence', artist: 'Artiste', audioFile: 'a.mp3' }, lyrics: [{ start: 0, end: 1, text: 'a' }] }
const propfind = `<?xml version="1.0"?><d:multistatus xmlns:d="DAV:">
<d:response><d:href>/remote.php/dav/files/karaoke/Karaoke/</d:href><d:propstat><d:prop><d:resourcetype><d:collection/></d:resourcetype></d:prop></d:propstat></d:response>
<d:response><d:href>/remote.php/dav/files/karaoke/Karaoke/Sous%20influence/</d:href><d:propstat><d:prop><d:resourcetype><d:collection/></d:resourcetype><d:getetag>"1"</d:getetag></d:prop></d:propstat></d:response></d:multistatus>`
const lrclib = [
  { id: 11, trackName: 'Sous influence', artistName: 'Artiste', duration: 200, syncedLyrics: '[00:01.00] a', plainLyrics: 'a' },
  { id: 12, trackName: 'Sans paroles', artistName: 'Artiste', duration: 100 },
]

// Simulated network: Nextcloud WebDAV and LRCLIB. No real request leaves the test.
function network({ nextcloud = true, lrclibStatus = 200, headers = {} } = {}) {
  const calls = []
  const fetcher = async (url, options = {}) => {
    const href = String(url)
    calls.push({ href, options })
    if (href.startsWith('https://lrclib.net/api/search')) {
      return new Response(lrclibStatus === 200 ? JSON.stringify(lrclib) : 'x', { status: lrclibStatus, headers })
    }
    if (href.includes('/remote.php/dav/')) {
      if (options.method === 'PROPFIND') return new Response(nextcloud ? propfind : '<d:multistatus xmlns:d="DAV:"/>', { status: 207 })
      return new Response(JSON.stringify(project), { status: 200 })
    }
    throw new Error(`requête inattendue ${href}`)
  }
  return { fetcher, calls, lrclibCalls: () => calls.filter(call => call.href.startsWith('https://lrclib.net')) }
}

async function start({ env = nextcloudEnv, net = network(), now } = {}) {
  const app = express()
  registerSearch(app, { fetcher: net.fetcher, env, ...(now ? { now } : {}) })
  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const base = `http://127.0.0.1:${server.address().port}`
  return { base, net, close: () => server.close(), get: (query, headers) => fetch(`${base}/api/search${query}`, { headers }) }
}

test('fonctions pures : normalisation, titre, correspondance locale, LRCLIB', () => {
  assert.equal(normalized('Éléphant, Rose!'), 'elephantrose')
  assert.deepEqual(splitTitle('Titre — Artiste'), { title: 'Titre', artist: 'Artiste' })
  assert.deepEqual(splitTitle('Seul'), { title: 'Seul', artist: '' })
  const id = 'a'.repeat(32)
  const found = localMatches([{ id, title: 'Sous influence — Artiste', source: 'spotify' }, { id: 'zz', title: 'Sous influence' }], 'SOUS influence', 'nextcloud')
  assert.equal(found.length, 1)
  assert.equal(found[0].provider, 'nextcloud')
  assert.equal(found[0].artist, 'Artiste')
  assert.ok(found[0].badges.includes('Spotify'))
  assert.deepEqual(localMatches([{ id, title: 'x' }], '   ', 'nextcloud'), [])
  const converted = lrclibResults(lrclib, 'sous')
  assert.equal(converted.length, 1)
  assert.deepEqual(converted[0].badges, ['LRCLIB', 'Paroles synchronisées'])
  assert.deepEqual(lrclibResults('pas une liste'), [])
})

test('trouve un projet Nextcloud sans appeler LRCLIB', async () => {
  const s = await start()
  try {
    const response = await s.get('?q=influence')
    assert.equal(response.status, 200)
    assert.equal(response.headers.get('cache-control'), 'no-store')
    const body = await response.json()
    assert.equal(body.local, true)
    assert.equal(body.results[0].provider, 'nextcloud')
    assert.match(body.results[0].project_id, /^[a-f0-9]{32}$/)
    assert.equal(s.net.lrclibCalls().length, 0)
  } finally { s.close() }
})

test('catalog=1 ajoute LRCLIB aux résultats locaux, avec le User-Agent générique', async () => {
  const s = await start()
  try {
    const body = await (await s.get('?q=influence&catalog=1')).json()
    assert.equal(body.local, false)
    assert.equal(body.results[0].provider, 'nextcloud')
    assert.ok(body.results.some(item => item.lyrics_id === 11))
    assert.equal(s.net.lrclibCalls()[0].options.headers['User-Agent'], 'KaraStudio (https://github.com/dd2it/KaraStudio)')
  } finally { s.close() }
})

test('sans bibliothèque configurée : silencieux, repli sur LRCLIB', async () => {
  const s = await start({ env: {} })
  try {
    const body = await (await s.get('?q=influence')).json()
    assert.equal(body.local, false)
    assert.deepEqual(body.messages, [])
    assert.deepEqual(body.results.map(item => item.lyrics_id), [11])
  } finally { s.close() }
})

test('aucun résultat local : repli sur LRCLIB', async () => {
  const s = await start({ net: network({ nextcloud: false }) })
  try {
    const body = await (await s.get('?q=influence')).json()
    assert.equal(body.local, false)
    assert.equal(body.results[0].lyrics_id, 11)
  } finally { s.close() }
})

test('cache LRCLIB 60 s', async () => {
  let time = 1000000
  const s = await start({ env: {}, now: () => time })
  try {
    await s.get('?q=Influence'); await s.get('?q=influence')
    assert.equal(s.net.lrclibCalls().length, 1)
    time += 61000
    await s.get('?q=influence')
    assert.equal(s.net.lrclibCalls().length, 2)
  } finally { s.close() }
})

test('429 : message en français puis cooldown sans nouvel appel', async () => {
  let time = 1000000
  const s = await start({ env: {}, net: network({ lrclibStatus: 429, headers: { 'retry-after': '120' } }), now: () => time })
  try {
    const first = await (await s.get('?q=influence')).json()
    assert.deepEqual(first.results, [])
    assert.match(first.messages[0], /limite temporaire/)
    await s.get('?q=autre')
    assert.equal(s.net.lrclibCalls().length, 1)
    time += 121000
    await s.get('?q=autre')
    assert.equal(s.net.lrclibCalls().length, 2)
  } finally { s.close() }
})

test('validation de la requête', async () => {
  const s = await start({ env: {} })
  try {
    for (const query of ['', '?q=a', '?q=%20%20', `?q=${'x'.repeat(161)}`, '?q=a&q=b']) {
      const response = await s.get(query)
      assert.equal(response.status, 400, query)
      assert.equal(response.headers.get('cache-control'), 'no-store')
      assert.match((await response.json()).error, /2 et 160/)
    }
    assert.equal(s.net.calls.length, 0)
  } finally { s.close() }
})

test('refuse les requêtes inter-sites ou d’une autre origine', async () => {
  const s = await start({ env: {} })
  try {
    assert.equal((await s.get('?q=influence', { 'Sec-Fetch-Site': 'cross-site' })).status, 403)
    assert.equal((await s.get('?q=influence', { Origin: 'https://evil.example' })).status, 403)
    assert.equal((await s.get('?q=influence', { Origin: s.base })).status, 200)
  } finally { s.close() }
})
