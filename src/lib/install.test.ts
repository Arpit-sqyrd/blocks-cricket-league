import { describe, expect, it } from 'vitest'
import { shouldShowIosInstallSheet } from './install.ts'

const IPHONE_SAFARI =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.0 Mobile/15E148 Safari/604.1'
const IPHONE_CHROME =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/140.0 Mobile/15E148 Safari/604.1'
const ANDROID =
  'Mozilla/5.0 (Linux; Android 16; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Mobile Safari/537.36'

describe('iOS install sheet', () => {
  it('PWA-03 shows once in iPhone Safari outside the installed app', () => {
    expect(shouldShowIosInstallSheet(IPHONE_SAFARI, false, false)).toBe(true)
    expect(shouldShowIosInstallSheet(IPHONE_SAFARI, false, true)).toBe(false)
    expect(shouldShowIosInstallSheet(IPHONE_SAFARI, true, false)).toBe(false)
  })

  it('PWA-03 never shows on Android or other iOS browsers', () => {
    expect(shouldShowIosInstallSheet(ANDROID, false, false)).toBe(false)
    expect(shouldShowIosInstallSheet(IPHONE_CHROME, false, false)).toBe(false)
  })
})
