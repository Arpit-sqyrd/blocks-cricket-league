import { expect, test } from '@playwright/test'

// PWA-01 stand-in until Lighthouse can run against production (Task 25): CI serves the production
// build, so the manifest, icons and service worker here are what users will install.
test('PWA-01 manifest, icons and service worker are in place', async ({ page, request }) => {
  const res = await request.get('/manifest.webmanifest')
  expect(res.ok()).toBe(true)
  const manifest = await res.json()
  expect(manifest).toMatchObject({
    name: 'Office Cricket League',
    short_name: 'OCL',
    display: 'standalone',
    theme_color: '#0B1E3D',
    background_color: '#0B1E3D',
  })
  const sizes = manifest.icons.map(
    (i: { sizes: string; purpose: string }) => `${i.sizes} ${i.purpose}`,
  )
  expect(sizes).toEqual(expect.arrayContaining(['192x192 any', '512x512 any', '512x512 maskable']))
  for (const icon of [...manifest.icons, { src: '/icons/apple-touch-icon.png' }]) {
    const img = await request.get(icon.src)
    expect(img.ok(), icon.src).toBe(true)
    expect(img.headers()['content-type']).toContain('image/png')
  }

  await page.goto('/sign-in')
  await expect(page.locator('link[rel="manifest"]')).toHaveAttribute(
    'href',
    /manifest\.webmanifest/,
  )
  const scope = await page.evaluate(async () => (await navigator.serviceWorker.ready).scope)
  expect(new URL(scope).pathname).toBe('/')
})
