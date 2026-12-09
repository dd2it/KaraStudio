import { useRef, useState } from 'react'
import { alignLineWords } from '../wordAlign.mjs'
import '../wordAlignPanel.css'

const MAX_AUDIO = 60 * 1024 * 1024
const MAX_LINES = 500
const MIN_CONFIDENCE = 0.5 // en dessous, trop peu de mots reconnus : la phrase reste telle quelle
const eligible = line => line && !line.isInstrumental && typeof line.text === 'string' && line.text.trim() &&
  Number.isFinite(line.start) && Number.isFinite(line.end) && line.end > line.start && line.end - line.start <= 60

/**
 * Calage des mots d'une ou de toutes les phrases (Whisper local, POST /api/align).
 * Les horaires obtenus alimentent `line.words` : les effets posés sur un mot ou un groupe de mots les suivent.
 * Rien n'est modifié sans « Appliquer » ; « Annuler le calage » restaure les mots précédents.
 */
export default function WordAlignPanel({ lines, selectedIndex, audioFile, onChange }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [report, setReport] = useState(null)
  const [undo, setUndo] = useState(null)
  const controller = useRef(null)

  const run = async scope => {
    const indexes = (scope === 'all' ? lines.map((_, index) => index) : [selectedIndex]).filter(index => eligible(lines[index]))
    if (!indexes.length) { setError('Aucune phrase chantée à caler.'); return }
    if (indexes.length > MAX_LINES) { setError(`Au plus ${MAX_LINES} phrases à la fois : calez par sections.`); return }
    setBusy(true); setError(''); setReport(null); setUndo(null)
    controller.current = new AbortController()
    try {
      const form = new FormData()
      form.append('lines', JSON.stringify({ language: 'fr', lines: indexes.map(index => ({ index, start: lines[index].start, end: lines[index].end, text: lines[index].text })) }))
      form.append('audio', audioFile, audioFile.name)
      const response = await fetch(`${import.meta.env.BASE_URL}api/align`, { method: 'POST', body: form, signal: controller.current.signal })
      const body = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(body.error || 'Calage indisponible. Vérifiez que l’API est démarrée avec Whisper local.')
      const results = indexes.map(index => {
        const heard = body.lines?.find(item => item.index === index)?.words || []
        const aligned = alignLineWords(lines[index], heard)
        return aligned && { index, ...aligned }
      }).filter(Boolean)
      setReport({ results, skipped: indexes.length - results.length })
    } catch (cause) {
      if (cause.name !== 'AbortError') setError(cause.message)
    } finally { setBusy(false); controller.current = null }
  }

  const apply = () => {
    const accepted = new Map(report.results.filter(item => item.confidence >= MIN_CONFIDENCE).map(item => [item.index, item.words.map(({ word, start, end }) => ({ word, start, end }))]))
    setUndo(new Map([...accepted.keys()].map(index => [index, lines[index].words ?? null])))
    onChange(current => current.map((line, index) => accepted.has(index) ? { ...line, words: accepted.get(index) } : line))
    setReport(null)
  }
  const restore = () => {
    onChange(current => current.map((line, index) => {
      if (!undo.has(index)) return line
      const previous = undo.get(index)
      if (previous) return { ...line, words: previous }
      return Object.fromEntries(Object.entries(line).filter(([key]) => key !== 'words'))
    }))
    setUndo(null)
  }

  const reason = !audioFile ? 'Chargez le fichier audio pour caler les mots (impossible avec Spotify seul).' : audioFile.size > MAX_AUDIO ? 'Musique trop volumineuse (60 Mo maximum).' : ''
  const good = report?.results.filter(item => item.confidence >= MIN_CONFIDENCE) || []
  const weak = report?.results.filter(item => item.confidence < MIN_CONFIDENCE) || []
  const uncertain = good.filter(item => item.confidence < 0.8)

  return <div className="word-align">
    <p className="word-align-hint">Whisper écoute la musique et retrouve l’instant de chaque mot. Les effets posés sur un mot ou un groupe de mots suivent ensuite ces horaires.</p>
    <div className="word-align-actions">
      <button type="button" className="outline-btn" disabled={busy || Boolean(reason) || selectedIndex === null || !eligible(lines[selectedIndex])} onClick={() => run('line')}>Cette phrase</button>
      <button type="button" className="outline-btn" disabled={busy || Boolean(reason)} onClick={() => run('all')}>Toutes les phrases</button>
      {busy && <button type="button" onClick={() => controller.current?.abort()}>Arrêter</button>}
    </div>
    {reason && <small>{reason}</small>}
    {busy && <p role="status">Calage en cours… environ 1 à 3 s par phrase, plus le chargement du modèle.</p>}
    {error && <p className="word-align-error" role="alert">{error}</p>}
    {report && <div className="word-align-report" role="status">
      <p><strong>{good.length}</strong> phrase(s) calée(s){uncertain.length ? `, dont ${uncertain.length} à vérifier à l’écoute` : ''}.
        {weak.length + report.skipped > 0 && ` ${weak.length + report.skipped} laissée(s) telle(s) quelle(s) : trop peu de mots reconnus.`}</p>
      {uncertain.length > 0 && <ul>{uncertain.map(item => <li key={item.index}>Phrase {item.index + 1} : {item.matched}/{item.total} mots reconnus</li>)}</ul>}
      <div className="word-align-actions">
        <button type="button" className="primary-btn" disabled={!good.length} onClick={apply}>Appliquer à {good.length} phrase(s)</button>
        <button type="button" className="outline-btn" onClick={() => setReport(null)}>Ignorer</button>
      </div>
    </div>}
    {undo && <button type="button" className="outline-btn" onClick={restore}>Annuler le calage ({undo.size} phrase(s))</button>}
  </div>
}
