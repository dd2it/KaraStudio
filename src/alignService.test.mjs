import test from 'node:test'
import assert from 'node:assert/strict'
import express from 'express'
import { once } from 'node:events'
import { registerAlignApi, validateJob } from '../alignService.mjs'

test('validateJob rejette les phrases invalides', () => {
  assert.throws(() => validateJob('pas du json'))
  assert.throws(() => validateJob(JSON.stringify({ lines: [] })))
  assert.throws(() => validateJob(JSON.stringify({ lines: [{ index: 0, start: 5, end: 3, text: 'a' }] })))
  assert.throws(() => validateJob(JSON.stringify({ language: 'fr; rm', lines: [{ index: 0, start: 1, end: 3, text: 'a' }] })))
  assert.equal(validateJob(JSON.stringify({ lines: [{ index: 2, start: 1, end: 3, text: 'a', extra: 1 }] })).lines[0].extra, undefined)
})

test('POST /api/align : envoie audio et phrases au moteur, un calage à la fois', async t => {
  const app = express()
  let seen
  registerAlignApi(app, { run: async job => { seen = job; await new Promise(r => setTimeout(r, 150)); return { lines: [{ index: 0, words: [{ word: 'a', start: 1, end: 2 }] }] } } })
  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => { server.closeAllConnections(); server.close() })
  const url = `http://127.0.0.1:${server.address().port}/api/align`
  const form = () => { const f = new FormData(); f.append('lines', JSON.stringify({ lines: [{ index: 0, start: 1, end: 3, text: 'a' }] })); f.append('audio', new Blob(['xx']), 'a.mp3'); return f }
  const first = fetch(url, { method: 'POST', body: form() })
  await new Promise(r => setTimeout(r, 50))
  assert.equal((await fetch(url, { method: 'POST', body: form() })).status, 429)
  const ok = await first
  assert.equal(ok.status, 200)
  assert.equal((await ok.json()).lines[0].words[0].word, 'a')
  assert.equal(seen.script, 'align_words.py')
  const bad = new FormData(); bad.append('lines', '{}'); bad.append('audio', new Blob(['x']), 'a.mp3')
  assert.equal((await fetch(url, { method: 'POST', body: bad })).status, 400)
  assert.equal((await fetch(url, { method: 'POST', body: JSON.stringify({}), headers: { 'Content-Type': 'application/json' } })).status, 400)
})
