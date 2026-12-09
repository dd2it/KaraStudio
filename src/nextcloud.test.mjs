import test from 'node:test'
import assert from 'node:assert/strict'
import express from 'express'
import { once } from 'node:events'
import { registerNextcloud, nextcloudConfig, isPrivateHost, createNextcloudStore, parseCollections, assertPrivateTransport, safeName } from '../nextcloud.mjs'

const env = url => ({ NEXTCLOUD_URL: url, NEXTCLOUD_USER: 'karaoke', NEXTCLOUD_APP_PASSWORD: 'app-pass' })
const basic = `Basic ${Buffer.from('karaoke:app-pass').toString('base64')}`

// Minimal in-memory WebDAV server: enough of MKCOL, PUT, GET, DELETE and PROPFIND for the store.
function fakeDav() {
  const files = new Map(), folders = new Set(['/'])
  const app = express()
  app.use('/remote.php/dav/files/karaoke', express.raw({ type: () => true, limit: '40mb' }), (req, res) => {
    if (req.headers.authorization !== basic) return res.sendStatus(401)
    const path = decodeURIComponent(req.path).replace(/\/+$/, '') || '/'
    if (req.method === 'MKCOL') { if (folders.has(path)) return res.sendStatus(405); folders.add(path); return res.sendStatus(201) }
    if (req.method === 'PUT') { files.set(path, { body: Buffer.from(req.body), type: req.headers['content-type'] }); return res.sendStatus(201) }
    if (req.method === 'GET') { const file = files.get(path); return file ? res.type(file.type || 'application/octet-stream').send(file.body) : res.sendStatus(404) }
    if (req.method === 'DELETE') { for (const key of [...files.keys()]) if (key.startsWith(`${path}/`)) files.delete(key); folders.delete(path); return res.sendStatus(204) }
    if (req.method === 'PROPFIND') {
      if (!folders.has(path)) return res.sendStatus(404)
      const children = req.headers.depth === '1' ? [...folders].filter(f => f !== path && f.startsWith(path === '/' ? '/' : `${path}/`) && !f.slice(path.length + 1).includes('/')) : []
      const entry = f => `<d:response><d:href>/remote.php/dav/files/karaoke${encodeURI(f === '/' ? '/' : `${f}/`)}</d:href><d:propstat><d:prop><d:resourcetype><d:collection/></d:resourcetype><d:getetag>"${f}-${files.size}"</d:getetag></d:prop></d:propstat></d:response>`
      return res.status(207).type('application/xml').send(`<?xml version="1.0"?><d:multistatus xmlns:d="DAV:">${[path, ...children].map(entry).join('')}</d:multistatus>`)
    }
    res.sendStatus(405)
  })
  return { app, files, folders }
}

async function start(t, { withFolder = true } = {}) {
  const dav = fakeDav()
  if (withFolder) { dav.folders.add('/Karaoke') }
  const upstream = dav.app.listen(0, '127.0.0.1')
  await once(upstream, 'listening')
  const settings = env(`http://127.0.0.1:${upstream.address().port}`)
  const app = express()
  registerNextcloud(app, createNextcloudStore({ env: settings }))
  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => { server.closeAllConnections(); server.close(); upstream.closeAllConnections(); upstream.close() })
  return { dav, base: `http://127.0.0.1:${server.address().port}/api/nextcloud` }
}

const save = (base, headers = { 'X-Karaoke-Request': '1' }) => {
  const body = new FormData()
  body.append('project', JSON.stringify({ songInfo: { title: 'Chanson', artist: 'Artiste' }, lyrics: [{ start: 0, end: 2, text: 'Bonjour' }] }))
  body.append('audio', new Blob(['audio-bytes'], { type: 'audio/mpeg' }), 'original.mp3')
  return fetch(`${base}/projects`, { method: 'POST', body, headers })
}

test('plain HTTP is accepted for local and VPN addresses only', () => {
  for (const host of ['localhost', '192.168.0.5', '10.0.0.1', '172.20.1.1', '100.64.0.1', 'nas', 'nas.local', 'fd12::1']) assert.equal(isPrivateHost(host), true, host)
  for (const host of ['8.8.8.8', '172.32.0.1', '100.128.0.1', 'cloud.example.com']) assert.equal(isPrivateHost(host), false, host)
  assert.ok(nextcloudConfig(env('http://192.168.0.5:542')).root.startsWith('http://192.168.0.5:542/remote.php/dav/files/karaoke'))
  assert.equal(nextcloudConfig(env('http://cloud.example.com')).checkDns, 'cloud.example.com')
  assert.equal(nextcloudConfig(env('http://192.168.0.5')).checkDns, null)
  assert.ok(nextcloudConfig({ ...env('http://cloud.example.com'), NEXTCLOUD_ALLOW_INSECURE_HTTP: 'true' }))
  assert.ok(nextcloudConfig(env('https://cloud.example.com/nextcloud/')).root.includes('/nextcloud/remote.php'))
})

test('configuration rejects missing values, embedded credentials and path escapes', () => {
  assert.throws(() => nextcloudConfig({}), /NEXTCLOUD_URL/)
  assert.throws(() => nextcloudConfig(env('http://user:pw@192.168.0.5')), /identifiants/)
  assert.throws(() => nextcloudConfig(env('file:///tmp')), /HTTP/)
  assert.throws(() => nextcloudConfig({ ...env('http://192.168.0.5'), NEXTCLOUD_FOLDER: '../secret' }), /NEXTCLOUD_FOLDER/)
  assert.deepEqual(nextcloudConfig({ ...env('http://192.168.0.5'), NEXTCLOUD_FOLDER: 'Musique/Karaoke' }).folder, ['Musique', 'Karaoke'])
})

test('PROPFIND parsing keeps folders only, whatever the XML prefix', () => {
  const xml = '<D:multistatus xmlns:D="DAV:"><D:response><D:href>/x/Karaoke/</D:href><D:propstat><D:prop><D:resourcetype><D:collection/></D:resourcetype></D:prop></D:propstat></D:response>' +
    '<D:response><D:href>/x/Karaoke/a%20b/</D:href><D:propstat><D:prop><D:resourcetype><D:collection/></D:resourcetype><D:getetag>"1"</D:getetag></D:prop></D:propstat></D:response>' +
    '<D:response><D:href>/x/Karaoke/file.txt</D:href><D:propstat><D:prop><D:resourcetype/></D:prop></D:propstat></D:response></D:multistatus>'
  assert.deepEqual(parseCollections(xml), [{ name: 'Karaoke', path: '/x/Karaoke', etag: '' }, { name: 'a b', path: '/x/Karaoke/a b', etag: '"1"' }])
})

test('save, list, read JSON and audio round-trip through Nextcloud over HTTP', async t => {
  const { dav, base } = await start(t, { withFolder: false })
  assert.deepEqual(await (await fetch(`${base}/status`)).json(), { ready: true })
  assert.deepEqual((await (await fetch(`${base}/projects`)).json()).projects, [])
  const response = await save(base)
  assert.equal(response.status, 201)
  const { projectId, saved } = await response.json()
  assert.equal(saved, true)
  assert.match(projectId, /^[a-f0-9]{32}$/)
  assert.ok(dav.files.has('/Karaoke/Artiste - Chanson/Artiste - Chanson.mp3') && dav.files.has('/Karaoke/Artiste - Chanson/Artiste - Chanson.json'))
  assert.equal(JSON.parse(dav.files.get('/Karaoke/Artiste - Chanson/Artiste - Chanson.json').body).songInfo.audioFile, 'Artiste - Chanson.mp3')
  const { projects } = await (await fetch(`${base}/projects`)).json()
  assert.deepEqual(projects, [{ id: projectId, title: 'Chanson — Artiste', mime_type: 'audio/mpeg', source: 'audio', provider: 'nextcloud' }])
  assert.equal((await (await fetch(`${base}/projects/${projectId}/project`)).json()).lyrics[0].text, 'Bonjour')
  const audio = await fetch(`${base}/projects/${projectId}/audio`)
  assert.match(audio.headers.get('content-type'), /audio\/mpeg/)
  assert.equal(await audio.text(), 'audio-bytes')
})

test('a failed upload leaves no half-saved project behind', async t => {
  const { dav, base } = await start(t)
  const put = dav.files.set.bind(dav.files)
  dav.files.set = (key, value) => { if (key.endsWith('.json')) throw new Error('disk full'); return put(key, value) }
  assert.notEqual((await save(base)).status, 201)
  assert.equal([...dav.folders].filter(f => f !== '/' && f !== '/Karaoke').length, 0)
  assert.equal(dav.files.size, 0)
})

test('browser guards: foreign origins, missing header, bad IDs and wrong credentials', async t => {
  const { base } = await start(t)
  const id = 'a'.repeat(32)
  assert.equal((await fetch(`${base}/projects`, { headers: { Origin: 'https://foreign.example' } })).status, 403)
  assert.equal((await save(base, {})).status, 403)
  assert.equal((await save(base, { 'X-Karaoke-Request': '1', Origin: 'https://foreign.example' })).status, 403)
  assert.equal((await fetch(`${base}/projects/invalid/audio`)).status, 400)
  assert.equal((await fetch(`${base}/projects/${id}/secret`)).status, 400)
  assert.equal((await fetch(`${base}/projects/${id}/project`)).status, 404)
})

test('Nextcloud errors are actionable and never echo the password', async () => {
  const store = createNextcloudStore({ env: env('http://192.168.0.5'), fetcher: async () => new Response('app-pass', { status: 401 }) })
  await assert.rejects(store.status(), error => /mot de passe d’application/.test(error.message) && !error.message.includes('app-pass'))
  const down = createNextcloudStore({ env: env('http://192.168.0.5'), fetcher: async () => { throw new Error('app-pass') } })
  await assert.rejects(down.status(), /injoignable/)
  const forbidden = createNextcloudStore({ env: env('http://192.168.0.5'), fetcher: async () => new Response('', { status: 403 }) })
  await assert.rejects(forbidden.status(), /trusted_domains/)
})

test('a custom internal name is accepted when DNS resolves to private addresses only', async () => {
  const config = nextcloudConfig(env('http://nas.example:542'))
  assert.equal(config.checkDns, 'nas.example')
  await assertPrivateTransport(config, async () => [{ address: '100.64.0.1' }])
  const publicName = nextcloudConfig(env('http://public-check.example'))
  await assert.rejects(assertPrivateTransport(publicName, async () => [{ address: '192.168.0.5' }, { address: '8.8.8.8' }]), /HTTPS/)
  const unknown = nextcloudConfig(env('http://missing-check.example'))
  await assert.rejects(assertPrivateTransport(unknown, async () => { throw new Error('ENOTFOUND') }), /introuvable/)
})

test('names are readable, sanitized, and never overwrite an existing song', async t => {
  assert.equal(safeName('AC/DC: Back in "Black"?'), 'AC DC Back in Black')
  assert.equal(safeName('  ...Titre. '), 'Titre')
  assert.equal(safeName('', 'Karaoké'), 'Karaoké')
  assert.ok(safeName('x'.repeat(300)).length <= 80)
  const { dav, base } = await start(t)
  const first = await (await save(base)).json()
  const second = await (await save(base)).json()
  assert.equal(first.path, 'Karaoke/Artiste - Chanson')
  assert.equal(second.path, 'Karaoke/Artiste - Chanson (2)')
  assert.notEqual(first.projectId, second.projectId)
  assert.ok(dav.files.has('/Karaoke/Artiste - Chanson (2)/Artiste - Chanson (2).mp3'))
  const { projects } = await (await fetch(`${base}/projects`)).json()
  assert.equal(projects.length, 2)
  assert.equal((await fetch(`${base}/projects/${second.projectId}/audio`)).status, 200)
})

test('folders saved by the first version (hash name, niveau.json) stay readable', async t => {
  const { dav, base } = await start(t)
  const legacy = 'c'.repeat(32)
  dav.folders.add(`/Karaoke/${legacy}`)
  dav.files.set(`/Karaoke/${legacy}/niveau.json`, { type: 'application/json', body: Buffer.from(JSON.stringify({ songInfo: { title: 'Ancien', artist: 'Test', audioFile: 'musique.mp3' }, lyrics: [{ start: 0, end: 2, text: 'Salut' }] })) })
  dav.files.set(`/Karaoke/${legacy}/musique.mp3`, { type: 'audio/mpeg', body: Buffer.from('old-audio') })
  const { projects } = await (await fetch(`${base}/projects`)).json()
  assert.equal(projects.length, 1)
  assert.equal(projects[0].title, 'Ancien — Test')
  assert.equal(await (await fetch(`${base}/projects/${projects[0].id}/audio`)).text(), 'old-audio')
})
