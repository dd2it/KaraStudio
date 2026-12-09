import { FONTS } from '../themeFonts.mjs'

// Réglages visuels en direct (panneau Ctrl+Maj+U). Logique pure : testable sans navigateur.
// Seules les valeurs modifiées par l'utilisateur sont stockées ; le reste suit le thème actif.

export const SHORTCUT_LABEL = 'Ctrl+Maj+U'

export const CONTROLS = [
  { key: 'hue', label: 'Teinte des couleurs', min: -180, max: 180, step: 1, unit: '°', initial: 0 },
  { key: 'saturation', label: 'Saturation', min: 0, max: 200, step: 1, unit: '%', initial: 100 },
  { key: 'radius', label: 'Arrondi des boutons et panneaux', min: 0, max: 40, step: 1, unit: 'px', initial: 14 },
  { key: 'blur', label: 'Flou du verre', min: 0, max: 40, step: 1, unit: 'px', initial: 20 },
  { key: 'fontScale', label: 'Taille du texte', min: 80, max: 140, step: 1, unit: '%', initial: 100 },
]

// Variables de couleur du thème décalées par teinte / saturation. Les couleurs de texte restent intactes.
export const COLOR_VARS = [
  '--bg-color', '--primary', '--primary-hover', '--secondary', '--secondary-rgb', '--tertiary',
  '--surface', '--surface-strong', '--control-bg', '--glass-bg', '--glass-border', '--theme-background', '--theme-glow',
]

const clamp = (value, min, max) => Math.min(max, Math.max(min, value))

export function sanitizeTuning(input) {
  const clean = {}
  if (!input || typeof input !== 'object') return clean
  for (const control of CONTROLS) {
    const raw = input[control.key]
    if (raw === undefined || raw === null || raw === '') continue
    const value = Number(raw)
    if (Number.isFinite(value)) clean[control.key] = clamp(Math.round(value), control.min, control.max)
  }
  if (typeof input.font === 'string' && Object.hasOwn(FONTS, input.font)) clean.font = input.font
  return clean
}

// --- Couleurs -----------------------------------------------------------------

function rgbToHsl(r, g, b) {
  r /= 255; g /= 255; b /= 255
  const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2
  if (max === min) return [0, 0, l]
  const d = max - min
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min)
  const h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4
  return [h * 60, s, l]
}
function hslToRgb(h, s, l) {
  h = ((h % 360) + 360) % 360 / 360
  if (s === 0) return [l, l, l].map(v => Math.round(v * 255))
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s, p = 2 * l - q
  const channel = t => {
    t = (t + 1) % 1
    return t < 1 / 6 ? p + (q - p) * 6 * t : t < 1 / 2 ? q : t < 2 / 3 ? p + (q - p) * (2 / 3 - t) * 6 : p
  }
  return [channel(h + 1 / 3), channel(h), channel(h - 1 / 3)].map(v => Math.round(v * 255))
}
function shiftRgb([r, g, b], hue, saturation) {
  const [h, s, l] = rgbToHsl(r, g, b)
  return hslToRgb(h + hue, clamp(s * saturation / 100, 0, 1), l)
}
const hex2 = n => n.toString(16).padStart(2, '0')

/** Décale la teinte et ajuste la saturation de toutes les couleurs (#hex, rgb(), rgba(), « r, g, b ») d'une valeur CSS. */
export function shiftColors(value, hue = 0, saturation = 100) {
  if (hue === 0 && saturation === 100) return value
  if (/^\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}\s*$/.test(value)) return shiftRgb(value.split(',').map(Number), hue, saturation).join(', ')
  return value
    .replace(/#([0-9a-f]{6}|[0-9a-f]{3})\b/gi, (_, digits) => {
      const full = digits.length === 3 ? [...digits].map(c => c + c).join('') : digits
      const rgb = [0, 2, 4].map(i => parseInt(full.slice(i, i + 2), 16))
      return '#' + shiftRgb(rgb, hue, saturation).map(hex2).join('')
    })
    .replace(/rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*(?:,\s*([\d.]+)\s*)?\)/gi, (_, r, g, b, a) => {
      const [nr, ng, nb] = shiftRgb([+r, +g, +b], hue, saturation)
      return a === undefined ? `rgb(${nr}, ${ng}, ${nb})` : `rgba(${nr}, ${ng}, ${nb}, ${a})`
    })
}

/**
 * Calcule les surcharges à poser sur <html>.
 * baseVars : valeurs des variables du thème actif (sans surcharge). Retourne { vars, flags } :
 * vars = propriétés CSS à poser ; flags = attributs data-* qui activent les règles de theme.css.
 */
export function computeOverrides(tuning, baseVars = {}) {
  const t = sanitizeTuning(tuning)
  const vars = {}
  const flags = {}
  if (t.hue || (t.saturation !== undefined && t.saturation !== 100)) {
    for (const name of COLOR_VARS) {
      if (typeof baseVars[name] === 'string' && baseVars[name]) vars[name] = shiftColors(baseVars[name], t.hue ?? 0, t.saturation ?? 100)
    }
  }
  if (t.radius !== undefined) { vars['--ui-radius'] = `${t.radius}px`; flags['data-ui-radius'] = '' }
  if (t.blur !== undefined) { vars['--ui-blur'] = `${t.blur}px`; flags['data-ui-blur'] = '' }
  if (t.fontScale !== undefined && t.fontScale !== 100) { vars['--ui-font-scale'] = String(t.fontScale / 100); flags['data-ui-font-scale'] = '' }
  if (t.font) vars['--theme-font'] = FONTS[t.font]
  return { vars, flags }
}
