// Generates the PWA icons (PNG) without any dependency: node scripts/make-icons.mjs
import { writeFileSync, mkdirSync } from 'node:fs'
import { deflateSync } from 'node:zlib'

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  return c >>> 0
})
const crc = bytes => { let c = 0xffffffff; for (const b of bytes) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0 }
const chunk = (type, data) => {
  const head = Buffer.alloc(8); head.writeUInt32BE(data.length); head.write(type, 4)
  const tail = Buffer.alloc(4); tail.writeUInt32BE(crc(Buffer.concat([head.subarray(4), data])))
  return Buffer.concat([head, data, tail])
}
function png(size, pixel) {
  const raw = Buffer.alloc((size * 4 + 1) * size)
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0
    for (let x = 0; x < size; x++) {
      const [r, g, b, a] = pixel(x, y)
      raw.set([r, g, b, a], y * (size * 4 + 1) + 1 + x * 4)
    }
  }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(size); ihdr.writeUInt32BE(size, 4); ihdr.set([8, 6, 0, 0, 0], 8)
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))])
}

// Shapes in a 0..1 square; signed distances (negative inside).
const box = (x, y, cx, cy, hw, hh, r = 0) => {
  const dx = Math.abs(x - cx) - hw + r, dy = Math.abs(y - cy) - hh + r
  return Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) + Math.min(Math.max(dx, dy), 0) - r
}
const ellipse = (x, y, cx, cy, rx, ry, angle) => {
  const c = Math.cos(angle), s = Math.sin(angle), dx = x - cx, dy = y - cy
  const u = (dx * c + dy * s) / rx, v = (-dx * s + dy * c) / ry
  return (Math.hypot(u, v) - 1) * Math.min(rx, ry)
}
// Beamed eighth notes, scaled around the centre (scale < 1 leaves the maskable safe zone).
const note = (x, y, scale) => {
  const X = 0.5 + (x - 0.5) / scale, Y = 0.5 + (y - 0.5) / scale
  const heads = Math.min(ellipse(X, Y, 0.33, 0.70, 0.105, 0.075, -0.45), ellipse(X, Y, 0.65, 0.64, 0.105, 0.075, -0.45))
  const stems = Math.min(box(X, Y, 0.418, 0.47, 0.024, 0.22), box(X, Y, 0.738, 0.41, 0.024, 0.22))
  const dx = 0.32, dy = -0.06, len = Math.hypot(dx, dy), t = Math.max(0, Math.min(1, ((X - 0.418) * dx + (Y - 0.27) * dy) / (len * len)))
  const beam = Math.hypot(X - (0.418 + t * dx), Y - (0.27 + t * dy)) - 0.045
  return Math.min(heads, stems, beam) * scale
}
const mix = (a, b, t) => a.map((v, i) => Math.round(v + (b[i] - v) * t))
const top = [255, 45, 149], bottom = [58, 18, 120], ink = [255, 255, 255]

function icon(size, { maskable = false, rounded = true } = {}) {
  const aa = 1.2 / size
  return png(size, (px, py) => {
    const x = (px + 0.5) / size, y = (py + 0.5) / size
    const bg = mix(top, bottom, Math.min(1, Math.max(0, (x * 0.35 + y * 0.9) / 1.1)))
    const outside = maskable || !rounded ? -1 : box(x, y, 0.5, 0.5, 0.5, 0.5, 0.22)
    const coverage = Math.min(1, Math.max(0, 0.5 - outside / aa))
    const n = Math.min(1, Math.max(0, 0.5 - note(x, y, maskable ? 0.62 : 0.8) / aa))
    return [...mix(bg, ink, n), Math.round(255 * coverage)]
  })
}

mkdirSync('public/icons', { recursive: true })
for (const size of [192, 512]) writeFileSync(`public/icons/icon-${size}.png`, icon(size))
writeFileSync('public/icons/maskable-512.png', icon(512, { maskable: true }))
writeFileSync('public/icons/apple-touch-icon.png', icon(180, { rounded: false }))
writeFileSync('public/icons/favicon-64.png', icon(64))
console.log('Icônes générées dans public/icons/')
