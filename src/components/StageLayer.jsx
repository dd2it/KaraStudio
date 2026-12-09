import { useMemo } from 'react'
import { stageStateAt } from '../stage.mjs'
import useMotionPreference from '../useMotionPreference'
import '../stageLayer.css'

const backgroundImage = (cue, images) => cue.image
  ? `url("${images[cue.image]}")`
  : `linear-gradient(${cue.gradient.angle}deg, ${cue.gradient.from}, ${cue.gradient.to})`

/**
 * Couches de mise en scène : fond (photo / dégradé), lumières, flash, vignette.
 * À placer en premier dans un conteneur `position: relative` ; ne capte aucun clic.
 * `reducedMotion` (préférence système) supprime flashs, stroboscope, tremblement et mouvements de fond.
 */
export default function StageLayer({ stage, time, className = '' }) {
  const reduced = useMotionPreference()
  const state = useMemo(() => stageStateAt(stage, time), [stage, time])
  if (!stage?.cues?.length) return null
  const { backgrounds, flash, strobe, wash, vignette } = state
  return <div className={`stage-layer ${className}`} aria-hidden="true">
    {backgrounds.map(({ cue, opacity, since }) => {
      const motion = reduced ? 'none' : cue.motion
      const drift = Math.min(since / 40, 1) // le mouvement s'étale sur ~40 s puis se fige
      const scale = motion === 'zoom-in' ? 1.05 + drift * 0.1 : motion === 'zoom-out' ? 1.15 - drift * 0.1 : motion === 'drift' ? 1.12 : 1
      const translate = motion === 'drift' ? `${(drift - 0.5) * -4}% 0` : '0 0'
      return <div key={`${cue.at}-${cue.image || 'g'}`} className="stage-bg" style={{
        opacity, backgroundImage: backgroundImage(cue, stage.images),
        filter: cue.blur ? `blur(${cue.blur}px)` : undefined,
        transform: `translate(${translate}) scale(${scale})`,
      }}>
        <div className="stage-dim" style={{ opacity: cue.dim }} />
      </div>
    })}
    {wash && <div className="stage-fx" style={{ background: wash.color, opacity: wash.intensity, mixBlendMode: 'screen' }} />}
    {vignette > 0 && <div className="stage-fx" style={{ opacity: vignette, background: 'radial-gradient(ellipse at center, transparent 40%, rgba(0,0,0,.85) 100%)' }} />}
    {!reduced && strobe && <div className="stage-fx" style={{ background: strobe.color, opacity: strobe.intensity }} />}
    {!reduced && flash && <div className="stage-fx" style={{ background: flash.color, opacity: flash.intensity }} />}
  </div>
}
