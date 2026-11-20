// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { clampFit, cropToBlob, drawRect } from './avatar.ts'

// Task 48: the photo is cut to the circle's square and saved as a 256 px WebP (JPEG fallback).

const canvases: HTMLCanvasElement[] = []

function fakeCanvas(webp: boolean) {
  const drawImage = vi.fn()
  const ctx = { fillRect: vi.fn(), drawImage, fillStyle: '', imageSmoothingQuality: '' }
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (
    this: HTMLCanvasElement,
  ) {
    canvases.push(this)
    return ctx as never
  })
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(function (cb, type) {
    const made = type === 'image/webp' && !webp ? 'image/png' : (type ?? 'image/png')
    cb(new Blob(['x'], { type: made }))
  })
  return drawImage
}
const IMG = { naturalWidth: 800, naturalHeight: 600 } as HTMLImageElement

afterEach(() => vi.restoreAllMocks())

describe('avatar crop', () => {
  it('PROF-10 the circle’s square becomes a 256×256 WebP', async () => {
    const drawImage = fakeCanvas(true)
    const blob = await cropToBlob(IMG, { z: 1, x: 0, y: 0 })
    expect(blob.type).toBe('image/webp')
    expect([canvases[0].width, canvases[0].height]).toEqual([256, 256])
    // At zoom 1 the short side fills the square exactly, centred.
    const [img, dx, dy, dw, dh] = drawImage.mock.calls[0]
    expect(img).toBe(IMG)
    expect([dx, dy, dw, dh].map(Math.round)).toEqual([-43, 0, 341, 256])
  })

  it('PROF-10 falls back to JPEG where the browser can’t make WebP', async () => {
    fakeCanvas(false)
    expect((await cropToBlob(IMG, { z: 1, x: 0, y: 0 })).type).toBe('image/jpeg')
  })

  it('PROF-10 the photo can’t be dragged off the circle', () => {
    const fit = clampFit({ z: 1, x: 5, y: 5 }, 800, 600)
    expect(fit.x).toBeCloseTo(1 / 6)
    expect(fit.y).toBe(0)
    expect(drawRect({ z: 2, x: 0, y: 0 }, 600, 600)).toEqual({
      dx: -128,
      dy: -128,
      dw: 512,
      dh: 512,
    })
  })
})
