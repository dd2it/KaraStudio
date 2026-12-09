import { useEffect, useState } from 'react'
import { normalizePublicOrigin } from './publicKaraokeUrl.mjs'
import { validClientId } from './spotifyAuth.mjs'

// Public, non-secret server settings shared by every device (TV, phones, PC).
const empty = { publicOrigin: '', spotifyClientId: '' }
let cached = null
let pending = null

const pick = data => ({
  publicOrigin: normalizePublicOrigin(data?.publicOrigin),
  spotifyClientId: validClientId(data?.spotifyClientId) ? data.spotifyClientId : '',
})

function loadServerConfig() {
  pending ??= fetch(`${import.meta.env.BASE_URL}api/config`)
    .then(response => response.ok ? response.json() : {})
    .then(data => { cached = pick(data); return cached })
    .catch(() => { pending = null; return empty })
  return pending
}

// { ready, publicOrigin, spotifyClientId }; values are '' while loading,
// when unset or when the API is unreachable.
export function useServerConfig() {
  const [config, setConfig] = useState(() => cached ?? empty)
  const [ready, setReady] = useState(() => cached !== null)
  useEffect(() => {
    if (cached !== null) return
    let active = true
    loadServerConfig().then(value => { if (active) { setConfig(value); setReady(true) } })
    return () => { active = false }
  }, [])
  return { ready, ...config }
}

// Public origin configured on the server (PUBLIC_ORIGIN); links fall back to the page's origin.
export default function usePublicOrigin() {
  const { ready, publicOrigin } = useServerConfig()
  return { origin: publicOrigin, ready }
}

// Lets the settings page refresh the cache after saving.
export function setCachedServerConfig(data) {
  cached = pick(data)
  pending = Promise.resolve(cached)
}
