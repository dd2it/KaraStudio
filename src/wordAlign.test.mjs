import test from 'node:test'
import assert from 'node:assert/strict'
import { alignLineWords, wordsAreAligned } from './wordAlign.mjs'
import { targetTiming, wordCandidates } from './aiSuggestions.mjs'

const line = { text: "Fais-en un monde, c'est beau", start: 10, end: 14 }

test('mots reconnus exactement : horaires repris, contrat targetTiming respecté', () => {
  const heard = [
    { word: 'Fais-en', start: 10.1, end: 10.6 }, { word: 'un', start: 10.7, end: 10.9 }, { word: 'monde', start: 11, end: 11.8 },
    { word: "c'est", start: 12.5, end: 12.9 }, { word: 'beau', start: 13, end: 13.8 },
  ]
  const result = alignLineWords(line, heard)
  assert.equal(result.matched, 5)
  assert.equal(result.confidence, 1)
  assert.equal(wordsAreAligned(line, result.words), true)
  assert.equal(result.words[2].start, 11)
  const monde = wordCandidates(line.text)[2]
  assert.equal(targetTiming({ ...line, words: result.words }, { start: monde.start, end: monde.end }).timingSource, 'words')
})

test('fautes de reconnaissance et mots manquants : rapprochement flou, trous répartis', () => {
  const heard = [{ word: 'Fait', start: 10.1, end: 10.6 }, { word: 'monde', start: 11, end: 11.8 }, { word: 'bau', start: 13, end: 13.8 }]
  const result = alignLineWords(line, heard)
  assert.equal(result.matched, 2) // « bau » ≈ « beau » ; « Fait » est trop loin de « Fais-en »
  assert.equal(result.words.length, 5)
  assert.equal(result.words[0].source, 'estimated')
  assert.equal(result.words[2].start, 11)
  assert.ok(result.words[3].start >= result.words[2].end && result.words[3].end <= result.words[4].start + 1e-9)
  assert.equal(wordsAreAligned(line, result.words), true)
})

test('rien reconnu : estimation proportionnelle valide, confiance nulle', () => {
  const result = alignLineWords(line, [])
  assert.equal(result.confidence, 0)
  assert.equal(wordsAreAligned(line, result.words), true)
  assert.equal(result.words.at(-1).end <= line.end, true)
})

test('reconnaissance hors phrase ou incohérente : toujours dans la phrase, ordonnée', () => {
  const heard = [{ word: 'monde', start: 20, end: 21 }, { word: 'beau', start: 5, end: 6 }, { word: 'x', start: 11, end: 11 }]
  const result = alignLineWords(line, heard)
  assert.equal(wordsAreAligned(line, result.words), true)
})

test('phrase sans mot, accents et balisage', () => {
  assert.equal(alignLineWords({ text: '♪ …', start: 0, end: 2 }, []), null)
  const accent = { text: 'Été à Paris', start: 0, end: 3 }
  const result = alignLineWords(accent, [{ word: 'ete', start: 0.1, end: 0.8 }, { word: 'a', start: 0.9, end: 1.1 }, { word: 'Paris', start: 1.5, end: 2.5 }])
  assert.equal(result.matched, 3)
})

test('horaires de phrase avec décimales : aucun mot ne sort de la phrase après arrondi (cas réel)', () => {
  for (const [start, end] of [[49.1004, 52.4996], [49.1, 52.5], [0.0004, 1.9999], [12.3456, 15.7891]]) {
    const line = { text: 'Tu poses le décor, on entre dedans,', start, end }
    for (const heard of [[], [{ word: 'poses', start: start + 0.5, end: start + 0.9 }]]) {
      const result = alignLineWords(line, heard)
      assert.ok(result, `${start}-${end}`)
      assert.equal(wordsAreAligned(line, result.words), true, `${start}-${end}`)
    }
  }
})

test('Whisper coupe « fais-en » en « fais » + « -en » : les morceaux sont recollés', () => {
  const line = { text: 'FabBloc, fais-en un monde,', start: 56.6, end: 59 }
  const result = alignLineWords(line, [
    { word: 'Fabloc,', start: 57.4, end: 57.84 }, { word: 'fais', start: 57.84, end: 58.2 }, { word: '-en', start: 58.2, end: 58.42 },
    { word: 'un', start: 58.42, end: 58.5 }, { word: 'monde', start: 58.5, end: 58.74 },
  ])
  assert.equal(result.matched, 4)
  assert.equal(result.words[1].source, 'heard')
  assert.equal(result.words[1].end, 58.42)
})
