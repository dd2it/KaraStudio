// Merge Spotify tracks (searched by the browser) with LRCLIB lyrics, like the former Home Assistant catalog_matches.
const normalized = value => String(value ?? '').normalize('NFKD').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')

export function validSpotifyToken(raw, now = Date.now()) {
  try {
    const token = JSON.parse(raw)
    return typeof token?.access === 'string' && token.access && Number(token.expires) > now + 5000 ? token.access : null
  } catch { return null }
}

export function mergeSpotify(results, tracks, query = '') {
  const local = results.filter(item => item.project_id)
  const lyrics = results.filter(item => !item.project_id && Number.isSafeInteger(item.lyrics_id))
  const used = new Set(), merged = []
  for (const track of (Array.isArray(tracks) ? tracks : []).slice(0, 10)) {
    if (!/^[A-Za-z0-9]{22}$/.test(track?.id || '') || !track.name) continue
    const artists = Array.isArray(track.artists) ? track.artists.map(a => a?.name).filter(Boolean) : []
    const names = new Set(artists.map(normalized))
    const seconds = (Number(track.duration_ms) || 0) / 1000
    const match = lyrics
      .filter(item => !used.has(item.lyrics_id) && normalized(item.title) === normalized(track.name) && names.has(normalized(item.artist)) && Math.abs((item.duration || 0) - seconds) <= 2)
      .sort((a, b) => Number(!a.badges.includes('Paroles synchronisées')) - Number(!b.badges.includes('Paroles synchronisées')) || Math.abs((a.duration || 0) - seconds) - Math.abs((b.duration || 0) - seconds))[0]
    const badges = ['Spotify']
    if (match) { used.add(match.lyrics_id); badges.push(match.badges.includes('Paroles synchronisées') ? 'Paroles synchronisées' : 'Paroles seules') } else badges.push('Paroles non trouvées')
    merged.push({ title: track.name, artist: artists.join(', '), spotify_id: track.id, lyrics_id: match ? match.lyrics_id : null, badges })
  }
  for (const item of lyrics) if (!used.has(item.lyrics_id)) merged.push(item)
  const terms = String(query).split(/\s+/).map(normalized).filter(Boolean), whole = normalized(query)
  const rank = item => {
    const haystack = normalized(`${item.title} ${item.artist}`)
    return [whole && haystack.includes(whole) ? 0 : 1, -terms.filter(term => haystack.includes(term)).length, item.badges.includes('Paroles synchronisées') ? 0 : 1]
  }
  if (query) {
    const keyed = merged.map((item, index) => ({ item, index, key: rank(item) }))
    keyed.sort((a, b) => a.key[0] - b.key[0] || a.key[1] - b.key[1] || a.key[2] - b.key[2] || a.index - b.index)
    merged.splice(0, merged.length, ...keyed.map(entry => entry.item))
  }
  return [...local, ...merged.slice(0, 30)]
}
