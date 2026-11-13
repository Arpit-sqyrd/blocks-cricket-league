// The one-time "How it works" intro (Task 40): shown once per device, after a player first reaches
// the app signed in. Storage can be missing (private mode) or throw, so a failure just means "seen"
// for writes and "not seen" for reads, and the app carries on.

export const INTRO_SEEN_KEY = 'ocl-intro-seen'

export function introSeen(): boolean {
  try {
    return localStorage.getItem(INTRO_SEEN_KEY) === '1'
  } catch {
    return true // no storage: don't show it on every visit
  }
}

export function markIntroSeen() {
  try {
    localStorage.setItem(INTRO_SEEN_KEY, '1')
  } catch {
    // Nothing to remember it in; it won't show again this session anyway.
  }
}

export type IntroStep = { title: string; body: string; note?: string }

/** The steps: "Rate everyone once" only while Season 0 is still open. */
export function introSteps(season0RevealLabel: string | null): IntroStep[] {
  const steps: IntroStep[] = []
  if (season0RevealLabel) {
    steps.push({
      title: 'Rate everyone once',
      body: 'Rate each teammate’s batting, bowling and fielding in rough bands. It gives the rankings a fair start.',
      note: `Rankings come out ${season0RevealLabel}.`,
    })
  }
  steps.push(
    {
      title: 'Play',
      body: 'Propose a match or tap I’m in. From 6 players, anyone can make evenly matched teams. Score it live, ball by ball.',
    },
    {
      title: 'Rate after you play',
      body: 'After your last match of the day, rate your teammates 1–10. It’s anonymous: only averages show.',
      note: 'Rating unlocks the latest rankings.',
    },
  )
  return steps
}

/** Phase 6g, ratings off: play first, nothing about rating or rankings. */
export const PLAY_FIRST_STEPS: IntroStep[] = [
  {
    title: 'Join a match',
    body: 'Propose a match or tap I’m in. From 6 players, the match is on.',
  },
  {
    title: 'Pick teams',
    body: 'Two captains pick their teams in turns, right in the app. One phone at the ground is enough.',
  },
  {
    title: 'Score it live',
    body: 'Score ball by ball, or just say who won. Every match adds to your stats.',
    note: 'Tap any player to see their runs, wickets and wins.',
  },
]
