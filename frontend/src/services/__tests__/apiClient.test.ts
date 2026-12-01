import { afterEach, describe, expect, it, vi } from 'vitest'
import type { FrontendEnvConfig } from '../../config/env'
import {
  ApiConfigError,
  ApiError,
  apiRequest,
  isAbortError,
} from '../apiClient'

const DEV_ENV: FrontendEnvConfig = {
  apiBaseUrl: 'http://localhost:8000/api/v1',
  devUserId: '11111111-1111-4111-8111-111111111111',
  isDev: true,
}

const PROD_ENV: FrontendEnvConfig = {
  apiBaseUrl: 'https://api.evolv.fit/api/v1',
  devUserId: null,
  isDev: false,
}

describe('apiClient', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('sends X-Dev-User-Id in dev mode, encodes query params, and parses JSON', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    )

    const res = await apiRequest<{ ok: boolean }>('/exercises', {
      params: { muscle_group: 'Chest', search: 'press', empty: '' },
      envOverride: DEV_ENV,
    })

    expect(res).toEqual({ ok: true })
    expect(fetchSpy).toHaveBeenCalledTimes(1)
    const [url, init] = fetchSpy.mock.calls[0]
    expect(url).toBe(
      'http://localhost:8000/api/v1/exercises?muscle_group=Chest&search=press'
    )
    const headers = (init?.headers ?? {}) as Record<string, string>
    expect(headers['X-Dev-User-Id']).toBe(DEV_ENV.devUserId)
  })

  it('never attaches X-Dev-User-Id in production mode', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ ok: true }), { status: 200 })
    )

    await apiRequest('/xp/summary', { envOverride: PROD_ENV })
    const [, init] = fetchSpy.mock.calls[0]
    const headers = (init?.headers ?? {}) as Record<string, string>
    expect(headers['X-Dev-User-Id']).toBeUndefined()
  })

  it('throws ApiConfigError when devUserId is missing in dev mode', async () => {
    await expect(
      apiRequest('/workouts/active', {
        envOverride: { ...DEV_ENV, devUserId: null },
      })
    ).rejects.toBeInstanceOf(ApiConfigError)
  })

  it('handles 204 No Content cleanly', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(null, { status: 204 })
    )

    const res = await apiRequest<void>('/workouts/1/sets/2', {
      method: 'DELETE',
      envOverride: DEV_ENV,
    })
    expect(res).toBeUndefined()
  })

  it('extracts JSON error detail and handles non-JSON error responses', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ detail: 'Workout not found.' }), {
        status: 404,
      })
    )

    await expect(
      apiRequest('/workouts/missing', { envOverride: DEV_ENV })
    ).rejects.toMatchObject({
      status: 404,
      detail: 'Workout not found.',
    })

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response('Bad Gateway HTML', {
        status: 502,
        statusText: 'Bad Gateway',
      })
    )

    await expect(
      apiRequest('/workouts/missing', { envOverride: DEV_ENV })
    ).rejects.toMatchObject({
      status: 502,
      detail: 'Bad Gateway',
    })
  })

  it('handles network failures and request cancellation', async () => {
    vi.spyOn(globalThis, 'fetch').mockRejectedValueOnce(
      new TypeError('Failed to fetch')
    )

    await expect(
      apiRequest('/dashboard/summary', { envOverride: DEV_ENV })
    ).rejects.toMatchObject({
      status: 0,
      isNetworkError: true,
    })

    const abortErr = new DOMException('Aborted', 'AbortError')
    vi.spyOn(globalThis, 'fetch').mockRejectedValueOnce(abortErr)

    try {
      await apiRequest('/dashboard/summary', { envOverride: DEV_ENV })
      expect.unreachable('Expected abort error')
    } catch (err) {
      expect(err).toBeInstanceOf(ApiError)
      expect(isAbortError(err)).toBe(true)
    }
  })
})
