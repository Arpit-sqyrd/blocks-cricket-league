import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { createBrowserRouter } from 'react-router'
import { RouterProvider } from 'react-router/dom'
import { IosInstallSheet } from './components/IosInstallSheet.tsx'
import { UpdateToast } from './components/UpdateToast.tsx'
import { routes } from './routes.tsx'
import './styles/global.css'

const queryClient = new QueryClient()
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
