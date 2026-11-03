import { Navigate, type RouteObject } from 'react-router'
import { AppLayout, type RouteHandle } from './AppLayout.tsx'
import Admin from './routes/Admin.tsx'
import Captains from './routes/Captains.tsx'
import Home from './routes/Home.tsx'
import Leaderboard from './routes/Leaderboard.tsx'
import MatchRequest from './routes/MatchRequest.tsx'
import Profile from './routes/Profile.tsx'
import Rate from './routes/Rate.tsx'
import Season0 from './routes/Season0.tsx'
import SignIn from './routes/SignIn.tsx'
import Teams from './routes/Teams.tsx'

const focused: RouteHandle = { hideNav: true }

export const routes: RouteObject[] = [
  {
    element: <AppLayout />,
    children: [
      { index: true, element: <Home /> },
      { path: 'sign-in', element: <SignIn />, handle: focused },
      { path: 'season0', element: <Season0 />, handle: focused },
      { path: 'matches/new', element: <MatchRequest /> },
      { path: 'matches/:matchId', element: <MatchRequest /> },
      { path: 'matches/:matchId/captains', element: <Captains />, handle: focused },
      { path: 'teams', element: <Teams /> },
      { path: 'rate', element: <Rate />, handle: focused },
      { path: 'rankings', element: <Leaderboard /> },
      { path: 'me', element: <Profile /> },
      { path: 'players/:playerId', element: <Profile /> },
      { path: 'admin', element: <Admin /> },
      { path: '*', element: <Navigate to="/" replace /> },
    ],
  },
]
