import test from 'node:test'
import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import express from 'express'
import { parseProgress, registerSeparation } from '../separationService.mjs'
import { separateVocals, stemName } from './separationClient.mjs'

async function serve(options) {
  const app = express()
  registerSeparation(app, options)
  const server = app.listen(0, '127.0.0.1')
  await new Promise(resolve => server.once('listening', resolve))
  return { url: `http://127.0.0.1:${server.address().port}`, close: () => new Promise(resolve => server.close(resolve)) }
}
const upload = (url, headers = { 'X-Karaoke-Request': '1' }) => {
  const form = new FormData()
  form.append('audio', new File([new Uint8Array([1, 2, 3])], 'Ma chanson.mp3', { type: 'audio/mpeg' }))
  return fetch(`${url}/api/separate`, { method: 'POST', body: form, headers })
}
const fakeRun = async ({ audio, outDir, onProgress }) => {
  assert.equal((await fs.readFile(audio)).length, 3)
  onProgress(50)
  const paths = { instrumental: join(outDir, 'instrumental.mp3'), vocals: join(outDir, 'vocals.mp3') }
  await fs.writeFile(paths.instrumental, 'music')
  await fs.writeFile(paths.vocals, 'voice')
  return paths
}

test('progress is read from the Demucs tqdm bar', () => {
  assert.equal(parseProgress(' 12%|██      | 3.5/29.2 [00:01<00:09]\r 47%|█████'), 47)
  assert.equal(parseProgress('100%|██████████|'), 99)
  assert.equal(parseProgress('Selected model is a bag of 1 models.'), null)
  assert.equal(stemName('Ma chanson.mp3', 'vocals'), 'Ma chanson (voix).mp3')
  assert.equal(stemName('Ma chanson.mp3', 'instrumental'), 'Ma chanson (instrumental).mp3')
})

test('separation job runs, reports progress and serves both stems', async () => {
  const server = await serve({ run: fakeRun, check: async () => ({ available: true, gpu: true }) })
  try {
    const status = await (await fetch(`${server.url}/api/separate/status`)).json()
    assert.deepEqual(status, { available: true, gpu: true, busy: false, message: '' })
    const progress = []
    const stems = await separateVocals(`${server.url}/`, new File([new Uint8Array([1, 2, 3])], 'Ma chanson.mp3'), { pollMs: 10, onProgress: value => progress.push(value) })
    assert.equal(await stems.instrumental.text(), 'music')
    assert.equal(await stems.vocals.text(), 'voice')
    assert.equal(stems.instrumental.name, 'Ma chanson (instrumental).mp3')
    assert.equal(progress.at(-1), 100)
  } finally { await server.close() }
})

test('separation refuses foreign origins, missing header, second job and unknown ids', async () => {
  let release
  const slow = options => new Promise(resolve => { release = () => resolve(fakeRun(options)) })
  const server = await serve({ run: slow, check: async () => ({ available: true }) })
  try {
    assert.equal((await upload(server.url, {})).status, 403)
    assert.equal((await upload(server.url, { 'X-Karaoke-Request': '1', Origin: 'https://evil.example' })).status, 403)
    const first = await upload(server.url)
    assert.equal(first.status, 202)
    const { id } = await first.json()
    assert.equal((await upload(server.url)).status, 429)
    assert.equal((await (await fetch(`${server.url}/api/separate/${id}`)).json()).state, 'running')
    assert.equal((await fetch(`${server.url}/api/separate/${id}/instrumental`)).status, 404)
    release()
    assert.equal((await fetch(`${server.url}/api/separate/00000000-0000-0000-0000-000000000000`)).status, 404)
    assert.equal((await fetch(`${server.url}/api/separate/${id}/..%2F..%2Fsecret`)).status, 404)
  } finally { await server.close() }
})

test('separation explains how to install Demucs when it is missing', async () => {
  const server = await serve({ check: async () => ({ available: false }) })
  try {
    const status = await (await fetch(`${server.url}/api/separate/status`)).json()
    assert.equal(status.available, false)
    assert.match(status.message, /install-python-extras/)
    const response = await upload(server.url)
    assert.equal(response.status, 503)
  } finally { await server.close() }
})

test('cancelling a separation stops the job and frees the slot', async () => {
  let seenSignal
  const hang = ({ signal }) => new Promise((_resolve, reject) => { seenSignal = signal; signal.addEventListener('abort', () => reject(new Error('Séparation annulée.'))) })
  const server = await serve({ run: hang, check: async () => ({ available: true }) })
  try {
    const controller = new AbortController()
    const pending = separateVocals(`${server.url}/`, new File([new Uint8Array([1])], 'a.mp3'), { pollMs: 10, signal: controller.signal })
    for (let i = 0; i < 100 && !seenSignal; i++) await new Promise(resolve => setTimeout(resolve, 10))
    assert.equal((await fetch(`${server.url}/api/separate/${'0'.repeat(36)}`, { method: 'DELETE' })).status, 403)
    controller.abort()
    await assert.rejects(pending, { name: 'AbortError' })
    for (let i = 0; i < 100 && !seenSignal.aborted; i++) await new Promise(resolve => setTimeout(resolve, 10))
    assert.equal(seenSignal.aborted, true)
    await new Promise(resolve => setTimeout(resolve, 20))
    assert.equal((await (await fetch(`${server.url}/api/separate/status`)).json()).busy, false)
  } finally { await server.close() }
})
