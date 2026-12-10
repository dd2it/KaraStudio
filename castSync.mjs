import express from 'express'
import { randomBytes } from 'node:crypto'
import { validateStage } from './src/stage.mjs'
import { PartyError, addGuest, openQuestion, lyricsFingerprint, addProposal, createParty, decideProposal, findGuest, guestView, publicView,
  recordAnswer, removeGuest, sameSecret, syncRound, updateSettings, withdrawProposal } from './castParty.mjs'

const deviceAlphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
const validCode = value => typeof value === 'string' && /^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{6}$/.test(value)
const HOUR = 3600000

export function createDeviceCode() {
  return [...randomBytes(6)].map(byte => deviceAlphabet[byte % deviceAlphabet.length]).join('')
}

const silent = { emit() {}, close() {} }
const songTitle = value => typeof value === 'string' ? value.replace(/\p{Cc}/gu, ' ').trim().slice(0, 100) : ''

export function registerCastSync(app, { now = Date.now, events = silent } = {}) {
  const rooms = new Map()
  const pairs = new Map()      // code -> { room, writeKey, claimed, createdAt, lastActiveAt }
  const roomToPair = new Map() // room -> code, for rooms created by a TV pairing
  const parties = new Map()    // room -> party (guests, quiz answers, proposals)
  const creations = new Map()  // ip -> recent pairing creations (TV screens)
  const songs = new Map()      // room -> { begun, fingerprint, title, quiz, quizCheckedAt } for transition detection
  // Fire-and-forget: events never slow down or break a request. Payloads carry no token, key or quiz answer.
  const emit = (room, name, payload = {}) => {
    setImmediate(() => { try { events.emit(name, { room, ...payload }) } catch { /* the relay does not depend on MQTT */ } })
  }
  const watchQuiz = (room, force = false) => {
    const song = songs.get(room), current = parties.get(room), live = rooms.get(room)
    if (!song || !current || !live) return
    const time = now()
    if (!force && song.quizCheckedAt && time - song.quizCheckedAt < 1000) return
    song.quizCheckedAt = time
    const open = live.playing ? openQuestion(current, live, time) : null
    const id = open ? `${current.round.id}:${open.question.key}` : null
    if (id && id !== song.quiz) emit(room, 'quiz-open', { round: current.round.id, ...(song.title ? { title: song.title } : {}) })
    if (id || !live.playing) song.quiz = id
  }
  const validKey = value => typeof value === 'string' && /^[a-f0-9]{32}$/.test(value)
  const small = express.json({ limit: '2kb' })

  const clean = () => {
    const time = now()
    for (const [key, room] of rooms) if (time - room.updatedAt > HOUR) { rooms.delete(key); songs.delete(key) }
    for (const [code, pair] of pairs) {
      // An active evening keeps its pairing; it expires one hour after the last activity.
      // A code nobody scanned expires after 10 minutes.
      if (time - pair.lastActiveAt > (pair.claimed ? HOUR : 10 * 60000)) { pairs.delete(code); roomToPair.delete(pair.room); parties.delete(pair.room); rooms.delete(pair.room); songs.delete(pair.room) }
    }
    for (const [ip, times] of creations) if (!times.some(at => time - at < 60000)) creations.delete(ip)
  }
  const pairOfRoom = room => { const code = roomToPair.get(room); return code ? pairs.get(code) : null }
  const isHost = (req, room) => {
    const pair = pairOfRoom(room)
    return Boolean(pair?.claimed && sameSecret(pair.writeKey, req.get('X-Karaoke-Presenter') || ''))
  }
  const fail = (res, error) => {
    if (error instanceof PartyError) return res.status(error.status).json({ error: error.message })
    throw error
  }
  // Resolves the caller of a party route: the host (presenter key) or a guest (guest token).
  const party = (req, res) => {
    clean()
    res.set('Cache-Control', 'no-store')
    const room = req.params.room
    const found = validKey(room) && parties.get(room)
    if (!found) { res.status(404).json({ error: 'Partie introuvable.' }); return null }
    const pair = pairOfRoom(room)
    if (pair) pair.lastActiveAt = now()
    if (isHost(req, room)) return { party: found, room, actor: 'host' }
    const guest = findGuest(found, req.get('X-Karaoke-Guest') || '')
    return { party: found, room, actor: guest ? guest.guestId : null, guest }
  }

  app.post('/api/cast/pair', (req, res) => {
    clean()
    if (pairs.size >= 100) return res.sendStatus(503)
    const ip = req.ip || 'unknown'
    const recent = (creations.get(ip) || []).filter(at => now() - at < 60000)
    if (recent.length >= 20) return res.status(429).json({ error: 'Trop de codes demandés. Réessayez dans une minute.' })
    creations.set(ip, [...recent, now()])
    let code = createDeviceCode()
    while (pairs.has(code)) code = createDeviceCode()
    const room = randomBytes(16).toString('hex')
    const time = now()
    pairs.set(code, { room, writeKey: randomBytes(16).toString('hex'), claimed: false, createdAt: time, lastActiveAt: time })
    roomToPair.set(room, code)
    parties.set(room, createParty(code, time))
    res.status(201).json({ code, room })
  })
  app.get('/api/cast/pair/:code', (req, res) => {
    clean()
    const code = String(req.params.code || '').toUpperCase()
    const pair = validCode(code) && pairs.get(code)
    if (!pair) return res.status(404).json({ error: 'Code inconnu.' })
    pair.lastActiveAt = now()
    const current = parties.get(pair.room)
    res.set('Cache-Control', 'no-store')
    res.json({ code, room: pair.room, claimed: pair.claimed,
      guestCount: current ? current.guests.size : 0,
      joinOpen: current?.settings.joinOpen ?? false })
  })
  app.post('/api/cast/pair/:code/claim', (req, res) => {
    clean()
    const code = String(req.params.code || '').toUpperCase()
    const pair = validCode(code) && pairs.get(code)
    if (!pair) return res.status(404).json({ error: 'Code inconnu.' })
    if (pair.claimed) return res.status(409).json({ error: 'Cette télé est déjà liée.', canJoin: true })
    pair.claimed = true
    pair.lastActiveAt = now()
    emit(pair.room, 'tv-paired')
    res.json({ code, room: pair.room, presenter: pair.writeKey, role: 'host' })
  })
  // Second and later phones join as guests: quiz answers and song proposals only.
  app.post('/api/cast/pair/:code/guests', small, (req, res) => {
    clean()
    const code = String(req.params.code || '').toUpperCase()
    const pair = validCode(code) && pairs.get(code)
    if (!pair) return res.status(404).json({ error: 'Code inconnu.' })
    if (!pair.claimed) return res.status(409).json({ error: 'Scannez d’abord avec le téléphone de l’hôte.' })
    // Limited per TV (not per IP: behind a proxy every phone shares one address).
    pair.joinTimes = (pair.joinTimes || []).filter(at => now() - at < 60000)
    if (pair.joinTimes.length >= 30) return res.status(429).json({ error: 'Trop d’inscriptions d’un coup. Réessayez dans une minute.' })
    pair.joinTimes.push(now())
    try {
      const guest = addGuest(parties.get(pair.room), req.body?.nickname, now())
      pair.lastActiveAt = now()
      emit(pair.room, 'guest-joined', { nickname: guest.nickname, guests: parties.get(pair.room).guests.size })
      res.status(201).json({ room: pair.room, guestId: guest.guestId, guestToken: guest.token, nickname: guest.nickname, role: 'guest' })
    } catch (error) { fail(res, error) }
  })

  app.get('/api/cast/:room', (req, res) => {
    clean()
    res.set('Cache-Control', 'no-store')
    const room = validKey(req.params.room) && rooms.get(req.params.room)
    if (!room) return res.status(404).json({ waiting: true })
    watchQuiz(req.params.room)
    // La mise en scène (photos) est servie à part : le sondage toutes les 150 ms reste léger.
    const { writeKey: _secret, stage: _stage, ...state } = room
    res.json({ ...state, partyRev: parties.get(req.params.room)?.rev || 0, serverTime: now() })
  })
  app.get('/api/cast/:room/stage', (req, res) => {
    clean()
    res.set('Cache-Control', 'no-store')
    const room = validKey(req.params.room) && rooms.get(req.params.room)
    if (!room) return res.status(404).json({ waiting: true })
    res.json({ rev: room.stageRev || 0, stage: room.stage || null })
  })
  app.put('/api/cast/:room/stage', express.json({ limit: '8mb' }), (req, res) => {
    clean()
    const key = req.get('X-Karaoke-Presenter')
    const room = validKey(req.params.room) && validKey(key) && rooms.get(req.params.room)
    if (!room) return res.status(409).json({ needsLyrics: true })
    if (!sameSecret(room.writeKey, key)) return res.sendStatus(403)
    let stage
    try { stage = validateStage(req.body?.stage) } catch { return res.sendStatus(400) }
    const size = value => value ? Object.values(value.images).reduce((sum, image) => sum + image.length, 0) : 0
    let total = 0
    for (const [name, other] of rooms) if (name !== req.params.room) total += size(other.stage)
    if (total + size(stage) > 64 * 1024 * 1024) return res.sendStatus(503)
    room.stage = stage
    room.stageRev = (room.stageRev || 0) + 1
    room.updatedAt = now()
    res.json({ saved: true, rev: room.stageRev })
  })
  // Play / pause / end are detected as transitions between two snapshots, so a retry never repeats an event.
  const trackSong = (room, previous, data, lyrics) => {
    if (data.mode === 'editor') return
    const song = songs.get(room) || { begun: false, fingerprint: '', title: '', quiz: null, quizCheckedAt: 0 }
    songs.set(room, song)
    if (data.lyrics) {
      const fingerprint = lyricsFingerprint(lyrics)
      if (fingerprint !== song.fingerprint) { song.fingerprint = fingerprint; song.begun = false; song.quiz = null }
    }
    const title = songTitle(data.title)
    if (title) song.title = title
    const extra = song.title ? { title: song.title } : {}
    const ended = Boolean(data.ended)
    if (ended) {
      if (!previous?.ended && song.begun) emit(room, 'song-ended', { playing: false, ...extra })
      song.begun = false
    } else if (data.playing && !previous?.playing) {
      emit(room, song.begun ? 'song-resumed' : 'song-started', { playing: true, ...extra })
      song.begun = true
    } else if (!data.playing && previous?.playing) {
      emit(room, 'song-paused', { playing: false, ...extra })
    }
  }
  app.put('/api/cast/:room', express.json({ limit: '2mb' }), (req, res) => {
    clean()
    const key = req.get('X-Karaoke-Presenter')
    if (!validKey(req.params.room) || !validKey(key)) return res.sendStatus(400)
    // A room born from a TV pairing only accepts its host's key, even before it exists:
    // guests know the room id, they must not be able to take the TV.
    const pair = pairOfRoom(req.params.room)
    if (pair && (!pair.claimed || !sameSecret(pair.writeKey, key))) return res.sendStatus(403)
    const previous = rooms.get(req.params.room)
    if (previous && !sameSecret(previous.writeKey, key)) return res.sendStatus(403)
    if (!previous && rooms.size >= 100) return res.sendStatus(503)
    const data = req.body
    if (!data || !Number.isSafeInteger(data.sequence) || !Number.isFinite(data.time) || data.time < 0 ||
        !Number.isFinite(data.rate) || data.rate <= 0 || data.rate > 16 || typeof data.playing !== 'boolean' ||
        (data.source !== undefined && !['audio', 'spotify'].includes(data.source)) ||
        (data.duration !== undefined && (!Number.isFinite(data.duration) || data.duration < 0 || data.duration > 7200)) ||
        (data.follow !== undefined && typeof data.follow !== 'boolean') ||
        !Array.isArray(data.answers) || data.answers.length > 10000 || !data.answers.every(x => typeof x === 'string') ||
        (data.lyrics !== undefined && (!Array.isArray(data.lyrics) || data.lyrics.length > 10000 || !data.lyrics.every(line =>
          line && typeof line.text === 'string' && Number.isFinite(line.start) && Number.isFinite(line.end))))) return res.sendStatus(400)
    if (previous && data.sequence <= previous.sequence) return res.status(409).json({ sequence: previous.sequence })
    if (!previous && !data.lyrics) return res.status(409).json({ needsLyrics: true })
    const lyrics = data.lyrics || previous.lyrics
    rooms.set(req.params.room, { writeKey: key, sequence: data.sequence, time: data.time, rate: data.rate,
      playing: data.playing, ended: Boolean(data.ended), answers: data.answers,
      source: data.source === 'spotify' ? 'spotify' : 'audio', duration: data.duration || 0,
      mode: data.mode === 'editor' ? 'editor' : 'player', lyrics, follow: data.follow === true,
      stage: previous?.stage || null, stageRev: previous?.stageRev || 0, updatedAt: now() })
    if (pair) pair.lastActiveAt = now()
    const current = parties.get(req.params.room)
    if (current) syncRound(current, lyrics)
    trackSong(req.params.room, previous, data, lyrics)
    watchQuiz(req.params.room, true)
    res.json({ saved: true })
  })

  // --- Party: guests, quiz and proposals -------------------------------------
  app.get('/api/cast/:room/party', (req, res) => {
    const context = party(req, res)
    if (context) res.json(publicView(context.party))
  })
  app.patch('/api/cast/:room/party', small, (req, res) => {
    const context = party(req, res)
    if (!context) return
    if (context.actor !== 'host') return res.sendStatus(403)
    try { updateSettings(context.party, req.body); res.json(publicView(context.party)) } catch (error) { fail(res, error) }
  })
  app.get('/api/cast/:room/guest', (req, res) => {
    const context = party(req, res)
    if (!context) return
    if (!context.guest) return res.status(401).json({ error: 'Session invité inconnue ou terminée.' })
    res.json(guestView(context.party, rooms.get(context.room), context.guest, now()))
  })
  app.post('/api/cast/:room/answers', small, (req, res) => {
    const context = party(req, res)
    if (!context) return
    if (!context.actor) return res.sendStatus(401)
    try {
      res.json(recordAnswer(context.party, rooms.get(context.room), context.actor, req.body?.key, req.body?.choice, now()))
    } catch (error) { fail(res, error) }
  })
  app.post('/api/cast/:room/proposals', small, (req, res) => {
    const context = party(req, res)
    if (!context) return
    if (!context.actor) return res.sendStatus(401)
    try {
      const proposal = addProposal(context.party, context.actor, req.body, now())
      emit(context.room, 'proposal-added', { title: proposal.song.title, nickname: proposal.nickname })
      res.status(201).json(publicView(context.party))
    } catch (error) { fail(res, error) }
  })
  app.delete('/api/cast/:room/proposals/:id', (req, res) => {
    const context = party(req, res)
    if (!context) return
    if (!context.actor) return res.sendStatus(401)
    try { withdrawProposal(context.party, context.actor, req.params.id); res.json(publicView(context.party)) } catch (error) { fail(res, error) }
  })
  app.patch('/api/cast/:room/proposals/:id', small, (req, res) => {
    const context = party(req, res)
    if (!context) return
    if (context.actor !== 'host') return res.sendStatus(403)
    try {
      const proposal = decideProposal(context.party, req.params.id, req.body?.status, now())
      if (proposal.status === 'accepted') emit(context.room, 'proposal-accepted', { title: proposal.song.title })
      res.json(publicView(context.party))
    } catch (error) { fail(res, error) }
  })
  app.delete('/api/cast/:room/guests/:guestId', (req, res) => {
    const context = party(req, res)
    if (!context) return
    if (context.actor !== 'host' && context.actor !== req.params.guestId) return res.sendStatus(403)
    try { removeGuest(context.party, req.params.guestId); res.json({ removed: true }) } catch (error) { fail(res, error) }
  })
}
