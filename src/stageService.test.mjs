import test from 'node:test'
import assert from 'node:assert/strict'
import { createStageService, heuristicCues } from '../stageService.mjs'

const lyrics = [
  { start: 5, end: 9, text: 'a', section: 'Couplet 1' }, { start: 9, end: 13, text: 'b', section: 'Couplet 1' },
  { start: 14, end: 18, text: 'c', section: 'Refrain' }, { start: 18, end: 22, text: 'd', section: 'Refrain' },
  { start: 24, end: 28, text: 'e', section: 'Couplet 2' },
]

test('mise en scène locale : un fond par section, flash entre sections, lumière sur le refrain', () => {
  const cues = heuristicCues(lyrics)
  assert.equal(cues.filter(c => c.type === 'background').length, 3)
  assert.equal(cues.filter(c => c.type === 'flash').length, 2)
  assert.equal(cues.filter(c => c.type === 'wash').length, 1)
  assert.ok(cues.every((c, i) => i === 0 || cues[i - 1].at <= c.at))
})

test('le LLM est validé : repères invalides écartés, sinon repli local', async () => {
  const good = Array.from({ length: 4 }, (_, i) => ({ type: 'flash', at: 5 + i * 5 }))
  const ok = createStageService({ fetcher: async () => ({ ok: true, json: async () => ({ choices: [{ message: { content: JSON.stringify({ cues: [...good, { type: 'laser', at: 1 }, { type: 'flash', at: 500 }] }) } }] }) }) })
  const result = await ok({ lyrics, duration: 60 })
  assert.equal(result.engine, 'llm')
  assert.equal(result.cues.length, 4)
  assert.equal(result.rejected, 2)
  const bad = createStageService({ fetcher: async () => ({ ok: true, json: async () => ({ choices: [{ message: { content: 'pas du json' } }] }) }) })
  assert.equal((await bad({ lyrics, duration: 60 })).engine, 'local')
  const down = createStageService({ fetcher: async () => { throw new Error('réseau') } })
  assert.equal((await down({ lyrics, duration: 60 })).engine, 'local')
})
