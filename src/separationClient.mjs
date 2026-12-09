// Voice isolation client: uploads the song, follows the job, downloads both stems.
const wait = (ms, signal) => new Promise((resolve, reject) => {
  if (signal?.aborted) return reject(new DOMException('Aborted', 'AbortError'))
  const timer = setTimeout(resolve, ms)
  signal?.addEventListener('abort', () => { clearTimeout(timer); reject(new DOMException('Aborted', 'AbortError')) }, { once: true })
})

const readError = async (response, fallback) => (await response.json().catch(() => ({}))).error || fallback

export const stemName = (name, stem) => `${String(name || 'musique').replace(/\.[^.]+$/, '')} (${stem === 'vocals' ? 'voix' : 'instrumental'}).mp3`

async function follow(base, id, file, { signal, onProgress, fetchApi, pollMs }) {
  for (;;) {
    await wait(pollMs, signal)
    const response = await fetchApi(`${base}api/separate/${id}`, { signal })
    if (!response.ok) throw new Error(await readError(response, 'Isolation de la voix interrompue.'))
    const job = await response.json()
    onProgress(job.progress || 0)
    if (job.state === 'error') throw new Error(job.error || 'L’isolation de la voix a échoué.')
    if (job.state === 'done') break
  }
  const stems = {}
  for (const stem of ['instrumental', 'vocals']) {
    const response = await fetchApi(`${base}api/separate/${id}/${stem}`, { signal })
    if (!response.ok) throw new Error(await readError(response, 'Fichier séparé indisponible.'))
    stems[stem] = new File([await response.blob()], stemName(file.name, stem), { type: 'audio/mpeg' })
  }
  return stems
}

export async function separateVocals(base, file, { signal, onProgress = () => {}, fetchApi = globalThis.fetch, pollMs = 1500 } = {}) {
  const form = new FormData()
  form.append('audio', file, file.name)
  const started = await fetchApi(`${base}api/separate`, { method: 'POST', body: form, headers: { 'X-Karaoke-Request': '1' }, signal })
  if (!started.ok) throw new Error(await readError(started, 'Impossible de lancer l’isolation de la voix.'))
  const { id } = await started.json()
  // Leaving (Annuler, another song) stops Demucs on the server too, which frees the GPU.
  const cancel = () => { void fetchApi(`${base}api/separate/${id}`, { method: 'DELETE', headers: { 'X-Karaoke-Request': '1' } }).catch(() => {}) }
  signal?.addEventListener('abort', cancel, { once: true })
  try { return await follow(base, id, file, { signal, onProgress, fetchApi, pollMs }) } finally { signal?.removeEventListener('abort', cancel) }
}
