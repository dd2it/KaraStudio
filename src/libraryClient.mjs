// Saved songs from every configured storage (Nextcloud first, then Home Assistant).
// A storage that is simply not configured stays silent.
export const PROVIDERS = [['nextcloud', 'Nextcloud'], ['home-assistant', 'Home Assistant']]
export const validProvider = value => PROVIDERS.some(([id]) => id === value) ? value : 'home-assistant'

export async function fetchLibrary(base, { signal, fetchApi = globalThis.fetch } = {}) {
  const results = await Promise.all(PROVIDERS.map(async ([provider, label]) => {
    try {
      const response = await fetchApi(`${base}api/${provider}/projects`, { signal })
      const data = await response.json().catch(() => ({}))
      if (response.status === 503 && /^Ajoutez /.test(data.error || '')) return { songs: [], notConfigured: true }
      if (!response.ok) throw new Error(data.error || `Impossible de charger la bibliothèque ${label}.`)
      if (!Array.isArray(data.projects)) throw new Error('Réponse de la bibliothèque invalide.')
      return { songs: data.projects.map(song => ({ ...song, provider, label })) }
    } catch (error) {
      if (signal?.aborted) throw error
      return { songs: [], error: `${label} : ${error.message}` }
    }
  }))
  const problems = results.filter(item => item.error).map(item => item.error)
  return {
    songs: results.flatMap(item => item.songs),
    error: problems.join(' '),
    notConfigured: results.every(item => item.notConfigured),
  }
}
