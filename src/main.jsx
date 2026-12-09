import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import './theme.css'
import App from './App.jsx'
import { applyStoredTheme } from './customThemes.js'
import { initDesignTuning } from './designTuningDom.js'
import DesignPanel from './components/DesignPanel.jsx'
import UpdateBanner from './components/UpdateBanner.jsx'
import { registerServiceWorker } from './pwa.js'

initDesignTuning()
applyStoredTheme()
registerServiceWorker()

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App />
    <DesignPanel />
    <UpdateBanner />
  </StrictMode>,
)
