import test from 'node:test'
import assert from 'node:assert/strict'
import { defaultCue, normalizeCue, parseStage, sanitizeCues, stageStateAt, validateStage } from './stage.mjs'

const PIXEL = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='

test('les repères par défaut sont valides', () => {
  for (const type of ['flash', 'strobe', 'wash', 'shake', 'vignette', 'background']) assert.doesNotThrow(() => normalizeCue(defaultCue(type, 3)))
})

test('rejette type inconnu, valeurs hors bornes et couleurs invalides', () => {
  assert.throws(() => normalizeCue({ type: 'laser', at: 1 }))
  assert.throws(() => normalizeCue({ type: 'flash', at: -1 }))
  assert.throws(() => normalizeCue({ type: 'flash', at: 1, color: 'red; x' }))
  assert.throws(() => normalizeCue({ type: 'flash', at: 1, intensity: 5 }))
})

test('le stroboscope est plafonné à 3 flashs par seconde', () => {
  assert.throws(() => normalizeCue({ type: 'strobe', at: 0, rate: 10 }))
  assert.equal(normalizeCue({ type: 'strobe', at: 0, rate: 3 }).rate, 3)
})

test('un fond exige exactement une source et une photo connue', () => {
  assert.throws(() => normalizeCue({ type: 'background', at: 0 }))
  assert.throws(() => normalizeCue({ type: 'background', at: 0, clear: true, gradient: { from: '#000', to: '#fff' } }))
  assert.throws(() => normalizeCue({ type: 'background', at: 0, image: 'img-abc' }, new Set()))
  assert.equal(normalizeCue({ type: 'background', at: 0, image: 'img-abc' }, new Set(['img-abc'])).image, 'img-abc')
})

test('validateStage : photos, tri des repères, vide = null', () => {
  assert.equal(validateStage(undefined), null)
  assert.equal(validateStage({ cues: [] }), null)
  const stage = validateStage({ images: { 'img-abc': PIXEL }, cues: [{ type: 'flash', at: 9 }, { type: 'background', at: 2, image: 'img-abc' }] })
  assert.deepEqual(stage.cues.map(c => c.at), [2, 9])
  assert.throws(() => validateStage({ images: { 'img-abc': 'http://evil/x.png' } }))
  assert.throws(() => validateStage({ images: { bad: PIXEL } }))
  assert.throws(() => validateStage({ cues: [{ type: 'flash', at: 'x' }] }), /repère 1/)
})

test('parseStage lit la clé stage d’un niveau et ignore le JSON sans mise en scène', () => {
  assert.equal(parseStage(JSON.stringify({ lyrics: [] })), null)
  assert.equal(parseStage('pas du json'), null)
  assert.equal(parseStage(JSON.stringify({ stage: { cues: [{ type: 'flash', at: 1 }] } })).cues.length, 1)
})

test('sanitizeCues garde le valide, compte le rejeté, borne le nombre', () => {
  const { cues, rejected } = sanitizeCues([{ type: 'flash', at: 5 }, { type: 'bad' }, { type: 'wash', at: 1 }, { type: 'flash', at: 999 }], { duration: 100 })
  assert.deepEqual(cues.map(c => c.at), [1, 5])
  assert.equal(rejected, 2)
  assert.equal(sanitizeCues(Array.from({ length: 80 }, (_, i) => ({ type: 'flash', at: i })), { maxCues: 40 }).cues.length, 40)
})

test('stageStateAt : flash décroissant, fond en fondu enchaîné, tremblement borné', () => {
  const stage = validateStage({ cues: [
    { type: 'background', at: 0, gradient: { from: '#000000', to: '#111111' }, fade: 2 },
    { type: 'background', at: 10, gradient: { from: '#222222', to: '#333333' }, fade: 2 },
    { type: 'flash', at: 5, intensity: 1, duration: 1 },
    { type: 'shake', at: 6, amplitude: 10, duration: 1 },
  ] })
  assert.equal(stageStateAt(stage, 1).backgrounds[0].opacity, 0.5)
  assert.equal(stageStateAt(stage, 4).backgrounds.length, 1)
  const mid = stageStateAt(stage, 11)
  assert.deepEqual(mid.backgrounds.map(b => b.opacity), [1, 0.5])
  assert.equal(stageStateAt(stage, 5).flash.intensity, 1)
  assert.ok(stageStateAt(stage, 5.5).flash.intensity < 0.3)
  assert.equal(stageStateAt(stage, 5.9999).flash.intensity < 0.001, true)
  assert.equal(stageStateAt(stage, 7.5).flash, null)
  const shake = stageStateAt(stage, 6.1).shake
  assert.ok(Math.abs(shake.x) <= 10 && Math.abs(shake.y) <= 10)
  assert.equal(stageStateAt(stage, 7.5).shake, null)
  assert.deepEqual(stageStateAt(null, 3).backgrounds, [])
})

test('stageStateAt : retirer le fond le fait disparaître en fondu', () => {
  const stage = validateStage({ cues: [
    { type: 'background', at: 0, gradient: { from: '#000000', to: '#111111' }, fade: 0 },
    { type: 'background', at: 4, clear: true, fade: 2 },
  ] })
  assert.equal(stageStateAt(stage, 5).backgrounds[0].opacity, 0.5)
  assert.equal(stageStateAt(stage, 7).backgrounds.length, 0)
})

test('strobe : alterne selon le rythme', () => {
  const stage = validateStage({ cues: [{ type: 'strobe', at: 0, rate: 2, duration: 4 }] })
  assert.ok(stageStateAt(stage, 0.1).strobe)
  assert.equal(stageStateAt(stage, 0.3).strobe, null)
})
