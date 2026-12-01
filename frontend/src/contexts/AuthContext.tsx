import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react'
import {
  loginAccount,
  logoutAccount,
  refreshAuthSession,
  registerAccount,
} from '../services/api/authApi'
import {
  ApiError,
  registerAuthHandlers,
  setAccessToken,
} from '../services/apiClient'
import type { AuthUser, LoginPayload, RegisterPayload } from '../types/auth'
import type { AuthContextValue } from './authTypes'

const AuthContext = createContext<AuthContextValue | null>(null)

const AUTH_CHANNEL_NAME = 'evolv_auth'

// Deduplicate initial StrictMode mount refresh without triggering replay detection.
let initialRefreshInFlight: Promise<
  | { status: 'ok'; accessToken: string; user: AuthUser }
  | { status: 'unauthenticated' }
  | { status: 'transient_error'; message: string }
> | null = null

async function restoreInitialSessionOnce() {
  if (!initialRefreshInFlight) {
    initialRefreshInFlight = refreshAuthSession()
      .then((res) => ({
        status: 'ok' as const,
        accessToken: res.access_token,
        user: res.user,
      }))
      .catch((err: unknown) => {
        if (
          err instanceof ApiError &&
          !err.isNetworkError &&
          (err.status === 401 || err.status === 403)
        ) {
          return { status: 'unauthenticated' as const }
        }
        return {
          status: 'transient_error' as const,
          message:
            err instanceof Error
              ? err.message
              : 'Unable to verify your session right now.',
        }
      })
      .finally(() => {
        // Clear microtask-later so StrictMode's synchronous double-mount shares the same promise.
        setTimeout(() => {
          initialRefreshInFlight = null
        }, 0)
      })
  }
  return initialRefreshInFlight
}

function broadcastLogout(): void {
  if (typeof BroadcastChannel === 'undefined') {
    return
  }
  try {
    const channel = new BroadcastChannel(AUTH_CHANNEL_NAME)
    channel.postMessage({ type: 'logout' })
    channel.close()
  } catch {
    // Ignore BroadcastChannel errors in restricted environments.
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null)
  const [isLoading, setIsLoading] = useState(true)
  const [authNotice, setAuthNotice] = useState<string | null>(null)

  const clearLocalSession = useCallback((notice: string | null = null) => {
    setAccessToken(null)
    setUser(null)
    setAuthNotice(notice)
    broadcastLogout()
  }, [])

  const refreshSession = useCallback(async (): Promise<boolean> => {
    try {
      const res = await refreshAuthSession()
      setAccessToken(res.access_token)
      setUser(res.user)
      setAuthNotice(null)
      return true
    } catch (err) {
      if (
        err instanceof ApiError &&
        !err.isNetworkError &&
        (err.status === 401 || err.status === 403)
      ) {
        setAccessToken(null)
        setUser(null)
        return false
      }
      throw err
    }
  }, [])

  useEffect(() => {
    registerAuthHandlers({
      refreshAccessToken: refreshSession,
      onSessionExpired: () => {
        setAccessToken(null)
        setUser(null)
        setAuthNotice('Your session has expired. Please sign in again.')
      },
    })
    return () => {
      registerAuthHandlers({
        refreshAccessToken: null,
        onSessionExpired: null,
      })
    }
  }, [refreshSession])

  useEffect(() => {
    let active = true
    void restoreInitialSessionOnce().then((result) => {
      if (!active) {
        return
      }
      if (result.status === 'ok') {
        setAccessToken(result.accessToken)
        setUser(result.user)
        setAuthNotice(null)
      } else if (result.status === 'unauthenticated') {
        setAccessToken(null)
        setUser(null)
      } else {
        setAccessToken(null)
        setUser(null)
        setAuthNotice(result.message)
      }
      setIsLoading(false)
    })
    return () => {
      active = false
    }
  }, [])

  useEffect(() => {
    if (typeof BroadcastChannel === 'undefined') {
      return
    }
    const channel = new BroadcastChannel(AUTH_CHANNEL_NAME)
    channel.onmessage = (event: MessageEvent<{ type?: string }>) => {
      if (event.data?.type === 'logout') {
        setAccessToken(null)
        setUser(null)
      }
    }
    return () => channel.close()
  }, [])

  const login = useCallback(async (payload: LoginPayload): Promise<AuthUser> => {
    const res = await loginAccount(payload)
    setAccessToken(res.access_token)
    setUser(res.user)
    setAuthNotice(null)
    return res.user
  }, [])

  const register = useCallback(
    async (payload: RegisterPayload): Promise<AuthUser> => {
      const res = await registerAccount(payload)
      setAccessToken(res.access_token)
      setUser(res.user)
      setAuthNotice(null)
      return res.user
    },
    []
  )

  const logout = useCallback(async (): Promise<{ serverRevoked: boolean }> => {
    let serverRevoked = false
    try {
      await logoutAccount()
      serverRevoked = true
    } catch {
      serverRevoked = false
    } finally {
      clearLocalSession(
        serverRevoked
          ? null
          : 'Signed out locally, but server-side session revocation could not be confirmed.'
      )
    }
    return { serverRevoked }
  }, [clearLocalSession])

  const clearAuthNotice = useCallback(() => {
    setAuthNotice(null)
  }, [])

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      isAuthenticated: user !== null,
      isLoading,
      authNotice,
      clearAuthNotice,
      login,
      register,
      logout,
      refreshSession,
      clearLocalSession,
    }),
    [
      user,
      isLoading,
      authNotice,
      clearAuthNotice,
      login,
      register,
      logout,
      refreshSession,
      clearLocalSession,
    ]
  )

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext)
  if (!ctx) {
    throw new Error('useAuth must be used inside an AuthProvider.')
  }
  return ctx
}
