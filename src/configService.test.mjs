import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, writeFile, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

test('values with line breaks cannot inject variables into .env and leave the file untouched', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'karaoke-env-'))
  const previous = process.cwd()
  process.chdir(dir)
  try {
    await writeFile(join(dir, '.env'), 'AI_QCM_EVERY=4\n')
    const { updateEnvFile } = await import('../configService.mjs')
    await assert.rejects(updateEnvFile({ NEXTCLOUD_USER: 'ok', NEXTCLOUD_URL: 'http://a\nLOCAL_TRANSCRIPTION_PYTHON=evil.exe' }), /NEXTCLOUD_URL/)
    assert.equal(await readFile(join(dir, '.env'), 'utf-8'), 'AI_QCM_EVERY=4\n')
    assert.equal(process.env.NEXTCLOUD_USER, undefined)
    assert.equal(process.env.LOCAL_TRANSCRIPTION_PYTHON, undefined)
  } finally { process.chdir(previous) }
})
