import test from 'node:test'
import assert from 'node:assert/strict'
import { followFrame, readFollowPreference, saveFollowPreference, WAVE } from './karaokeFollow.mjs'

const words = [{ text: 'Un', time: { start: 1, end: 1.2 } }, { text: 'coup', time: { start: 1.2, end: 1.6 } }, { text: 'd’œil', time: { start: 1.8, end: 2.2 } }]

test('words are sung, current or upcoming, and the current one fills up', () => {
  const frame = followFrame(words, 1.4)
  assert.deepEqual(frame.map(word => word.state), ['sung', 'current', 'upcoming'])
  assert.equal(frame[0].progress, 1)
  assert.ok(Math.abs(frame[1].progress - 0.5) < 1e-9)
  assert.equal(frame[2].progress, 0)
  // Between two words nothing is current.
  assert.deepEqual(followFrame(words, 1.7).map(word => word.state), ['sung', 'sung', 'upcoming'])
})

test('the wave crest passes over each letter when it is sung', () => {
  const coup = word => followFrame(words, word)[1].letters.map(letter => letter.lift)
  // "coup" = 4 letters over 0.4 s: the second letter is sung at 1.2 + 0.4 * 1.5 / 4 = 1.35.
  const lifts = coup(1.35)
  assert.equal(lifts[1], WAVE.lift)
  assert.ok(lifts[0] < lifts[1] && lifts[2] < lifts[1])
  assert.ok(coup(1.0).every(lift => lift === 0))
  assert.ok(followFrame(words, 1.35, { wave: false })[1].letters.every(letter => letter.lift === 0))
  // Apostrophes never move.
  assert.equal(followFrame(words, 1.9)[2].letters[1].lift, 0)
})

test('the preference is off by default and remembered', () => {
  const store = new Map()
  const storage = { getItem: key => store.get(key) ?? null, setItem: (key, value) => store.set(key, value) }
  assert.equal(readFollowPreference(storage), false)
  saveFollowPreference(true, storage)
  assert.equal(readFollowPreference(storage), true)
  assert.equal(readFollowPreference({ getItem: () => { throw new Error('blocked') } }), false)
})

test('letters are keyed by their offset in the line text', async () => {
  const { followLetters } = await import('./karaokeFollow.mjs')
  // "Un coup" : "Un" at 0-2, "coup" at 3-7.
  const placed = [{ ...words[0], start: 0, end: 2 }, { ...words[1], start: 3, end: 7 }]
  const letters = followLetters(placed, 1.35)
  assert.deepEqual([...letters.keys()], [0, 1, 3, 4, 5, 6])
  assert.equal(letters.get(0).lit, true)
  assert.equal(letters.get(3).current, true)
  assert.equal(letters.get(4).lift, WAVE.lift)
  assert.equal(letters.get(6).lit, false)
})
