// Party state for one TV room: guests, their quiz answers and song proposals.
// Pure logic (no Express) so every rule can be unit tested. Data lives in memory.
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { lineQuestions, shuffledChoices } from './src/quizState.mjs'

export const LIMITS = Object.freeze({
  maxGuests: 20,
  maxPendingPerGuest: 3,
  proposalCooldownMs: 20000,
  maxPendingPerRoom: 50,
  nickname: 20,
  title: 100,
  answerGraceSeconds: 1,
  staleSeconds: 3,
  quizLeadSeconds: 3,
  history: 50,
})

export class PartyError extends Error {
  constructor(status, message) { super(message); this.status = status }
}

const hash = value => createHash('sha256').update(value).digest()
const control = /[\u0000-\u001f\u007f-\u009f]/g

export function sameSecret(expected, given) {
  if (typeof expected !== 'string' || typeof given !== 'string') return false
  const a = Buffer.from(expected), b = Buffer.from(given)
  return a.length === b.length && timingSafeEqual(a, b)
}

export function cleanText(value, max) {
  if (typeof value !== 'string') return ''
  return value.replace(control, '').replace(/\s+/g, ' ').trim().slice(0, max)
}

export function createParty(code, now = Date.now()) {
  return {
    code, rev: 1, createdAt: now,
    settings: { joinOpen: true, proposalsOpen: true, queueMode: 'host' }, // later: 'votes' | 'guest-mix' | 'follow-playlist'
    guests: new Map(),
    round: { id: 0, fingerprint: null },
    answers: new Map(), // quizKey -> Map(answerer -> { choice, correct, at })
    hostScore: 0,
    proposals: new Map(),
    history: [],
  }
}

const touch = party => { party.rev += 1 }

export function addGuest(party, nickname, now = Date.now()) {
  if (!party.settings.joinOpen) throw new PartyError(403, 'L’hôte a fermé les inscriptions.')
  const active = [...party.guests.values()]
  if (active.length >= LIMITS.maxGuests) throw new PartyError(409, 'La partie est complète.')
  let name = cleanText(nickname, LIMITS.nickname)
  if (!name) throw new PartyError(400, 'Choisissez un pseudo (1 à 20 caractères).')
  const taken = new Set(active.map(guest => guest.nickname.toLowerCase()))
  if (taken.has(name.toLowerCase())) {
    let n = 2
    const stem = name.slice(0, LIMITS.nickname - 3)
    while (taken.has(`${stem} ${n}`.toLowerCase())) n += 1
    name = `${stem} ${n}`
  }
  let guestId = randomBytes(4).toString('hex')
  while (party.guests.has(guestId)) guestId = randomBytes(4).toString('hex')
  const token = randomBytes(16).toString('hex')
  party.guests.set(guestId, { guestId, tokenHash: hash(token), nickname: name, joinedAt: now, lastSeenAt: now,
    score: 0, lastProposalAt: null })
  touch(party)
  return { guestId, token, nickname: name }
}

export function findGuest(party, token) {
  if (typeof token !== 'string' || !/^[a-f0-9]{32}$/.test(token)) return null
  const digest = hash(token)
  for (const guest of party.guests.values()) {
    if (guest.tokenHash.length === digest.length && timingSafeEqual(guest.tokenHash, digest)) return guest
  }
  return null
}

export function removeGuest(party, guestId) {
  const guest = party.guests.get(guestId)
  if (!guest) throw new PartyError(404, 'Invité introuvable.')
  // Forget the guest entirely (token included) so memory stays bounded.
  party.guests.delete(guestId)
  for (const proposal of party.proposals.values()) {
    if (proposal.authorId === guestId && proposal.status === 'pending') proposal.status = 'withdrawn'
  }
  purgeDone(party)
  touch(party)
}

// --- Quiz -----------------------------------------------------------------

// Song time as the server sees it now (same clock model as the TV receiver).
// Spotify keeps playing while the host's phone is in the background: trust it until the track ends.
const spotifyRunning = (room, elapsed) =>
  room.source === 'spotify' && room.duration > 0 && room.time + elapsed * room.rate < room.duration

export function roomTime(room, now = Date.now()) {
  if (!room) return 0
  // No news from the host for a few seconds (phone asleep, tab closed): the clock freezes, like the TV.
  const elapsed = Math.max(0, now - room.updatedAt) / 1000
  if (room.playing && elapsed > LIMITS.staleSeconds && !spotifyRunning(room, elapsed)) return room.time + LIMITS.staleSeconds * room.rate
  return room.time + (room.playing ? elapsed * room.rate : 0)
}

// New lyrics on the TV start a new round: answers reset, scores are kept for the evening.
export function lyricsFingerprint(lyrics) {
  return createHash('sha256').update(JSON.stringify(lyrics)).digest('hex')
}

// The same lyrics sent again (reconnection, retry) keep the round: answers can't be replayed.
export function syncRound(party, lyrics) {
  if (!lyrics) return
  const fingerprint = lyricsFingerprint(lyrics)
  if (fingerprint === party.round.fingerprint) return
  party.round = { id: party.round.id + 1, fingerprint }
  party.answers = new Map()
  touch(party)
}

function seeded(text) {
  let h = 2166136261
  for (const char of text) h = Math.imul(h ^ char.codePointAt(0), 16777619)
  return () => {
    h = Math.imul(h ^ (h >>> 15), 2246822507) ^ Math.imul(h ^ (h >>> 13), 3266489909)
    return ((h ^= h >>> 16) >>> 0) / 4294967296
  }
}

export function roomQuestions(lyrics) {
  if (!Array.isArray(lyrics)) return []
  return lyrics.flatMap((line, index) => lineQuestions(line, index).map(question => ({ ...question, line })))
}

// A question accepts guest answers from its start until a short grace period
// after its end, but never past the start of the next question.
function window(questions, i) {
  const question = questions[i]
  const next = questions[i + 1]
  const closes = Math.min(question.end + LIMITS.answerGraceSeconds, next ? Math.max(question.end, next.start) : Infinity)
  return { opens: question.start, closes }
}

export const isStale = (room, now = Date.now()) => Boolean(room?.playing) && now - room.updatedAt > LIMITS.staleSeconds * 1000 &&
  !spotifyRunning(room, (now - room.updatedAt) / 1000)

export function openQuestion(party, room, now = Date.now()) {
  if (!room || isStale(room, now)) return null
  const questions = roomQuestions(room?.lyrics)
  const time = roomTime(room, now)
  for (let i = 0; i < questions.length; i++) {
    const { opens, closes } = window(questions, i)
    if (time >= opens && time < closes) {
      const question = questions[i]
      return { question, opens, closes, time,
        choices: shuffledChoices(question.line, seeded(`${party.round.id}:${question.key}`), question) }
    }
  }
  return null
}

export function nextQuestionIn(room, now = Date.now()) {
  const time = roomTime(room, now)
  const upcoming = roomQuestions(room?.lyrics).find(question => question.start > time)
  return upcoming ? upcoming.start - time : null
}

export function recordAnswer(party, room, answerer, key, choice, now = Date.now()) {
  const open = openQuestion(party, room, now)
  if (!open || open.question.key !== key) throw new PartyError(409, 'Cette question est fermée.')
  if (typeof choice !== 'string' || !open.choices.includes(choice)) throw new PartyError(400, 'Choix inconnu.')
  const byKey = party.answers.get(key) || new Map()
  if (byKey.has(answerer)) throw new PartyError(409, 'Vous avez déjà répondu.')
  const correct = choice === open.question.answer
  byKey.set(answerer, { choice, correct, at: now })
  party.answers.set(key, byKey)
  if (correct) {
    if (answerer === 'host') party.hostScore += 1
    else party.guests.get(answerer).score += 1
  }
  touch(party)
  return { correct }
}

// --- Proposals --------------------------------------------------------------

export function parseSong(body) {
  if (typeof body?.projectId === 'string') {
    const projectId = body.projectId.trim()
    if (!/^[a-f0-9]{32}$/.test(projectId)) throw new PartyError(400, 'Morceau inconnu.')
    const title = cleanText(body.title, LIMITS.title) || 'Morceau de la bibliothèque'
    const provider = body.provider === 'nextcloud' ? 'nextcloud' : 'home-assistant'
    return { kind: 'library', projectId, provider, title }
  }
  const title = cleanText(body?.title, LIMITS.title)
  const artist = cleanText(body?.artist, LIMITS.title)
  if (!title) throw new PartyError(400, 'Indiquez au moins le titre.')
  return { kind: 'text', title, artist }
}

const songKey = song => song.kind === 'library' ? `p:${song.provider}:${song.projectId}` : `t:${song.title.toLowerCase()}|${song.artist.toLowerCase()}`

export function addProposal(party, author, body, now = Date.now()) {
  if (!party.settings.proposalsOpen) throw new PartyError(403, 'Les propositions sont fermées pour le moment.')
  const song = parseSong(body)
  const pending = [...party.proposals.values()].filter(proposal => proposal.status === 'pending')
  if (pending.length >= LIMITS.maxPendingPerRoom) throw new PartyError(503, 'La file d’attente est pleine.')
  if (pending.some(proposal => songKey(proposal.song) === songKey(song))) throw new PartyError(409, 'Ce morceau est déjà proposé.')
  if (author !== 'host') {
    const guest = party.guests.get(author)
    if (pending.filter(proposal => proposal.authorId === author).length >= LIMITS.maxPendingPerGuest) {
      throw new PartyError(429, `Vous avez déjà ${LIMITS.maxPendingPerGuest} propositions en attente.`)
    }
    const wait = guest.lastProposalAt === null ? 0 : guest.lastProposalAt + LIMITS.proposalCooldownMs - now
    if (wait > 0) throw new PartyError(429, `Patientez encore ${Math.ceil(wait / 1000)} s avant de proposer.`)
    guest.lastProposalAt = now
  }
  const id = randomBytes(4).toString('hex')
  const nickname = author === 'host' ? 'Hôte' : party.guests.get(author).nickname
  party.proposals.set(id, { id, authorId: author, nickname, song, status: 'pending', createdAt: now, decidedAt: null,
    votes: new Set(), pickedBy: null })
  touch(party)
  return party.proposals.get(id)
}

export function withdrawProposal(party, author, id) {
  const proposal = party.proposals.get(id)
  if (!proposal) throw new PartyError(404, 'Proposition introuvable.')
  if (author !== 'host' && proposal.authorId !== author) throw new PartyError(403, 'Ce n’est pas votre proposition.')
  if (proposal.status !== 'pending') throw new PartyError(409, 'Cette proposition a déjà été traitée.')
  proposal.status = 'withdrawn'
  purgeDone(party)
  touch(party)
}

// Keep memory bounded: forget old finished proposals.
function purgeDone(party) {
  const done = [...party.proposals.values()].filter(item => ['rejected', 'withdrawn', 'played'].includes(item.status))
  for (const old of done.slice(0, Math.max(0, done.length - 100))) party.proposals.delete(old.id)
}

const transitions = { pending: ['accepted', 'rejected'], accepted: ['played', 'rejected'] }

export function decideProposal(party, id, status, now = Date.now()) {
  const proposal = party.proposals.get(id)
  if (!proposal) throw new PartyError(404, 'Proposition introuvable.')
  if (!transitions[proposal.status]?.includes(status)) throw new PartyError(409, 'Changement de statut impossible.')
  proposal.status = status
  proposal.decidedAt = now
  if (status === 'accepted') proposal.pickedBy = 'host'
  if (status === 'played') {
    party.history.push(id)
    if (party.history.length > LIMITS.history) party.history.shift()
  }
  purgeDone(party)
  touch(party)
  return proposal
}

// Queue order. 'host' = order of arrival; other modes come later (votes, mix, playlist).
export function orderQueue(proposals, mode = 'host') {
  const list = [...proposals]
  if (mode === 'votes') return list.sort((a, b) => b.votes.size - a.votes.size || a.createdAt - b.createdAt)
  return list.sort((a, b) => a.createdAt - b.createdAt)
}

export function updateSettings(party, body) {
  for (const name of ['joinOpen', 'proposalsOpen']) {
    if (body?.[name] !== undefined) {
      if (typeof body[name] !== 'boolean') throw new PartyError(400, 'Réglage invalide.')
      party.settings[name] = body[name]
    }
  }
  touch(party)
}

// --- Views (never contain tokens, hashes or quiz answers) -------------------

const proposalView = proposal => ({ id: proposal.id, nickname: proposal.nickname, title: proposal.song.title,
  artist: proposal.song.artist || '', kind: proposal.song.kind, projectId: proposal.song.projectId || null, provider: proposal.song.provider || null,
  status: proposal.status, voteCount: proposal.votes.size, createdAt: proposal.createdAt })

export function publicView(party) {
  const guests = [...party.guests.values()]
  const live = [...party.proposals.values()].filter(proposal => ['pending', 'accepted'].includes(proposal.status))
  return {
    rev: party.rev,
    settings: { ...party.settings },
    hostScore: party.hostScore,
    guests: guests.map(guest => ({ guestId: guest.guestId, nickname: guest.nickname, score: guest.score })),
    proposals: orderQueue(live, party.settings.queueMode).map(proposalView),
  }
}

export function guestView(party, room, guest, now = Date.now()) {
  guest.lastSeenAt = now
  const open = room ? openQuestion(party, room, now) : null
  const mine = open && party.answers.get(open.question.key)?.get(guest.guestId)
  const soon = room ? nextQuestionIn(room, now) : null
  return {
    me: { guestId: guest.guestId, nickname: guest.nickname, score: guest.score },
    round: party.round.id,
    playing: Boolean(room?.playing),
    quiz: open ? { key: open.question.key, choices: open.choices, closesIn: Math.max(0, (open.closes - open.time) / (room.rate || 1)),
      ...(mine ? { myAnswer: mine.choice, correct: mine.correct } : {}) } : null,
    nextQuizIn: soon,
    proposalsOpen: party.settings.proposalsOpen,
    myProposals: [...party.proposals.values()].filter(proposal => proposal.authorId === guest.guestId
      && proposal.status !== 'withdrawn').slice(-10).map(proposalView),
    pollMs: open || (soon !== null && soon < LIMITS.quizLeadSeconds) ? 300 : 1000,
    serverTime: now,
  }
}
