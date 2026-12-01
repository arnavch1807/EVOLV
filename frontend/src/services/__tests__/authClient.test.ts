import { afterEach, describe, expect, it, vi } from 'vitest'
import { isSafeInternalPath } from '../../components/auth/ProtectedRoute'
import type { FrontendEnvConfig } from '../../config/env'
import {
  logoutAccount,
  refreshAuthSession,
  revokeAllUserSessions,
} from '../api/authApi'
import {
  ApiError,
  apiRequest,
  getAccessToken,
  registerAuthHandlers,
  resetAuthClientState,
  setAccessToken,
} from '../apiClient'

const PROD_ENV: FrontendEnvConfig = {
  apiBaseUrl: 'https://api.evolv.fit/api/v1',
  devUserId: null,
  isDev: false,
}

describe('authClient & token lifecycle', () => {
  afterEach(() => {
    resetAuthClientState()
    vi.restoreAllMocks()
  })

  it('attaches Bearer token from memory and includes credentials', async () => {
    setAccessToken('mem-token-1')
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ ok: true }), { status: 200 })
    )

    await apiRequest('/auth/me', { envOverride: PROD_ENV, includeDevUser: false })

    const [, init] = fetchSpy.mock.calls[0]
    const headers = (init?.headers ?? {}) as Record<string, string>
    expect(headers['Authorization']).toBe('Bearer mem-token-1')
    expect(init?.credentials).toBe('include')
  })

  it('sends X-Requested-With CSRF header and credentials on refresh, logout, and revoke-all', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(async (input) => {
        const url = String(input)
        if (url.endsWith('/auth/refresh')) {
          return new Response(
            JSON.stringify({
              access_token: 'new-tok',
              token_type: 'bearer',
              expires_in: 900,
              user: {
                id: 'u1',
                display_name: 'Arnav',
                email: 'a@evolv.fit',
                is_email_verified: false,
                created_at: '2026-12-01T00:00:00Z',
              },
            }),
            { status: 200 }
          )
        }
        return new Response(null, { status: 204 })
      })

    // Provide VITE_API_BASE_URL fallback via PROD-like dev default
    await refreshAuthSession()
    await logoutAccount()
    await revokeAllUserSessions(false)

    expect(fetchSpy).toHaveBeenCalledTimes(3)
    for (const [, init] of fetchSpy.mock.calls) {
      const headers = (init?.headers ?? {}) as Record<string, string>
      expect(headers['X-Requested-With']).toBe('EVOLV-SPA')
      expect(init?.credentials).toBe('include')
    }
  })

  it('performs single-flight refresh on concurrent 401s and retries safe GETs once', async () => {
    setAccessToken('expired-tok')
    const refreshSpy = vi.fn(async () => {
      setAccessToken('fresh-tok')
      return true
    })
    const onExpiredSpy = vi.fn()
    registerAuthHandlers({
      refreshAccessToken: refreshSpy,
      onSessionExpired: onExpiredSpy,
    })

    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(async (_url, init) => {
        const headers = (init?.headers ?? {}) as Record<string, string>
        if (headers['Authorization'] === 'Bearer expired-tok') {
          return new Response(JSON.stringify({ detail: 'Expired' }), { status: 401 })
        }
        return new Response(JSON.stringify({ ok: true }), { status: 200 })
      })

    const results = await Promise.all([
      apiRequest<{ ok: boolean }>('/workouts', { envOverride: PROD_ENV }),
      apiRequest<{ ok: boolean }>('/xp/summary', { envOverride: PROD_ENV }),
      apiRequest<{ ok: boolean }>('/dashboard/summary', { envOverride: PROD_ENV }),
    ])

    expect(results).toEqual([{ ok: true }, { ok: true }, { ok: true }])
    expect(refreshSpy).toHaveBeenCalledTimes(1)
    expect(fetchSpy).toHaveBeenCalledTimes(6)
    expect(onExpiredSpy).not.toHaveBeenCalled()
  })

  it('does not blindly replay non-idempotent POST on 401 after refresh', async () => {
    setAccessToken('expired-tok')
    registerAuthHandlers({
      refreshAccessToken: async () => {
        setAccessToken('fresh-tok')
        return true
      },
      onSessionExpired: vi.fn(),
    })

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ detail: 'Expired' }), { status: 401 })
    )

    await expect(
      apiRequest('/workouts', {
        method: 'POST',
        body: { title: 'Push' },
        envOverride: PROD_ENV,
      })
    ).rejects.toMatchObject({ status: 401 })
    expect(fetchSpy).toHaveBeenCalledTimes(1)
  })

  it('clears in-memory token and triggers onSessionExpired when refresh fails', async () => {
    setAccessToken('expired-tok')
    const onExpiredSpy = vi.fn()
    registerAuthHandlers({
      refreshAccessToken: async () => false,
      onSessionExpired: onExpiredSpy,
    })

    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ detail: 'Expired' }), { status: 401 })
    )

    await expect(
      apiRequest('/xp/summary', { envOverride: PROD_ENV })
    ).rejects.toBeInstanceOf(ApiError)

    expect(getAccessToken()).toBeNull()
    expect(onExpiredSpy).toHaveBeenCalledTimes(1)
  })

  it('validates safe internal returnTo paths and rejects open redirects', () => {
    expect(isSafeInternalPath('/')).toBe(true)
    expect(isSafeInternalPath('/workouts')).toBe(true)
    expect(isSafeInternalPath('/profile')).toBe(true)
    expect(isSafeInternalPath('/login')).toBe(false)
    expect(isSafeInternalPath('/register')).toBe(false)
    expect(isSafeInternalPath('//evil.com')).toBe(false)
    expect(isSafeInternalPath('https://evil.com')).toBe(false)
    expect(isSafeInternalPath('/\\evil.com')).toBe(false)
  })
})
