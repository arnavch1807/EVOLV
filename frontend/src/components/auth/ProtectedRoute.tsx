import { useEffect, type ReactNode } from 'react'
import { useAuth } from '../../contexts/AuthContext'
import '../../pages/AuthPages.css'

export function isSafeInternalPath(path: string): boolean {
  if (!path || !path.startsWith('/')) {
    return false
  }
  if (path.startsWith('//') || path.includes('://') || path.includes('\\')) {
    return false
  }
  const normalized = path.replace(/\/+$/, '') || '/'
  return normalized !== '/login' && normalized !== '/register'
}

interface ProtectedRouteProps {
  intendedPath: string
  onUnauthenticated: (safeReturnTo: string) => void
  children: ReactNode
}

export function ProtectedRoute({
  intendedPath,
  onUnauthenticated,
  children,
}: ProtectedRouteProps) {
  const { isAuthenticated, isLoading } = useAuth()

  useEffect(() => {
    if (!isLoading && !isAuthenticated) {
      const safeTarget = isSafeInternalPath(intendedPath) ? intendedPath : '/'
      onUnauthenticated(safeTarget)
    }
  }, [isLoading, isAuthenticated, intendedPath, onUnauthenticated])

  if (isLoading) {
    return (
      <div className="evolv-auth-loading" role="status" aria-live="polite">
        <span>Restoring EVOLV session...</span>
      </div>
    )
  }

  if (!isAuthenticated) {
    return null
  }

  return <>{children}</>
}
