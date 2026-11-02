// Placeholder app icons (Task 19): a gold "OCL" monogram on navy, until Jerry supplies the final
// artwork (// HUMAN in docs/PLAN.md). No image library: a tiny PNG encoder over node:zlib.
//
//   node scripts/gen-icons.mjs        # writes public/icons/*.png
//
// The letters sit inside the central 60% of the square, so the same art works as a maskable icon
// (Android crops to a circle or squircle within the central 80%).

import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'

const NAVY = [0x0b, 0x1e, 0x3d, 0xff]
const GOLD = [0xc9, 0xa8, 0x4c, 0xff]

// 5×7 block letters.
const GLYPHS = {
  O: ['.###.', '#...#', '#...#', '#...#', '#...#', '#...#', '.###.'],
  C: ['.####', '#....', '#....', '#....', '#....', '#....', '.####'],
  L: ['#....', '#....', '#....', '#....', '#....', '#....', '#####'],
}

function monogram(size) {
  const text = 'OCL'
  const cols = text.length * 5 + (text.length - 1) // one blank column between letters
  const cell = Math.floor((size * 0.6) / cols)
  const width = cols * cell
  const height = 7 * cell
  const left = Math.floor((size - width) / 2)
  const top = Math.floor((size - height) / 2)
  const px = new Uint8Array(size * size * 4)
  for (let i = 0; i < size * size; i++) px.set(NAVY, i * 4)
  ;[...text].forEach((ch, k) => {
    GLYPHS[ch].forEach((row, y) => {
      ;[...row].forEach((on, x) => {
        if (on !== '#') return
        const x0 = left + (k * 6 + x) * cell
        const y0 = top + y * cell
        for (let yy = y0; yy < y0 + cell; yy++)
          for (let xx = x0; xx < x0 + cell; xx++) px.set(GOLD, (yy * size + xx) * 4)
      })
    })
  })
  return px
}

const CRC = new Uint32Array(256).map((_, n) => {
  let c = n
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  return c >>> 0
})
function crc32(buf) {
  let c = 0xffffffff
  for (const b of buf) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}
function chunk(type, data) {
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length)
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data])
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(body))
  return Buffer.concat([len, body, crc])
}
function png(size, rgba) {
  const header = Buffer.alloc(13)
  header.writeUInt32BE(size, 0)
  header.writeUInt32BE(size, 4)
  header[8] = 8 // bit depth
  header[9] = 6 // RGBA
  const raw = Buffer.alloc(size * (size * 4 + 1))
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0 // filter: none
    Buffer.from(rgba.buffer, y * size * 4, size * 4).copy(raw, y * (size * 4 + 1) + 1)
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

const out = path.join(import.meta.dirname, '..', 'public', 'icons')
fs.mkdirSync(out, { recursive: true })
for (const [name, size] of [
  ['icon-192.png', 192],
  ['icon-512.png', 512],
  ['maskable-512.png', 512],
  ['apple-touch-icon.png', 180],
]) {
  fs.writeFileSync(path.join(out, name), png(size, monogram(size)))
  console.log(`wrote public/icons/${name}`)
}
