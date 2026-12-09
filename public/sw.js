// Karaoké service worker. Never caches the API (/api/), Spotify or other sites:
// parties, quizzes and scores are always live. VERSION and PRECACHE are filled in by the build.
const VERSION = 'dev'
const PRECACHE = []
const CACHE = `karaoke-${VERSION}`
const scope = new URL(self.registration.scope)
const shell = new URL('./', scope).href
const offline = new URL('offline.html', scope).href

self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE).then(cache => cache.addAll([offline, ...PRECACHE.map(path => new URL(path, scope).href)])))
})

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) if (key.startsWith('karaoke-') && key !== CACHE) await caches.delete(key)
    await self.clients.claim()
  })())
})

// The page asks for the new version once the user agrees (« Mettre à jour »).
self.addEventListener('message', event => { if (event.data === 'skip-waiting') self.skipWaiting() })

self.addEventListener('fetch', event => {
  const { request } = event
  const url = new URL(request.url)
  if (request.method !== 'GET' || url.origin !== scope.origin || !url.href.startsWith(scope.href)) return
  if (url.pathname.includes('/api/')) return

  // Pages: always the network (fresh code, query strings such as ?tv=); cached shell or offline page otherwise.
  if (request.mode === 'navigate') {
    event.respondWith((async () => {
      try {
        const response = await fetch(request)
        if (response.ok && VERSION !== 'dev') (await caches.open(CACHE)).put(shell, response.clone())
        return response
      } catch {
        return (await caches.match(shell)) || (await caches.match(offline)) || Response.error()
      }
    })())
    return
  }

  // Built files carry a hash in their name: cache first, they never change.
  if (url.pathname.includes('/assets/') || url.pathname.includes('/icons/')) {
    event.respondWith((async () => {
      const cached = await caches.match(request)
      if (cached) return cached
      const response = await fetch(request)
      if (response.ok && VERSION !== 'dev') (await caches.open(CACHE)).put(request, response.clone())
      return response
    })())
  }
})
