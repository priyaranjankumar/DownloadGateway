import { lazy, Suspense } from 'react'
import { createBrowserRouter, RouterProvider, Navigate } from 'react-router'
import AppLayout from '@/components/layout/AppLayout'

const DashboardPage = lazy(() => import('@/pages/DashboardPage'))
const DownloadsPage = lazy(() => import('@/pages/DownloadsPage'))
const VPNPage = lazy(() => import('@/pages/VPNPage'))
const FilesPage = lazy(() => import('@/pages/FilesPage'))
const LogsPage = lazy(() => import('@/pages/LogsPage'))
const SettingsPage = lazy(() => import('@/pages/SettingsPage'))
const LoginPage = lazy(() => import('@/pages/LoginPage'))

function PageFallback() {
  return (
    <div className="flex items-center justify-center py-24">
      <div className="w-8 h-8 border-2 border-primary border-t-transparent rounded-full animate-spin" />
    </div>
  )
}

function wrap(node: React.ReactNode) {
  return <Suspense fallback={<PageFallback />}>{node}</Suspense>
}

const router = createBrowserRouter([
  {
    path: '/login',
    element: wrap(<LoginPage />),
  },
  {
    path: '/',
    element: <AppLayout />,
    children: [
      { index: true, element: wrap(<DashboardPage />) },
      { path: 'downloads', element: wrap(<DownloadsPage />) },
      { path: 'vpn', element: wrap(<VPNPage />) },
      { path: 'files', element: wrap(<FilesPage />) },
      { path: 'logs', element: wrap(<LogsPage />) },
      { path: 'settings', element: wrap(<SettingsPage />) },
      { path: '*', element: <Navigate to="/" replace /> },
    ],
  },
])

export default function App() {
  return <RouterProvider router={router} />
}
