/// <reference types="vitest/config" />
import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'
import { VitePWA } from 'vite-plugin-pwa'

// PWA (docs/PLAN.md → Task 19): installable, and a waiting update shows an "Update available"
// toast instead of swapping code under a running screen. Workbox precaches only the built app;
// RPC responses are never cached here (TanStack Query owns data caching).
//
// Preview mode (`pnpm dev:mock`): screens talk to src/dev/mockApi.ts (sample data, no database)
// instead of lib/api.ts, so every signed-in screen can be clicked through locally. Dev server only.
function mockApi(): Plugin {
  return {
    name: 'mock-api',
    apply: 'serve',
    enforce: 'pre',
    async resolveId(source, importer, options) {
      const from = importer?.replaceAll('\\', '/') ?? ''
      if (!from || from.includes('/src/dev/') || !/lib\/api(\.ts)?$/.test(source)) return null
      const real = await this.resolve(source, importer, { ...options, skipSelf: true })
      const path = real?.id.replaceAll('\\', '/')
      return path?.endsWith('/src/lib/api.ts')
        ? path.replace(/\/lib\/api\.ts$/, '/dev/mockApi.ts')
        : null
    },
  }
}

export default defineConfig(({ mode }) => ({
  plugins: [
    ...(mode === 'mock' ? [mockApi()] : []),
    react(),
    VitePWA({
      registerType: 'prompt',
      includeAssets: ['favicon.svg', 'icons/apple-touch-icon.png'],
      manifest: {
        name: 'Office Cricket League',
        short_name: 'OCL',
        description: 'Fair teams and honest rankings for the office box cricket league.',
        theme_color: '#0B2412',
        background_color: '#0B2412',
        display: 'standalone',
        start_url: '/',
        scope: '/',
        icons: [
          { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
          {
            src: '/icons/maskable-512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable',
          },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png,woff2}'],
        navigateFallback: '/index.html',
        runtimeCaching: [],
        // Push and notification-tap handlers (Task 20).
        importScripts: ['push-sw.js'],
      },
    }),
  ],
  test: {
    include: ['src/**/*.test.{ts,tsx}', 'tests/unit/**/*.test.ts'],
    environment: 'node',
  },
}))
