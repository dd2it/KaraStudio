import { useState } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import MainMenu from './components/MainMenu'
import Editor from './components/Editor'
import Settings from './components/Settings'
import PlaySetup from './components/PlaySetup'
import ScreenErrorBoundary from './components/ScreenErrorBoundary'
import './index.css'
import useMotionPreference from './useMotionPreference'
import CastScreen from './components/CastScreen'
import TvDisplay from './components/TvDisplay'
import PhoneControl from './components/PhoneControl'
import SpotifyCallback from './components/SpotifyCallback'
import { routeFromSearch } from './appRoute.mjs'
import { detectTvDevice } from './detectTv.mjs'

const tvDefault = () => {
  try { if (localStorage.getItem('karaoke.tvMode') === 'true') return true } catch { /* Storage blocked. */ }
  return detectTvDevice(navigator.userAgent)
}

function App() {
  const reducedMotion = useMotionPreference()
  const [currentScreen, setCurrentScreen] = useState(() => routeFromSearch(location.search, { tvDefault: tvDefault() }))
  if (currentScreen === 'cast') return <CastScreen />
  if (currentScreen === 'phone') return <PhoneControl />
  if (currentScreen === 'spotify-callback') return <SpotifyCallback onDone={screen => setCurrentScreen(screen)} />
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
      </ScreenErrorBoundary>
    </div>
  )
}

export default App
