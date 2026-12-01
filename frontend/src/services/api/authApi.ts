import { apiRequest } from '../apiClient'
import type {
  AuthTokenResponse,
  AuthUser,
  LoginPayload,
  RegisterPayload,
  UserSessionsListResponse,
} from '../../types/auth'

export function registerAccount(
  payload: RegisterPayload,
  signal?: AbortSignal
): Promise<AuthTokenResponse> {
  return apiRequest<AuthTokenResponse>('/auth/register', {
    method: 'POST',
    body: payload,
    signal,
    includeDevUser: false,
    skipAuth: true,
    skipAuthRefresh: true,
    credentials: 'include',
  })
}

export function loginAccount(
  payload: LoginPayload,
  signal?: AbortSignal
): Promise<AuthTokenResponse> {
  return apiRequest<AuthTokenResponse>('/auth/login', {
    method: 'POST',
    body: payload,
    signal,
    includeDevUser: false,
    skipAuth: true,
    skipAuthRefresh: true,
    credentials: 'include',
  })
}

export function refreshAuthSession(
  signal?: AbortSignal
): Promise<AuthTokenResponse> {
  return apiRequest<AuthTokenResponse>('/auth/refresh', {
    method: 'POST',
    signal,
    includeDevUser: false,
    skipAuth: true,
    skipAuthRefresh: true,
    credentials: 'include',
    csrfHeader: true,
  })
}

export function logoutAccount(signal?: AbortSignal): Promise<void> {
  return apiRequest<void>('/auth/logout', {
    method: 'POST',
    signal,
    includeDevUser: false,
    skipAuthRefresh: true,
    credentials: 'include',
    csrfHeader: true,
  })
}

export function fetchCurrentUser(signal?: AbortSignal): Promise<AuthUser> {
  return apiRequest<AuthUser>('/auth/me', {
    signal,
    includeDevUser: false,
  })
}

export function fetchUserSessions(
  signal?: AbortSignal
): Promise<UserSessionsListResponse> {
  return apiRequest<UserSessionsListResponse>('/auth/sessions', {
    signal,
    includeDevUser: false,
  })
}

export function revokeUserSession(
  sessionId: string,
  signal?: AbortSignal
): Promise<void> {
  return apiRequest<void>(`/auth/sessions/${encodeURIComponent(sessionId)}`, {
    method: 'DELETE',
    signal,
    includeDevUser: false,
    credentials: 'include',
  })
}

export function revokeAllUserSessions(
  keepCurrent = false,
  signal?: AbortSignal
): Promise<void> {
  return apiRequest<void>('/auth/sessions/revoke-all', {
    method: 'POST',
    body: { keep_current: keepCurrent },
    signal,
    includeDevUser: false,
    credentials: 'include',
    csrfHeader: true,
  })
}
