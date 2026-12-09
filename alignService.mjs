import { defaultPython, isSameOrigin } from './requestOrigin.mjs'
import { createWriteStream, promises as fs } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { spawn } from 'node:child_process'
import busboy from 'busboy'

// POST /api/align : timestamps mot à mot (Whisper local) des phrases d'un niveau.
// multipart : champ `lines` (JSON : { language, lines: [{ index, start, end, text }] }) + fichier `audio`.
// Un seul calage à la fois (GPU) ; le rapprochement avec les paroles exactes est fait côté appli.

const MAX_AUDIO = 60 * 1024 * 1024
const MAX_LINES = 500
const TIMEOUT = 30 * 60 * 1000

export function validateJob(raw) {
  let job
  try { job = JSON.parse(raw) } catch { throw new Error('Phrases invalides.') }
  const lines = job?.lines
  if (!Array.isArray(lines) || !lines.length || lines.length > MAX_LINES) throw new Error(`Entre 1 et ${MAX_LINES} phrases attendues.`)
  if (job.language !== undefined && !/^[a-z]{2,3}$/.test(job.language)) throw new Error('Langue invalide.')
  for (const line of lines) {
    if (!Number.isInteger(line?.index) || line.index < 0 || typeof line.text !== 'string' || line.text.length > 600 ||
        !Number.isFinite(line.start) || !Number.isFinite(line.end) || line.start < 0 || line.end <= line.start || line.end - line.start > 60) throw new Error('Phrase ou horaires invalides.')
  }
  return { language: job.language || 'fr', lines: lines.map(({ index, start, end, text }) => ({ index, start, end, text })) }
}

function runPython({ python, script, audio, jobFile, env }) {
  return new Promise((resolve, reject) => {
    const child = spawn(python, [script, audio, jobFile], { cwd: process.cwd(), env, windowsHide: true })
    let output = '', errors = ''
    const timer = setTimeout(() => { child.kill(); reject(new Error('Le calage a dépassé le délai.')) }, TIMEOUT)
    child.stdout.on('data', chunk => { output += chunk })
    child.stderr.on('data', chunk => { errors += chunk })
    child.on('error', error => { clearTimeout(timer); reject(error) })
    child.on('close', code => {
      clearTimeout(timer)
      if (code !== 0) return reject(new Error(errors.trim().split('\n').pop() || 'Le calage des mots a échoué.'))
      try { resolve(JSON.parse(output.trim().split(/\r?\n/).pop())) } catch { reject(new Error('Réponse du calage illisible.')) }
    })
  })
}

export function registerAlignApi(app, { run = runPython, env = process.env } = {}) {
  let busy = false
  app.post('/api/align', async (request, response) => {
    const origin = request.get('origin')
    if (!isSameOrigin(request)) return response.status(403).json({ error: 'Origine non autorisée.' })
    if (!request.headers['content-type']?.includes('multipart/form-data')) return response.status(400).json({ error: 'Envoi multipart attendu.' })
    if (busy) return response.status(429).json({ error: 'Un calage est déjà en cours. Patientez.' })
    busy = true
    const dir = join(tmpdir(), `karaoke-align-${randomUUID()}`)
    try {
      await fs.mkdir(dir)
      let audio = null, rawJob = null
      await new Promise((resolve, reject) => {
        const parser = busboy({ headers: request.headers, limits: { fileSize: MAX_AUDIO, files: 1, fields: 2, fieldSize: 1024 * 1024 } })
        const writes = []
        parser.on('field', (name, value) => { if (name === 'lines') rawJob = value })
        parser.on('file', (_name, stream) => {
          const path = join(dir, 'audio')
          const output = createWriteStream(path)
          stream.on('limit', () => reject(Object.assign(new Error('La musique est trop volumineuse.'), { status: 413 })))
          stream.pipe(output)
          writes.push(new Promise((ok, fail) => { output.on('finish', () => { audio = path; ok() }); output.on('error', fail) }))
        })
        parser.on('error', reject)
        parser.on('close', () => Promise.all(writes).then(resolve, reject))
        request.pipe(parser)
      })
      if (!audio || !rawJob) throw Object.assign(new Error('Audio et phrases requis.'), { status: 400 })
      let job
      try { job = validateJob(rawJob) } catch (error) { throw Object.assign(error, { status: 400 }) }
      const jobFile = join(dir, 'lines.json')
      await fs.writeFile(jobFile, JSON.stringify(job), 'utf-8')
      const result = await run({ python: env.LOCAL_TRANSCRIPTION_PYTHON || defaultPython(), script: 'align_words.py', audio, jobFile, env })
      response.json({ lines: Array.isArray(result?.lines) ? result.lines : [], engine: result?.engine === 'whisperx' ? 'whisperx' : 'faster-whisper' })
    } catch (error) {
      response.status(error.status || 500).json({ error: error.status ? error.message : 'Le calage des mots a échoué. Vérifiez le moteur Whisper local.' })
    } finally {
      busy = false
      void fs.rm(dir, { recursive: true, force: true })
    }
  })
}
