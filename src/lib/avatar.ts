// Task 48: your photo, fitted on the phone. The crop box shows the picture behind a circle; you
// drag it and zoom it until your face fills the circle, then Save draws exactly the circle's square
// onto a 256×256 canvas (WebP, or JPEG where the browser can't make WebP), ~20 KB.

/** The circle's diameter as a share of the crop box (the box leaves a dark margin around it). */
export const CIRCLE = 0.784
/** Output size in pixels. */
export const SIZE = 256

/**
 * How the picture sits on the circle, in circle diameters: `z` zoom (1 = the short side just fills
 * the circle), `x` / `y` how far the picture's centre is moved from the circle's centre.
 */
export type Fit = { z: number; x: number; y: number }

/** The picture's size in circle diameters at zoom `z` (the short side is `z`). */
export function scaled(width: number, height: number, z: number) {
  const short = Math.min(width, height)
  return { w: (z * width) / short, h: (z * height) / short }
}

/** Keep the circle covered: the picture can move at most until its edge meets the circle's. */
export function clampFit(fit: Fit, width: number, height: number): Fit {
  const { w, h } = scaled(width, height, fit.z)
  const limX = Math.max(0, (w - 1) / 2)
  const limY = Math.max(0, (h - 1) / 2)
  return {
    z: fit.z,
    x: Math.max(-limX, Math.min(limX, fit.x)),
    y: Math.max(-limY, Math.min(limY, fit.y)),
  }
}

/** Where the picture goes, as percentages of the crop box (for the preview's style). */
export function placement(fit: Fit, width: number, height: number) {
  const { w, h } = scaled(width, height, fit.z)
  return {
    width: `${w * CIRCLE * 100}%`,
    height: `${h * CIRCLE * 100}%`,
    left: `${50 + (fit.x - w / 2) * CIRCLE * 100}%`,
    top: `${50 + (fit.y - h / 2) * CIRCLE * 100}%`,
  }
}

/** Where the picture goes on the output canvas, in pixels (the circle's square is the canvas). */
export function drawRect(fit: Fit, width: number, height: number, size = SIZE) {
  const { w, h } = scaled(width, height, fit.z)
  return {
    dx: size / 2 + (fit.x - w / 2) * size,
    dy: size / 2 + (fit.y - h / 2) * size,
    dw: w * size,
    dh: h * size,
  }
}

/** Read a picked file into an image element (the browser applies the photo's rotation). */
export function loadImage(file: Blob): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file)
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = () => {
      URL.revokeObjectURL(url)
      reject(new Error('NOT_AN_IMAGE'))
    }
    img.src = url
  })
}

function toBlob(canvas: HTMLCanvasElement, type: string): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob(resolve, type, 0.85))
}

/** The circle's square as a 256×256 WebP, or JPEG where the browser can't encode WebP. */
export async function cropToBlob(img: HTMLImageElement, fit: Fit): Promise<Blob> {
  const canvas = document.createElement('canvas')
  canvas.width = SIZE
  canvas.height = SIZE
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('NO_CANVAS')
  ctx.fillStyle = '#153b21' // a transparent PNG gets the app's panel, not black, as JPEG
  ctx.fillRect(0, 0, SIZE, SIZE)
  ctx.imageSmoothingQuality = 'high'
  const { dx, dy, dw, dh } = drawRect(fit, img.naturalWidth, img.naturalHeight)
  ctx.drawImage(img, dx, dy, dw, dh)
  // Browsers that can't make WebP quietly return a PNG instead; use JPEG then (smaller).
  const webp = await toBlob(canvas, 'image/webp')
  if (webp && webp.type === 'image/webp') return webp
  const jpeg = await toBlob(canvas, 'image/jpeg')
  if (!jpeg) throw new Error('NO_CANVAS')
  return jpeg
}
