import { useEffect, useState } from 'react'
import { applyUpdate, onUpdateAvailable } from '../pwa.js'

export default function UpdateBanner() {
  const [available, setAvailable] = useState(false)
  const [dismissed, setDismissed] = useState(false)
  useEffect(() => onUpdateAvailable(setAvailable), [])
  if (!available || dismissed) return null
  return <div className="pwa-update" role="status">
    <span>Nouvelle version disponible.</span>
    <button type="button" className="pwa-update-apply" onClick={applyUpdate}>Mettre à jour</button>
    <button type="button" className="pwa-update-later" aria-label="Plus tard" onClick={() => setDismissed(true)}>✕</button>
  </div>
}
