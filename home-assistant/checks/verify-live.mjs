import 'dotenv/config'

const base = process.env.HASS_URL.replace(/\/$/, '')
const token = process.env.HASS_TOCKEN || process.env.HASS_TOKEN
const request = async path => {
  const response = await fetch(base + path, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(15000) })
  if (!response.ok) throw new Error(`${path}: HTTP ${response.status}`)
  return response.json()
}
const config = await request('/api/config')
console.log('Home Assistant:', config.version, 'running:', config.state)
const { projects } = await request('/api/karaoke_storage/projects')
console.log('Saved songs:', projects.map(x => ({ id: x.id, title: x.title })))
if (!projects.length) throw new Error('Existing song missing')
const socket = new WebSocket(base.replace(/^http/, 'ws') + '/api/websocket')
let id = 0
const pending = new Map()
const send = data => new Promise((resolve, reject) => {
  const key = ++id; pending.set(key, { resolve, reject }); socket.send(JSON.stringify({ id: key, ...data }))
})
await new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error('Websocket authentication timeout')), 15000)
  socket.onerror = () => reject(new Error('Websocket connection failed'))
  socket.onmessage = event => {
    const data = JSON.parse(event.data)
    if (data.type === 'auth_required') socket.send(JSON.stringify({ type: 'auth', access_token: token }))
    if (data.type === 'auth_ok') { clearTimeout(timer); resolve() }
    if (data.type === 'auth_invalid') { clearTimeout(timer); reject(new Error('Authentication failed')) }
    if (data.type === 'result' && pending.has(data.id)) {
      const call = pending.get(data.id); pending.delete(data.id)
      if (data.success) call.resolve(data.result); else call.reject(new Error(data.error?.message || 'Websocket error'))
    }
  }
})
try {
  const root = await send({ type: 'media_source/browse_media', media_content_id: 'media-source://media_source' })
  console.log('My media folders:', root.children.map(x => x.title))
  if (root.children.some(x => x.title === 'www')) throw new Error('www still exposed')
  const songs = await send({ type: 'media_source/browse_media', media_content_id: 'media-source://karaoke_storage' })
  console.log('Multimedia songs:', songs.children.map(x => x.title))
  const media = await send({ type: 'media_source/resolve_media', media_content_id: `media-source://karaoke_storage/${projects[0].id}` })
  if (media.mime_type !== 'audio/mpeg') throw new Error('Expected MP3 fallback')
  const audio = await fetch(new URL(media.url, base), { headers: { Range: 'bytes=0-63' }, signal: AbortSignal.timeout(15000) })
  if (audio.status !== 206) throw new Error(`Audio range request failed: ${audio.status}`)
  await audio.arrayBuffer()
  const unsigned = await fetch(`${base}/api/karaoke_storage/projects/${projects[0].id}/project`)
  if (unsigned.status !== 401) throw new Error('Unsigned project is not protected')
  const page = await fetch(`${base}/karaoke_storage_assets/receiver/index.html`)
  if (!page.ok) throw new Error('Receiver unavailable')
  console.log('PASS: live library, narrowed media folder, MP3 resolution, signed audio range, protected JSON, receiver assets.')
} finally { socket.close() }
