import { createReadStream, createWriteStream, promises as fs } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { spawn } from 'node:child_process'
import busboy from 'busboy'
import { defaultPython, isSameOrigin } from './requestOrigin.mjs'

// Voice isolation (Demucs) for the instrumental karaoke mode.
//   GET    /api/separate/status     -> { available, gpu, busy, message }  (is Demucs installed?)
//   POST   /api/separate            multipart `audio` -> { id }           (one job at a time: GPU)
//   GET    /api/separate/:id        -> { state, progress, error }
//   DELETE /api/separate/:id        cancels the job and deletes its files
//   GET    /api/separate/:id/:stem  -> MP3 (stem = instrumental | vocals)
// Results are kept one hour, then deleted.

const MAX_AUDIO = 60 * 1024 * 1024
const TIMEOUT = 30 * 60 * 1000
const UPLOAD_TIMEOUT = 3 * 60 * 1000
const KEEP = 60 * 60 * 1000
const ID = /^[a-f0-9-]{36}$/
const PREFIX = 'karaoke-separate-'
const INSTALL = 'Isolation de voix non installée : lancez scripts/install-python-extras (Demucs + PyTorch), puis redémarrez l’API.'
const FAILED = 'La séparation a échoué. Le détail est dans le journal de l’API.'
const CANCELLED = 'Séparation annulée.'

// Demucs prints a tqdm bar on stderr ("…| 42%|…" or " 42%|"): keep the last percentage.
export function parseProgress(text) {
  const matches = [...String(text).matchAll(/(\d{1,3})%\|/g)]
  if (!matches.length) return null
  return Math.min(99, Number(matches.at(-1)[1]))
}

function runSeparation({ python, audio, outDir, env, onProgress, signal }) {
  return new Promise((resolve, reject) => {
    const child = spawn(python, ['separate_vocals.py', audio, outDir], { cwd: process.cwd(), env, windowsHide: true })
    let output = '', errors = ''
    const stop = () => child.kill()
    signal?.addEventListener('abort', stop, { once: true })
    const timer = setTimeout(() => { child.kill(); reject(new Error('La séparation a dépassé le délai.')) }, TIMEOUT)
    child.stdout.on('data', chunk => { output += chunk })
    child.stderr.on('data', chunk => {
      errors = (errors + chunk).slice(-4000)
      const progress = parseProgress(chunk)
      if (progress !== null) onProgress(progress)
    })
    child.on('error', error => { clearTimeout(timer); reject(error) })
    child.on('close', code => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', stop)
      if (signal?.aborted) return reject(new Error(CANCELLED))
      if (code !== 0) return reject(new Error(errors.trim().split(/\r?\n/).pop() || 'La séparation a échoué.'))
      try { resolve(JSON.parse(output.trim().split(/\r?\n/).pop())) } catch { reject(new Error('Réponse de la séparation illisible.')) }
    })
  })
}

function checkInstalled({ python, env }) {
  return new Promise(resolve => {
    const child = spawn(python, ['-c', 'import demucs, torch; print(torch.cuda.is_available())'], { env, windowsHide: true })
    let output = ''
    child.stdout.on('data', chunk => { output += chunk })
    child.on('error', () => resolve({ available: false }))
    child.on('close', code => resolve(code === 0 ? { available: true, gpu: output.trim() === 'True' } : { available: false }))
  })
}

// Folders left by a previous run of the API (crash, restart) are removed at start.
async function purgeLeftovers(dir = tmpdir()) {
  const names = await fs.readdir(dir).catch(() => [])
  await Promise.all(names.filter(name => name.startsWith(PREFIX)).map(name => fs.rm(join(dir, name), { recursive: true, force: true }).catch(() => {})))
}

export function registerSeparation(app, { run = runSeparation, check = checkInstalled, env = process.env, now = Date.now, log = console } = {}) {
  const jobs = new Map()
  let installed = null // promise: concurrent requests share one check
  const python = () => env.LOCAL_TRANSCRIPTION_PYTHON || defaultPython()
  const isInstalled = () => (installed ??= check({ python: python(), env }))
  const guard = (request, response, next) => {
    if (!isSameOrigin(request)) return response.status(403).json({ error: 'Origine non autorisée.' })
    if (request.method !== 'GET' && request.get('x-karaoke-request') !== '1') return response.status(403).json({ error: 'Requête non autorisée.' })
    next()
  }
  const remove = job => { jobs.delete(job.id); return fs.rm(job.dir, { recursive: true, force: true }).catch(() => {}) }
  const forget = async () => {
    for (const job of [...jobs.values()]) if (job.state !== 'running' && now() - job.finishedAt > KEEP) await remove(job)
  }
  const running = () => [...jobs.values()].some(job => job.state === 'running')
  if (run === runSeparation) {
    void purgeLeftovers()
    setInterval(() => { void forget() }, 5 * 60 * 1000).unref()
  }

  app.get('/api/separate/status', guard, async (_request, response) => {
    const status = await isInstalled()
    response.set('Cache-Control', 'no-store').json({ available: status.available, gpu: Boolean(status.gpu), busy: running(), message: status.available ? '' : INSTALL })
  })

  app.post('/api/separate', guard, async (request, response) => {
    await forget()
    if (!request.headers['content-type']?.includes('multipart/form-data')) return response.status(400).json({ error: 'Envoi multipart attendu.' })
    if (!(await isInstalled()).available) { request.resume(); return response.status(503).json({ error: INSTALL }) }
    if (running()) { request.resume(); return response.status(429).json({ error: 'Une séparation est déjà en cours. Patientez.' }) }
    const id = randomUUID()
    const dir = join(tmpdir(), `${PREFIX}${id}`)
    const job = { id, dir, state: 'running', progress: 0, error: '', files: null, finishedAt: 0, abort: new AbortController() }
    jobs.set(id, job)
    try {
      await fs.mkdir(dir)
      const audio = await new Promise((resolve, reject) => {
        let saved = null
        // A stalled upload must not hold the single GPU slot.
        const stalled = setTimeout(() => { request.destroy(); reject(Object.assign(new Error('Envoi trop lent, réessayez.'), { status: 408 })) }, UPLOAD_TIMEOUT)
        const fail = error => { clearTimeout(stalled); reject(error) }
        const parser = busboy({ headers: request.headers, limits: { fileSize: MAX_AUDIO, files: 1, fields: 0 } })
        const writes = []
        parser.on('file', (name, stream, info) => {
          if (name !== 'audio') { stream.resume(); return }
          const ext = (/\.[a-z0-9]{1,5}$/i.exec(info.filename || '')?.[0] || '.audio').toLowerCase()
          const path = join(dir, `source${ext}`)
          const output = createWriteStream(path)
          stream.on('limit', () => { output.destroy(); fail(Object.assign(new Error('La musique dépasse 60 Mio.'), { status: 413 })) })
          stream.pipe(output)
          writes.push(new Promise((ok, error) => { output.on('finish', () => { saved = path; ok() }); output.on('error', error) }))
        })
        parser.on('error', () => fail(Object.assign(new Error('Envoi incomplet ou invalide.'), { status: 400 })))
        parser.on('close', () => Promise.all(writes).then(() => { clearTimeout(stalled); resolve(saved) }, fail))
        request.pipe(parser)
      })
      if (!audio) throw Object.assign(new Error('Fichier audio requis.'), { status: 400 })
      response.status(202).json({ id })
      run({ python: python(), audio, outDir: dir, env, signal: job.abort.signal, onProgress: value => { job.progress = value } })
        .then(result => {
          if (job.abort.signal.aborted) return
          job.files = { instrumental: result.instrumental, vocals: result.vocals }; job.state = 'done'; job.progress = 100
        })
        .catch(error => {
          job.state = 'error'
          if (job.abort.signal.aborted) { job.error = CANCELLED; return }
          log.warn?.(`Séparation de voix : ${error.message}`)
          job.error = FAILED
        })
        .finally(() => {
          job.finishedAt = now()
          if (job.abort.signal.aborted) void remove(job)
          else void fs.rm(audio, { force: true }).catch(() => {})
          if (job.state === 'error') void fs.rm(join(dir, 'demucs'), { recursive: true, force: true }).catch(() => {})
        })
    } catch (error) {
      void remove(job)
      if (!response.headersSent) response.status(error.status || 500).json({ error: error.status ? error.message : FAILED })
    }
  })

  const findJob = (request, response) => {
    const job = ID.test(request.params.id) && jobs.get(request.params.id)
    if (!job) response.status(404).json({ error: 'Séparation introuvable ou expirée.' })
    return job
  }

  app.get('/api/separate/:id', guard, (request, response) => {
    const job = findJob(request, response)
    if (job) response.set('Cache-Control', 'no-store').json({ state: job.state, progress: job.progress, error: job.error })
  })

  // Cancel: Demucs is stopped, then the job and its files are removed (once the process has exited).
  app.delete('/api/separate/:id', guard, (request, response) => {
    const job = findJob(request, response)
    if (!job) return
    if (job.state === 'running') job.abort.abort()
    else void remove(job)
    response.sendStatus(204)
  })

  app.get('/api/separate/:id/:stem', guard, (request, response) => {
    const job = ID.test(request.params.id) && jobs.get(request.params.id)
    const stem = request.params.stem
    if (!job || job.state !== 'done' || !['instrumental', 'vocals'].includes(stem)) return response.status(404).json({ error: 'Fichier indisponible.' })
    response.set({ 'Content-Type': 'audio/mpeg', 'Cache-Control': 'no-store', 'Content-Disposition': `attachment; filename="${stem}.mp3"` })
    createReadStream(job.files[stem]).on('error', () => response.destroy()).pipe(response)
  })
}
