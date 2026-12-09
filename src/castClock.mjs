// Spotify keeps playing when the host's phone goes to the background (Spotify app opened,
// screen off): its last known position is extrapolated until the end of the track.
export function spotifyEstimate(snapshot, age) {
  if (snapshot.source !== 'spotify' || !snapshot.playing || !(snapshot.duration > 0)) return null
  const time = snapshot.time + age * snapshot.rate / 1000
  return time < snapshot.duration ? time : null
}

export function castTime(snapshot, elapsed, latency = 0) {
  const age = Math.max(0, snapshot.serverTime - snapshot.updatedAt) + elapsed + latency
  if (age > 2000) {
    const estimate = spotifyEstimate(snapshot, age)
    return estimate === null ? { time: snapshot.time, stale: true } : { time: estimate, stale: false, estimated: true }
  }
  return { time: snapshot.time + (snapshot.playing ? age * snapshot.rate / 1000 : 0), stale: false }
}
