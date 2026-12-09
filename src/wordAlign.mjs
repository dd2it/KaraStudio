import { plainLyrics } from './lyricMarkup.mjs'
import { normalizeWord, wordCandidates } from './aiSuggestions.mjs'

// Rapproche les mots reconnus (Whisper) des paroles exactes d'une phrase pour produire `line.words`,
// au format attendu par targetTiming (aiSuggestions.mjs) : un mot par mot des paroles, ordonnés, sans chevauchement.

const MIN_WORD = 0.04
// Arrondi au 1/1000 vers l'intérieur de la phrase : un début arrondi en dessous de line.start serait rejeté.
const ceil3 = value => Math.ceil(value * 1000 - 1e-9) / 1000
const floor3 = value => Math.floor(value * 1000 + 1e-9) / 1000
const fold = text => normalizeWord(text).normalize('NFD').replace(/\p{M}/gu, '').replace(/['’\-]/g, '')

function similarity(a, b) {
  if (a === b) return 1
  if (!a || !b) return 0
  const row = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    let previous = row[0]
    row[0] = i
    for (let j = 1; j <= b.length; j++) {
      const temp = row[j]
      row[j] = Math.min(row[j] + 1, row[j - 1] + 1, previous + (a[i - 1] === b[j - 1] ? 0 : 1))
      previous = temp
    }
  }
  return 1 - row[b.length] / Math.max(a.length, b.length)
}

/** Les mots d'une phrase respectent-ils le contrat de targetTiming ? */
export function wordsAreAligned(line, words) {
  const candidates = wordCandidates(plainLyrics(line.text))
  return words.length === candidates.length && words.every((word, i) =>
    normalizeWord(word.word) === normalizeWord(candidates[i].text) &&
    Number.isFinite(word.start) && Number.isFinite(word.end) && word.start >= line.start && word.end > word.start && word.end <= line.end &&
    (!i || word.start >= words[i - 1].end))
}

/** Répartit `labels` sur [from, to] proportionnellement à leur longueur. */
function spread(labels, from, to) {
  const weights = labels.map(label => Math.max(1, label.length))
  const total = weights.reduce((sum, w) => sum + w, 0)
  let cursor = from
  return weights.map(weight => {
    const start = cursor
    cursor += (to - from) * weight / total
    return { start, end: cursor }
  })
}

/**
 * line : { text, start, end }. recognized : [{ word, start, end }] (temps absolus).
 * Retourne { words, matched, total, confidence } ou null si la phrase n'a aucun mot.
 * `matched` = mots retrouvés dans la reconnaissance ; les autres sont répartis entre leurs voisins.
 */
export function alignLineWords(line, recognized = []) {
  const targets = wordCandidates(plainLyrics(line.text)).map(candidate => candidate.text)
  if (!targets.length) return null
  const valid = recognized.filter(word => word && typeof word.word === 'string' && Number.isFinite(word.start) && Number.isFinite(word.end) && word.end > word.start)
  // Whisper coupe parfois « fais-en » en « fais » + « -en » : on recolle les morceaux qui commencent par un trait d'union ou une apostrophe.
  const heard = []
  for (const word of valid) {
    const previous = heard[heard.length - 1]
    if (previous && /^['’\-]/.test(word.word)) heard[heard.length - 1] = { ...previous, word: previous.word + word.word, end: word.end }
    else heard.push(word)
  }
  const a = targets.map(fold)
  const b = heard.map(word => fold(word.word))

  // Plus longue sous-suite commune, avec tolérance aux fautes d'orthographe de la reconnaissance.
  const score = Array.from({ length: a.length + 1 }, () => new Float64Array(b.length + 1))
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) {
    const s = similarity(a[i], b[j])
    score[i][j] = Math.max(score[i + 1][j], score[i][j + 1], s >= 0.7 ? score[i + 1][j + 1] + s : 0)
  }
  const anchors = new Map()
  for (let i = 0, j = 0; i < a.length && j < b.length;) {
    const s = similarity(a[i], b[j])
    if (s >= 0.7 && score[i][j] === score[i + 1][j + 1] + s) { anchors.set(i, heard[j]); i++; j++ }
    else if (score[i + 1][j] >= score[i][j + 1]) i++
    else j++
  }

  const slots = new Array(targets.length)
  anchors.forEach((word, i) => { slots[i] = { start: Math.max(line.start, word.start), end: Math.min(line.end, word.end) } })
  for (let i = 0; i < targets.length;) {
    if (slots[i]) { i++; continue }
    let j = i
    while (j < targets.length && !slots[j]) j++
    const from = i > 0 ? slots[i - 1].end : line.start
    const to = j < targets.length ? slots[j].start : line.end
    spread(targets.slice(i, j), from, Math.max(from, to)).forEach((slot, k) => { slots[i + k] = slot })
    i = j
  }

  // Ordre strict, sans chevauchement, durée minimale, dans la phrase.
  let cursor = line.start
  const words = slots.map((slot, i) => {
    const start = Math.min(Math.max(slot.start, cursor), line.end - MIN_WORD * (targets.length - i))
    const end = Math.min(line.end - MIN_WORD * (targets.length - i - 1), Math.max(slot.end, start + MIN_WORD))
    cursor = end
    return { word: targets[i], start: ceil3(start), end: floor3(end), source: anchors.has(i) ? 'heard' : 'estimated' }
  })
  if (!wordsAreAligned(line, words)) {
    // Phrase trop courte ou données incohérentes : estimation proportionnelle, jamais de mots invalides.
    const slotsFallback = spread(targets, line.start, line.end)
    const fallback = slotsFallback.map((slot, i) => ({ word: targets[i], start: ceil3(slot.start), end: floor3(Math.min(line.end, slot.end)), source: 'estimated' }))
    return wordsAreAligned(line, fallback) ? { words: fallback, matched: 0, total: targets.length, confidence: 0 } : null
  }
  return { words, matched: anchors.size, total: targets.length, confidence: anchors.size / targets.length }
}
