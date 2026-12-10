import { defineConfig, loadEnv } from 'vite'
import process from 'node:process'
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import react from '@vitejs/plugin-react'
import { karaokeDiscoveryPlugin } from './networkDiscovery.mjs'

// Public hosts behind the HTTPS reverse proxy: PUBLIC_ORIGIN (also editable in Settings) plus
// PUBLIC_HOSTS (comma separated) from the server's .env; restart Vite after changing them.
function publicHostsFrom(env) {
  const hosts = new Set()
  for (const value of [env.PUBLIC_ORIGIN, ...(env.PUBLIC_HOSTS || env.EXTRA_PUBLIC_HOSTS || '').split(',')]) {
    try { if (value?.trim()) hosts.add(new URL(value.includes('://') ? value.trim() : `https://${value.trim()}`).hostname) } catch { /* Ignore invalid entries. */ }
  }
  return [...hosts]
}

function apiProxy(publicHosts) {
  return {
    target: 'http://127.0.0.1:8787',
    rewrite: path => path.replace(/^\/dev(?=\/)/, ''),
    configure(proxy) {
      proxy.on('proxyReq', (proxyRequest, request) => {
        // Preserve the API's same-origin check across this known HTTPS terminator.
        const host = request.headers.host
        if (publicHosts.includes(host) && request.headers.origin === `https://${host}`) {
          proxyRequest.setHeader('Origin', `http://${host}`)
        }
      })
    },
  }
}

function reverseProxyPrefix(publicHosts) {
  const configure = server => {
    const restorePrefix = request => {
      // The /dev reverse proxy strips its prefix before forwarding to Vite.
      if (publicHosts.includes(request.headers.host) && request.url?.startsWith('/') &&
          request.url !== '/dev' && !request.url.startsWith('/dev/')) request.url = `/dev${request.url}`
    }
    server.middlewares.use((request, _response, next) => { restorePrefix(request); next() })
    server.httpServer?.prependListener('upgrade', restorePrefix)
  }
  return { name: 'karaoke-reverse-proxy-prefix', configureServer: configure, configurePreviewServer: configure }
}

// Stamps the service worker with this build's version and its files, so phones update cleanly.
function serviceWorkerVersion() {
  let files = []
  let outDir = 'dist'
  return {
    name: 'karaoke-service-worker-version',
    apply: 'build',
    configResolved(config) { outDir = config.build.outDir },
    generateBundle(_options, bundle) {
      files = Object.keys(bundle).filter(name => name.startsWith('assets/') && /\.(js|css)$/.test(name)).sort()
    },
    writeBundle() {
      const path = join(outDir, 'sw.js')
      const version = createHash('sha256').update(files.join('|')).digest('hex').slice(0, 12)
      const source = readFileSync(path, 'utf8')
        .replace("const VERSION = 'dev'", `const VERSION = '${version}'`)
        .replace('const PRECACHE = []', `const PRECACHE = ${JSON.stringify(files)}`)
      writeFileSync(path, source)
    },
  }
}

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  const publicHosts = publicHostsFrom({ ...loadEnv(mode, process.cwd(), ''), ...process.env })
  const proxy = apiProxy(publicHosts)
  return {
    base: '/dev/',
    plugins: [reverseProxyPrefix(publicHosts), react(), karaokeDiscoveryPlugin(), serviceWorkerVersion()],
    preview: { host: '0.0.0.0', allowedHosts: publicHosts },
    server: {
      host: '0.0.0.0',
      // Compiles the first page while the browser opens, instead of on its first request.
      warmup: { clientFiles: ['./src/main.jsx', './src/components/MainMenu.jsx'] },
      allowedHosts: publicHosts,
      proxy: {
        '/dev/api': proxy,
        '/api': proxy,
      },
    },
  }
})
