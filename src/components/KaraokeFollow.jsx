import { useMemo } from 'react'
import { followFrame } from '../karaokeFollow.mjs'
import { alignedWords } from '../wordTiming.mjs'
import useMotionPreference from '../useMotionPreference'
import '../karaokeFollow.css'

// Live strip: the line being sung, filled word by word, with a small wave running through the letters.
export default function KaraokeFollow({ lines, time }) {
  const reducedMotion = useMotionPreference()
  const aligned = useMemo(() => lines.map(line => line.isInstrumental ? null : alignedWords(line)), [lines])
  const index = lines.findIndex((line, i) => aligned[i] && time >= line.start && time < line.end)
  const upcoming = index < 0 ? lines.findIndex((line, i) => aligned[i] && line.start > time && line.start - time < 4) : -1
  const shown = index >= 0 ? index : upcoming
  const frame = shown >= 0 ? followFrame(aligned[shown], time, { wave: !reducedMotion }) : null

  return <div className={`karaoke-follow${shown < 0 ? ' is-idle' : ''}${index < 0 && shown >= 0 ? ' is-upcoming' : ''}`} aria-hidden="true">
    <small>EN DIRECT{shown >= 0 ? ` · phrase ${shown + 1}` : ''}</small>
    {frame ? <p>{frame.map((word, w) => <span key={w} className={`kf-word kf-${word.state}`}>
      {word.letters.map((letter, l) => {
        const sung = word.state === 'sung' || (word.state === 'current' && word.progress * word.letters.length > l)
        return <span key={l} className={`kf-letter${sung ? ' is-lit' : ''}`} style={letter.lift ? { transform: `translateY(${-letter.lift}px)` } : undefined}>{letter.char}</span>
      })}
    </span>)}</p> : <p className="kf-wait">En attente d’une phrase calée…</p>}
  </div>
}
