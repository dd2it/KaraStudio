import { lyricPresentation, lyricTransition } from '../lyricPresentation.mjs'
import '../lyricPresentation.css'
import { useEffect, useRef, useState } from 'react'
import LyricText from './LyricText'
import { getPlayerLines } from '../playerLines.mjs'
import { lineQuestions } from '../quizState.mjs'
import { lineAnimationStyle } from '../animationPresets.mjs'
import { castTime } from '../castClock.mjs'
import StageLayer from './StageLayer'
import useStageShake from '../useStageShake'
import '../castScreen.css'
import { alignedWords } from '../wordTiming.mjs'

// Aligned words are recomputed only when a new snapshot (new line objects) arrives, not every frame.
const wordsCache = new WeakMap()
const cachedWords = line => {
  if (!wordsCache.has(line)) wordsCache.set(line, alignedWords(line))
  return wordsCache.get(line)
}

export default function CastScreen({ room: roomProp = null, embedded = false, onSnapshot } = {}) {
  const [sample, setSample] = useState(null)
  const [now, setNow] = useState(0)
  const [stage, setStage] = useState(null)
  const onSnapshotRef = useRef(onSnapshot)
  useEffect(() => { onSnapshotRef.current = onSnapshot }, [onSnapshot])
  const room = roomProp || new URLSearchParams(location.search).get('room')
  useEffect(() => {
    if (!room) return
    let stopped = false, timer
    const poll = async () => {
      const start = performance.now()
      try {
        const response = await fetch(`${import.meta.env.BASE_URL}api/cast/${encodeURIComponent(room)}`, { cache: 'no-store', signal: AbortSignal.timeout(3000) })
        if (response.ok) {
          const snapshot = await response.json()
          if (!stopped) { setSample({ snapshot, received: performance.now(), latency: (performance.now() - start) / 2 }); onSnapshotRef.current?.(snapshot) }
        }
      } catch { /* The last state stays visible; stale playback is never advanced. */ }
      if (!stopped) timer = setTimeout(poll, 150)
    }
    void poll()
    return () => { stopped = true; clearTimeout(timer) }
  }, [room])
  const stageRev = sample?.snapshot?.stageRev || 0
  useEffect(() => {
    if (!room || !stageRev) return
    const controller = new AbortController()
    fetch(`${import.meta.env.BASE_URL}api/cast/${encodeURIComponent(room)}/stage`, { cache: 'no-store', signal: controller.signal })
      .then(response => response.ok ? response.json() : null)
      .then(body => { if (body && !controller.signal.aborted) setStage(body.stage) })
      .catch(() => { /* Sans mise en scène, les paroles restent affichées. */ })
    return () => controller.abort()
  }, [room, stageRev])
  const activeStage = stageRev ? stage : null
  const shakeStyle = useStageShake(activeStage, sample ? castTime(sample.snapshot, Math.max(0, now - sample.received), sample.latency).time : 0)
  useEffect(() => {
    let frame
    const tick = () => { setNow(performance.now()); frame = requestAnimationFrame(tick) }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [])
  if (!sample) return embedded ? null : <main className="cast-screen"><p className="cast-notice">{room ? 'En attente des paroles… Lancez la musique dans Home Assistant.' : 'Lancez le Cast depuis le panneau Karaoké de Home Assistant.'}</p></main>
  const { snapshot } = sample
  const { time, stale, estimated } = castTime(snapshot, Math.max(0, now - sample.received), sample.latency)
  const lines = getPlayerLines(snapshot.lyrics, time)
  const followFor = line => { const words = cachedWords(line); return words ? { words, time } : null }
  const render = index => {
    const line = snapshot.lyrics[index]
    if (!line) return null
    const hidden = lineQuestions(line, index).filter(question => !snapshot.answers.includes(question.key)).map(question => question.group)
    return <div key={index} className={index === lines.current ? lyricTransition(line, time - line.start).className : undefined} style={index === lines.current ? lyricTransition(line, time - line.start).style : undefined}><div className={`cast-line effect-${line.effect || 'none'}`} style={{ color: line.color || '#fff', ...lyricPresentation(line, index === lines.current ? 1 : 0.5), ...lineAnimationStyle(line.effect, time - line.start) }}>
      <LyricText text={line.text} time={time - line.start} hiddenGroups={hidden} animationProfiles={line.animationProfiles}
        follow={snapshot.follow && index === lines.current && !line.isInstrumental ? followFor(line) : null} />
    </div></div>
  }
  const Root = embedded ? 'div' : 'main'
  return <Root className="cast-screen">
    <StageLayer stage={activeStage} time={time} />
    {estimated && <p className="cast-estimated" role="status">Téléphone hôte en arrière-plan : paroles calées sur Spotify jusqu’à la fin du morceau.</p>}
    {stale ? <p className="cast-notice">{embedded
      ? 'Synchronisation interrompue — rouvrez la télécommande sur le téléphone hôte.'
      : 'Synchronisation interrompue — reprenez l’aperçu dans Home Assistant.'}</p> : snapshot.ended ? null : <>
      <section className="cast-current" style={shakeStyle}>{render(lines.current)}</section>
      <section className="cast-next" style={shakeStyle}>{render(lines.next)}</section>
    </>}
  </Root>
}
