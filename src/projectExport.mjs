import { zipSync, strToU8 } from 'fflate'
import { parsePlayLevel } from './playLevel.mjs'
import { validateStage } from './stage.mjs'

export const MAX_AUDIO_BYTES = 20 * 1024 * 1024

// "Artiste - Titre.mp3" gives both; any other file name is only a title.
export function songMetaFromName(name = '') {
  const base = String(name || '').replace(/\.[^.]+$/, '').trim()
  const parts = base.split(/\s+-\s+/)
  return parts.length >= 2 ? { artist: parts[0].trim(), title: parts.slice(1).join(' - ').trim() } : { title: base, artist: '' }
}

export function createProject(lyrics, audioName, spotifyTrackId = null, stage = null, meta = {}) {
  const cleanStage = validateStage(stage)
  const fromName = songMetaFromName(audioName)
  const title = String(meta.title || '').trim() || fromName.title || 'Titre inconnu'
  const artist = String(meta.artist || '').trim() || fromName.artist || 'Artiste inconnu'
  return {
    timingConvention: 'line-start',
    songInfo: { title, artist, audioFile: audioName || null,
      ...(spotifyTrackId ? { spotifyTrackId } : {}) },
    lyrics: parsePlayLevel(JSON.stringify({ lyrics }), { requireQuizCues: true }),
    ...(cleanStage ? { stage: cleanStage } : {}),
  }
}

export function projectArchive(project, audioName, audioBytes) {
  const name = audioName.replace(/[\\/]/g, '_')
  const jsonName = `${name.replace(/\.[^.]+$/, '')}.json`
  if (name === jsonName) throw new Error('Choisissez un fichier audio, pas un fichier JSON.')
  return zipSync({
    [jsonName]: strToU8(JSON.stringify({ ...project, songInfo: { ...project.songInfo, audioFile: name } }, null, 2)),
    [name]: audioBytes,
  }, { level: 0 })
}

export function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
