import { useEffect, useRef, useState } from 'react'
import { completeSpotifyLogin } from '../spotifyAuth.mjs'

// Page shown when Spotify sends the browser back after the login.
export default function SpotifyCallback({ onDone }) {
  const [result, setResult] = useState(null)
  const started = useRef(false)

  useEffect(() => {
    if (started.current) return
    started.current = true
    const search = location.search
    // The code is single use: take it out of the address right away.
    history.replaceState(null, '', location.pathname)
    completeSpotifyLogin({
      search,
      storage: sessionStorage,
      pendingStorage: localStorage,
      origin: location.origin,
      fallback: `${import.meta.env.BASE_URL}?action=edit`,
    }).then(outcome => {
      setResult(outcome)
      // Success: go back where the login started, after a short confirmation.
      if (outcome.ok) setTimeout(() => location.replace(outcome.returnUrl), 1200)
    })
  }, [])

  return (
    <main className="main-menu-container spotify-callback" aria-live="polite">
      <div className="bg-glow" />
      <section className="menu-content glass-panel" style={{ padding: 'clamp(18px, 4vw, 40px)', borderRadius: '2rem', maxWidth: 560 }}>
        <h1 className="neon-title" style={{ fontSize: '2rem' }}>Spotify</h1>
        {!result && <p role="status">Connexion à Spotify en cours…</p>}
        {result?.ok && <p role="status">✓ {result.message} Retour à votre page…</p>}
        {result && !result.ok && <>
          <p role="alert">{result.message}</p>
          <p style={{ opacity: 0.8, fontSize: '0.9rem' }}>
            Si Spotify affiche « Invalid redirect URI », copiez l’adresse indiquée dans Paramètres → Spotify Connect dans votre tableau de bord Spotify Developer.
          </p>
          <div className="button-group">
            <button className="neon-btn primary-btn" type="button" onClick={() => location.replace(result.returnUrl)}>Revenir et réessayer</button>
            <button className="neon-btn outline-btn" type="button" onClick={() => onDone?.('settings')}>Paramètres</button>
            <button className="neon-btn outline-btn" type="button" onClick={() => onDone?.('menu')}>Menu</button>
          </div>
        </>}
      </section>
    </main>
  )
}
