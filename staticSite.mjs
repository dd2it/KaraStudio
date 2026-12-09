import express from 'express'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('.', import.meta.url))
export const siteDir = join(root, 'dist')

// The site lives under /dev/ (Vite base). A reverse proxy may forward /dev/... as is or strip it:
// both forms reach the same API and files.
export function stripBase(app) {
  app.use((request, _response, next) => {
    if (request.url === '/dev') request.url = '/'
    else if (request.url.startsWith('/dev/')) request.url = request.url.slice(4)
    next()
  })
}

// Serves the built site (npm run build) so the server runs alone, without Vite.
export function registerStaticSite(app, dir = siteDir) {
  if (!existsSync(join(dir, 'index.html'))) return false
  app.use(express.static(dir, {
    index: false,
    setHeaders(response, path) {
      if (/[\\/]assets[\\/]/.test(path)) response.set('Cache-Control', 'public, max-age=31536000, immutable')
      else response.set('Cache-Control', 'no-cache') // sw.js, manifest, icons: always revalidated
    },
  }))
  // Single-page app: every page address (?action=tv, ?tv=CODE…) gets index.html.
  app.get(/^(?!\/api\/).*/, (request, response, next) => {
    if (!request.accepts('html')) return next()
    response.set('Cache-Control', 'no-cache').sendFile(join(dir, 'index.html'))
  })
  return true
}
