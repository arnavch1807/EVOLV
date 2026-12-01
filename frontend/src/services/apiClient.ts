import { getEnvConfig, type FrontendEnvConfig } from '../config/env'

export class ApiError extends Error {
  readonly status: number
  readonly detail: string
  readonly isNetworkError: boolean
  readonly isAborted: boolean

  constructor(
    status: number,
    detail: string,
    options: { isNetworkError?: boolean; isAborted?: boolean } = {}
  ) {
    super(detail)
    this.name = 'ApiError'
    this.status = status
    this.detail = detail
    this.isNetworkError = Boolean(options.isNetworkError)
    this.isAborted = Boolean(options.isAborted)
  }
}

export class ApiConfigError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ApiConfigError'
  }
}

export interface ApiRequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
  params?: Record<string, string | number | boolean | null | undefined>
  body?: unknown
  signal?: AbortSignal
  includeDevUser?: boolean
  skipAuth?: boolean
  skipAuthRefresh?: boolean
  retryUnsafeOn401?: boolean
  credentials?: RequestCredentials
  csrfHeader?: boolean
  envOverride?: FrontendEnvConfig
  _retried?: boolean
}

type RefreshHandler = () => Promise<boolean>
type SessionExpiredHandler = () => void

let inMemoryAccessToken: string | null = null
let registeredRefreshHandler: RefreshHandler | null = null
let registeredSessionExpiredHandler: SessionExpiredHandler | null = null
let inFlightRefreshPromise: Promise<boolean> | null = null

export function setAccessToken(token: string | null): void {
  inMemoryAccessToken = token
}

export function getAccessToken(): string | null {
  return inMemoryAccessToken
}

export function registerAuthHandlers(handlers: {
  refreshAccessToken: RefreshHandler | null
  onSessionExpired: SessionExpiredHandler | null
}): void {
  registeredRefreshHandler = handlers.refreshAccessToken
  registeredSessionExpiredHandler = handlers.onSessionExpired
}

export function resetAuthClientState(): void {
  inMemoryAccessToken = null
  registeredRefreshHandler = null
  registeredSessionExpiredHandler = null
  inFlightRefreshPromise = null
}

async function runSingleFlightRefresh(): Promise<boolean> {
  if (!registeredRefreshHandler) {
    return false
  }
  if (!inFlightRefreshPromise) {
    inFlightRefreshPromise = registeredRefreshHandler().finally(() => {
      inFlightRefreshPromise = null
    })
  }
  return inFlightRefreshPromise
}

function buildUrl(
  baseUrl: string,
  path: string,
  params?: Record<string, string | number | boolean | null | undefined>
): string {
  const normalizedPath = path.startsWith('/') ? path : `/${path}`
  const url = `${baseUrl}${normalizedPath}`
  if (!params) {
    return url
  }

  const searchParams = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== '') {
      searchParams.set(key, String(value))
    }
  }
  const query = searchParams.toString()
  return query ? `${url}?${query}` : url
}

function extractErrorDetail(payload: unknown, fallback: string): string {
  if (typeof payload === 'object' && payload !== null && 'detail' in payload) {
    const detail = (payload as { detail: unknown }).detail
    if (typeof detail === 'string' && detail.trim()) {
      return detail
    }
    if (Array.isArray(detail) && detail.length > 0) {
      const first = detail[0] as { msg?: unknown }
      if (typeof first?.msg === 'string' && first.msg.trim()) {
        return first.msg
      }
    }
  }
  return fallback
}

export function isAbortError(error: unknown): boolean {
  if (error instanceof ApiError && error.isAborted) {
    return true
  }
  return (
    typeof error === 'object' &&
    error !== null &&
    'name' in error &&
    (error as { name: string }).name === 'AbortError'
  )
}

function isSafeToRetryAfter401(
  method: string,
  options: ApiRequestOptions
): boolean {
  const upper = method.toUpperCase()
  if (upper === 'GET' || upper === 'HEAD' || upper === 'PUT' || upper === 'DELETE') {
    return true
  }
  return Boolean(options.retryUnsafeOn401)
}

export async function apiRequest<T>(
  path: string,
  options: ApiRequestOptions = {}
): Promise<T> {
  const env = options.envOverride ?? getEnvConfig()
  if (!env.apiBaseUrl) {
    throw new ApiConfigError(
      'VITE_API_BASE_URL is not configured for this environment.'
    )
  }

  const method = options.method ?? 'GET'
  const includeDevUser = options.includeDevUser ?? true
  const headers: Record<string, string> = {
    Accept: 'application/json',
  }

  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json'
  }

  if (options.csrfHeader) {
    headers['X-Requested-With'] = 'EVOLV-SPA'
  }

  if (inMemoryAccessToken && !options.skipAuth) {
    headers['Authorization'] = `Bearer ${inMemoryAccessToken}`
  } else if (includeDevUser && env.isDev && !inMemoryAccessToken) {
    if (!env.devUserId) {
      throw new ApiConfigError(
        'VITE_DEV_USER_ID is missing. Run `python -m app.seeds.dev_user` in backend/ and set VITE_DEV_USER_ID in frontend/.env.'
      )
    }
    headers['X-Dev-User-Id'] = env.devUserId
  }

  const url = buildUrl(env.apiBaseUrl, path, options.params)

  let response: Response
  try {
    response = await fetch(url, {
      method,
      headers,
      credentials: options.credentials ?? 'include',
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      signal: options.signal,
    })
  } catch (err) {
    if (isAbortError(err)) {
      throw new ApiError(0, 'Request was cancelled.', { isAborted: true })
    }
    throw new ApiError(
      0,
      'Unable to reach the EVOLV backend. Check that the API server is running.',
      { isNetworkError: true }
    )
  }

  if (
    response.status === 401 &&
    !options.skipAuthRefresh &&
    !options._retried &&
    registeredRefreshHandler &&
    inMemoryAccessToken
  ) {
    const refreshed = await runSingleFlightRefresh()
    if (refreshed) {
      if (isSafeToRetryAfter401(method, options)) {
        return apiRequest<T>(path, { ...options, _retried: true })
      }
      throw new ApiError(
        401,
        'Your session was refreshed. Please submit the action again.'
      )
    }
    setAccessToken(null)
    registeredSessionExpiredHandler?.()
  }

  if (response.status === 204) {
    return undefined as T
  }

  const rawText = await response.text()
  let parsed: unknown = null
  if (rawText.trim().length > 0) {
    try {
      parsed = JSON.parse(rawText) as unknown
    } catch {
      parsed = null
    }
  }

  if (!response.ok) {
    const fallback =
      response.statusText || `Request failed with status ${response.status}.`
    const detail = extractErrorDetail(parsed, fallback)
    throw new ApiError(response.status, detail)
  }

  return parsed as T
}
