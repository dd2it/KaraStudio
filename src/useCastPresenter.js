import { useEffect, useRef } from 'react'
import { spotifyTime } from './spotifyRemote.mjs'

let sequence = Date.now()
const parameters = new URLSearchParams(window.location.search)
const urlRoom = parameters.get('room')
const urlPresenter = new URLSearchParams(window.location.hash.slice(1)).get('presenter')

export default function useCastPresenter(audioRef, lyrics, { enabled = true, answers = [], mode = 'player', external = false, remote = null, stage = null, title = '', follow = false, room = urlRoom, presenter = urlPresenter } = {}) {
  const latest = useRef({ lyrics, answers, mode, remote, stage, title, follow })
  useEffect(() => { latest.current = { lyrics, answers, mode, remote, stage, title, follow } }, [lyrics, answers, mode, remote, stage, title, follow])
  useEffect(() => {
    const audio = audioRef.current
    if (!enabled || (!audio && !external) || !room || !presenter || parameters.get('cast') === '1') return
    let stopped = false
    let busy = false
    let sentLyrics = null
    let sentStage
    let pendingStage, pendingSince = 0
    let stalled = false
    const send = async () => {
      if (stopped || busy) return
      busy = true
      const current = latest.current
      const fresh = current.remote && performance.now() - current.remote.observedAt < 25000
      const includeLyrics = sentLyrics !== current.lyrics
      try {
        const response = await fetch(`${import.meta.env.BASE_URL}api/cast/${encodeURIComponent(room)}`, {
          method: 'PUT', headers: { 'Content-Type': 'application/json', 'X-Karaoke-Presenter': presenter },
          body: JSON.stringify({ sequence: ++sequence, time: external ? spotifyTime(current.remote) : audio.currentTime || 0, rate: external ? 1 : audio.playbackRate,
            playing: external ? Boolean(fresh && current.remote.is_playing) : !audio.paused && !audio.ended && !stalled && audio.readyState >= 2,
            ended: external ? false : audio.ended,
            source: external ? 'spotify' : 'audio', duration: external ? (current.remote?.item?.duration_ms || 0) / 1000 : (Number.isFinite(audio.duration) ? audio.duration : 0),
            answers: [...current.answers], mode: current.mode, follow: Boolean(current.follow), ...(current.title ? { title: current.title.slice(0, 100) } : {}),
            ...(includeLyrics ? { lyrics: current.lyrics } : {}) }), signal: AbortSignal.timeout(3000),
        })
        if (response.ok) {
          sentLyrics = current.lyrics
          // La mise en scène part dans une requête séparée (photos) une fois la salle créée.
          if (pendingStage !== current.stage) { pendingStage = current.stage; pendingSince = performance.now() }
          // Les photos pèsent lourd : on attend que l'édition se stabilise 1,5 s avant d'envoyer.
          if (sentStage !== current.stage && (current.stage || sentStage !== undefined) && performance.now() - pendingSince > 1500) {
            const staged = await fetch(`${import.meta.env.BASE_URL}api/cast/${encodeURIComponent(room)}/stage`, {
              method: 'PUT', headers: { 'Content-Type': 'application/json', 'X-Karaoke-Presenter': presenter },
              body: JSON.stringify({ stage: current.stage }), signal: AbortSignal.timeout(15000),
            })
            if (staged.ok) sentStage = current.stage
          } else if (sentStage === undefined && !current.stage) sentStage = null
        } else if (response.status === 409) { sentLyrics = null; sentStage = undefined }
      } catch { /* Retry automatically; the receiver freezes when updates stop. */ }
      finally { busy = false }
    }
    const update = event => { if (event.type === 'waiting') stalled = true; if (event.type === 'playing' || event.type === 'seeked') stalled = false; void send() }
    const events = ['play', 'playing', 'pause', 'seeking', 'seeked', 'ratechange', 'ended', 'waiting', 'loadedmetadata']
    if (!external) events.forEach(name => audio.addEventListener(name, update))
    const interval = setInterval(send, 200)
    const wake = () => { if (!document.hidden) void send() }
    document.addEventListener('visibilitychange', wake)
    void send()
    return () => { stopped = true; clearInterval(interval); document.removeEventListener('visibilitychange', wake); if (!external) events.forEach(name => audio.removeEventListener(name, update)) }
  }, [audioRef, enabled, external, room, presenter])
}
