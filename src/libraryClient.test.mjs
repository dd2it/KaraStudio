import test from 'node:test'
import assert from 'node:assert/strict'
import { fetchLibrary, validProvider } from './libraryClient.mjs'

const reply = (status, body) => ({ status, ok: status < 400, json: async () => body })

test('library merges Nextcloud and Home Assistant, silent when a storage is not configured', async () => {
  const calls = []
  const fetchApi = async url => {
    calls.push(url)
    return url.includes('nextcloud') ? reply(200, { projects: [{ id: 'a'.repeat(32), title: 'Ma chanson' }] })
      : reply(503, { error: 'Ajoutez HASS_URL et HASS_TOCKEN dans le .env' })
  }
  const library = await fetchLibrary('/dev/', { fetchApi })
  assert.deepEqual(calls, ['/dev/api/nextcloud/projects', '/dev/api/home-assistant/projects'])
  assert.deepEqual(library.songs, [{ id: 'a'.repeat(32), title: 'Ma chanson', provider: 'nextcloud', label: 'Nextcloud' }])
  assert.equal(library.error, '')
  assert.equal(library.notConfigured, false)
})

test('library reports a broken storage and nothing configured', async () => {
  const broken = await fetchLibrary('/', { fetchApi: async () => reply(502, { error: 'Le token Home Assistant est invalide.' }) })
  assert.match(broken.error, /Nextcloud : .*Home Assistant : Le token/)
  const none = await fetchLibrary('/', { fetchApi: async () => reply(503, { error: 'Ajoutez NEXTCLOUD_URL' }) })
  assert.equal(none.notConfigured, true)
  assert.equal(validProvider('nextcloud'), 'nextcloud')
  assert.equal(validProvider('../etc'), 'home-assistant')
})
