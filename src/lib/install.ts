// When to show the one-time "Add to Home Screen" sheet (docs/PLAN.md → Task 19): only iPhone and
// iPad Safari outside the installed app, where web push needs the app on the Home Screen.

export const IOS_SHEET_SEEN_KEY = 'ocl.iosInstallSheetSeen'

export function shouldShowIosInstallSheet(userAgent: string, standalone: boolean, seen: boolean) {
  if (seen || standalone) return false
  const ios = /iPhone|iPad|iPod/i.test(userAgent)
  // In-app browsers and Chrome/Firefox on iOS can't add to the Home Screen with push, so Safari only.
  const safari = /Safari/i.test(userAgent) && !/CriOS|FxiOS|EdgiOS|OPiOS/i.test(userAgent)
  return ios && safari
}
