import { useState, type FormEvent } from 'react'
import { useAuth } from '../contexts/AuthContext'
import { ApiError } from '../services/apiClient'
import './AuthPages.css'

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

interface LoginPageProps {
  onSuccess: () => void
  onNavigateRegister: () => void
}

export function LoginPage({ onSuccess, onNavigateRegister }: LoginPageProps) {
  const { login, authNotice, clearAuthNotice } = useAuth()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)
  const [fieldErrors, setFieldErrors] = useState<{
    email?: string
    password?: string
  }>({})

  const validate = (): boolean => {
    const next: { email?: string; password?: string } = {}
    const cleanEmail = email.trim().toLowerCase()
    if (!cleanEmail) {
      next.email = 'Email is required.'
    } else if (!EMAIL_RE.test(cleanEmail)) {
      next.email = 'Enter a valid email address.'
    }
    if (!password) {
      next.password = 'Password is required.'
    }
    setFieldErrors(next)
    return Object.keys(next).length === 0
  }

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault()
    if (submitting) {
      return
    }
    clearAuthNotice()
    setErrorMessage(null)
    if (!validate()) {
      return
    }

    setSubmitting(true)
    try {
      await login({
        email: email.trim().toLowerCase(),
        password,
      })
      onSuccess()
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.status === 429) {
          setErrorMessage(
            'Too many sign-in attempts. Please wait a few minutes and try again.'
          )
        } else {
          setErrorMessage(err.detail)
        }
      } else {
        setErrorMessage('Unable to sign in right now. Please try again.')
      }
    } finally {
      setSubmitting(false)
    }
  }

  const bannerMessage = errorMessage ?? authNotice

  return (
    <div className="evolv-auth-shell">
      <main className="evolv-auth-card" aria-labelledby="login-heading">
        <div className="evolv-auth-brand">
          <span className="evolv-auth-brand__mark" aria-hidden="true" />
          <span className="evolv-auth-brand__name">EVOLV</span>
        </div>

        <h1 id="login-heading" className="evolv-auth-card__title">
          Sign in
        </h1>
        <p className="evolv-auth-card__subtitle">
          Evolve beyond your limits. Access your training, nutrition, and XP.
        </p>

        {bannerMessage && (
          <div className="evolv-auth-alert" role="alert">
            {bannerMessage}
          </div>
        )}

        <form className="evolv-auth-form" onSubmit={(e) => void handleSubmit(e)} noValidate>
          <div className="evolv-auth-field">
            <label htmlFor="login-email" className="evolv-auth-field__label">
              Email
            </label>
            <input
              id="login-email"
              type="email"
              autoComplete="email"
              className="evolv-auth-input"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              disabled={submitting}
              aria-invalid={Boolean(fieldErrors.email)}
            />
            {fieldErrors.email && (
              <span className="evolv-auth-field__error">{fieldErrors.email}</span>
            )}
          </div>

          <div className="evolv-auth-field">
            <label htmlFor="login-password" className="evolv-auth-field__label">
              Password
            </label>
            <div className="evolv-auth-field__control">
              <input
                id="login-password"
                type={showPassword ? 'text' : 'password'}
                autoComplete="current-password"
                className="evolv-auth-input"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                disabled={submitting}
                aria-invalid={Boolean(fieldErrors.password)}
              />
              <button
                type="button"
                className="evolv-auth-toggle"
                onClick={() => setShowPassword((prev) => !prev)}
                aria-pressed={showPassword}
                aria-label={showPassword ? 'Hide password' : 'Show password'}
              >
                {showPassword ? 'Hide' : 'Show'}
              </button>
            </div>
            {fieldErrors.password && (
              <span className="evolv-auth-field__error">
                {fieldErrors.password}
              </span>
            )}
          </div>

          <button
            type="submit"
            className="evolv-auth-submit"
            disabled={submitting}
          >
            {submitting ? 'Signing in...' : 'Sign In'}
          </button>
        </form>

        <div className="evolv-auth-footer">
          <span>New to EVOLV?</span>
          <a
            href="/register"
            className="evolv-auth-link"
            onClick={(e) => {
              e.preventDefault()
              onNavigateRegister()
            }}
          >
            Create account
          </a>
        </div>
      </main>
    </div>
  )
}
