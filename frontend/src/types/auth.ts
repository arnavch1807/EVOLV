export interface AuthUser {
  id: string
  display_name: string
  email: string | null
  is_email_verified: boolean
  created_at: string
}

export interface AuthTokenResponse {
  access_token: string
  token_type: 'bearer'
  expires_in: number
  user: AuthUser
}

export interface RegisterPayload {
  display_name: string
  email: string
  password: string
}

export interface LoginPayload {
  email: string
  password: string
}

export interface UserSessionItem {
  id: string
  user_agent: string | null
  created_at: string
  last_used_at: string
  expires_at: string
  is_current: boolean
}

export interface UserSessionsListResponse {
  items: UserSessionItem[]
}
