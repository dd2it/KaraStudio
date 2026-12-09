import { isSameOrigin } from './requestOrigin.mjs'
import { createHash } from 'node:crypto'
import { lookup } from 'node:dns/promises'
import { receiveProject } from './homeAssistant.mjs'

// Nextcloud storage over WebDAV. The browser never talks to Nextcloud: this server holds the credentials.
const MAX_AUDIO = 20 * 1024 * 1024
const MAX_PROJECT = 2 * 1024 * 1024
const ID = /^[a-f0-9]{32}$/
// Stored audio keeps a readable name ("Artiste - Titre.mp3"): accept any plain file name with an audio extension.
const AUDIO_FILE = /^(?!\.)[^/\\]{1,200}\.(mp3|wav|ogg|flac|m4a|aac|opus|webm)$/i
const AUDIO_TYPES = { mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg', flac: 'audio/flac', m4a: 'audio/mp4', aac: 'audio/aac', opus: 'audio/ogg', webm: 'audio/webm' }
const fail = (message, status = 502) => Object.assign(new Error(message), { status })

// Nextcloud is often reached over plain HTTP on a LAN or a VPN: accept HTTP only for private destinations.
export function isPrivateHost(hostname) {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '')
  if (host === 'localhost' || host === '::1' || /\.(local|lan|home\.arpa|internal|localdomain)$/.test(host)) return true
  if (!host.includes('.') && !host.includes(':')) return true
  const ipv4 = /^(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(host)
  if (ipv4) {
    const [a, b] = ipv4.slice(1).map(Number)
    return a === 10 || a === 127 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31) || (a === 169 && b === 254) || (a === 100 && b >= 64 && b <= 127)
  }
  return /^(fc|fd|fe80)/.test(host)
}

export function nextcloudConfig(env = process.env) {
  const user = env.NEXTCLOUD_USER, password = env.NEXTCLOUD_APP_PASSWORD
  if (!env.NEXTCLOUD_URL || !user || !password) throw fail('Ajoutez NEXTCLOUD_URL, NEXTCLOUD_USER et NEXTCLOUD_APP_PASSWORD dans le .env, puis redémarrez l’API.', 503)
  let url
  try { url = new URL(env.NEXTCLOUD_URL) } catch { throw fail('NEXTCLOUD_URL est invalide.', 503) }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
    throw fail('NEXTCLOUD_URL doit être une URL HTTP(S) sans identifiants ni paramètres.', 503)
  }
  // A name that is not obviously private (e.g. nas.example) is resolved on first use: see assertPrivateTransport.
  const checkDns = url.protocol === 'http:' && !isPrivateHost(url.hostname) && env.NEXTCLOUD_ALLOW_INSECURE_HTTP !== 'true' ? url.hostname : null
  const folder = (env.NEXTCLOUD_FOLDER || 'Karaoke').split('/').map(part => part.trim()).filter(Boolean)
  if (!folder.length || folder.some(part => part === '.' || part === '..' || /[\\:*?"<>|]/.test(part))) throw fail('NEXTCLOUD_FOLDER est invalide.', 503)
  const root = `${url.href.replace(/\/+$/, '')}/remote.php/dav/files/${encodeURIComponent(user)}`
  return { root, folder, checkDns, authorization: `Basic ${Buffer.from(`${user}:${password}`).toString('base64')}` }
}

const privateNames = new Map()
// Plain HTTP is only acceptable when the name really points at a private (LAN or VPN) address.
export async function assertPrivateTransport(config, resolver = lookup) {
  const host = config.checkDns
  if (!host) return
  const cached = privateNames.get(host)
  if (cached && cached.until > Date.now()) { if (cached.ok) return; throw insecure() }
  let ok = false
  try {
    const addresses = await resolver(host, { all: true })
    ok = addresses.length > 0 && addresses.every(item => isPrivateHost(item.address))
  } catch { throw fail(`Le nom ${host} est introuvable. Vérifiez le DNS ou le VPN, ou utilisez l’adresse IP.`, 503) }
  privateNames.set(host, { ok, until: Date.now() + 60000 })
  if (!ok) throw insecure()
}
const insecure = () => fail('HTTP n’est accepté que vers une adresse locale ou VPN. Utilisez HTTPS, ou NEXTCLOUD_ALLOW_INSECURE_HTTP=true si cette adresse est bien privée.', 503)

const encodePath = segments => segments.map(encodeURIComponent).join('/')

export async function dav(config, method, segments, { headers = {}, body, fetcher = fetch, raw = false, resolver = lookup } = {}) {
  await assertPrivateTransport(config, resolver)
  let response
  try {
    response = await fetcher(segments.length ? `${config.root}/${encodePath(segments)}` : `${config.root}/`, {
      method, body, redirect: 'error', signal: AbortSignal.timeout(120000),
      headers: { Authorization: config.authorization, ...headers },
    })
  } catch {
    throw fail('Nextcloud est injoignable ou le délai est dépassé. Vérifiez le réseau ou le VPN avant de réessayer.')
  }
  if (raw || response.ok) return response
  throw httpError(response.status)
}

function httpError(status) {
  const messages = {
    401: 'L’identifiant ou le mot de passe d’application Nextcloud est invalide.',
    403: 'Nextcloud refuse l’accès. Vérifiez que cette adresse figure dans trusted_domains.',
    404: 'Dossier ou fichier introuvable sur Nextcloud.',
    413: 'Nextcloud refuse ce fichier (trop volumineux).',
    423: 'Ce fichier est verrouillé sur Nextcloud. Réessayez dans un instant.',
    507: 'Le stockage Nextcloud est plein.',
  }
  return fail(messages[status] || 'Nextcloud n’a pas pu traiter la demande.')
}

// MKCOL answers 201 when created and 405 when the folder already exists.
async function makeFolder(config, segments, fetcher) {
  const response = await dav(config, 'MKCOL', segments, { fetcher, raw: true })
  if (response.status === 201) return true
  if (response.status === 405) return false
  throw response.status === 401 ? httpError(401) : fail('Impossible de créer le dossier Karaoké sur Nextcloud.')
}

async function ensureFolder(config, segments, fetcher) {
  for (let i = 1; i <= segments.length; i++) await makeFolder(config, segments.slice(0, i), fetcher)
}

// A readable file or folder name, valid on Windows, macOS and Linux sync clients.
export function safeName(value, fallback = 'Karaoké') {
  const clean = String(value ?? '').normalize('NFC').replace(/[\\/:*?"<>|\p{Cc}]/gu, ' ').replace(/\s+/g, ' ').trim()
    .slice(0, 80).trim().replace(/^\.+/, '').replace(/[. ]+$/, '')
  return clean || fallback
}

// The browser only sees a stable opaque ID derived from the folder name.
const idFor = name => createHash('sha256').update(name).digest('hex').slice(0, 32)

const propfindBody = '<?xml version="1.0"?><d:propfind xmlns:d="DAV:"><d:prop><d:resourcetype/><d:getetag/></d:prop></d:propfind>'

export function parseCollections(xml) {
  const entries = []
  for (const match of xml.matchAll(/<(?:\w+:)?response>([\s\S]*?)<\/(?:\w+:)?response>/gi)) {
    const href = /<(?:\w+:)?href>([^<]*)</i.exec(match[1])?.[1]
    if (!href || !/<(?:\w+:)?collection\s*\/?>/i.test(match[1])) continue
    let name, path
    try {
      path = decodeURIComponent(new URL(href, 'http://dav.invalid').pathname).replace(/\/+$/, '')
      name = path.split('/').pop()
    } catch { continue }
    const etag = /<(?:\w+:)?getetag>([^<]*)</i.exec(match[1])?.[1] || ''
    entries.push({ name, path, etag })
  }
  return entries
}

export function createNextcloudStore({ env = process.env, fetcher = fetch } = {}) {
  const cache = new Map()
  const names = new Map() // opaque ID -> folder name, rebuilt on every listing

  const readProject = async (config, name) => {
    // Projects keep "<dossier>/<dossier>.json"; folders from the first version used "niveau.json".
    let response = await dav(config, 'GET', [...config.folder, name, `${name}.json`], { fetcher, raw: true })
    if (response.status === 404) response = await dav(config, 'GET', [...config.folder, name, 'niveau.json'], { fetcher, raw: true })
    if (!response.ok) throw httpError(response.status)
    if (Number(response.headers.get('content-length')) > MAX_PROJECT) throw fail('Projet trop volumineux.')
    const text = await response.text()
    if (text.length > MAX_PROJECT) throw fail('Projet trop volumineux.')
    let project
    try { project = JSON.parse(text) } catch { throw fail('Projet Nextcloud illisible.') }
    if (!project || !Array.isArray(project.lyrics) || !project.lyrics.length || typeof project.songInfo !== 'object' || project.songInfo === null) throw fail('Projet Nextcloud invalide.')
    return { project, text }
  }

  const summary = (id, project) => {
    const info = project.songInfo
    const title = String(info.title || 'Karaoké').slice(0, 200), artist = String(info.artist || '').slice(0, 200)
    const spotify = typeof info.spotifyTrackId === 'string' && /^[A-Za-z0-9]{22}$/.test(info.spotifyTrackId)
    const ext = /\.([a-z0-9]+)$/i.exec(String(info.audioFile || ''))?.[1]?.toLowerCase()
    return { id, title: artist ? `${title} — ${artist}` : title, mime_type: spotify ? null : AUDIO_TYPES[ext] || null, source: spotify ? 'spotify' : 'audio', provider: 'nextcloud' }
  }

  const listProjects = async () => {
    const config = nextcloudConfig(env)
    const response = await dav(config, 'PROPFIND', config.folder, { fetcher, raw: true, headers: { Depth: '1', 'Content-Type': 'application/xml' }, body: propfindBody })
    names.clear()
    if (response.status === 404) return []
    if (response.status !== 207) throw httpError(response.status)
    const selfPath = `${decodeURIComponent(new URL(config.root).pathname)}/${config.folder.join('/')}`
    const folders = parseCollections(await response.text()).filter(entry => entry.path !== selfPath && entry.name)
    for (const { name } of folders) names.set(idFor(name), name)
    const projects = []
    let next = 0
    const worker = async () => {
      while (next < folders.length) {
        const { name, etag } = folders[next++]
        const key = `${config.root}/${config.folder.join('/')}/${name}`
        const cached = cache.get(key)
        if (cached && etag && cached.etag === etag) { projects.push(cached.item); continue }
        try {
          const item = summary(idFor(name), (await readProject(config, name)).project)
          cache.set(key, { etag, item })
          projects.push(item)
        } catch { /* An incomplete or foreign folder is not a karaoke project. */ }
      }
    }
    await Promise.all(Array.from({ length: Math.min(4, folders.length) }, worker))
    return projects.sort((a, b) => a.title.localeCompare(b.title, 'fr', { sensitivity: 'base' }) || a.id.localeCompare(b.id))
  }

  const folderFor = async id => {
    if (!ID.test(id)) throw fail('Identifiant invalide.', 400)
    if (!names.has(id)) await listProjects()
    const name = names.get(id)
    if (!name) throw fail('Ce morceau est introuvable sur Nextcloud. Actualisez la bibliothèque.', 404)
    return name
  }

  return {
    async status() {
      const config = nextcloudConfig(env)
      await dav(config, 'PROPFIND', [], { fetcher, headers: { Depth: '0', 'Content-Type': 'application/xml' }, body: propfindBody })
      return { ready: true }
    },
    list: listProjects,
    async project(id) {
      return (await readProject(nextcloudConfig(env), await folderFor(id))).text
    },
    async audio(id) {
      const config = nextcloudConfig(env)
      const folder = await folderFor(id)
      const { project } = await readProject(config, folder)
      const name = project.songInfo.audioFile
      if (typeof name !== 'string' || !AUDIO_FILE.test(name)) throw fail('Fichier audio invalide.')
      const response = await dav(config, 'GET', [...config.folder, folder, name], { fetcher })
      if (Number(response.headers.get('content-length')) > MAX_AUDIO) throw fail('Audio trop volumineux.')
      const chunks = []
      let size = 0
      for await (const chunk of response.body) {
        size += chunk.length
        if (size > MAX_AUDIO) throw fail('Audio trop volumineux.')
        chunks.push(chunk)
      }
      return { bytes: Buffer.concat(chunks), type: AUDIO_TYPES[name.split('.').pop().toLowerCase()] }
    },
    async save({ audio, project }) {
      const config = nextcloudConfig(env)
      const info = project.songInfo || {}
      const artist = info.artist && info.artist !== 'Artiste inconnu' ? info.artist : ''
      const base = safeName([artist, info.title].filter(Boolean).join(' - '))
      await ensureFolder(config, config.folder, fetcher)
      // Never overwrite an existing song: "Artiste - Titre", then "Artiste - Titre (2)", and so on.
      let name = base
      for (let copy = 2; !(await makeFolder(config, [...config.folder, name], fetcher)); copy++) {
        if (copy > 99) throw fail('Trop de projets portent déjà ce nom sur Nextcloud.')
        name = `${base} (${copy})`
      }
      const audioName = audio ? `${name}${/\.[a-z0-9]+$/i.exec(audio.name)[0].toLowerCase()}` : null
      const stored = audioName ? { ...project, songInfo: { ...project.songInfo, audioFile: audioName } } : project
      try {
        // The JSON goes last: a project only appears in the library once its music is stored.
        if (audio) await dav(config, 'PUT', [...config.folder, name, audioName], { fetcher, body: audio.bytes, headers: { 'Content-Type': audio.type } })
        await dav(config, 'PUT', [...config.folder, name, `${name}.json`], { fetcher, body: JSON.stringify(stored), headers: { 'Content-Type': 'application/json' } })
      } catch (error) {
        await dav(config, 'DELETE', [...config.folder, name], { fetcher, raw: true }).catch(() => undefined)
        throw error
      }
      cache.clear()
      names.set(idFor(name), name)
      return { projectId: idFor(name), path: `${config.folder.join('/')}/${name}` }
    },
  }
}

export function registerNextcloud(app, store = createNextcloudStore()) {
  // Credentials stay on the server: only same-origin browser requests may use them.
  const sameOrigin = (request, response, next) => {
    const origin = request.get('origin')
    if (!isSameOrigin(request)) {
      response.status(403).json({ error: 'Origine non autorisée.' }); return
    }
    if (request.method === 'POST' && request.get('x-karaoke-request') !== '1') {
      response.status(403).json({ error: 'Requête non autorisée.' }); return
    }
    next()
  }
  const failure = (response, error) => response.status(error.status || 500).json({ error: error.status ? error.message : 'Impossible d’utiliser Nextcloud.' })
  app.get('/api/nextcloud/status', sameOrigin, async (_request, response) => {
    try { response.set('Cache-Control', 'no-store').json(await store.status()) } catch (error) { failure(response, error) }
  })
  app.get('/api/nextcloud/projects', sameOrigin, async (_request, response) => {
    try { response.set('Cache-Control', 'no-store').json({ projects: await store.list() }) } catch (error) { failure(response, error) }
  })
  app.get('/api/nextcloud/projects/:id/:kind', sameOrigin, async (request, response) => {
    const { id, kind } = request.params
    if (!ID.test(id) || !['project', 'audio'].includes(kind)) return response.sendStatus(400)
    try {
      response.set('Cache-Control', 'no-store')
      if (kind === 'project') return response.type('application/json').send(await store.project(id))
      const audio = await store.audio(id)
      response.type(audio.type).send(audio.bytes)
    } catch (error) { failure(response, error) }
  })
  app.post('/api/nextcloud/projects', sameOrigin, async (request, response) => {
    try {
      const { audio, project } = await receiveProject(request)
      const result = await store.save({ audio, project })
      response.status(201).json({ saved: true, ...result })
    } catch (error) { failure(response, error) }
  })
}
