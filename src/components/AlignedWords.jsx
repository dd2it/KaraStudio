import { useMemo, useState } from 'react'
import { animationPresets } from '../animationPresets.mjs'
import { alignedWords, alignmentState, animateWords, wordAt } from '../wordTiming.mjs'

// Aligned words of the selected line: they light up while the song plays, a click plays the word,
// and an animation can start exactly when the chosen word is sung.
export default function AlignedWords({ line, audioRef, playbackTime, onCuePlayback, onChange }) {
  const words = useMemo(() => alignedWords(line), [line])
  const [range, setRange] = useState(null)
  const [effect, setEffect] = useState('saut')
  const [notice, setNotice] = useState('')
  const state = words ? 'aligned' : alignmentState(line)

  if (!words) return <p className="aligned-words-empty">
    {state === 'stale' ? 'Le texte a changé depuis le calage : recalez cette phrase pour retrouver ses mots.' : 'Mots pas encore calés : utilisez « Caler les mots (IA) » ci-dessous.'}
  </p>

  const profiles = Object.entries(line.animationProfiles || {}).map(([id, profile]) => ({ id, label: profile.name || 'Animation personnalisée' }))
  const current = wordAt(words, playbackTime)
  const selected = range && range.first < words.length ? range : null
  const playFrom = (start, end) => {
    const audio = audioRef.current
    if (!audio) { setNotice('Chargez la musique pour écouter les mots.'); return }
    audio.pause()
    onCuePlayback?.(end)
    audio.currentTime = Math.max(0, start)
    audio.play().catch(() => { onCuePlayback?.(null); setNotice('Lecture impossible. Utilisez le bouton Lecture pour réessayer.') })
  }
  const pick = (index, extend) => {
    const next = extend && selected ? { first: Math.min(selected.anchor, index), last: Math.max(selected.anchor, index), anchor: selected.anchor } : { first: index, last: index, anchor: index }
    setRange(next)
    setNotice('')
    if (words[next.first].effect) setEffect(words[next.first].effect)
    playFrom(words[next.first].time.start - 0.15, words[next.last].time.end + 0.1)
  }
  const apply = value => {
    try {
      onChange(animateWords(line, words, selected.first, selected.last, value))
      const label = words.slice(selected.first, selected.last + 1).map(word => word.text).join(' ')
      setNotice(value ? `Animation calée sur « ${label} » (+${(words[selected.first].time.start - line.start).toFixed(2)} s).` : `Animation retirée de « ${label} ».`)
    } catch (error) { setNotice(error.message) }
  }

  return <div className="aligned-words">
    <div className="aligned-words-head">
      <span>✓ {words.length} mots calés</span>
      <button type="button" className="outline-btn" onClick={() => playFrom(line.start, line.end)}>▶ Écouter mot à mot</button>
    </div>
    <div className="aligned-words-strip" role="group" aria-label="Mots calés de la phrase. Cliquez pour écouter et sélectionner, Maj+clic pour étendre.">
      {words.map((word, index) => {
        const inRange = selected && index >= selected.first && index <= selected.last
        const sung = playbackTime >= word.time.end && playbackTime < line.end
        return <button type="button" key={`${word.start}-${word.text}`} aria-pressed={Boolean(inRange)}
          className={`aligned-word${index === current ? ' is-current' : ''}${sung ? ' is-sung' : ''}${word.effect ? ' has-effect' : ''}`}
          title={`${word.time.start.toFixed(2)} → ${word.time.end.toFixed(2)} s${word.effect ? ` · animation ${word.effect}` : ''}`}
          onClick={event => pick(index, event.shiftKey)}>
          <span>{word.text}</span><small>+{(word.time.start - line.start).toFixed(2)}</small>
        </button>
      })}
    </div>
    {selected && <div className="aligned-words-actions">
      <label htmlFor="aligned-word-effect">Animation sur « {words.slice(selected.first, selected.last + 1).map(word => word.text).join(' ')} »</label>
      <select id="aligned-word-effect" className="neon-input" value={effect} onChange={event => setEffect(event.target.value)}>
        {animationPresets.map(preset => <option key={preset.id} value={preset.id}>{preset.label}</option>)}
        {profiles.map(profile => <option key={profile.id} value={profile.id}>{profile.label}</option>)}
      </select>
      <button type="button" className="primary-btn" onClick={() => apply(effect)}>Appliquer</button>
      {words.slice(selected.first, selected.last + 1).some(word => word.effect) && <button type="button" className="outline-btn" onClick={() => apply(null)}>Retirer</button>}
    </div>}
    <p className="aligned-words-notice" role="status">{notice}</p>
  </div>
}
