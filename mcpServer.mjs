#!/usr/bin/env node
// Serveur MCP (stdio) livré avec l'appli : permet à un agent de créer des thèmes de karaoké.
// Les thèmes sont écrits dans custom-themes/ puis servis par GET /api/themes.
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { z } from 'zod'
import {
  BUILTIN_THEMES, THEME_SCHEMA_HELP, contrastRatio, deleteTheme, listThemes, saveTheme, themeToCss, validateTheme,
} from './themeStore.mjs'

const server = new McpServer({ name: 'karaoke-themes', version: '1.0.0' })
const text = value => ({ content: [{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value, null, 2) }] })
const failure = value => ({ ...text(value), isError: true })

const themeInput = z.object({
  id: z.string().describe('Identifiant court en minuscules, chiffres et tirets'),
  name: z.string().describe('Nom affiché'),
  colors: z.record(z.string(), z.string()).describe('Couleurs : bg, primary, primaryText, secondary, tertiary, text (hex) + options'),
  background: z.any().optional().describe('Fond optionnel : { kind, angle?, stops: [{ color, at }] }'),
  font: z.string().optional().describe('outfit | inter | serif | mono | rounded'),
})

server.registerTool('get_theme_schema', {
  description: 'Décrit le format exact d’un thème de karaoké, les polices autorisées et les thèmes intégrés. À lire avant de créer un thème.',
}, async () => text({ schema: THEME_SCHEMA_HELP, builtinThemes: BUILTIN_THEMES }))

server.registerTool('list_themes', {
  description: 'Liste les thèmes personnalisés déjà enregistrés.',
}, async () => text({ builtin: BUILTIN_THEMES, custom: await listThemes() }))

server.registerTool('validate_theme', {
  description: 'Vérifie un thème (format, contrastes) sans l’enregistrer. Retourne les erreurs, avertissements et le CSS généré.',
  inputSchema: themeInput.shape,
}, async args => {
  const result = validateTheme(args)
  return result.ok ? text({ ok: true, warnings: result.warnings, css: themeToCss(result.theme) }) : failure({ ok: false, errors: result.errors, warnings: result.warnings })
})

server.registerTool('save_theme', {
  description: 'Valide puis enregistre un thème. Il apparaît dans Paramètres → Thème Visuel après rechargement de la page.',
  inputSchema: themeInput.shape,
}, async args => {
  const result = await saveTheme(args)
  return result.ok ? text({ ok: true, saved: result.theme.id, warnings: result.warnings }) : failure({ ok: false, errors: result.errors, warnings: result.warnings })
})

server.registerTool('delete_theme', {
  description: 'Supprime un thème personnalisé (les thèmes intégrés ne peuvent pas être supprimés).',
  inputSchema: { id: z.string() },
}, async ({ id }) => (await deleteTheme(id)) ? text({ ok: true, deleted: id }) : failure({ ok: false, error: `Thème « ${id} » introuvable.` }))

server.registerTool('check_contrast', {
  description: 'Calcule le ratio de contraste WCAG entre deux couleurs hexadécimales.',
  inputSchema: { foreground: z.string(), background: z.string() },
}, async ({ foreground, background }) => {
  const hex = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i
  if (!hex.test(foreground) || !hex.test(background)) return failure('Couleurs hexadécimales attendues.')
  const ratio = contrastRatio(foreground, background)
  return text({ ratio: Number(ratio.toFixed(2)), aa: ratio >= 4.5, aaLargeText: ratio >= 3 })
})

await server.connect(new StdioServerTransport())
