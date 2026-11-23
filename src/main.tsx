// Base and shared styles load first, so a screen's own class can refine a shared one (ui.caption,
// ui.card, ui.row) instead of being silently overruled by it (Jerry's screenshot, 2026-11-23).
import './styles/global.css'
import './styles/ui.module.css'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { createBrowserRouter } from 'react-router'
import { RouterProvider } from 'react-router/dom'
import { IosInstallSheet } from './components/IosInstallSheet.tsx'
import { UpdateToast } from './components/UpdateToast.tsx'
import { routes } from './routes.tsx'

// Offline, requests still run and fail, so each screen shows its error and retry (UX-04)
// instead of TanStack's default of pausing silently until the connection returns.
const queryClient = new QueryClient({
  defaultOptions: { queries: { networkMode: 'always' }, mutations: { networkMode: 'always' } },
})
const router = createBrowserRouter(routes)

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
      <UpdateToast />
      <IosInstallSheet />
    </QueryClientProvider>
  </StrictMode>,
)
