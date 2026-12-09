import { useEffect, useState } from 'react'
import LocalQrCode from './LocalQrCode'
import { fetchParty } from '../partyClient.mjs'

const base = import.meta.env.BASE_URL

// TV overlay during the evening: join QR, upcoming songs and the ranking.
export default function PartyOverlay({ room, joinUrl, showRanking }) {
  const [party, setParty] = useState(null)

  useEffect(() => {
    let stopped = false, timer
    const poll = async () => {
      try { const data = await fetchParty(base, room, AbortSignal.timeout(5000)); if (!stopped) setParty(data) } catch { /* Keep the last view. */ }
      if (!stopped) timer = setTimeout(poll, 3000)
    }
    void poll()
    return () => { stopped = true; clearTimeout(timer) }
  }, [room])

  if (!party) return null
  const upcoming = party.proposals.filter(item => item.status === 'accepted').slice(0, 3)
  const pending = party.proposals.filter(item => item.status === 'pending').length
  const ranking = [{ guestId: 'host', nickname: 'Hôte', score: party.hostScore }, ...party.guests]
    .sort((a, b) => b.score - a.score).slice(0, 5)

  return <>
    {party.settings.joinOpen && joinUrl && <aside className="party-tv-join" aria-label="Rejoindre la soirée">
      <LocalQrCode value={joinUrl} label="Rejoindre la soirée" size={120} />
      <p>Rejoindre · {party.guests.length} invité{party.guests.length > 1 ? 's' : ''}</p>
    </aside>}
    <div className="party-tv-board">
    {(upcoming.length > 0 || pending > 0) && <aside className="party-tv-next" aria-label="À suivre">
      {upcoming.length > 0 && <><h2>À suivre</h2><ol>{upcoming.map(item => <li key={item.id}>{item.title}<small> · {item.nickname}</small></li>)}</ol></>}
      {pending > 0 && <p>{pending} proposition{pending > 1 ? 's' : ''} en attente</p>}
    </aside>}
    {showRanking && party.guests.length > 0 && <section className="party-tv-ranking" aria-label="Classement">
      <h2>Classement</h2>
      <ol>{ranking.map(person => <li key={person.guestId}><span>{person.nickname}</span><span>⭐ {person.score}</span></li>)}</ol>
    </section>}
    </div>
  </>
}
