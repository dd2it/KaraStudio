// Registers the service worker and tells the page when a new version is waiting.
// The update is applied only when the user agrees: a song in progress is never cut.
const listeners = new Set()
let waiting = null

const notify = () => listeners.forEach(listener => listener(Boolean(waiting)))

export function onUpdateAvailable(listener) {
  listeners.add(listener)
  listener(Boolean(waiting))
  return () => listeners.delete(listener)
}

export function applyUpdate() {
  if (!waiting) return
  navigator.serviceWorker.addEventListener('controllerchange', () => location.reload(), { once: true })
  waiting.postMessage('skip-waiting')
}

export function registerServiceWorker() {
  if (!('serviceWorker' in navigator) || !window.isSecureContext) return
  const base = import.meta.env.BASE_URL
  window.addEventListener('load', async () => {
    try {
      const registration = await navigator.serviceWorker.register(`${base}sw.js`, { scope: base })
      const track = worker => {
        worker?.addEventListener('statechange', () => {
          if (worker.state === 'installed' && navigator.serviceWorker.controller) { waiting = worker; notify() }
        })
      }
      if (registration.waiting && navigator.serviceWorker.controller) { waiting = registration.waiting; notify() }
      registration.addEventListener('updatefound', () => track(registration.installing))
      // Long evenings: look for a new version every 30 minutes and when the app comes back.
      setInterval(() => void registration.update().catch(() => {}), 30 * 60000)
      document.addEventListener('visibilitychange', () => { if (!document.hidden) void registration.update().catch(() => {}) })
    } catch { /* The app works without offline support. */ }
  })
}
