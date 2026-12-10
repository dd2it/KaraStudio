import test from 'node:test'
import assert from 'node:assert/strict'
import { alignedWords, alignmentState, animateWords, wordAt } from './wordTiming.mjs'
import { parseLyricMarkup } from './lyricMarkup.mjs'

const line = { start: 10, end: 14, text: 'Il manquait une porte',
  words: [{ word: 'Il', start: 10.1, end: 10.3 }, { word: 'manquait', start: 10.3, end: 10.9 }, { word: 'une', start: 11, end: 11.2 }, { word: 'porte', start: 11.2, end: 12 }] }

test('aligned words carry character ranges and song times', () => {
  const words = alignedWords(line)
  assert.equal(words.length, 4)
  assert.deepEqual(words[1], { text: 'manquait', start: 3, end: 11, time: { start: 10.3, end: 10.9 }, effect: null })
  assert.equal(wordAt(words, 11.5), 3)
  assert.equal(wordAt(words, 10.95), -1)
  assert.equal(alignmentState(line), 'aligned')
})

test('a text edit or missing words makes the alignment stale or absent', () => {
  assert.equal(alignedWords({ ...line, text: 'Il manquait une fenêtre' }), null)
  assert.equal(alignmentState({ ...line, text: 'Il manquait une fenêtre' }), 'stale')
  assert.equal(alignmentState({ ...line, words: [] }), 'none')
  assert.equal(alignedWords({ ...line, words: line.words.map((w, i) => i === 2 ? { ...w, start: 15, end: 16 } : w) }), null)
})

test('animating words starts the effect on the first word and keeps formatting markup', () => {
  const words = alignedWords(line)
  const text = animateWords(line, words, 2, 3, 'saut')
  const token = parseLyricMarkup(text).find(item => item.effect)
  assert.equal(token.text, 'une porte')
  assert.equal(token.cue, 1)
  assert.equal(token.duration, 1)
  const animated = { ...line, text }
  assert.equal(alignedWords(animated)[3].effect, 'saut')
  assert.equal(alignedWords(animated)[0].effect, null)
  const cleared = animateWords(animated, alignedWords(animated), 2, 3, null)
  assert.equal(parseLyricMarkup(cleared).some(item => item.effect), false)
  assert.equal(cleared, line.text)
})

test('animation length stays inside the line and rejects unknown effects', () => {
  const words = alignedWords(line)
  const tight = { ...line, end: 11.8, words: line.words.map((w, i) => i === 3 ? { ...w, end: 11.8 } : w) }
  const short = animateWords(tight, alignedWords(tight), 3, 3, 'vague')
  assert.equal(parseLyricMarkup(short).find(item => item.effect).duration, 0.6)
  assert.throws(() => animateWords(line, words, 0, 0, 'inconnu'), /animation valide/)
  const late = { ...line, end: 11.3, words: line.words.map((w, i) => i === 3 ? { ...w, start: 11.2, end: 11.3 } : w) }
  assert.throws(() => animateWords(late, alignedWords(late), 3, 3, 'vague'), /trop près/)
})
