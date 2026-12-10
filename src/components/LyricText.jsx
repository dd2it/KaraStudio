import { useMemo } from 'react'
import { sampleEffect } from '../animationPresets.mjs'
import { lyricQuizzes, parseLyricMarkup } from '../lyricMarkup.mjs'
import { profileStyle, validateProfileLibrary } from '../animationProfiles.mjs'
import useMotionPreference from '../useMotionPreference'
import { followLetters } from '../karaokeFollow.mjs'
import '../karaokeFollow.css'

// `follow` = { words, time } (aligned words, absolute song time): live karaoke fill and wave, letter by letter.
export default function LyricText({ text, hideAnswer = false, time = null, hiddenGroups = null, animationProfiles, follow = null }) {
  const reducedMotion = useMotionPreference()
  const profiles = useMemo(() => {
    try { return validateProfileLibrary(animationProfiles) } catch { return {} }
  }, [animationProfiles])
  const tokens = useMemo(() => parseLyricMarkup(text), [text])
  const quizzes = useMemo(() => lyricQuizzes(text).filter(quiz => hiddenGroups ? hiddenGroups.includes(quiz.group) : hideAnswer), [text, hideAnswer, hiddenGroups])
  const letters = follow?.words ? followLetters(follow.words, follow.time, { wave: !reducedMotion }) : null
  return <span className={`lyric-rich${letters ? ' lyric-follow' : ''}`}>{tokens.map((token, index) => {
    const start = tokens.slice(0, index).reduce((offset, part) => offset + part.text.length, 0)
    const end = start + token.text.length
    let content = token.text
    const quiz = quizzes.find(quiz => start < quiz.end && end > quiz.start)
    if (quiz) {
      content = token.text.slice(0, Math.max(0, quiz.start - start)) +
        (start <= quiz.start ? '________' : '') + token.text.slice(Math.max(0, quiz.end - start))
    }
    const { active, duration, position } = sampleEffect(token, time)
    const profile = profiles[token.effect]
    const animation = token.effect && active && !profile ? `word-${token.effect}` : ''
    const customStyle = profile && active && !reducedMotion ? profileStyle(profile, position, duration) : null
    return <span key={index} style={{ color: token.color, fontWeight: token.bold ? 900 : undefined,
      fontStyle: token.italic ? 'italic' : undefined,
      textDecoration: [token.underline && 'underline', token.strike && 'line-through'].filter(Boolean).join(' ') || undefined,
      textShadow: token.color ? '0 0 16px currentColor' : undefined,
    }}>{(() => {
      // Offsets only match the aligned words while the text is shown as is (not behind a hidden word).
      const followed = letters && content === token.text
      let offset = start
      return content.split(/(\s+)/u).map((part, word) => {
        const from = offset
        offset += part.length
        if (/^\s+$/u.test(part)) return part
        const states = followed ? [...part].map((char, i) => letters.get(from + [...part].slice(0, i).join('').length)) : null
        return <span key={word} className={`lyric-word ${animation}${profile ? ' word-custom-profile' : ''}${states?.some(state => state?.current) ? ' kf-current' : ''}`} style={customStyle || (active && !profile ? {
          animationDuration: `${duration}s`, animationIterationCount: 1, animationDelay: `-${position}s`, animationPlayState: 'paused',
        } : undefined)}>{states ? [...part].map((char, i) => <span key={i} className={`kf-letter${!states[i] || states[i].lit ? ' is-lit' : ''}`}
          style={states[i]?.lift ? { transform: `translateY(${-states[i].lift}px)` } : undefined}>{char}</span>) : part}</span>
      })
    })()}</span>
  })}</span>
}
