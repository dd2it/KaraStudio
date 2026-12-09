import { useEffect, useRef, useState } from 'react'
import { fetchGuestView, proposeSong, secondsLeft, sendAnswer, withdrawSong } from '../partyClient.mjs'

const base = import.meta.env.BASE_URL
const statusLabel = { pending: 'En attente', accepted: 'Acceptée 🎉', rejected: 'Refusée', played: 'Jouée', withdrawn: 'Retirée' }

// Guest phone: answers the quiz shown on the TV and proposes songs. Never controls playback.
export default function GuestPhone({ session, onExpired }) {
  const [view, setView] = useState(null)
  const [receivedAt, setReceivedAt] = useState(0)
  const [now, setNow] = useState(() => Date.now())
  const [tab, setTab] = useState('quiz')
  const [error, setError] = useState('')
  const [pendingChoice, setPendingChoice] = useState('')
  const expired = useRef(onExpired)
  useEffect(() => { expired.current = onExpired }, [onExpired])

  // Polling: fast around a question, slow otherwise, paused when the page is hidden.
  useEffect(() => {
    let stopped = false, timer
    const poll = async () => {
      if (document.hidden) { timer = setTimeout(poll, 2000); return }
      let delay
      try {
        const data = await fetchGuestView(base, session, AbortSignal.timeout(5000))
        if (stopped) return
        setView(data)
        setReceivedAt(Date.now())
        setError('')
        delay = data.pollMs
      } catch (cause) {
        if (stopped) return
        if (cause.status === 401 || cause.status === 404) { expired.current?.(); return }
        setError('Connexion au karaoké perdue, nouvelle tentative…')
        delay = 3000
      }
      if (!stopped) timer = setTimeout(poll, delay)
    }
    void poll()
    return () => { stopped = true; clearTimeout(timer) }
  }, [session])

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 250)
    return () => clearInterval(timer)
  }, [])

  const answer = async choice => {
    if (!view?.quiz || view.quiz.myAnswer) return
    setPendingChoice(choice)
    try {
      const result = await sendAnswer(base, session, view.quiz.key, choice)
      setView(current => current?.quiz ? { ...current, quiz: { ...current.quiz, myAnswer: choice, correct: result.correct },
        me: { ...current.me, score: current.me.score + (result.correct ? 1 : 0) } } : current)
    } catch (cause) { setError(cause.message) } finally { setPendingChoice('') }
  }

  if (!view) return <main className="phone-link party-phone"><p role={error ? 'alert' : 'status'}>{error || 'Connexion à la soirée…'}</p></main>

  const quiz = view.quiz
  return <main className="party-phone party-guest">
    <header className="party-guest-header">
      <span className="party-me">{view.me.nickname}</span>
      <span className="party-score" aria-label={`Score : ${view.me.score} points`}>⭐ {view.me.score}</span>
    </header>
    <nav className="party-tabs" aria-label="Sections">
      <button type="button" aria-pressed={tab === 'quiz'} onClick={() => setTab('quiz')}>Quiz{quiz && !quiz.myAnswer ? ' •' : ''}</button>
      <button type="button" aria-pressed={tab === 'propose'} onClick={() => setTab('propose')}>Proposer</button>
    </nav>
    {error && <p role="alert" className="party-error">{error}</p>}
    {tab === 'quiz' ? <section className="party-quiz">
      {quiz ? <>
        <p className="party-quiz-title" role="status">Quel est le mot caché ?</p>
        {!quiz.myAnswer && <p className="party-countdown" role="timer" aria-live="off">{secondsLeft(quiz.closesIn, receivedAt, now)} s</p>}
        <div className="party-choices">
          {quiz.choices.map(choice => <button key={choice} type="button" className="neon-btn party-choice"
            disabled={Boolean(quiz.myAnswer) || Boolean(pendingChoice)}
            aria-pressed={quiz.myAnswer === choice}
            data-result={quiz.myAnswer === choice ? (quiz.correct ? 'correct' : 'wrong') : undefined}
            onClick={() => void answer(choice)}>{choice}</button>)}
        </div>
        {quiz.myAnswer && <p className="party-feedback" role="status">{quiz.correct ? 'Bravo, +1 point !' : 'Raté… la prochaine sera la bonne !'}</p>}
      </> : <p className="party-waiting" role="status">{view.nextQuizIn !== null && view.nextQuizIn < 10
        ? 'Prochaine question dans un instant…'
        : view.playing ? 'Chantez ! La prochaine question arrivera ici.' : 'En attente de la prochaine chanson.'}</p>}
    </section> : <GuestPropose session={session} view={view} onChanged={proposals => setView(current => ({ ...current, myProposals: proposals }))}
      onRefresh={() => fetchGuestView(base, session).then(setView).catch(() => {})} />}
  </main>
}

function GuestPropose({ session, view, onChanged, onRefresh }) {
  const [songs, setSongs] = useState([])
  const [title, setTitle] = useState('')
  const [artist, setArtist] = useState('')
  const [query, setQuery] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    const controller = new AbortController()
    fetch(`${base}api/home-assistant/projects`, { signal: controller.signal })
      .then(response => response.ok ? response.json() : { projects: [] })
      .then(data => { if (!controller.signal.aborted && Array.isArray(data.projects)) setSongs(data.projects) })
      .catch(() => { /* Library optional: free text still works. */ })
    return () => controller.abort()
  }, [])

  const mine = view.myProposals || []
  const submit = async song => {
    setBusy(true)
    setNotice('')
    try {
      await proposeSong(base, session, song)
      setNotice('Proposition envoyée à l’hôte !')
      setTitle(''); setArtist('')
      onRefresh()
    } catch (cause) { setNotice(cause.message) } finally { setBusy(false) }
  }
  const withdraw = async id => {
    try { await withdrawSong(base, session, id); onChanged(mine.filter(item => item.id !== id)) } catch (cause) { setNotice(cause.message) }
  }
  const filtered = songs.filter(song => song.title?.toLowerCase().includes(query.trim().toLowerCase())).slice(0, 30)

  if (!view.proposalsOpen) return <section className="party-propose"><p>L’hôte a fermé les propositions pour le moment.</p></section>
  return <section className="party-propose">
    {notice && <p role="status" className="party-notice">{notice}</p>}
    {songs.length > 0 && <>
      <h2>Dans la bibliothèque</h2>
      <input className="neon-input" type="search" value={query} onChange={event => setQuery(event.target.value)} placeholder="Chercher un titre" aria-label="Chercher dans la bibliothèque" />
      <ul className="party-library">{filtered.map(song => <li key={song.id}>
        <span>{song.title}</span>
        <button type="button" className="neon-btn outline-btn" disabled={busy} onClick={() => void submit({ projectId: song.id, title: song.title })}>Proposer</button>
      </li>)}</ul>
    </>}
    <h2>Autre morceau</h2>
    <form className="party-free" onSubmit={event => { event.preventDefault(); void submit({ title, artist }) }}>
      <input className="neon-input" value={title} maxLength={100} onChange={event => setTitle(event.target.value)} placeholder="Titre" aria-label="Titre" required />
      <input className="neon-input" value={artist} maxLength={100} onChange={event => setArtist(event.target.value)} placeholder="Artiste (facultatif)" aria-label="Artiste" />
      <button type="submit" className="neon-btn primary-btn" disabled={busy || !title.trim()}>Proposer</button>
    </form>
    {mine.length > 0 && <>
      <h2>Mes propositions</h2>
      <ul className="party-mine">{mine.map(item => <li key={item.id}>
        <span>{item.title}{item.artist ? ` — ${item.artist}` : ''}</span>
        <small>{statusLabel[item.status] || item.status}</small>
        {item.status === 'pending' && <button type="button" className="outline-btn" onClick={() => void withdraw(item.id)}>Retirer</button>}
      </li>)}</ul>
    </>}
  </section>
}
