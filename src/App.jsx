import { lazy, Suspense, useEffect, useState } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import MainMenu from './components/MainMenu'
import ScreenErrorBoundary from './components/ScreenErrorBoundary'
import './index.css'
import useMotionPreference from './useMotionPreference'
import { routeFromSearch } from './appRoute.mjs'
import { detectTvDevice } from './detectTv.mjs'

// Each screen loads on demand: the first page only fetches what it shows (TV, phone or menu).
const loadEditor = () => import('./components/Editor')
const loadPlaySetup = () => import('./components/PlaySetup')
const Editor = lazy(loadEditor)
const PlaySetup = lazy(loadPlaySetup)
const Settings = lazy(() => import('./components/Settings'))
const CastScreen = lazy(() => import('./components/CastScreen'))
const TvDisplay = lazy(() => import('./components/TvDisplay'))
const PhoneControl = lazy(() => import('./components/PhoneControl'))
const SpotifyCallback = lazy(() => import('./components/SpotifyCallback'))

const loading = <div className="screen-loading" role="status">Chargement…</div>

const tvDefault = () => {
  try { if (localStorage.getItem('karaoke.tvMode') === 'true') return true } catch { /* Storage blocked. */ }
  return detectTvDevice(navigator.userAgent)
}

function App() {
  const reducedMotion = useMotionPreference()
  const [currentScreen, setCurrentScreen] = useState(() => routeFromSearch(location.search, { tvDefault: tvDefault() }))
  // From the menu, the two main screens are fetched in the background so opening them is instant.
  useEffect(() => {
    if (currentScreen !== 'menu') return
    const idle = window.requestIdleCallback || (callback => setTimeout(callback, 1500))
    const cancel = window.cancelIdleCallback || clearTimeout
    const handle = idle(() => { void loadPlaySetup().catch(() => {}); void loadEditor().catch(() => {}) })
    return () => cancel(handle)
  }, [currentScreen])
  if (currentScreen === 'cast') return <Suspense fallback={loading}><CastScreen /></Suspense>
  if (currentScreen === 'phone') return <Suspense fallback={loading}><PhoneControl /></Suspense>
  if (currentScreen === 'spotify-callback') return <Suspense fallback={loading}><SpotifyCallback onDone={screen => setCurrentScreen(screen)} /></Suspense>
  const goMenu = () => {
    // Leave any one-shot action in the address so a reload lands on the menu.
    if (location.search) history.replaceState(null, '', location.pathname)
    setCurrentScreen('menu')
  }

  const pageVariants = {
    initial: { opacity: 0, scale: reducedMotion ? 1 : 0.95 },
    in: { opacity: 1, scale: 1 },
    out: { opacity: 0, scale: reducedMotion ? 1 : 1.05 }
  }

  const pageTransition = {
    type: "tween",
    ease: "anticipate",
    duration: reducedMotion ? 0 : 0.5
  }

  return (
    <div className="app-root">
      <ScreenErrorBoundary key={currentScreen} onReset={goMenu}>
      <Suspense fallback={loading}>
      <AnimatePresence mode="wait">
        {currentScreen === 'menu' && (
          <motion.div key="menu" initial="initial" animate="in" exit="out" variants={pageVariants} transition={pageTransition} style={{height: '100%'}}>
            <MainMenu setScreen={setCurrentScreen} />
          </motion.div>
        )}
        
        {currentScreen === 'player' && (
          <motion.div key="player" initial="initial" animate="in" exit="out" variants={pageVariants} transition={pageTransition} style={{height: '100%'}}>
            <PlaySetup onBack={goMenu} />
          </motion.div>
        )}

        {currentScreen === 'editor' && (
          <motion.div key="editor" initial="initial" animate="in" exit="out" variants={pageVariants} transition={pageTransition} style={{height: '100%'}}>
            <Editor onBack={goMenu} />
          </motion.div>
        )}
        
        {currentScreen === 'tv' && (
          <motion.div key="tv" initial="initial" animate="in" exit="out" variants={pageVariants} transition={pageTransition} style={{height: '100%'}}>
            <TvDisplay onExit={goMenu} />
          </motion.div>
        )}

        {currentScreen === 'settings' && (
          <motion.div key="settings" initial="initial" animate="in" exit="out" variants={pageVariants} transition={pageTransition} style={{height: '100%'}}>
            <Settings onBack={goMenu} />
          </motion.div>
        )}
      </AnimatePresence>
      </Suspense>
      </ScreenErrorBoundary>
    </div>
  )
}

export default App
