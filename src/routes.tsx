import { Navigate, type RouteObject } from 'react-router'
import { AppLayout, type RouteHandle } from './AppLayout.tsx'
import Admin from './routes/Admin.tsx'
import Home from './routes/Home.tsx'
import Leaderboard from './routes/Leaderboard.tsx'
import Match from './routes/Match.tsx'
import Me from './routes/Me.tsx'
import { TeamsLink, ToMatch } from './routes/OldMatchLinks.tsx'
import Profile from './routes/Profile.tsx'
import Propose from './routes/Propose.tsx'
import Rate from './routes/Rate.tsx'
import Score from './routes/Score.tsx'
import Season0 from './routes/Season0.tsx'
import SignIn from './routes/SignIn.tsx'

const focused: RouteHandle = { hideNav: true }

export const routes: RouteObject[] = [
  {
    element: <AppLayout />,
    children: [
      { index: true, element: <Home /> },
      { path: 'sign-in', element: <SignIn />, handle: focused },
      { path: 'season0', element: <Season0 />, handle: focused },
      { path: 'matches/new', element: <Propose /> },
      { path: 'matches/:matchId', element: <Match /> },
      { path: 'matches/:matchId/score', element: <Score />, handle: focused },
      { path: 'matches/:matchId/captains', element: <ToMatch /> },
      { path: 'matches/:matchId/teams', element: <ToMatch /> },
      { path: 'teams', element: <TeamsLink /> },
      { path: 'rate', element: <Rate />, handle: focused },
      { path: 'rankings', element: <Leaderboard /> },
      { path: 'me', element: <Me /> },
      { path: 'players/:playerId', element: <Profile /> },
      { path: 'admin', element: <Admin /> },
      { path: '*', element: <Navigate to="/" replace /> },
    ],
  },
]
