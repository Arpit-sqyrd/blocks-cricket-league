import { Navigate, type RouteObject } from 'react-router'
import { AppLayout, type RouteHandle } from './AppLayout.tsx'
import { ratingsOnly } from './components/RatingsOnly.tsx'
import Home from './routes/Home.tsx'
import { TeamsLink, ToMatch } from './routes/OldMatchLinks.tsx'
import SignIn from './routes/SignIn.tsx'

const focused: RouteHandle = { hideNav: true }

// Sign in and Home ship in the first download; every other screen loads when first opened, so a
// phone on slow 4G paints the first screen sooner (STRESS-12).
const screen = (load: () => Promise<{ default: React.ComponentType }>) => async () => ({
  Component: (await load()).default,
})
// Rating screens go Home while ratings are switched off (Phase 6g).
const ratingScreen = (load: () => Promise<{ default: React.ComponentType }>) => async () => ({
  Component: ratingsOnly((await load()).default),
})

export const routes: RouteObject[] = [
  {
    element: <AppLayout />,
    children: [
      { index: true, element: <Home /> },
      { path: 'sign-in', element: <SignIn />, handle: focused },
      {
        path: 'season0',
        lazy: ratingScreen(() => import('./routes/Season0.tsx')),
        handle: focused,
      },
      { path: 'matches/new', lazy: screen(() => import('./routes/Propose.tsx')) },
      { path: 'matches/:matchId', lazy: screen(() => import('./routes/Match.tsx')) },
      {
        path: 'matches/:matchId/score',
        lazy: screen(() => import('./routes/Score.tsx')),
        handle: focused,
      },
      { path: 'matches/:matchId/captains', element: <ToMatch /> },
      { path: 'matches/:matchId/teams', element: <ToMatch /> },
      { path: 'teams', element: <TeamsLink /> },
      { path: 'rate', lazy: ratingScreen(() => import('./routes/Rate.tsx')), handle: focused },
      { path: 'rankings', lazy: ratingScreen(() => import('./routes/Leaderboard.tsx')) },
      { path: 'me', lazy: screen(() => import('./routes/Me.tsx')) },
      { path: 'players/:playerId', lazy: screen(() => import('./routes/Player.tsx')) },
      { path: 'admin', lazy: screen(() => import('./routes/Admin.tsx')) },
      { path: '*', element: <Navigate to="/" replace /> },
    ],
  },
]
