import { useEffect, useRef, useState } from 'react'
import { decideSong, fetchParty, removeGuest, updateParty } from '../partyClient.mjs'

const base = import.meta.env.BASE_URL

// Host phone: guests, song proposals and party switches.
export default function HostPartyPanel({ session, onPlay, onExpired }) {
  const [party, setParty] = useState(null)
  const [error, setError] = useState('')
  const [open, setOpen] = useState(true)
  const onExpiredRef = useRef(onExpired)
  useEffect(() => { onExpiredRef.current = onExpired }, [onExpired])

  useEffect(() => {
    let stopped = false, timer
    const poll = async () => {
      if (!document.hidden) {
        try { const data = await fetchParty(base, session.room, AbortSignal.timeout(5000)); if (!stopped) { setParty(data); setError('') } }
        catch (cause) {
          if (stopped) return
          // Pairing gone (TV reset or expired): start again from the TV code.
          if (cause.status === 404) { onExpiredRef.current?.(); return }
          setError('Partie momentanément injoignable.')
        }
      }
      if (!stopped) timer = setTimeout(poll, 2000)
    }
    void poll()
    return () => { stopped = true; clearTimeout(timer) }
  }, [session.room])

  const act = async action => {
    setError('')
    try { const data = await action(); if (data?.proposals) setParty(data) } catch (cause) { setError(cause.message) }
  }
  const accept = proposal => act(async () => {
    const data = await decideSong(base, session, proposal.id, 'accepted')
    if (proposal.kind === 'library' && proposal.projectId) {
      onPlay?.(proposal.projectId, proposal.title, proposal.provider)
      return decideSong(base, session, proposal.id, 'played')
    }
    return data
  })

  if (!party) return error ? <p role="alert" className="party-error">{error}</p> : null
  const pending = party.proposals.filter(item => item.status === 'pending')
  const accepted = party.proposals.filter(item => item.status === 'accepted')
  const ranking = [{ nickname: 'Hôte (vous)', score: party.hostScore, guestId: 'host' }, ...party.guests].sort((a, b) => b.score - a.score)

  return <section className="party-host glass-panel" aria-labelledby="party-host-title">
    <h2 id="party-host-title"><button type="button" className="party-host-toggle" aria-expanded={open} onClick={() => setOpen(value => !value)}>
      Soirée · {party.guests.length} invité{party.guests.length > 1 ? 's' : ''} · {pending.length} proposition{pending.length > 1 ? 's' : ''}
    </button></h2>
    {error && <p role="alert" className="party-error">{error}</p>}
    {open && <>
      {pending.length > 0 && <ul className="party-proposals">{pending.map(item => <li key={item.id}>
        <span><strong>{item.title}</strong>{item.artist ? ` — ${item.artist}` : ''}<small> par {item.nickname}</small></span>
        <span className="party-actions">
          <button type="button" className="neon-btn primary-btn" onClick={() => void accept(item)}>{item.kind === 'library' ? 'Lancer' : 'Accepter'}</button>
          <button type="button" className="outline-btn" onClick={() => void act(() => decideSong(base, session, item.id, 'rejected'))}>Refuser</button>
        </span>
      </li>)}</ul>}
      {accepted.length > 0 && <>
        <h3>À suivre (à chercher dans la bibliothèque ou sur Spotify)</h3>
        <ul className="party-proposals">{accepted.map(item => <li key={item.id}>
          <span><strong>{item.title}</strong>{item.artist ? ` — ${item.artist}` : ''}<small> par {item.nickname}</small></span>
          <button type="button" className="outline-btn" onClick={() => void act(() => decideSong(base, session, item.id, 'played'))}>Jouée</button>
        </li>)}</ul>
      </>}
      {party.guests.length > 0 && <>
        <h3>Classement</h3>
        <ol className="party-ranking">{ranking.map(person => <li key={person.guestId}>
          <span>{person.nickname}</span><span>⭐ {person.score}</span>
          {person.guestId !== 'host' && <button type="button" className="outline-btn" aria-label={`Exclure ${person.nickname}`}
            onClick={() => void act(async () => { await removeGuest(base, session, person.guestId); return fetchParty(base, session.room) })}>Exclure</button>}
        </li>)}</ol>
      </>}
      <div className="party-switches">
        <label><input type="checkbox" checked={party.settings.joinOpen} onChange={event => void act(() => updateParty(base, session, { joinOpen: event.target.checked }))} /> Inscriptions ouvertes</label>
        <label><input type="checkbox" checked={party.settings.proposalsOpen} onChange={event => void act(() => updateParty(base, session, { proposalsOpen: event.target.checked }))} /> Propositions ouvertes</label>
      </div>
    </>}
  </section>
}
