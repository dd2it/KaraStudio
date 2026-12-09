// Mise en scène (« stage ») d'un niveau : photos de fond, flashs, lumières… synchronisés sur la musique.
// Format JSON borné, jamais de CSS ni de JS libre. Stocké dans le niveau sous la clé `stage`.
// Logique pure (sans DOM) : partagée par l'éditeur, le lecteur, le serveur IA et les tests.

export const STAGE_LIMITS = {
  maxCues: 300, maxImages: 12, maxImageChars: 700_000, maxTotalImageChars: 5_000_000, maxTime: 6 * 3600,
  maxStrobeRate: 3, // WCAG 2.3.1 : jamais plus de 3 flashs par seconde.
}

const HEX = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i
const IMAGE_ID = /^img-[a-z0-9]{3,12}$/
const DATA_URL = /^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/

export const CUE_TYPES = {
  background: { label: 'Fond (photo ou dégradé)' },
  flash: { label: 'Flash' },
  strobe: { label: 'Stroboscope doux' },
  wash: { label: 'Lumière colorée' },
  shake: { label: 'Tremblement' },
  vignette: { label: 'Vignette' },
}
export const BACKGROUND_MOTIONS = { 'zoom-in': 'Zoom avant lent', 'zoom-out': 'Zoom arrière lent', drift: 'Dérive', none: 'Fixe' }

// Récepteurs Cast anciens (Chrome 79) : pas d'Object.hasOwn ni de Array.at.
const has = (object, key) => Object.prototype.hasOwnProperty.call(object, key)
const clamp = (value, min, max) => Math.min(max, Math.max(min, value))
const num = (value, fallback, min, max, name) => {
  if (value === undefined || value === null) return fallback
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) throw new Error(`${name} : nombre entre ${min} et ${max} attendu.`)
  return Math.round(value * 1000) / 1000
}
const color = (value, fallback, name) => {
  if (value === undefined) return fallback
  if (typeof value !== 'string' || !HEX.test(value.trim())) throw new Error(`${name} : couleur hexadécimale attendue.`)
  return value.trim().toLowerCase()
}

/** Valeurs par défaut d'un nouveau repère, utilisées par l'éditeur. */
export function defaultCue(type, at = 0) {
  const base = { type, at: Math.round(at * 100) / 100 }
  switch (type) {
    case 'background': return { ...base, gradient: { from: '#1b1050', to: '#05060f', angle: 160 }, fade: 1.5, dim: 0.45, blur: 0, motion: 'zoom-in' }
    case 'flash': return { ...base, color: '#ffffff', intensity: 0.8, duration: 0.35 }
    case 'strobe': return { ...base, color: '#ffffff', intensity: 0.45, duration: 2, rate: 2 }
    case 'wash': return { ...base, color: '#ff2e93', intensity: 0.3, duration: 4 }
    case 'shake': return { ...base, amplitude: 6, duration: 1 }
    case 'vignette': return { ...base, intensity: 0.6, duration: 6 }
    default: throw new Error(`Type de repère inconnu : ${type}.`)
  }
}

/** Valide et normalise un repère. Lève une Error en français si invalide. */
export function normalizeCue(raw, imageIds = new Set()) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('Repère invalide.')
  if (!has(CUE_TYPES, raw.type)) throw new Error(`Type de repère inconnu : ${String(raw.type).slice(0, 30)}.`)
  const at = num(raw.at, undefined, 0, STAGE_LIMITS.maxTime, 'at')
  if (at === undefined) throw new Error('at : instant obligatoire (secondes).')
  const type = raw.type
  switch (type) {
    case 'background': {
      const cue = { type, at, fade: num(raw.fade, 1.5, 0, 10, 'fade'), dim: num(raw.dim, 0.45, 0, 0.9, 'dim'),
        blur: num(raw.blur, 0, 0, 24, 'blur'), motion: raw.motion === undefined ? 'zoom-in' : raw.motion }
      if (!has(BACKGROUND_MOTIONS, cue.motion)) throw new Error('motion : zoom-in, zoom-out, drift ou none.')
      const sources = ['image', 'gradient', 'clear'].filter(key => raw[key] !== undefined)
      if (sources.length !== 1) throw new Error('Fond : exactement une source parmi image, gradient ou clear.')
      if (raw.image !== undefined) {
        if (typeof raw.image !== 'string' || !imageIds.has(raw.image)) throw new Error('image : photo inconnue dans la bibliothèque du niveau.')
        cue.image = raw.image
      } else if (raw.gradient !== undefined) {
        const g = raw.gradient
        if (!g || typeof g !== 'object') throw new Error('gradient : { from, to, angle } attendu.')
        cue.gradient = { from: color(g.from, undefined, 'gradient.from'), to: color(g.to, undefined, 'gradient.to'), angle: num(g.angle, 160, 0, 360, 'gradient.angle') }
        if (!cue.gradient.from || !cue.gradient.to) throw new Error('gradient : from et to obligatoires.')
      } else {
        if (raw.clear !== true) throw new Error('clear : true attendu.')
        cue.clear = true
      }
      return cue
    }
    case 'flash': return { type, at, color: color(raw.color, '#ffffff', 'color'), intensity: num(raw.intensity, 0.8, 0.1, 1, 'intensity'), duration: num(raw.duration, 0.35, 0.1, 2, 'duration') }
    case 'strobe': return { type, at, color: color(raw.color, '#ffffff', 'color'), intensity: num(raw.intensity, 0.45, 0.1, 0.8, 'intensity'),
      duration: num(raw.duration, 2, 0.5, 8, 'duration'), rate: num(raw.rate, 2, 1, STAGE_LIMITS.maxStrobeRate, 'rate') }
    case 'wash': return { type, at, color: color(raw.color, '#ff2e93', 'color'), intensity: num(raw.intensity, 0.3, 0.05, 0.6, 'intensity'), duration: num(raw.duration, 4, 0.5, 30, 'duration') }
    case 'shake': return { type, at, amplitude: num(raw.amplitude, 6, 1, 16, 'amplitude'), duration: num(raw.duration, 1, 0.2, 4, 'duration') }
    default: return { type, at, intensity: num(raw.intensity, 0.6, 0.1, 1, 'intensity'), duration: num(raw.duration, 6, 0.5, 30, 'duration') }
  }
}

export function validateImages(raw) {
  if (raw === undefined) return {}
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('Bibliothèque de photos invalide.')
  const entries = Object.entries(raw)
  if (entries.length > STAGE_LIMITS.maxImages) throw new Error(`Au plus ${STAGE_LIMITS.maxImages} photos par niveau.`)
  let total = 0
  for (const [id, data] of entries) {
    if (!IMAGE_ID.test(id) || typeof data !== 'string' || !DATA_URL.test(data)) throw new Error('Photo invalide (JPEG, PNG ou WebP attendu).')
    if (data.length > STAGE_LIMITS.maxImageChars) throw new Error('Photo trop lourde : réduisez-la avant de l’ajouter.')
    total += data.length
  }
  if (total > STAGE_LIMITS.maxTotalImageChars) throw new Error('Photos trop lourdes au total pour un seul niveau.')
  return Object.fromEntries(entries)
}

/** Valide un objet `stage` complet. Retourne null s'il est vide. Lève une Error si invalide. */
export function validateStage(raw) {
  if (raw === undefined || raw === null) return null
  if (typeof raw !== 'object' || Array.isArray(raw)) throw new Error('La mise en scène doit être un objet.')
  const images = validateImages(raw.images)
  if (raw.cues !== undefined && (!Array.isArray(raw.cues) || raw.cues.length > STAGE_LIMITS.maxCues)) throw new Error(`Au plus ${STAGE_LIMITS.maxCues} repères de mise en scène.`)
  const ids = new Set(Object.keys(images))
  const cues = (raw.cues || []).map((cue, index) => {
    try { return normalizeCue(cue, ids) } catch (error) { throw new Error(`Mise en scène, repère ${index + 1} : ${error.message}`) }
  }).sort((a, b) => a.at - b.at)
  return cues.length || Object.keys(images).length ? { images, cues } : null
}

/** Lit la mise en scène d'un niveau JSON (texte ou objet). Retourne null si absente ; lève si invalide. */
export function parseStage(source) {
  let data = source
  if (typeof source === 'string') { try { data = JSON.parse(source) } catch { return null } }
  return validateStage(data?.stage)
}

/** Propositions (IA) : garde les repères valides, ignore le reste. Pas de photos générées. */
export function sanitizeCues(rawCues, { maxCues = 40, duration = Infinity, imageIds = new Set() } = {}) {
  const cues = []
  let rejected = 0
  for (const raw of Array.isArray(rawCues) ? rawCues : []) {
    if (cues.length >= maxCues) { rejected++; continue }
    try {
      const cue = normalizeCue(raw, imageIds)
      if (cue.at > duration) throw new Error('hors musique')
      cues.push(cue)
    } catch { rejected++ }
  }
  return { cues: cues.sort((a, b) => a.at - b.at), rejected }
}

// --- État à un instant donné ----------------------------------------------------

/**
 * Calcule ce qu'il faut afficher à l'instant `time`.
 * Retourne { backgrounds: [{ cue, opacity, since }], flash, strobe, wash, shake, vignette }.
 * Les effets lumineux sont des intensités 0..1 avec leur couleur ; null si inactifs.
 */
export function stageStateAt(stage, time) {
  const state = { backgrounds: [], flash: null, strobe: null, wash: null, shake: null, vignette: 0 }
  if (!stage?.cues?.length || !Number.isFinite(time)) return state
  const backgrounds = []
  for (const cue of stage.cues) {
    if (cue.at > time) break
    if (cue.type === 'background') { backgrounds.push(cue); continue }
    const elapsed = time - cue.at
    if (elapsed >= cue.duration) continue
    const p = elapsed / cue.duration
    const envelope = Math.min(1, p / 0.2, (1 - p) / 0.3)
    if (cue.type === 'flash') {
      const intensity = cue.intensity * (1 - p) ** 2
      if (!state.flash || intensity > state.flash.intensity) state.flash = { color: cue.color, intensity }
    } else if (cue.type === 'strobe') {
      if ((elapsed * cue.rate) % 1 < 0.5 && (!state.strobe || cue.intensity > state.strobe.intensity)) state.strobe = { color: cue.color, intensity: cue.intensity }
    } else if (cue.type === 'wash') {
      const intensity = cue.intensity * envelope
      if (!state.wash || intensity > state.wash.intensity) state.wash = { color: cue.color, intensity }
    } else if (cue.type === 'shake') {
      const amount = cue.amplitude * (1 - p)
      state.shake = { x: Math.sin(time * 53) * amount, y: Math.sin(time * 71 + 1) * amount }
    } else if (cue.type === 'vignette') {
      state.vignette = Math.max(state.vignette, cue.intensity * envelope)
    }
  }
  const last = backgrounds[backgrounds.length - 1]
  const previous = backgrounds[backgrounds.length - 2]
  if (last) {
    const progress = last.fade > 0 ? clamp((time - last.at) / last.fade, 0, 1) : 1
    if (!last.clear) {
      if (previous && !previous.clear && progress < 1) state.backgrounds.push({ cue: previous, opacity: 1, since: time - previous.at })
      state.backgrounds.push({ cue: last, opacity: progress, since: time - last.at })
    } else if (previous && !previous.clear && progress < 1) {
      state.backgrounds.push({ cue: previous, opacity: 1 - progress, since: time - previous.at })
    }
  }
  return state
}

/** Libellé lisible d'un repère, pour la liste de l'éditeur. */
export const cueLabel = cue => cue.type === 'background'
  ? (cue.clear ? 'Retirer le fond' : cue.image ? 'Photo de fond' : 'Dégradé de fond')
  : CUE_TYPES[cue.type].label
