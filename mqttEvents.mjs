import net from 'node:net'
import tls from 'node:tls'
import { createHash, randomBytes } from 'node:crypto'

// Minimal MQTT 3.1.1 publisher (no dependency): CONNECT, PUBLISH QoS 0, PINGREQ, DISCONNECT.
// Used to tell a home automation hub (Gladys, Home Assistant) what happens during the evening.

export const QUEUE_LIMIT = 50
export const MAX_BACKOFF_MS = 60000
const KEEP_ALIVE_SECONDS = 60
const DEFAULT_PREFIX = 'karastudio'

// --- Packet encoding -------------------------------------------------------

export function encodeLength(length) {
  if (!Number.isInteger(length) || length < 0 || length > 268435455) throw new RangeError('Longueur MQTT invalide.')
  const bytes = []
  do {
    let digit = length % 128
    length = Math.floor(length / 128)
    if (length > 0) digit |= 0x80
    bytes.push(digit)
  } while (length > 0)
  return Buffer.from(bytes)
}

export function encodeString(text) {
  const body = Buffer.from(String(text), 'utf8')
  if (body.length > 65535) throw new RangeError('Chaîne MQTT trop longue.')
  const head = Buffer.alloc(2)
  head.writeUInt16BE(body.length)
  return Buffer.concat([head, body])
}

const packet = (firstByte, body) => Buffer.concat([Buffer.from([firstByte]), encodeLength(body.length), body])

export function connectPacket({ clientId, username = '', password = '', keepAlive = KEEP_ALIVE_SECONDS }) {
  let flags = 0x02 // clean session
  const parts = [encodeString('MQTT'), Buffer.from([4, 0, 0, 0]), encodeString(clientId)]
  if (username) {
    flags |= 0x80
    if (password) flags |= 0x40 // MQTT 3.1.1: a password needs a user name
  }
  parts[1][1] = flags
  parts[1].writeUInt16BE(keepAlive, 2)
  if (username) parts.push(encodeString(username))
  if (username && password) parts.push(encodeString(password))
  return packet(0x10, Buffer.concat(parts))
}

export function publishPacket(topic, payload, { retain = false } = {}) {
  if (typeof topic !== 'string' || !topic || /[+#\u0000]/.test(topic)) throw new TypeError('Sujet MQTT invalide.')
  const body = Buffer.isBuffer(payload) ? payload : Buffer.from(String(payload), 'utf8')
  return packet(0x30 | (retain ? 1 : 0), Buffer.concat([encodeString(topic), body]))
}

export const pingPacket = () => Buffer.from([0xc0, 0])
export const disconnectPacket = () => Buffer.from([0xe0, 0])

// Reads complete packets from a growing buffer. Returns { packets, rest }.
export function readPackets(buffer) {
  const packets = []
  let offset = 0
  while (buffer.length - offset >= 2) {
    let length = 0, multiplier = 1, index = offset + 1, digit
    do {
      if (index >= buffer.length) return { packets, rest: buffer.subarray(offset) }
      digit = buffer[index++]
      length += (digit & 0x7f) * multiplier
      multiplier *= 128
      if (multiplier > 128 ** 4) throw new Error('Paquet MQTT invalide.')
    } while (digit & 0x80)
    if (buffer.length - index < length) break
    packets.push({ type: buffer[offset] >> 4, flags: buffer[offset] & 15, body: buffer.subarray(index, index + length) })
    offset = index + length
  }
  return { packets, rest: buffer.subarray(offset) }
}

// --- Client ----------------------------------------------------------------

export function parseBrokerUrl(value) {
  let url
  try { url = new URL(String(value || '').trim()) } catch { return null }
  if (url.protocol !== 'mqtt:' && url.protocol !== 'mqtts:') return null
  if (!url.hostname) return null
  const secure = url.protocol === 'mqtts:'
  return {
    secure,
    host: url.hostname.replace(/^\[|\]$/g, ''),
    port: url.port ? Number(url.port) : secure ? 8883 : 1883,
    username: decodeURIComponent(url.username || ''),
    password: decodeURIComponent(url.password || ''),
  }
}

const defaultConnect = ({ secure, host, port }) => secure
  ? tls.connect({ host, port, servername: net.isIP(host) ? undefined : host })
  : net.connect({ host, port })

// publish() never throws and never blocks: messages wait in a bounded queue while disconnected.
export function createMqttClient({ url, username, password, connect = defaultConnect, log = console, keepAlive = KEEP_ALIVE_SECONDS,
  baseDelayMs = 1000, setTimer = setTimeout, clearTimer = clearTimeout } = {}) {
  const broker = typeof url === 'string' ? parseBrokerUrl(url) : url
  if (!broker) throw new TypeError('Adresse MQTT invalide.')
  const user = username || broker.username || ''
  const secret = password || broker.password || ''
  const clientId = `karastudio-${randomBytes(4).toString('hex')}`
  const where = `${broker.host}:${broker.port}`
  let socket = null, ready = false, closed = false, attempts = 0
  let queue = []
  let reconnectTimer = null, pingTimer = null, connackTimer = null
  let wasDown = false

  const send = data => { try { socket.write(data) } catch { /* the close handler reconnects */ } }
  const flush = () => {
    const items = queue
    queue = []
    for (const item of items) send(item)
  }
  const stopTimers = () => {
    clearTimer(pingTimer); clearTimer(connackTimer)
    pingTimer = connackTimer = null
  }
  const schedule = () => {
    if (closed || reconnectTimer) return
    const delay = Math.min(MAX_BACKOFF_MS, baseDelayMs * 2 ** Math.min(attempts, 16))
    attempts++
    reconnectTimer = setTimer(() => { reconnectTimer = null; open() }, delay)
    reconnectTimer.unref?.()
  }

  function open() {
    if (closed) return
    let current
    try { current = connect(broker) } catch (error) { log.warn?.(`MQTT : connexion impossible à ${where} (${error.message})`); schedule(); return }
    socket = current
    ready = false
    let received = Buffer.alloc(0)
    current.on(broker.secure ? 'secureConnect' : 'connect', () => {
      send(connectPacket({ clientId, username: user, password: secret, keepAlive }))
      connackTimer = setTimer(() => current.destroy(), 10000)
      connackTimer.unref?.()
    })
    current.on('data', chunk => {
      let parsed
      try { parsed = readPackets(Buffer.concat([received, chunk])) } catch { current.destroy(); return }
      received = parsed.rest
      for (const { type, body } of parsed.packets) {
        if (type !== 2) continue // only CONNACK matters for a QoS 0 publisher
        clearTimer(connackTimer)
        if (body[1] !== 0) { log.warn?.(`MQTT : connexion refusée par ${where} (code ${body[1]})`); current.destroy(); return }
        ready = true
        attempts = 0
        if (wasDown) log.info?.(`MQTT : reconnecté à ${where}`)
        flush()
        pingTimer = setTimer(function ping() {
          if (ready && socket === current) send(pingPacket())
          pingTimer = setTimer(ping, Math.max(1, Math.floor(keepAlive / 2)) * 1000)
          pingTimer.unref?.()
        }, Math.max(1, Math.floor(keepAlive / 2)) * 1000)
        pingTimer.unref?.()
      }
    })
    current.on('error', error => { if (!closed) log.warn?.(`MQTT : ${where} (${error.code || error.message})`) })
    current.on('close', () => {
      stopTimers()
      if (socket === current) { socket = null; ready = false; wasDown = true }
      schedule()
    })
  }

  open()

  return {
    clientId,
    get connected() { return ready },
    publish(topic, payload, { retain = false } = {}) {
      if (closed) return false
      let data
      try { data = publishPacket(topic, payload, { retain }) } catch (error) { log.warn?.(`MQTT : message ignoré (${error.message})`); return false }
      if (ready && socket) { send(data); return true }
      // A retained message replaces the one still waiting for the same topic: only the latest state matters.
      if (retain) queue = queue.filter(item => item.topic !== topic)
      queue.push(Object.assign(data, { topic }))
      while (queue.length > QUEUE_LIMIT) queue.shift()
      return true
    },
    close() {
      if (closed) return
      closed = true
      clearTimer(reconnectTimer)
      stopTimers()
      queue = []
      if (socket) {
        const current = socket
        try { if (ready) current.write(disconnectPacket()); current.end() } catch { /* already gone */ }
        setTimer(() => current.destroy(), 500).unref?.()
      }
      ready = false
    },
  }
}

// --- Karaoke events --------------------------------------------------------

const noop = () => {}
export const silentEvents = Object.freeze({ emit: noop, close: noop })

const SECRET_KEY = /token|key|secret|password|answer|presenter|auth/i
const STATE_FIELDS = ['playing', 'title', 'guests']

function cleanPrefix(value) {
  const prefix = String(value || '').trim().replace(/^\/+|\/+$/g, '')
  return prefix && !/[+#\u0000]/.test(prefix) ? prefix : DEFAULT_PREFIX
}

// Payload fields are copied one by one: anything that looks like a secret is dropped, never published.
function safePayload(payload) {
  const out = {}
  for (const [key, value] of Object.entries(payload && typeof payload === 'object' ? payload : {})) {
    if (SECRET_KEY.test(key) || !['string', 'number', 'boolean'].includes(typeof value)) continue
    out[key] = typeof value === 'string' ? value.slice(0, 200) : value
  }
  return out
}

export function createKaraokeEvents({ env = process.env, connect, log = console } = {}) {
  const url = String(env.MQTT_URL || '').trim()
  if (!url) return silentEvents
  const broker = parseBrokerUrl(url)
  if (!broker) { log.warn?.('MQTT : MQTT_URL ignorée (attendu mqtt:// ou mqtts://).'); return silentEvents }
  const prefix = cleanPrefix(env.MQTT_TOPIC)
  const client = createMqttClient({ url: broker, username: env.MQTT_USER || '', password: env.MQTT_PASSWORD || '', connect, log })
  const states = new Map() // short room -> last known state, bounded
  return {
    emit(name, payload = {}) {
      try {
        if (typeof name !== 'string' || !/^[a-z][a-z0-9-]{0,40}$/.test(name)) return
        const data = safePayload(payload)
        // The room key is a secret: only a short hash of it reaches the broker.
        const room = data.room ? createHash('sha256').update(String(data.room)).digest('hex').slice(0, 8) : 'salle'
        const at = new Date().toISOString()
        const message = { event: name, ...data, room, at }
        client.publish(`${prefix}/${room}/${name}`, JSON.stringify(message))
        const state = { ...(states.get(room) || {}), room, lastEvent: name, at }
        for (const field of STATE_FIELDS) if (data[field] !== undefined) state[field] = data[field]
        if (name === 'song-ended') delete state.title
        states.delete(room)
        states.set(room, state)
        if (states.size > 100) states.delete(states.keys().next().value)
        client.publish(`${prefix}/${room}/state`, JSON.stringify(state), { retain: true })
        client.publish(`${prefix}/state`, JSON.stringify(state), { retain: true }) // last active room
      } catch (error) { log.warn?.(`MQTT : événement ignoré (${error.message})`) }
    },
    close() { client.close() },
  }
}
