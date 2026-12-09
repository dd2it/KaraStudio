import { STAGE_LIMITS, validateImages } from './stage.mjs'

const MAX_SIDE = 1280
const ACCEPTED = /^image\/(?:jpeg|png|webp|gif|avif)$/

/** Réduit une photo (1280 px max, JPEG) pour l'embarquer dans le niveau. Retourne une data URL. */
export async function photoToDataUrl(file) {
  if (!ACCEPTED.test(file.type)) throw new Error('Format non pris en charge : utilisez JPEG, PNG, WebP, GIF ou AVIF.')
  if (file.size > 25 * 1024 * 1024) throw new Error('Photo trop lourde (25 Mo maximum avant réduction).')
  const bitmap = await createImageBitmap(file).catch(() => { throw new Error('Impossible de lire cette image.') })
  try {
    const ratio = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(bitmap.width * ratio))
    canvas.height = Math.max(1, Math.round(bitmap.height * ratio))
    canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    for (const quality of [0.82, 0.7, 0.58, 0.45]) {
      const url = canvas.toDataURL('image/jpeg', quality)
      if (url.length <= STAGE_LIMITS.maxImageChars) { validateImages({ 'img-check': url }); return url }
    }
    throw new Error('Photo trop détaillée : choisissez une image plus simple ou plus petite.')
  } finally { bitmap.close() }
}

export const newImageId = existing => {
  let id
  do { id = `img-${Math.random().toString(36).slice(2, 8)}` } while (existing.has(id) || id.length < 7)
  return id
}
