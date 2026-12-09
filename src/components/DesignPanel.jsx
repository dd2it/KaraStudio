import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import { FONTS } from '../../themeFonts.mjs'
import { CONTROLS, SHORTCUT_LABEL } from '../designTuning.mjs'
import { getTuning, setTuning, subscribeTuning } from '../designTuningDom.js'
import { loadCustomThemes } from '../customThemes.js'
import '../designPanel.css'

const BUILTIN = [
  ['neon-futuriste', 'Néon futuriste'], ['glass-morphism', 'Glass morphism'], ['retro', 'Karaoké rétro'],
  ['dark-academia', 'Dark academia'], ['nature', 'Nature'],
]
const FONT_LABELS = { outfit: 'Outfit', inter: 'Inter', serif: 'Serif', mono: 'Monospace', rounded: 'Arrondie' }
const THEME_KEY = 'karaoke.theme'

// Le plein écran n'affiche que le sous-arbre de l'élément plein écran : le panneau doit s'y loger.
const currentTheme = () => document.documentElement.dataset.theme || localStorage.getItem(THEME_KEY) || 'neon-futuriste'
const portalTarget = () => document.fullscreenElement || document.body

export default function DesignPanel() {
  const [open, setOpen] = useState(false)
  const [target, setTarget] = useState(portalTarget)
  const [customThemes, setCustomThemes] = useState([])
  const [theme, setTheme] = useState(() => currentTheme())
  const tuning = useSyncExternalStore(subscribeTuning, getTuning)
  const panelRef = useRef(null)
  const returnFocus = useRef(null)

  const toggle = useCallback(() => { setTheme(currentTheme()); setOpen(value => !value) }, [])

  useEffect(() => {
    const keydown = event => {
      if (event.ctrlKey && event.shiftKey && !event.altKey && !event.metaKey && event.code === 'KeyU') {
        event.preventDefault()
        toggle()
      } else if (event.key === 'Escape' && panelRef.current?.contains(document.activeElement)) {
        event.preventDefault()
        event.stopPropagation()
        setOpen(false)
      }
    }
    const fullscreen = () => setTarget(portalTarget())
    window.addEventListener('keydown', keydown, true)
    document.addEventListener('fullscreenchange', fullscreen)
    return () => { window.removeEventListener('keydown', keydown, true); document.removeEventListener('fullscreenchange', fullscreen) }
  }, [toggle])

  useEffect(() => {
    if (!open) return
    returnFocus.current = document.activeElement
    loadCustomThemes().then(setCustomThemes)
    panelRef.current?.querySelector('input, select')?.focus()
    return () => { if (returnFocus.current instanceof HTMLElement) returnFocus.current.focus({ preventScroll: true }) }
  }, [open])

  if (!open) return null

  const chooseTheme = id => {
    setTheme(id)
    document.documentElement.dataset.theme = id
    localStorage.setItem(THEME_KEY, id)
    window.dispatchEvent(new CustomEvent('karaoke-theme-change', { detail: id }))
  }
  const update = (key, value) => setTuning({ ...tuning, [key]: value })
  const clear = key => setTuning(Object.fromEntries(Object.entries(tuning).filter(([name]) => name !== key)))

  return createPortal(
    <aside ref={panelRef} className="design-panel" role="dialog" aria-label="Réglages visuels">
      <header>
        <h2>Réglages visuels</h2>
        <button type="button" className="design-panel-close" onClick={() => setOpen(false)} aria-label="Fermer le panneau">×</button>
      </header>

      <label className="design-field">
        <span>Thème</span>
        <select value={theme} onChange={event => chooseTheme(event.target.value)}>
          {BUILTIN.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
          {customThemes.length > 0 && <optgroup label="Mes thèmes">{customThemes.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</optgroup>}
        </select>
      </label>

      {CONTROLS.map(control => {
        const modified = tuning[control.key] !== undefined
        const value = tuning[control.key] ?? control.initial
        const id = `design-${control.key}`
        return (
          <div className="design-field" key={control.key}>
            <div className="design-field-head">
              <label htmlFor={id}>{control.label}</label>
              <output htmlFor={id}>{value}{control.unit}</output>
              <button type="button" className="design-reset" disabled={!modified} onClick={() => clear(control.key)} aria-label={`Réinitialiser : ${control.label}`}>↺</button>
            </div>
            <input id={id} type="range" min={control.min} max={control.max} step={control.step} value={value}
              onChange={event => update(control.key, Number(event.target.value))} />
          </div>
        )
      })}

      <label className="design-field">
        <span>Police</span>
        <select value={tuning.font ?? ''} onChange={event => event.target.value ? update('font', event.target.value) : clear('font')}>
          <option value="">Celle du thème</option>
          {Object.keys(FONTS).map(key => <option key={key} value={key}>{FONT_LABELS[key] ?? key}</option>)}
        </select>
      </label>

      <footer>
        <button type="button" className="design-reset-all" disabled={!Object.keys(tuning).length} onClick={() => setTuning({})}>Tout réinitialiser</button>
        <small>{SHORTCUT_LABEL} pour afficher / masquer</small>
      </footer>
    </aside>,
    target,
  )
}
