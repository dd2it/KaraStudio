import { useEffect, useRef, useState } from 'react'
import PlaySetup from './PlaySetup'
import GuestPhone from './GuestPhone'
import HostPartyPanel from './HostPartyPanel'
import { formatDeviceCode, normalizeDeviceCode } from '../castPair.mjs'
import { claimTv, clearSession, joinParty, loadSession, saveSession } from '../partyClient.mjs'
import { CLIENT_KEY, validClientId } from '../spotifyAuth.mjs'
import { hasSpotifyToken, startSpotifyLogin } from '../spotifyLogin.js'
import { useServerConfig } from '../usePublicOrigin'
import '../party.css'

const base = import.meta.env.BASE_URL
const SKIP_KEY = 'karaoke.spotify.skip'

// Host step right after the scan: Spotify login (or its setup), then back here, linked to the TV.
function HostSpotifyStep({ code, onSkip }) {
  const config = useServerConfig()
  const [busy, setBusy] = useState(false)
  const clientId = localStorage.getItem(CLIENT_KEY) || config.spotifyClientId
  const ready = validClientId(clientId)
  return <main className="phone-link party-phone">
    <h1>Télé {formatDeviceCode(code)} liée ✓</h1>
    <p>Vous êtes la télécommande. Connectez Spotify pour lancer les musiques : vous reviendrez ici, toujours lié à la télé.</p>
    {!config.ready && !ready ? <p role="status">Chargement…</p> : ready
      ? <button className="neon-btn primary-btn" type="button" disabled={busy} onClick={() => { setBusy(true); void startSpotifyLogin(clientId).catch(() => setBusy(false)) }}>
          {busy ? 'Ouverture de Spotify…' : 'Connecter Spotify'}
        </button>
      : <>
          <p>Le Client ID Spotify n’est pas encore configuré sur le serveur.</p>
          <a className="neon-btn primary-btn" href={`${base}?action=settings&tv=${code}`}>Configurer Spotify</a>
        </>}
    <button className="neon-btn outline-btn" type="button" onClick={onSkip}>Continuer sans Spotify</button>
  </main>
}

// First phone to scan the TV code becomes the host remote; the next ones join as guests.
export default function PhoneControl() {
  const params = new URLSearchParams(location.search)
  const code = normalizeDeviceCode(params.get('tv') || params.get('code'))
  const validCode = code.length === 6
  const [session, setSession] = useState(() => validCode ? loadSession(code) : null)
  const [needsNickname, setNeedsNickname] = useState(false)
  const [error, setError] = useState('')
  const [nickname, setNickname] = useState(() => { try { return localStorage.getItem('karaoke.party.nickname') || '' } catch { return '' } })
  const [busy, setBusy] = useState(false)
  const [skipped, setSkipped] = useState(() => { try { return sessionStorage.getItem(SKIP_KEY) === code } catch { return false } })
  const spotifyReady = skipped || hasSpotifyToken()
  // One claim request per code: a re-run effect must not claim twice (the 2nd would see the TV taken).
  const claimRef = useRef(null)

  useEffect(() => {
    if (!validCode || session || needsNickname) return
    let active = true
    if (claimRef.current?.code !== code) claimRef.current = { code, request: claimTv(base, code) }
    claimRef.current.request.then(claim => {
      if (!active) return
      const next = { code, room: claim.room, role: 'host', presenter: claim.presenter }
      saveSession(next)
      setSession(next)
    }).catch(cause => {
      if (!active) return
      if (cause.status === 409 && cause.data?.canJoin) setNeedsNickname(true)
      else setError(cause.message)
    })
    return () => { active = false }
  }, [code, validCode, session, needsNickname])

  const join = async event => {
    event.preventDefault()
    setBusy(true)
    setError('')
    try {
      const guest = await joinParty(base, code, nickname)
      try { localStorage.setItem('karaoke.party.nickname', guest.nickname) } catch { /* Optional. */ }
      const next = { code, room: guest.room, role: 'guest', guestToken: guest.guestToken, guestId: guest.guestId, nickname: guest.nickname }
      saveSession(next)
      setSession(next)
    } catch (cause) { setError(cause.message) } finally { setBusy(false) }
  }
  const leave = () => { clearSession(); setSession(null); setNeedsNickname(true) }
  const restart = () => { clearSession(); claimRef.current = null; setSession(null); setNeedsNickname(false) }

  if (!validCode) return <main className="phone-link"><p role="alert">Ce lien ne contient pas de code de télé. Scannez le QR code affiché sur la télé.</p></main>

  if (session?.role === 'host' && !spotifyReady) {
    return <HostSpotifyStep code={code} onSkip={() => { try { sessionStorage.setItem(SKIP_KEY, code) } catch { /* Optional. */ } setSkipped(true) }} />
  }
  if (session?.role === 'host') {
    return <PlaySetup controlOnly castRoom={session.room} castPresenter={session.presenter} castCode={code} onBack={() => {}}
      header={<HostPartyPanel session={session} onExpired={restart} onPlay={(projectId, title, provider) => window.dispatchEvent(new CustomEvent('karaoke:play-song', { detail: { projectId, title, provider } }))} />} />
  }
  if (session?.role === 'guest') return <GuestPhone session={session} onExpired={leave} />

  if (needsNickname) {
    return <main className="phone-link party-phone">
      <h1>Rejoindre la soirée</h1>
      <p>La télé {formatDeviceCode(code)} a déjà sa télécommande. Rejoignez la partie pour répondre aux quiz et proposer des musiques.</p>
      <form onSubmit={join} className="party-join">
        <label htmlFor="party-nickname">Votre pseudo</label>
        <input id="party-nickname" className="neon-input" value={nickname} maxLength={20} autoComplete="nickname"
          onChange={event => setNickname(event.target.value)} placeholder="Ex. Léa" required />
        <button className="neon-btn primary-btn" type="submit" disabled={busy || !nickname.trim()}>{busy ? 'Connexion…' : 'Rejoindre'}</button>
      </form>
      {error && <p role="alert">{error}</p>}
    </main>
  }

  return <main className="phone-link party-phone">
    <p role={error ? 'alert' : 'status'}>{error || `Liaison avec la télé ${formatDeviceCode(code)}…`}</p>
  </main>
}
