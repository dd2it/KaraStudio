import { useEffect, useState } from 'react'
import { loadCustomThemes } from '../customThemes.js'

const themes = [
  { id: 'neon-futuriste', name: 'Néon futuriste' },
  { id: 'glass-morphism', name: 'Glass morphism' },
  { id: 'retro', name: 'Karaoké rétro' },
  { id: 'dark-academia', name: 'Dark academia' },
  { id: 'nature', name: 'Nature' },
]

const storageKey = 'karaoke.theme'
const defaultTheme = 'neon-futuriste'

function applyTheme(theme) {
  document.documentElement.dataset.theme = theme
  localStorage.setItem(storageKey, theme)
}

export default function ThemeSelector() {
  const [selectedTheme, setSelectedTheme] = useState(() => localStorage.getItem(storageKey) || defaultTheme)

  const [customThemes, setCustomThemes] = useState([])

  useEffect(() => { loadCustomThemes().then(setCustomThemes) }, [])
  useEffect(() => { applyTheme(selectedTheme) }, [selectedTheme])
  // Le panneau Ctrl+Maj+U peut changer le thème : on suit.
  useEffect(() => {
    const follow = (event: Event) => setSelectedTheme((event as CustomEvent<string>).detail)
    window.addEventListener('karaoke-theme-change', follow)
    return () => window.removeEventListener('karaoke-theme-change', follow)
  }, [])

  return (
    <div className="theme-selector">
      <label htmlFor="theme-select">Choisir un thème</label>
      <small>Astuce : Ctrl+Maj+U ouvre les réglages visuels (couleurs, arrondi, flou, texte) sur n’importe quel écran.</small>
      <select
        id="theme-select"
        value={selectedTheme}
        onChange={event => setSelectedTheme(event.target.value)}
        className="theme-select"
      >
        {themes.map(theme => <option key={theme.id} value={theme.id}>{theme.name}</option>)}
        {customThemes.length > 0 && (
          <optgroup label="Mes thèmes">
            {customThemes.map(theme => <option key={theme.id} value={theme.id}>{theme.name}</option>)}
          </optgroup>
        )}
      </select>
    </div>
  )
}