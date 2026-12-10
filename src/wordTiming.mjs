import { plainLyrics, parseLyricMarkup } from './lyricMarkup.mjs'
import { wordCandidates, normalizeWord } from './aiSuggestions.mjs'
import { animationPresets, effectDuration } from './animationPresets.mjs'
import { markLyrics } from './visualLyrics.mjs'

/**
 * Words of a line with their aligned times, or null when the line is not (or no longer) aligned:
 * [{ text, start, end, time: { start, end }, effect }] — start/end are character offsets in the plain text,
 * time is absolute (seconds in the song). A text edit that changes the words invalidates the alignment.
 */
export function alignedWords(line) {
  const text = plainLyrics(line?.text || '')
  const candidates = wordCandidates(text)
  const words = Array.isArray(line?.words) ? line.words : []
  if (!candidates.length || words.length !== candidates.length) return null
  const valid = words.every((word, i) => word &&
    normalizeWord(word.word ?? word.text ?? '') === normalizeWord(candidates[i].text) &&
    Number.isFinite(word.start) && Number.isFinite(word.end) && word.start >= line.start && word.end > word.start && word.end <= line.end &&
    (!i || word.start >= words[i - 1].end))
  if (!valid) return null
  const effects = []
  let offset = 0
  for (const token of parseLyricMarkup(line.text)) {
    if (token.effect) effects.push({ start: offset, end: offset + token.text.length, effect: token.effect, cue: token.cue })
    offset += token.text.length
  }
  return candidates.map((candidate, i) => ({
    text: candidate.text, start: candidate.start, end: candidate.end,
    time: { start: words[i].start, end: words[i].end },
    effect: effects.find(mark => mark.start < candidate.end && mark.end > candidate.start)?.effect || null,
  }))
}

/** Alignment state of a line, for a badge: 'aligned', 'stale' (words saved but text changed) or 'none'. */
export function alignmentState(line) {
  if (alignedWords(line)) return 'aligned'
  return Array.isArray(line?.words) && line.words.length ? 'stale' : 'none'
}

/** Index of the word being sung at `time` (absolute seconds), or -1. */
export function wordAt(words, time) {
  return words ? words.findIndex(word => time >= word.time.start && time < word.time.end) : -1
}

/**
 * Puts an animation on words first..last, starting exactly when the first word is sung.
 * effect = null removes the animation from those words.
 */
export function animateWords(line, words, first, last, effect, { profiles = line.animationProfiles } = {}) {
  const from = words[first], to = words[last]
  if (!from || !to || last < first) throw new Error('Choisissez un ou plusieurs mots calés.')
  if (!effect) return markLyrics(line.text, from.start, to.end, { effect: undefined, cue: undefined, duration: undefined })
  const preset = animationPresets.find(item => item.id === effect)
  const custom = profiles?.[effect]
  if (!preset && !custom) throw new Error('Choisissez une animation valide.')
  const cue = Math.floor((from.time.start - line.start + 1e-8) * 100) / 100
  // As long as the words are sung, at least the animation's own length, never past the end of the line.
  const wanted = Math.max(effectDuration(custom?.duration ?? preset.duration), to.time.end - from.time.start)
  const duration = Math.floor(Math.min(3, wanted, line.end - line.start - cue) * 100) / 100
  if (duration < 0.2) throw new Error('Ces mots arrivent trop près de la fin de la phrase pour être animés.')
  return markLyrics(line.text, from.start, to.end, { effect, cue, duration })
}
