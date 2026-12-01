import type { AuthUser, LoginPayload, RegisterPayload } from '../types/auth'

export interface AuthContextValue {
  user: AuthUser | null
  isAuthenticated: boolean
  isLoading: boolean
  authNotice: string | null
  clearAuthNotice: () => void
  login: (payload: LoginPayload) => Promise<AuthUser>
  register: (payload: RegisterPayload) => Promise<AuthUser>
  logout: () => Promise<{ serverRevoked: boolean }>
  refreshSession: () => Promise<boolean>
  clearLocalSession: (notice?: string | null) => void
}
