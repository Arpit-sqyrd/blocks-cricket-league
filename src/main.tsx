import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { createBrowserRouter } from 'react-router'
import { RouterProvider } from 'react-router/dom'
import { IosInstallSheet } from './components/IosInstallSheet.tsx'
import { UpdateToast } from './components/UpdateToast.tsx'
import { routes } from './routes.tsx'
import './styles/global.css'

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
