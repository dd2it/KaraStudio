import { COLOR_VARS, computeOverrides, sanitizeTuning } from './designTuning.mjs'

// Application des réglages visuels sur <html> + persistance. Indépendant de React : actif dès le démarrage.
const STORAGE_KEY = 'karaoke.design.tuning'
const FLAGS = ['data-ui-radius', 'data-ui-blur', 'data-ui-font-scale']
const OVERRIDABLE = [...COLOR_VARS, '--ui-radius', '--ui-blur', '--ui-font-scale', '--theme-font']

let tuning = {}
let applying = false
const listeners = new Set()

export function loadTuning() {
  try { return sanitizeTuning(JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}')) } catch { return {} }
}

export const getTuning = () => tuning
export function subscribeTuning(listener) { listeners.add(listener); return () => listeners.delete(listener) }

function apply() {
  const root = document.documentElement
  applying = true
  try {
    // Retire les surcharges pour lire les vraies valeurs du thème actif.
    for (const name of OVERRIDABLE) root.style.removeProperty(name)
    for (const flag of FLAGS) root.removeAttribute(flag)
    const computed = getComputedStyle(root)
    const base = Object.fromEntries(COLOR_VARS.map(name => [name, computed.getPropertyValue(name).trim()]))
    const { vars, flags } = computeOverrides(tuning, base)
    for (const [name, value] of Object.entries(vars)) root.style.setProperty(name, value)
    for (const [flag, value] of Object.entries(flags)) root.setAttribute(flag, value)
  } finally { applying = false }
}

export function setTuning(next) {
  tuning = sanitizeTuning(next)
  try {
    if (Object.keys(tuning).length) localStorage.setItem(STORAGE_KEY, JSON.stringify(tuning))
    else localStorage.removeItem(STORAGE_KEY)
  } catch { /* Stockage indisponible : les réglages restent valables pour la session. */ }
  apply()
  listeners.forEach(listener => listener(tuning))
}

export function initDesignTuning() {
  tuning = loadTuning()
  apply()
  // Quand le thème change (sélecteur des paramètres ou panneau), les couleurs de base changent : on recalcule.
  new MutationObserver(() => { if (!applying) apply() }).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
}
