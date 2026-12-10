// Live karaoke follow: which words are sung, how far the current one is filled, and a small wave
// that runs through its letters as it is sung. Pure: the component only draws what this returns.

export const WAVE = { lift: 7, width: 0.11 } // px of lift at the crest, seconds of half-width of the crest

const clamp01 = value => Math.min(1, Math.max(0, value))

/** One frame of the follow effect for aligned words ({ text, time: { start, end } }) at `time` seconds. */
export function followFrame(words, time, { wave = true } = {}) {
  return words.map(word => {
    const length = word.time.end - word.time.start
    const progress = clamp01((time - word.time.start) / length)
    const state = time >= word.time.end ? 'sung' : time >= word.time.start ? 'current' : 'upcoming'
    const letters = [...word.text]
    return {
      text: word.text, state, progress,
      letters: letters.map((char, i) => {
        if (!wave || !/\p{L}|\p{N}/u.test(char)) return { char, lift: 0 }
        // Each letter is "sung" at its share of the word; the crest passes over it at that instant.
        const at = word.time.start + length * (i + 0.5) / letters.length
        const distance = (time - at) / WAVE.width
        const lift = Math.abs(distance) > 3 ? 0 : WAVE.lift * Math.exp(-distance * distance)
        return { char, lift: Math.round(lift * 10) / 10 }
      }),
    }
  })
}

const KEY = 'karaoke.followWave'
export function readFollowPreference(storage = globalThis.localStorage) {
  try { return storage?.getItem(KEY) === 'true' } catch { return false }
}
export function saveFollowPreference(enabled, storage = globalThis.localStorage) {
  try { storage?.setItem(KEY, String(Boolean(enabled))) } catch { /* Preference stays for this session. */ }
}

/**
 * Letter-by-letter view of the follow effect, keyed by character offset in the plain line text
 * (aligned words carry their offsets): Map(offset -> { lit, lift, current }).
 */
export function followLetters(words, time, options) {
  const letters = new Map()
  followFrame(words, time, options).forEach((word, w) => {
    let offset = words[w].start
    word.letters.forEach((letter, l) => {
      const lit = word.state === 'sung' || (word.state === 'current' && word.progress * word.letters.length > l)
      letters.set(offset, { lit, lift: letter.lift, current: word.state === 'current' })
      offset += letter.char.length
    })
  })
  return letters
}
