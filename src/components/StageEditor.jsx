import { useRef, useState } from 'react'
import StageLayer from './StageLayer'
import { BACKGROUND_MOTIONS, CUE_TYPES, STAGE_LIMITS, cueLabel, defaultCue, normalizeCue, sanitizeCues, validateStage } from '../stage.mjs'
import { newImageId, photoToDataUrl } from '../stageImage.js'
import '../stageEditor.css'

const formatTime = t => `${Math.floor(t / 60)}:${(t % 60).toFixed(1).padStart(4, '0')}`

function summary(cue) {
  if (cue.type === 'background') return cue.clear ? `fondu ${cue.fade}s` : `${cue.image ? 'photo' : 'dégradé'} · fondu ${cue.fade}s`
  if (cue.type === 'shake') return `${cue.amplitude}px · ${cue.duration}s`
  if (cue.type === 'strobe') return `${cue.rate}/s · ${cue.duration}s`
  return `${Math.round(cue.intensity * 100)} % · ${cue.duration}s`
}

function Slider({ label, value, min, max, step, unit = '', onChange }) {
  return <label className="stage-field">
    <span>{label} <output>{value}{unit}</output></span>
    <input type="range" min={min} max={max} step={step} value={value} onChange={event => onChange(Number(event.target.value))} />
  </label>
}

function CueFields({ cue, images, onPatch }) {
  const colorField = (key, label) => <label className="stage-field stage-field-inline"><span>{label}</span>
    <input type="color" value={cue[key]} onChange={event => onPatch({ [key]: event.target.value })} /></label>
  return <div className="stage-cue-fields">
    <label className="stage-field"><span>Instant (s)</span>
      <input type="number" min="0" step="0.1" value={cue.at} onChange={event => onPatch({ at: Number(event.target.value) })} /></label>
    {cue.type === 'background' && <>
      {!cue.clear && (cue.image
        ? <label className="stage-field"><span>Photo</span><select value={cue.image} onChange={event => onPatch({ image: event.target.value })}>
          {Object.keys(images).map((id, index) => <option key={id} value={id}>Photo {index + 1}</option>)}</select></label>
        : <div className="stage-field-row">
          <label className="stage-field stage-field-inline"><span>Haut</span>
            <input type="color" value={cue.gradient.from} onChange={event => onPatch({ gradient: { ...cue.gradient, from: event.target.value } })} /></label>
          <label className="stage-field stage-field-inline"><span>Bas</span>
            <input type="color" value={cue.gradient.to} onChange={event => onPatch({ gradient: { ...cue.gradient, to: event.target.value } })} /></label>
        </div>)}
      <Slider label="Fondu d’entrée" value={cue.fade} min={0} max={10} step={0.5} unit=" s" onChange={fade => onPatch({ fade })} />
      {!cue.clear && <>
        <Slider label="Assombrissement" value={Math.round(cue.dim * 100)} min={0} max={90} step={5} unit=" %" onChange={value => onPatch({ dim: value / 100 })} />
        <Slider label="Flou" value={cue.blur} min={0} max={24} step={1} unit=" px" onChange={blur => onPatch({ blur })} />
        <label className="stage-field"><span>Mouvement</span><select value={cue.motion} onChange={event => onPatch({ motion: event.target.value })}>
          {Object.entries(BACKGROUND_MOTIONS).map(([key, name]) => <option key={key} value={key}>{name}</option>)}</select></label>
      </>}
    </>}
    {'color' in cue && colorField('color', 'Couleur')}
    {'intensity' in cue && <Slider label="Intensité" value={Math.round(cue.intensity * 100)} min={cue.type === 'flash' ? 10 : 5} max={cue.type === 'strobe' ? 80 : cue.type === 'wash' ? 60 : 100} step={5} unit=" %" onChange={value => onPatch({ intensity: value / 100 })} />}
    {'amplitude' in cue && <Slider label="Amplitude" value={cue.amplitude} min={1} max={16} step={1} unit=" px" onChange={amplitude => onPatch({ amplitude })} />}
    {'rate' in cue && <Slider label={`Rythme (max ${STAGE_LIMITS.maxStrobeRate}/s, sécurité photosensible)`} value={cue.rate} min={1} max={STAGE_LIMITS.maxStrobeRate} step={0.5} unit="/s" onChange={rate => onPatch({ rate })} />}
    {'duration' in cue && cue.type !== 'background' && <Slider label="Durée" value={cue.duration} min={cue.type === 'flash' ? 0.1 : 0.2} max={cue.type === 'flash' ? 2 : cue.type === 'strobe' ? 8 : cue.type === 'shake' ? 4 : 30} step={0.1} unit=" s" onChange={duration => onPatch({ duration })} />}
  </div>
}

/**
 * Éditeur de mise en scène : photos de fond, flashs, lumières… placés sur la timeline de la musique.
 * `stage` : { images, cues } ou null. `time` : instant courant de l'aperçu audio ; `getDuration()` : durée de la musique (s).
 */
export default function StageEditor({ stage, onChange, time, getDuration, lyrics, onSeek }) {
  const [type, setType] = useState('flash')
  const [selected, setSelected] = useState(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState('')
  const [proposals, setProposals] = useState(null)
  const fileInput = useRef(null)
  const current = stage || { images: {}, cues: [] }
  const imageIds = Object.keys(current.images)

  const commit = (next, focusCue) => {
    try {
      const clean = validateStage(next)
      setError('')
      onChange(clean)
      if (focusCue) setSelected(clean?.cues.findIndex(cue => JSON.stringify(cue) === JSON.stringify(focusCue)) ?? null)
    } catch (cause) { setError(cause.message) }
  }
  const addCue = cue => {
    try {
      const normalized = normalizeCue(cue, new Set(imageIds))
      commit({ ...current, cues: [...current.cues, normalized] }, normalized)
    } catch (cause) { setError(cause.message) }
  }
  const patchCue = (index, patch) => {
    try {
      const next = normalizeCue({ ...current.cues[index], ...patch }, new Set(imageIds))
      commit({ ...current, cues: current.cues.map((cue, i) => i === index ? next : cue) }, next)
    } catch (cause) { setError(cause.message) }
  }
  const removeCue = index => { commit({ ...current, cues: current.cues.filter((_, i) => i !== index) }); setSelected(null) }

  const addPhoto = async event => {
    const files = [...event.target.files]
    event.target.value = ''
    if (!files.length) return
    setBusy('photo'); setError('')
    try {
      let images = { ...current.images }
      for (const file of files) {
        if (Object.keys(images).length >= STAGE_LIMITS.maxImages) throw new Error(`Au plus ${STAGE_LIMITS.maxImages} photos par niveau.`)
        images = { ...images, [newImageId(new Set(Object.keys(images)))]: await photoToDataUrl(file) }
      }
      commit({ ...current, images })
    } catch (cause) { setError(cause.message) } finally { setBusy('') }
  }
  const removePhoto = id => {
    if (current.cues.some(cue => cue.image === id)) { setError('Cette photo est utilisée par un repère : supprimez-le d’abord.'); return }
    const { [id]: removed, ...images } = current.images
    void removed
    commit({ ...current, images })
  }

  const propose = async () => {
    setBusy('ai'); setError(''); setProposals(null)
    const duration = getDuration()
    try {
      const response = await fetch(`${import.meta.env.BASE_URL}api/ai/stage`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ duration: Math.round(duration || 0), lyrics: lyrics.map(({ start, end, text, section }) => ({ start, end, text: String(text).slice(0, 200), ...(section ? { section } : {}) })) }),
      })
      const body = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(body.error || 'Proposition IA indisponible.')
      const { cues, rejected } = sanitizeCues(body.cues, { duration: duration || Infinity })
      if (!cues.length) throw new Error('L’IA n’a proposé aucun repère valide. Réessayez.')
      setProposals({ cues, rejected })
    } catch (cause) { setError(cause.message) } finally { setBusy('') }
  }
  const acceptProposals = cues => {
    commit({ ...current, cues: [...current.cues, ...cues] })
    setProposals(null)
  }

  const t = Math.max(0, Math.round(time * 10) / 10)
  return <div className="stage-editor">
    <h2>Mise en scène</h2>
    <p className="stage-hint">Placez photos, flashs et lumières sur la musique. Ils s’affichent derrière les paroles, en jeu comme en aperçu.</p>

    <div className="stage-preview" aria-label="Aperçu de la mise en scène">
      <StageLayer stage={stage} time={time} />
      <span>{formatTime(time)}</span>
    </div>

    <div className="stage-add">
      <select value={type} onChange={event => setType(event.target.value)} aria-label="Type de repère">
        {Object.entries(CUE_TYPES).map(([key, { label }]) => <option key={key} value={key}>{label}</option>)}
      </select>
      <button type="button" className="outline-btn" onClick={() => addCue(defaultCue(type, t))}>Ajouter à {formatTime(t)}</button>
    </div>

    <section className="stage-photos" aria-label="Photos de fond">
      <h3>Photos <small>{imageIds.length}/{STAGE_LIMITS.maxImages}</small></h3>
      <input ref={fileInput} type="file" accept="image/*" multiple hidden onChange={addPhoto} />
      <button type="button" className="outline-btn" disabled={busy === 'photo'} onClick={() => fileInput.current?.click()}>{busy === 'photo' ? 'Réduction…' : 'Ajouter des photos'}</button>
      <ul>
        {imageIds.map((id, index) => <li key={id}>
          <img src={current.images[id]} alt={`Photo ${index + 1}`} />
          <button type="button" onClick={() => addCue({ type: 'background', at: t, image: id })}>Fond à {formatTime(t)}</button>
          <button type="button" aria-label={`Supprimer la photo ${index + 1}`} onClick={() => removePhoto(id)}>×</button>
        </li>)}
      </ul>
    </section>

    <section className="stage-ai" aria-label="Proposition IA">
      <button type="button" className="primary-btn" disabled={busy === 'ai' || !lyrics.length} onClick={propose}>{busy === 'ai' ? 'L’IA réfléchit…' : '✨ Proposer une mise en scène'}</button>
      {proposals && <div className="stage-proposals">
        <p>{proposals.cues.length} repère(s) proposé(s){proposals.rejected ? `, ${proposals.rejected} écarté(s) car invalides` : ''}. Rien n’est appliqué avant votre accord.</p>
        <ul>{proposals.cues.map((cue, index) => <li key={index}><button type="button" onClick={() => onSeek(cue.at)}>{formatTime(cue.at)}</button> {cueLabel(cue)} <small>{summary(cue)}</small></li>)}</ul>
        <div><button type="button" className="primary-btn" onClick={() => acceptProposals(proposals.cues)}>Tout ajouter</button>
          <button type="button" className="outline-btn" onClick={() => setProposals(null)}>Ignorer</button></div>
      </div>}
    </section>

    {error && <p className="stage-error" role="alert">{error}</p>}

    <ol className="stage-cues" aria-label="Repères de mise en scène">
      {current.cues.length === 0 && <li className="stage-empty">Aucun repère. Ajoutez un flash, une lumière ou une photo.</li>}
      {current.cues.map((cue, index) => <li key={`${index}-${cue.type}-${cue.at}`} className={index === selected ? 'is-selected' : ''}>
        <div className="stage-cue-row">
          <button type="button" className="stage-time" onClick={() => onSeek(cue.at)} title="Aller à cet instant">{formatTime(cue.at)}</button>
          <button type="button" className="stage-cue-name" aria-expanded={index === selected} onClick={() => setSelected(index === selected ? null : index)}>
            {cueLabel(cue)} <small>{summary(cue)}</small>
          </button>
          <button type="button" aria-label={`Supprimer : ${cueLabel(cue)} à ${formatTime(cue.at)}`} onClick={() => removeCue(index)}>×</button>
        </div>
        {index === selected && <CueFields cue={cue} images={current.images} onPatch={patch => patchCue(index, patch)} />}
      </li>)}
    </ol>
  </div>
}
