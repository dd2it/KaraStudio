import { isSameOrigin } from './requestOrigin.mjs'
import { createNextcloudStore } from './nextcloud.mjs'
import { hassConfig, callHass } from './homeAssistant.mjs'

// Song search without Home Assistant: local libraries first, then LRCLIB directly.
// Spotify is searched by the browser (it holds the user's token); see src/searchMerge.mjs.
const USER_AGENT = 'KaraStudio (https://github.com/dd2it/KaraStudio)'
const LRCLIB_URL = 'https://lrclib.net/api/search'
const CACHE_TTL = 60000
const CACHE_MAX = 30
const TIMEOUT = 12000

export const normalized = value => String(value ?? '').normalize('NFKD').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')

// Library titles are stored as "Titre — Artiste": split them back for display.
export function splitTitle(value) {
  const text = String(value ?? '')
  const index = text.lastIndexOf(' — ')
  return index > 0 ? { title: text.slice(0, index), artist: text.slice(index + 3) } : { title: text, artist: '' }
}

export function localMatches(projects, query, provider) {
  const terms = String(query).split(/\s+/).map(normalized).filter(Boolean)
  if (!terms.length) return []
  return projects
    .filter(item => /^[a-f0-9]{32}$/.test(item?.id || '') && terms.every(term => normalized(item.title).includes(term)))
    .slice(0, 20)
    .map(item => ({
      project_id: item.id, ...splitTitle(item.title), provider,
      badges: ['Projet existant', 'Paroles synchronisées', item.source === 'spotify' ? 'Spotify' : 'Audio local'],
    }))
}

export function lrclibResults(lyrics, query = '') {
  const terms = String(query).split(/\s+/).map(normalized).filter(Boolean)
  const results = (Array.isArray(lyrics) ? lyrics : [])
    .filter(item => item && Number.isSafeInteger(item.id) && (item.syncedLyrics || item.plainLyrics))
    .slice(0, 20)
    .map(item => ({
      title: String(item.trackName || ''), artist: String(item.artistName || ''), lyrics_id: item.id,
      duration: Number(item.duration) || 0,
      badges: ['LRCLIB', item.syncedLyrics ? 'Paroles synchronisées' : 'Paroles seules'],
    }))
  const whole = normalized(query)
  const rank = item => {
    const haystack = normalized(`${item.title} ${item.artist}`)
    return [whole && haystack.includes(whole) ? 0 : 1, -terms.filter(term => haystack.includes(term)).length, item.badges.includes('Paroles synchronisées') ? 0 : 1]
  }
  return results.map((item, index) => ({ item, index, key: rank(item) })).sort((a, b) => {
    for (let i = 0; i < 3; i++) if (a.key[i] !== b.key[i]) return a.key[i] - b.key[i]
    return a.index - b.index
  }).map(entry => entry.item).slice(0, 30)
}

const LIBRARY_TIMEOUT = 5000

export function registerSearch(app, { fetcher = fetch, now = Date.now, env = process.env, store = createNextcloudStore({ env, fetcher }) } = {}) {
  const cache = new Map()
  let cooldownUntil = 0

  const fromNextcloud = async (query, messages) => {
    try { return localMatches(await store.list(), query, 'nextcloud') } catch (error) {
      if (error.status !== 503) messages.push('Nextcloud est indisponible : la bibliothèque n’a pas été consultée.')
      return []
    }
  }
  const fromHomeAssistant = async (query, messages) => {
    let config
    try { config = hassConfig(env) } catch { return [] }
    try {
      const result = await callHass({ ...config, url: `${config.url}/projects` }, {}, fetcher)
      if (!Array.isArray(result.projects)) throw new Error('Invalid library')
      return localMatches(result.projects, query, 'home-assistant')
    } catch {
      messages.push('Home Assistant est indisponible : la bibliothèque n’a pas été consultée.')
      return []
    }
  }

  const fromLrclib = async (query, messages) => {
    const key = query.toLowerCase()
    const cached = cache.get(key)
    if (cached && cached.until > now()) return cached.results
    if (cooldownUntil > now()) { messages.push('LRCLIB : limite temporaire atteinte, réessayez plus tard.'); return [] }
    try {
      const response = await fetcher(`${LRCLIB_URL}?${new URLSearchParams({ q: query })}`, {
        headers: { 'User-Agent': USER_AGENT }, signal: AbortSignal.timeout(TIMEOUT),
      })
      if (response.status === 429) {
        const wait = Number(response.headers?.get?.('retry-after'))
        cooldownUntil = now() + Math.max(30, Number.isFinite(wait) ? wait : 60) * 1000
        messages.push('LRCLIB : limite temporaire atteinte, réessayez plus tard.')
        return []
      }
      if (!response.ok) throw new Error('LRCLIB')
      const results = lrclibResults(await response.json(), query)
      if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value)
      cache.set(key, { until: now() + CACHE_TTL, results })
      return results
    } catch {
      messages.push('LRCLIB est indisponible ou limité. Réessayez plus tard.')
      return []
    }
  }

  app.get('/api/search', async (request, response) => {
    if (!isSameOrigin(request)) return response.status(403).json({ error: 'Origine non autorisée.' })
    response.set('Cache-Control', 'no-store')
    const query = typeof request.query.q === 'string' ? request.query.q.trim() : ''
    if (query.length < 2 || query.length > 160) return response.status(400).json({ error: 'Saisissez entre 2 et 160 caractères.' })
    try {
      const messages = []
      // A library that does not answer within 5 s is skipped rather than blocking the search.
      const limited = (name, task) => {
        let timer
        const late = new Promise(resolve => { timer = setTimeout(() => { messages.push(`${name} ne répond pas : la bibliothèque n’a pas été consultée.`); resolve([]) }, LIBRARY_TIMEOUT) })
        return Promise.race([task, late]).finally(() => clearTimeout(timer))
      }
      const [cloud, hass] = await Promise.all([limited('Nextcloud', fromNextcloud(query, messages)), limited('Home Assistant', fromHomeAssistant(query, messages))])
      const local = [...cloud, ...hass]
      if (local.length && request.query.catalog !== '1') {
        return response.json({ results: local, messages: [...messages, 'Projet trouvé dans votre bibliothèque.'], local: true })
      }
      response.json({ results: [...local, ...await fromLrclib(query, messages)], messages, local: false })
    } catch {
      response.status(500).json({ error: 'La recherche a échoué. Réessayez plus tard.' })
    }
  })
}
