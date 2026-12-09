import { promises as fs } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { FONTS } from './themeFonts.mjs'

export { FONTS }

// Thèmes créés par l'utilisateur ou par un agent (MCP). Un thème est un JSON borné :
// jamais de CSS libre. Le CSS est généré ici à partir de valeurs validées.

export const BUILTIN_THEMES = ['neon-futuriste', 'glass-morphism', 'retro', 'dark-academia', 'nature']


const REQUIRED = ['bg', 'primary', 'primaryText', 'secondary', 'tertiary', 'text']
const OPTIONAL = ['primaryHover', 'mutedText', 'surface', 'surfaceStrong', 'controlBg', 'glassBg', 'glassBorder', 'glow']
const HEX = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i
const RGB = /^rgba?\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}\s*(?:,\s*(?:0|1|0?\.\d+)\s*)?\)$/i
const SLUG = /^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/

export const THEME_SCHEMA_HELP = {
  id: 'identifiant court en minuscules (a-z, 0-9, tirets), 2 à 40 caractères, différent des thèmes intégrés',
  name: 'nom affiché, 1 à 40 caractères',
  colors: {
    required: Object.fromEntries(REQUIRED.map(key => [key, 'couleur hexadécimale #rgb ou #rrggbb'])),
    optional: Object.fromEntries(OPTIONAL.map(key => [key, 'hex ou rgb()/rgba() ; calculée automatiquement si absente'])),
  },
  background: "optionnel : { kind: 'solid'|'radial'|'linear', angle?: 0-360, stops: [{ color: hex, at: 0-100 }] } (2 à 5 arrêts)",
  font: `une valeur parmi : ${Object.keys(FONTS).join(', ')}`,
}

function parseHex(value) {
  let hex = value.slice(1)
  if (hex.length === 3) hex = [...hex].map(c => c + c).join('')
  return [0, 2, 4].map(i => parseInt(hex.slice(i, i + 2), 16))
}
function toRgb(value) {
  if (HEX.test(value)) return parseHex(value)
  const match = value.match(/\d+/g)
  return match.slice(0, 3).map(Number)
}
const toHex = rgb => '#' + rgb.map(n => Math.round(Math.min(255, Math.max(0, n))).toString(16).padStart(2, '0')).join('')
const mix = (a, b, amount) => a.map((n, i) => n + (b[i] - n) * amount)
const rgba = (rgb, alpha) => `rgba(${rgb.map(Math.round).join(', ')}, ${alpha})`

function luminance([r, g, b]) {
  const [R, G, B] = [r, g, b].map(v => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4 })
  return 0.2126 * R + 0.7152 * G + 0.0722 * B
}
export function contrastRatio(foreground, background) {
  const [a, b] = [luminance(toRgb(foreground)), luminance(toRgb(background))].sort((x, y) => y - x)
  return (a + 0.05) / (b + 0.05)
}

/** Valide un thème. Retourne { ok, errors, warnings, theme } ; theme est normalisé si ok. */
export function validateTheme(input) {
  const errors = []
  const warnings = []
  if (!input || typeof input !== 'object' || Array.isArray(input)) return { ok: false, errors: ['Le thème doit être un objet JSON.'], warnings }

  const id = typeof input.id === 'string' ? input.id.trim() : ''
  if (!SLUG.test(id) || id.length < 2) errors.push('id invalide : minuscules, chiffres et tirets, 2 à 40 caractères.')
  else if (BUILTIN_THEMES.includes(id)) errors.push(`id « ${id} » réservé à un thème intégré.`)

  const name = typeof input.name === 'string' ? input.name.trim() : ''
  if (!name || name.length > 40) errors.push('name obligatoire, 40 caractères maximum.')

  const colors = input.colors && typeof input.colors === 'object' ? input.colors : null
  if (!colors) errors.push('colors obligatoire.')
  const cleanColors = {}
  if (colors) {
    for (const key of Object.keys(colors)) {
      if (![...REQUIRED, ...OPTIONAL].includes(key)) errors.push(`colors.${key} : clé inconnue.`)
    }
    for (const key of REQUIRED) {
      const value = colors[key]
      if (typeof value !== 'string' || !HEX.test(value.trim())) errors.push(`colors.${key} : hexadécimal obligatoire (#rgb ou #rrggbb).`)
      else cleanColors[key] = value.trim().toLowerCase()
    }
    for (const key of OPTIONAL) {
      if (colors[key] === undefined) continue
      const value = typeof colors[key] === 'string' ? colors[key].trim() : ''
      if (!HEX.test(value) && !RGB.test(value)) errors.push(`colors.${key} : hex ou rgb()/rgba() attendu.`)
      else cleanColors[key] = value
    }
  }

  let font = 'outfit'
  if (input.font !== undefined) {
    if (!Object.hasOwn(FONTS, input.font)) errors.push(`font : valeurs autorisées ${Object.keys(FONTS).join(', ')}.`)
    else font = input.font
  }

  let background
  if (input.background !== undefined) {
    const bg = input.background
    const kinds = ['solid', 'radial', 'linear']
    if (!bg || !kinds.includes(bg.kind)) errors.push(`background.kind : ${kinds.join(', ')}.`)
    else if (!Array.isArray(bg.stops) || bg.stops.length < 1 || bg.stops.length > 5) errors.push('background.stops : 1 à 5 arrêts.')
    else {
      const stops = bg.stops.map(stop => ({ color: String(stop?.color ?? '').trim(), at: Number(stop?.at ?? 0) }))
      if (stops.some(stop => !HEX.test(stop.color) || !Number.isFinite(stop.at) || stop.at < 0 || stop.at > 100)) errors.push('background.stops : { color: hex, at: 0-100 } attendu.')
      else {
        const angle = bg.angle === undefined ? 160 : Number(bg.angle)
        if (!Number.isFinite(angle) || angle < 0 || angle > 360) errors.push('background.angle : 0 à 360.')
        else background = { kind: bg.kind, angle, stops }
      }
    }
  }

  if (errors.length) return { ok: false, errors, warnings }

  const textContrast = contrastRatio(cleanColors.text, cleanColors.bg)
  if (textContrast < 3) errors.push(`Contraste texte/fond trop faible (${textContrast.toFixed(1)}:1, minimum 3:1).`)
  else if (textContrast < 4.5) warnings.push(`Contraste texte/fond limite (${textContrast.toFixed(1)}:1, 4.5:1 recommandé).`)
  const buttonContrast = contrastRatio(cleanColors.primaryText, cleanColors.primary)
  if (buttonContrast < 3) errors.push(`Contraste texte/bouton principal trop faible (${buttonContrast.toFixed(1)}:1, minimum 3:1).`)
  else if (buttonContrast < 4.5) warnings.push(`Contraste texte/bouton limite (${buttonContrast.toFixed(1)}:1).`)
  if (errors.length) return { ok: false, errors, warnings }

  return { ok: true, errors, warnings, theme: { id, name, colors: cleanColors, ...(background ? { background } : {}), font } }
}

function backgroundCss(theme, bgRgb, primaryRgb) {
  const { background } = theme
  if (!background) return `radial-gradient(circle at 50% 0%, ${toHex(mix(bgRgb, primaryRgb, 0.25))} 0%, ${theme.colors.bg} 65%)`
  const stops = background.stops.map(stop => `${stop.color} ${stop.at}%`).join(', ')
  if (background.kind === 'solid') return background.stops[0].color
  if (background.kind === 'radial') return `radial-gradient(circle at 50% 0%, ${stops})`
  return `linear-gradient(${background.angle}deg, ${stops})`
}

/** Génère le bloc CSS d'un thème déjà validé. */
export function themeToCss(theme) {
  const c = theme.colors
  const bg = toRgb(c.bg), primary = toRgb(c.primary), secondary = toRgb(c.secondary), text = toRgb(c.text)
  const white = [255, 255, 255], black = [0, 0, 0]
  const vars = {
    '--bg-color': c.bg,
    '--primary': c.primary,
    '--primary-hover': c.primaryHover ?? toHex(mix(primary, white, 0.2)),
    '--primary-text': c.primaryText,
    '--secondary': c.secondary,
    '--secondary-rgb': secondary.join(', '),
    '--tertiary': c.tertiary,
    '--text': c.text,
    '--muted-text': c.mutedText ?? toHex(mix(text, bg, 0.25)),
    '--surface': c.surface ?? rgba(mix(bg, white, 0.06), 0.82),
    '--surface-strong': c.surfaceStrong ?? toHex(mix(bg, white, 0.04)),
    '--control-bg': c.controlBg ?? rgba(mix(bg, black, 0.25), 0.92),
    '--glass-bg': c.glassBg ?? rgba(mix(bg, white, 0.1), 0.7),
    '--glass-border': c.glassBorder ?? rgba(secondary, 0.3),
    '--theme-background': backgroundCss(theme, bg, primary),
    '--theme-glow': c.glow ?? rgba(primary, 0.16),
    '--theme-font': FONTS[theme.font],
  }
  const body = Object.entries(vars).map(([key, value]) => `  ${key}: ${value};`).join('\n')
  return `:root[data-theme='${theme.id}'] {\n${body}\n}\n`
}

// --- Stockage fichier ---------------------------------------------------------

export function themesDir() {
  return resolve(process.env.KARAOKE_THEMES_DIR || join(dirname(fileURLToPath(import.meta.url)), 'custom-themes'))
}

export async function listThemes(dir = themesDir()) {
  let files
  try { files = await fs.readdir(dir) } catch (error) { if (error.code === 'ENOENT') return []; throw error }
  const themes = []
  for (const file of files.filter(name => name.endsWith('.json')).sort()) {
    try {
      const result = validateTheme(JSON.parse(await fs.readFile(join(dir, file), 'utf-8')))
      if (result.ok) themes.push(result.theme)
    } catch { /* fichier corrompu : ignoré */ }
  }
  return themes
}

export async function saveTheme(input, dir = themesDir()) {
  const result = validateTheme(input)
  if (!result.ok) return result
  await fs.mkdir(dir, { recursive: true })
  await fs.writeFile(join(dir, `${result.theme.id}.json`), JSON.stringify(result.theme, null, 2) + '\n', 'utf-8')
  return { ...result, css: themeToCss(result.theme) }
}

export async function deleteTheme(id, dir = themesDir()) {
  if (!SLUG.test(String(id))) return false
  try { await fs.unlink(join(dir, `${id}.json`)); return true } catch (error) { if (error.code === 'ENOENT') return false; throw error }
}
