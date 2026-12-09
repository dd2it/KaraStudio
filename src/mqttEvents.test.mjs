import { createHash } from 'node:crypto'
import test from 'node:test'
import assert from 'node:assert/strict'
import net from 'node:net'
import express from 'express'
import { once } from 'node:events'
import { setTimeout as sleep } from 'node:timers/promises'
import { QUEUE_LIMIT, connectPacket, createKaraokeEvents, createMqttClient, encodeLength, encodeString, parseBrokerUrl,
  publishPacket, readPackets } from '../mqttEvents.mjs'
import { registerCastSync } from '../castSync.mjs'

const quiet = { warn() {}, info() {} }

test('remaining length uses the MQTT variable encoding', () => {
  assert.deepEqual([...encodeLength(0)], [0])
  assert.deepEqual([...encodeLength(127)], [127])
  assert.deepEqual([...encodeLength(128)], [0x80, 0x01])
  assert.deepEqual([...encodeLength(16383)], [0xff, 0x7f])
  assert.deepEqual([...encodeLength(16384)], [0x80, 0x80, 0x01])
  assert.deepEqual([...encodeLength(268435455)], [0xff, 0xff, 0xff, 0x7f])
  assert.throws(() => encodeLength(268435456))
})

test('strings are length-prefixed UTF-8', () => {
  assert.deepEqual([...encodeString('é')], [0, 2, 0xc3, 0xa9])
  assert.deepEqual([...encodeString('')], [0, 0])
})

test('CONNECT and PUBLISH packets are well formed', () => {
  const connect = connectPacket({ clientId: 'karastudio-ab', username: 'u', password: 'p', keepAlive: 60 })
  assert.equal(connect[0], 0x10)
  const [parsed] = readPackets(connect).packets
  assert.equal(parsed.body.subarray(0, 6).toString('latin1'), '\u0000\u0004MQTT')
  assert.equal(parsed.body[6], 4)
  assert.equal(parsed.body[7], 0xc2)
  assert.equal(parsed.body.readUInt16BE(8), 60)
  const anonymous = readPackets(connectPacket({ clientId: 'x' })).packets[0].body
  assert.equal(anonymous[7], 0x02)

  const long = 'é'.repeat(100)
  const publish = publishPacket('karastudio/état', long, { retain: true })
  assert.equal(publish[0], 0x31)
  const body = readPackets(publish).packets[0].body
  const topicLength = body.readUInt16BE(0)
  assert.equal(body.subarray(2, 2 + topicLength).toString('utf8'), 'karastudio/état')
  assert.equal(body.subarray(2 + topicLength).toString('utf8'), long)
  assert.equal(publishPacket('a/b', 'x')[0], 0x30)
  assert.throws(() => publishPacket('a/#', 'x'))
})

test('broker addresses are validated', () => {
  assert.deepEqual(parseBrokerUrl('mqtt://192.168.1.10'), { secure: false, host: '192.168.1.10', port: 1883, username: '', password: '' })
  assert.equal(parseBrokerUrl('mqtts://broker.local').port, 8883)
  assert.equal(parseBrokerUrl('http://x'), null)
  assert.equal(parseBrokerUrl('nope'), null)
})

// A fake broker that decodes what the client sends.
async function fakeBroker({ connack = 0 } = {}) {
  const seen = { connects: [], publishes: [], pings: 0, disconnects: 0 }
  const sockets = new Set()
  const server = net.createServer(socket => {
    sockets.add(socket)
    let buffer = Buffer.alloc(0)
    socket.on('error', () => {})
    socket.on('data', chunk => {
      const parsed = readPackets(Buffer.concat([buffer, chunk]))
      buffer = parsed.rest
      for (const { type, flags, body } of parsed.packets) {
        if (type === 1) {
          const nameLength = body.readUInt16BE(0)
          let offset = 2 + nameLength + 4
          const read = () => { const n = body.readUInt16BE(offset); const text = body.subarray(offset + 2, offset + 2 + n).toString('utf8'); offset += 2 + n; return text }
          const connectFlags = body[2 + nameLength + 1]
          const clientId = read()
          const username = connectFlags & 0x80 ? read() : null
          const password = connectFlags & 0x40 ? read() : null
          seen.connects.push({ clientId, username, password })
          socket.write(Buffer.from([0x20, 2, 0, connack]))
        } else if (type === 3) {
          const n = body.readUInt16BE(0)
          seen.publishes.push({ topic: body.subarray(2, 2 + n).toString('utf8'), payload: body.subarray(2 + n).toString('utf8'), retain: Boolean(flags & 1) })
        } else if (type === 12) seen.pings++
        else if (type === 14) seen.disconnects++
      }
    })
    socket.on('close', () => sockets.delete(socket))
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  return { seen, url: `mqtt://127.0.0.1:${server.address().port}`,
    drop: () => { for (const socket of sockets) socket.destroy() },
    stop: () => { for (const socket of sockets) socket.destroy(); server.close() } }
}

const until = async (check, ms = 3000) => {
  const end = Date.now() + ms
  while (Date.now() < end) { if (check()) return; await sleep(10) }
  assert.ok(check(), 'condition not reached in time')
}

test('client connects with credentials, flushes the queue and says goodbye', async t => {
  const broker = await fakeBroker()
  t.after(broker.stop)
  const client = createMqttClient({ url: broker.url, username: 'gladys', password: 'secret-pw', log: quiet })
  client.publish('karastudio/a/one', '{"n":1}') // queued before the CONNACK
  await until(() => broker.seen.publishes.length === 1)
  client.publish('karastudio/state', '{"playing":true}', { retain: true })
  await until(() => broker.seen.publishes.length === 2)
  assert.match(broker.seen.connects[0].clientId, /^karastudio-[a-f0-9]{8}$/)
  assert.equal(broker.seen.connects[0].username, 'gladys')
  assert.equal(broker.seen.connects[0].password, 'secret-pw')
  assert.deepEqual(broker.seen.publishes[1], { topic: 'karastudio/state', payload: '{"playing":true}', retain: true })
  client.close()
  await until(() => broker.seen.disconnects === 1)
})

test('queue is bounded while the broker is unreachable and the password is never logged', async () => {
  const logs = []
  const log = { warn: message => logs.push(message), info: message => logs.push(message) }
  const refused = () => { const socket = new net.Socket(); setImmediate(() => socket.destroy(new Error('refused'))); return socket }
  const client = createMqttClient({ url: 'mqtt://127.0.0.1:1', username: 'u', password: 'top-secret', connect: refused, log, baseDelayMs: 5 })
  for (let i = 0; i < QUEUE_LIMIT + 20; i++) client.publish(`t/${i}`, 'x')
  await sleep(50)
  client.close()
  assert.equal(client.publish('t/late', 'x'), false)
  assert.ok(logs.length > 0)
  assert.equal(logs.some(line => line.includes('top-secret')), false)
})

test('client reconnects after the broker drops and delivers the queued messages', async t => {
  const broker = await fakeBroker()
  t.after(broker.stop)
  const client = createMqttClient({ url: broker.url, log: quiet, baseDelayMs: 20 })
  t.after(() => client.close())
  await until(() => client.connected)
  broker.drop()
  await until(() => !client.connected)
  client.publish('t/offline', 'x')
  await until(() => broker.seen.publishes.some(item => item.topic === 't/offline'))
  assert.equal(broker.seen.connects.length, 2)
})

test('events are disabled without MQTT_URL and ignore an invalid one', () => {
  const connect = () => assert.fail('must not connect')
  for (const env of [{}, { MQTT_URL: '' }, { MQTT_URL: 'http://x' }]) {
    const events = createKaraokeEvents({ env, connect, log: quiet })
    events.emit('song-started', { room: 'a'.repeat(32) })
    events.close()
  }
})

test('emit publishes JSON on <prefix>/<room>/<name> and the retained state, without secrets', async t => {
  const broker = await fakeBroker()
  t.after(broker.stop)
  const events = createKaraokeEvents({ env: { MQTT_URL: broker.url, MQTT_TOPIC: '/maison/', MQTT_USER: 'u', MQTT_PASSWORD: 'p' }, log: quiet })
  t.after(() => events.close())
  const room = '0123456789abcdef'.repeat(2)
  events.emit('song-started', { room, playing: true, title: 'Café', presenter: 'f'.repeat(32), guestToken: 'g'.repeat(32), answer: 'nuit', nested: { a: 1 } })
  await until(() => broker.seen.publishes.length === 3)
  const [event, roomState, state] = broker.seen.publishes
  const short = createHash('sha256').update(room).digest('hex').slice(0, 8)
  assert.equal(event.topic, `maison/${short}/song-started`)
  assert.equal(roomState.topic, `maison/${short}/state`)
  assert.equal(roomState.retain, true)
  assert.equal(event.retain, false)
  const message = JSON.parse(event.payload)
  assert.equal(message.event, 'song-started')
  assert.equal(message.room, short)
  assert.equal(event.payload.includes(room.slice(0, 8)), false)
  assert.equal(message.title, 'Café')
  assert.deepEqual(Object.keys(message).sort(), ['at', 'event', 'playing', 'room', 'title'])
  assert.equal(state.topic, 'maison/state')
  assert.equal(state.retain, true)
  assert.equal(JSON.parse(state.payload).playing, true)
  assert.equal(JSON.parse(state.payload).lastEvent, 'song-started')
  assert.equal(JSON.stringify(broker.seen.publishes).includes('f'.repeat(32)), false)
})

test('castSync emits one event per transition and no secrets', async t => {
  const received = []
  const app = express()
  registerCastSync(app, { events: { emit: (name, payload) => received.push({ name, ...payload }), close() {} } })
  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => { server.closeAllConnections(); server.close() })
  const base = `http://127.0.0.1:${server.address().port}/api/cast`
  const json = { 'Content-Type': 'application/json' }
  const created = await (await fetch(`${base}/pair`, { method: 'POST' })).json()
  const claim = await (await fetch(`${base}/pair/${created.code}/claim`, { method: 'POST' })).json()
  const host = { ...json, 'X-Karaoke-Presenter': claim.presenter }
  const lyrics = [
    { start: 0, end: 4, text: 'Dans la *cache:nuit*', gameModes: { isMissingWord: true, muteDuration: 2, multipleChoices: ['lune', 'mer'] } },
    { start: 4, end: 20, text: 'Fin' },
  ]
  let sequence = 0
  const put = body => fetch(`${base}/${claim.room}`, { method: 'PUT', headers: host, body: JSON.stringify({ sequence: ++sequence, time: 0, rate: 1, playing: false, answers: [], ...body }) })
  const names = async () => { await sleep(30); return received.map(item => item.name) }

  assert.equal((await put({ lyrics, title: 'Ma chanson' })).status, 200)
  assert.deepEqual(await names(), ['tv-paired'])
  await put({ playing: true, title: 'Ma chanson' })
  await put({ playing: true, time: 1 })
  await put({ playing: false, time: 1 })
  await put({ playing: true, time: 1 })
  await put({ playing: false, ended: true, time: 20 })
  await put({ playing: false, ended: true, time: 20 })
  assert.deepEqual(await names(), ['tv-paired', 'song-started', 'song-paused', 'song-resumed', 'song-ended'])
  assert.equal(received.find(item => item.name === 'song-started').title, 'Ma chanson')
  assert.equal(received.find(item => item.name === 'song-started').room, claim.room)

  // Quiz: opens once while the question is displayed (between 2 s and 4 s).
  received.length = 0
  await put({ playing: true, time: 2.5, ended: false, lyrics: [...lyrics, { start: 30, end: 31, text: 'Autre' }] })
  await put({ playing: true, time: 3 })
  assert.deepEqual(await names(), ['song-started', 'quiz-open'])

  const guest = await (await fetch(`${base}/pair/${created.code}/guests`, { method: 'POST', headers: json, body: JSON.stringify({ nickname: 'Léa' }) })).json()
  const proposal = await fetch(`${base}/${claim.room}/proposals`, { method: 'POST', headers: { ...json, 'X-Karaoke-Guest': guest.guestToken }, body: JSON.stringify({ title: 'Voyage' }) })
  assert.equal(proposal.status, 201)
  const [added] = (await proposal.json()).proposals
  const accepted = await fetch(`${base}/${claim.room}/proposals/${added.id}`, { method: 'PATCH', headers: host, body: JSON.stringify({ status: 'accepted' }) })
  assert.equal(accepted.status, 200)
  const all = await names()
  assert.deepEqual(all.slice(-3), ['guest-joined', 'proposal-added', 'proposal-accepted'])
  assert.equal(received.find(item => item.name === 'guest-joined').nickname, 'Léa')
  assert.equal(received.find(item => item.name === 'proposal-accepted').title, 'Voyage')

  const text = JSON.stringify(received)
  for (const secret of [claim.presenter, guest.guestToken, 'nuit', 'lune']) assert.equal(text.includes(secret), false)
})
