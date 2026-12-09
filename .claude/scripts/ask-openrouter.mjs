#!/usr/bin/env node
// Asks one OpenRouter model a question. The prompt is read from stdin so no
// content is ever interpolated into a shell command.
//   node .claude/scripts/ask-openrouter.mjs <model> [--system "<text>"] [--max-tokens N] < prompt.txt
// The key comes from OPENROUTER_API_KEY (process env, or on Windows the user
// environment). It is never printed, logged or written anywhere.
import { execFileSync } from 'node:child_process'

const [model, ...rest] = process.argv.slice(2)
if (!model) {
  console.error('Usage: ask-openrouter.mjs <model> [--system "<text>"] < prompt')
  process.exit(2)
}
const systemIndex = rest.indexOf('--system')
const system = systemIndex >= 0 ? rest[systemIndex + 1] : ''
const maxIndex = rest.indexOf('--max-tokens')
const maxTokens = Number(maxIndex >= 0 ? rest[maxIndex + 1] : 4000) || 4000

function apiKey() {
  if (process.env.OPENROUTER_API_KEY) return process.env.OPENROUTER_API_KEY
  if (process.platform !== 'win32') return ''
  try {
    return execFileSync('powershell.exe', ['-NoProfile', '-Command',
      "[Environment]::GetEnvironmentVariable('OPENROUTER_API_KEY','User')"], { encoding: 'utf8' }).trim()
  } catch { return '' }
}

const key = apiKey()
if (!key) { console.error('OPENROUTER_API_KEY introuvable.'); process.exit(3) }

let prompt = ''
for await (const chunk of process.stdin) prompt += chunk
if (!prompt.trim()) { console.error('Consigne vide sur stdin.'); process.exit(2) }

const messages = [...(system ? [{ role: 'system', content: system }] : []), { role: 'user', content: prompt }]
const response = await fetch('https://openrouter.ai/api/v1/chat/completions', {
  method: 'POST',
  headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', 'X-Title': 'karaoke-react agents' },
  body: JSON.stringify({ model, messages, max_tokens: maxTokens }),
  signal: AbortSignal.timeout(300_000),
})
const data = await response.json().catch(() => ({}))
if (!response.ok) {
  console.error(`OpenRouter ${response.status}: ${data?.error?.message || 'erreur inconnue'}`)
  process.exit(1)
}
const message = data.choices?.[0]?.message
process.stdout.write(`${message?.content ?? ''}\n`)
const citations = data.citations || message?.annotations?.map(a => a.url_citation?.url).filter(Boolean)
if (citations?.length) process.stdout.write(`\nSources :\n${citations.map((url, i) => `[${i + 1}] ${url}`).join('\n')}\n`)
console.error(`[${data.model || model} · ${data.usage?.total_tokens ?? '?'} tokens]`)
