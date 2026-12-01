import { useCallback, useEffect, useState } from 'react'
import {
  ProtectedRoute,
  isSafeInternalPath,
} from './components/auth/ProtectedRoute'
import { FeedbackModal } from './components/feedback/FeedbackModal'
import { FeedbackToastRegion } from './components/feedback/FeedbackToastRegion'
import { AppShell } from './components/layout/AppShell'
import { AuthProvider, useAuth } from './contexts/AuthContext'
import { FeedbackProvider } from './context/FeedbackContext'
import { DashboardPage } from './pages/DashboardPage'
import { LoginPage } from './pages/LoginPage'
import { NutritionPage } from './pages/NutritionPage'
import { ProfilePage } from './pages/ProfilePage'
import { ProgressPage } from './pages/ProgressPage'
import { RegisterPage } from './pages/RegisterPage'
import { WorkoutsPage } from './pages/WorkoutsPage'
import { NAV_ITEMS, type AppRoute } from './types/navigation'

type AuthRoute = 'login' | 'register'
type ViewRoute = AppRoute | AuthRoute

function resolveRouteFromPath(pathname: string): ViewRoute {
  const normalized = pathname.replace(/\/+$/, '') || '/'
  if (normalized === '/login') {
    return 'login'
  }
  if (normalized === '/register') {
    return 'register'
  }
  const match = NAV_ITEMS.find((item) => item.path === normalized)
  return match ? match.id : 'dashboard'
}

function getPathForRoute(route: ViewRoute): string {
  if (route === 'login') {
    return '/login'
  }
  if (route === 'register') {
    return '/register'
  }
  const match = NAV_ITEMS.find((item) => item.id === route)
  return match ? match.path : '/'
}

function renderProtectedPage(route: AppRoute) {
  switch (route) {
    case 'dashboard':
      return <DashboardPage />
    case 'workouts':
      return <WorkoutsPage />
    case 'nutrition':
      return <NutritionPage />
    case 'progress':
      return <ProgressPage />
    case 'profile':
      return <ProfilePage />
  }
}

function AppContent() {
  const { isAuthenticated, isLoading } = useAuth()
  const [activeRoute, setActiveRoute] = useState<ViewRoute>(() =>
    resolveRouteFromPath(window.location.pathname)
  )
  const [returnTo, setReturnTo] = useState<string>(() => {
    const current = window.location.pathname
    return isSafeInternalPath(current) ? current : '/'
  })

  useEffect(() => {
    const handlePopState = () => {
      setActiveRoute(resolveRouteFromPath(window.location.pathname))
    }

    window.addEventListener('popstate', handlePopState)
    return () => window.removeEventListener('popstate', handlePopState)
  }, [])

  const navigatePath = useCallback(
    (route: ViewRoute, options: { replace?: boolean } = {}) => {
      const targetPath = getPathForRoute(route)
      if (window.location.pathname !== targetPath) {
        if (options.replace) {
          window.history.replaceState({}, '', targetPath)
        } else {
          window.history.pushState({}, '', targetPath)
        }
      }
      setActiveRoute(route)
      window.scrollTo({ top: 0 })
    },
    []
  )

  useEffect(() => {
    if (
      !isLoading &&
      isAuthenticated &&
      (activeRoute === 'login' || activeRoute === 'register')
    ) {
      const safeDest = isSafeInternalPath(returnTo) ? returnTo : '/'
      navigatePath(resolveRouteFromPath(safeDest), { replace: true })
    }
  }, [isLoading, isAuthenticated, activeRoute, returnTo, navigatePath])

  const handleUnauthenticated = useCallback(
    (safeReturnTo: string) => {
      setReturnTo(safeReturnTo)
      navigatePath('login', { replace: true })
    },
    [navigatePath]
  )

  const handleAuthSuccess = useCallback(() => {
    const safeDest = isSafeInternalPath(returnTo) ? returnTo : '/'
    setReturnTo('/')
    navigatePath(resolveRouteFromPath(safeDest), { replace: true })
  }, [returnTo, navigatePath])

  if (activeRoute === 'login') {
    if (isLoading) {
      return (
        <div className="evolv-auth-loading" role="status" aria-live="polite">
          <span>Restoring EVOLV session...</span>
        </div>
      )
    }
    return (
      <LoginPage
        onSuccess={handleAuthSuccess}
        onNavigateRegister={() => navigatePath('register')}
      />
    )
  }

  if (activeRoute === 'register') {
    if (isLoading) {
      return (
        <div className="evolv-auth-loading" role="status" aria-live="polite">
          <span>Restoring EVOLV session...</span>
        </div>
      )
    }
    return (
      <RegisterPage
        onSuccess={handleAuthSuccess}
        onNavigateLogin={() => navigatePath('login')}
      />
    )
  }

  return (
    <ProtectedRoute
      intendedPath={window.location.pathname}
      onUnauthenticated={handleUnauthenticated}
    >
      <FeedbackProvider>
        <AppShell
          activeRoute={activeRoute}
          onNavigate={(route) => navigatePath(route)}
        >
          {renderProtectedPage(activeRoute)}
        </AppShell>
        <FeedbackToastRegion />
        <FeedbackModal />
      </FeedbackProvider>
    </ProtectedRoute>
  )
}

function App() {
  return (
    <AuthProvider>
      <AppContent />
    </AuthProvider>
  )
}

export default App
