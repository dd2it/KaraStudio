import { useEffect, useRef, useState } from 'react'
import { separateVocals } from '../separationClient.mjs'

const base = import.meta.env.BASE_URL

const loadStatus = signal => fetch(`${base}api/separate/status`, { signal })
  .then(response => response.ok ? response.json() : null)
  .catch(() => null)

// Isolates the voice (Demucs on the API machine) to get an instrumental track for the karaoke.
// The vocal track is kept for word alignment, which works better without the music.
export default function VocalSeparation({ audioFile, original, onResult, onRestore }) {
  const [status, setStatus] = useState(null)
  const [progress, setProgress] = useState(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const controller = useRef(null)
  const cancelButton = useRef(null)

  useEffect(() => {
    const abort = new AbortController()
    void loadStatus(abort.signal).then(data => { if (!abort.signal.aborted) setStatus(data) })
    return () => abort.abort()
  }, [])
  // Another song (or leaving the editor) cancels a separation still running.
  useEffect(() => () => controller.current?.abort(), [audioFile])
  useEffect(() => { if (progress === 0) cancelButton.current?.focus() }, [progress])

  if (!audioFile) return null
  if (original) return <div className="vocal-separation" role="status">
    <span>♫ Version instrumentale utilisée (voix retirée).</span>
    <button type="button" className="outline-btn" onClick={onRestore}>Revenir à l’original</button>
  </div>
  if (!status) return null

  const run = async () => {
    setError(''); setNotice(''); setProgress(0)
    const current = new AbortController()
    controller.current = current
    try {
      const stems = await separateVocals(base, audioFile, { signal: current.signal, onProgress: setProgress })
      if (!current.signal.aborted) onResult(stems)
    } catch (cause) {
      if (cause.name !== 'AbortError') setError(cause.message)
      else setNotice('Isolation de la voix annulée.')
    } finally {
      if (controller.current === current) controller.current = null
      setProgress(null)
      const data = await loadStatus()
      if (data) setStatus(data)
    }
  }

  return <div className="vocal-separation">
    {status.available ? <>
      {progress === null
        ? <button type="button" className="outline-btn" onClick={() => void run()}>Retirer la voix (mode instrumental)</button>
        : <>
          <label htmlFor="separation-progress">Isolation de la voix{status.gpu ? '' : ' (sans GPU : plusieurs minutes)'}</label>
          <progress id="separation-progress" max="100" value={progress} />
          <span role="status" aria-live="polite">{Math.round(progress / 10) * 10} %</span>
          <button ref={cancelButton} type="button" className="outline-btn" onClick={() => controller.current?.abort()}>Annuler</button>
        </>}
      {status.busy && progress === null && <small>Une autre isolation est en cours sur le serveur.</small>}
    </> : <small>{status.message}</small>}
    {notice && <small role="status">{notice}</small>}
    {error && <p className="error" role="alert">{error}</p>}
  </div>
}
