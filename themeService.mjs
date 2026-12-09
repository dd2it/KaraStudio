import { listThemes, themeToCss } from './themeStore.mjs'

export function registerThemeApi(app) {
  // Lecture seule : l'écriture passe par le serveur MCP (mcpServer.mjs).
  app.get('/api/themes', async (_req, res) => {
    try {
      const themes = await listThemes()
      res.json({ themes: themes.map(theme => ({ id: theme.id, name: theme.name })), css: themes.map(themeToCss).join('\n') })
    } catch (error) {
      res.status(500).json({ error: error.message || 'Impossible de lire les thèmes.' })
    }
  })
}
