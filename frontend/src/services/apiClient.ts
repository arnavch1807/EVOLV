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
  envOverride?: FrontendEnvConfig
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

  const includeDevUser = options.includeDevUser ?? true
  const headers: Record<string, string> = {
    Accept: 'application/json',
  }

  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json'
  }

  if (includeDevUser && env.isDev) {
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
      method: options.method ?? 'GET',
      headers,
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
