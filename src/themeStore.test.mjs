import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { deleteTheme, listThemes, saveTheme, themeToCss, validateTheme } from '../themeStore.mjs'

const valid = () => ({
  id: 'sunset', name: 'Sunset',
  colors: { bg: '#1a0b1f', primary: '#ff7a59', primaryText: '#1a0b1f', secondary: '#ffd166', tertiary: '#ef476f', text: '#fff4ec' },
})

test('un thème minimal est valide et génère du CSS complet', () => {
  const result = validateTheme(valid())
  assert.equal(result.ok, true)
  const css = themeToCss(result.theme)
  assert.match(css, /:root\[data-theme='sunset'\]/)
  assert.match(css, /--secondary-rgb: 255, 209, 102;/)
  assert.match(css, /--theme-font: 'Outfit'/)
})

test('rejette id intégré, couleur invalide, clé inconnue et injection CSS', () => {
  assert.equal(validateTheme({ ...valid(), id: 'retro' }).ok, false)
  assert.equal(validateTheme({ ...valid(), colors: { ...valid().colors, bg: 'red' } }).ok, false)
  assert.equal(validateTheme({ ...valid(), colors: { ...valid().colors, evil: '#000' } }).ok, false)
  assert.equal(validateTheme({ ...valid(), colors: { ...valid().colors, glow: 'red; } body { display:none' } }).ok, false)
  assert.equal(validateTheme({ ...valid(), id: "x'] { } a[b" }).ok, false)
  assert.equal(validateTheme({ ...valid(), font: 'url(evil)' }).ok, false)
})

test('rejette un contraste texte/fond trop faible', () => {
  const result = validateTheme({ ...valid(), colors: { ...valid().colors, text: '#2a1530' } })
  assert.equal(result.ok, false)
  assert.match(result.errors.join(' '), /Contraste/)
})

test('enregistre, liste et supprime depuis un dossier', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'karaoke-themes-'))
  try {
    assert.equal((await saveTheme(valid(), dir)).ok, true)
    assert.deepEqual((await listThemes(dir)).map(theme => theme.id), ['sunset'])
    assert.equal(await deleteTheme('sunset', dir), true)
    assert.equal(await deleteTheme('../etc', dir), false)
    assert.deepEqual(await listThemes(dir), [])
  } finally { await rm(dir, { recursive: true, force: true }) }
})
