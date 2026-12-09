import test from 'node:test'
import assert from 'node:assert/strict'
import { unzipSync, strFromU8 } from 'fflate'
import { createProject, projectArchive, songMetaFromName } from './projectExport.mjs'
import { parsePlayLevel } from './playLevel.mjs'

test('PC archive preserves original audio and a playable JSON with its matching filename', () => {
  const lyrics = [{ start: 1, end: 5, text: 'Bonjour', color: '#ffffff', effect: 'none' }]
  const project = createProject(lyrics, 'Chanson été.mp3')
  const audio = new Uint8Array([0, 255, 1, 8, 128])
  const files = unzipSync(projectArchive(project, 'Chanson été.mp3', audio))
  assert.deepEqual(files['Chanson été.mp3'], audio)
  const json = strFromU8(files['Chanson été.json'])
  assert.equal(JSON.parse(json).songInfo.audioFile, 'Chanson été.mp3')
  assert.deepEqual(parsePlayLevel(json), project.lyrics)
})

test('invalid timings cannot be exported to either destination', () => {
  assert.throws(() => createProject([{ start: 2, end: 1, text: 'Invalid' }], 'audio.mp3'))
})

test('song title and artist come from the typed values, then from an "Artiste - Titre" file name', () => {
  const lyrics = [{ start: 1, end: 5, text: 'Bonjour' }]
  assert.deepEqual(createProject(lyrics, null, 'a'.repeat(22), null, { title: 'Sous influence', artist: 'Artiste' }).songInfo, { title: 'Sous influence', artist: 'Artiste', audioFile: null, spotifyTrackId: 'a'.repeat(22) })
  const named = createProject(lyrics, 'Artiste Fictif - Titre Inventé.m4a').songInfo
  assert.equal(named.artist, 'Artiste Fictif'); assert.equal(named.title, 'Titre Inventé')
  assert.equal(createProject(lyrics, 'Artiste Fictif - Titre Inventé.m4a', null, null, { title: 'Autre', artist: 'Moi' }).songInfo.artist, 'Moi')
  assert.deepEqual(songMetaFromName('Sans artiste.mp3'), { title: 'Sans artiste', artist: '' })
  assert.equal(createProject(lyrics, null, 'a'.repeat(22)).songInfo.artist, 'Artiste inconnu')
})
