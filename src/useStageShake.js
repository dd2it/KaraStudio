import { stageStateAt } from './stage.mjs'
import useMotionPreference from './useMotionPreference'

/** Style de tremblement (repère `shake`) à appliquer au texte ; undefined si inactif ou animations réduites. */
export default function useStageShake(stage, time) {
  const reduced = useMotionPreference()
  const shake = !reduced && stage ? stageStateAt(stage, time).shake : null
  return shake ? { transform: `translate(${shake.x.toFixed(1)}px, ${shake.y.toFixed(1)}px)` } : undefined
}
