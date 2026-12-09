// Charge les thèmes personnalisés (créés via le serveur MCP) et applique le thème choisi au démarrage.
const STORAGE_KEY = 'karaoke.theme'
const STYLE_ID = 'karaoke-custom-themes'

export async function loadCustomThemes() {
  try {
    const response = await fetch(`${import.meta.env.BASE_URL}api/themes`)
    if (!response.ok) return []
    const { themes, css } = await response.json()
    let style = document.getElementById(STYLE_ID)
    if (!style) { style = document.createElement('style'); style.id = STYLE_ID; document.head.append(style) }
    style.textContent = css || ''
    return themes || []
  } catch { return [] }
}

export async function applyStoredTheme() {
  const stored = localStorage.getItem(STORAGE_KEY)
  const themes = await loadCustomThemes()
  if (stored) document.documentElement.dataset.theme = stored
  return themes
}
