export interface FrontendEnvConfig {
  apiBaseUrl: string
  devUserId: string | null
  isDev: boolean
}

export function getEnvConfig(): FrontendEnvConfig {
  const isDev = Boolean(import.meta.env.DEV)
  const rawBaseUrl = import.meta.env.VITE_API_BASE_URL?.trim()
  const apiBaseUrl = rawBaseUrl
    ? rawBaseUrl.replace(/\/+$/, '')
    : isDev
      ? 'http://localhost:8000/api/v1'
      : '/api/v1'

  // Never expose or use development user identity in production builds.
  const devUserId = isDev
    ? (import.meta.env.VITE_DEV_USER_ID?.trim() || null)
    : null

  return {
    apiBaseUrl,
    devUserId,
    isDev,
  }
}

export function getBrowserTimezone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
  } catch {
    return 'UTC'
  }
}
