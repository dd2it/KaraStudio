import test from 'node:test'
import assert from 'node:assert/strict'
import { computeOverrides, sanitizeTuning, shiftColors } from './designTuning.mjs'

test('shiftColors ne change rien sans réglage', () => {
  assert.equal(shiftColors('#ff0000', 0, 100), '#ff0000')
})
test('shiftColors décale la teinte : rouge +120° donne vert', () => {
  assert.equal(shiftColors('#ff0000', 120, 100), '#00ff00')
  assert.equal(shiftColors('rgba(255, 0, 0, .5)', 120, 100), 'rgba(0, 255, 0, .5)')
  assert.equal(shiftColors('255, 0, 0', 240, 100), '0, 0, 255')
})
test('shiftColors traite chaque couleur d’un dégradé et la saturation 0 donne du gris', () => {
  assert.equal(shiftColors('radial-gradient(circle, #f00 0%, #00f 100%)', 0, 0), 'radial-gradient(circle, #808080 0%, #808080 100%)')
})
test('sanitizeTuning borne les valeurs et écarte l’inconnu', () => {
  assert.deepEqual(sanitizeTuning({ hue: 999, radius: -5, evil: 1, font: 'url(x)', fontScale: '110' }), { hue: 180, radius: 0, fontScale: 110 })
  assert.deepEqual(sanitizeTuning(null), {})
  assert.deepEqual(sanitizeTuning({ font: 'mono' }), { font: 'mono' })
})
test('computeOverrides : drapeaux et variables seulement pour les valeurs modifiées', () => {
  assert.deepEqual(computeOverrides({}, { '--primary': '#ff0000' }), { vars: {}, flags: {} })
  const { vars, flags } = computeOverrides({ hue: 120, radius: 8 }, { '--primary': '#ff0000', '--text': '#fff' })
  assert.equal(vars['--primary'], '#00ff00')
  assert.equal(vars['--text'], undefined)
  assert.equal(vars['--ui-radius'], '8px')
  assert.ok('data-ui-radius' in flags && !('data-ui-blur' in flags))
})
