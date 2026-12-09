import 'dotenv/config'
const base = process.env.HASS_URL.replace(/\/$/, '')
const token = process.env.HASS_TOCKEN || process.env.HASS_TOKEN
const headers = { Authorization: `Bearer ${token}` }
const entries = await (await fetch(`${base}/api/config/config_entries/entry`, { headers })).json()
const entry = entries.find(x => x.domain === 'karaoke_storage')
const socket = new WebSocket(base.replace(/^http/, 'ws') + '/api/websocket')
let next = 0
const pending = new Map()
const send = message => new Promise((resolve, reject) => {
  const id = ++next
  const timeout = setTimeout(() => reject(new Error('Websocket command timed out')), 30000)
  pending.set(id, { resolve: result => { clearTimeout(timeout); resolve(result) }, reject })
  socket.send(JSON.stringify({ id, ...message }))
})
await new Promise((resolve, reject) => {
  socket.onerror = () => reject(new Error('Connection failed'))
  socket.onmessage = event => {
    const data = JSON.parse(event.data)
    if (data.type === 'auth_required') socket.send(JSON.stringify({ type: 'auth', access_token: token }))
    if (data.type === 'auth_ok') resolve()
    if (data.type === 'auth_invalid') reject(new Error('Authentication failed'))
    const task = pending.get(data.id)
    if (task) { pending.delete(data.id); data.success ? task.resolve(data.result) : task.reject(new Error(data.error?.message)) }
  }
})
try {
  try {
    const disabled = await send({ type: 'config_entries/disable', entry_id: entry.entry_id, disabled_by: 'user' })
    if (disabled.require_restart) throw new Error('Disabling requires restart')
    const library = await fetch(`${base}/api/karaoke_storage/projects`, { headers })
    if (library.status !== 503) throw new Error('Library should be unavailable while disabled')
  } finally {
    const enabled = await send({ type: 'config_entries/disable', entry_id: entry.entry_id, disabled_by: null })
    if (enabled.require_restart) throw new Error('Re-enabling requires restart')
  }
  const library = await fetch(`${base}/api/karaoke_storage/projects`, { headers })
  if (!library.ok || !(await library.json()).projects.length) throw new Error('Library did not recover')
  console.log('PASS: disable/re-enable without restart, library recovered.')
} finally { socket.close() }
