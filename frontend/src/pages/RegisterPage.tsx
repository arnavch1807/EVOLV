import { useState, type FormEvent } from 'react'
import { useAuth } from '../contexts/AuthContext'
import { ApiError } from '../services/apiClient'
import './AuthPages.css'

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

interface RegisterPageProps {
  onSuccess: () => void
  onNavigateLogin: () => void
}

export function RegisterPage({
  onSuccess,
  onNavigateLogin,
}: RegisterPageProps) {
  const { register, clearAuthNotice } = useAuth()
  const [displayName, setDisplayName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)
  const [fieldErrors, setFieldErrors] = useState<{
    displayName?: string
    email?: string
    password?: string
    confirmPassword?: string
  }>({})

  const validate = (): boolean => {
    const next: typeof fieldErrors = {}
    const cleanName = displayName.trim()
    const cleanEmail = email.trim().toLowerCase()

    if (!cleanName) {
      next.displayName = 'Display name is required.'
    } else if (cleanName.length > 60) {
      next.displayName = 'Display name must be 60 characters or fewer.'
    }

    if (!cleanEmail) {
      next.email = 'Email is required.'
    } else if (!EMAIL_RE.test(cleanEmail)) {
      next.email = 'Enter a valid email address.'
    }

    if (!password) {
      next.password = 'Password is required.'
    } else if (password.length < 8) {
      next.password = 'Password must be at least 8 characters.'
    } else if (!password.trim()) {
      next.password = 'Password cannot be blank.'
    }

    if (confirmPassword !== password) {
      next.confirmPassword = 'Passwords do not match.'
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
      await register({
        display_name: displayName.trim(),
        email: email.trim().toLowerCase(),
        password,
      })
      onSuccess()
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.status === 409) {
          setErrorMessage(
            'An account with this email already exists. Sign in instead.'
          )
        } else if (err.status === 429) {
          setErrorMessage(
            'Too many registration attempts. Please try again later.'
          )
        } else {
          setErrorMessage(err.detail)
        }
      } else {
        setErrorMessage('Unable to create your account right now.')
      }
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="evolv-auth-shell">
      <main className="evolv-auth-card" aria-labelledby="register-heading">
        <div className="evolv-auth-brand">
          <span className="evolv-auth-brand__mark" aria-hidden="true" />
          <span className="evolv-auth-brand__name">EVOLV</span>
        </div>

        <h1 id="register-heading" className="evolv-auth-card__title">
          Create account
        </h1>
        <p className="evolv-auth-card__subtitle">
          Start tracking workouts, nutrition, and progression on your profile.
        </p>

        {errorMessage && (
          <div className="evolv-auth-alert" role="alert">
            {errorMessage}
          </div>
        )}

        <form className="evolv-auth-form" onSubmit={(e) => void handleSubmit(e)} noValidate>
          <div className="evolv-auth-field">
            <label htmlFor="reg-name" className="evolv-auth-field__label">
              Display Name
            </label>
            <input
              id="reg-name"
              type="text"
              autoComplete="name"
              className="evolv-auth-input"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              disabled={submitting}
              aria-invalid={Boolean(fieldErrors.displayName)}
            />
            {fieldErrors.displayName && (
              <span className="evolv-auth-field__error">
                {fieldErrors.displayName}
              </span>
            )}
          </div>

          <div className="evolv-auth-field">
            <label htmlFor="reg-email" className="evolv-auth-field__label">
              Email
            </label>
            <input
              id="reg-email"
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
            <label htmlFor="reg-password" className="evolv-auth-field__label">
              Password (minimum 8 characters)
            </label>
            <div className="evolv-auth-field__control">
              <input
                id="reg-password"
                type={showPassword ? 'text' : 'password'}
                autoComplete="new-password"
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

          <div className="evolv-auth-field">
            <label htmlFor="reg-confirm" className="evolv-auth-field__label">
              Confirm Password
            </label>
            <input
              id="reg-confirm"
              type={showPassword ? 'text' : 'password'}
              autoComplete="new-password"
              className="evolv-auth-input"
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              disabled={submitting}
              aria-invalid={Boolean(fieldErrors.confirmPassword)}
            />
            {fieldErrors.confirmPassword && (
              <span className="evolv-auth-field__error">
                {fieldErrors.confirmPassword}
              </span>
            )}
          </div>

          <button
            type="submit"
            className="evolv-auth-submit"
            disabled={submitting}
          >
            {submitting ? 'Creating account...' : 'Create Account'}
          </button>
        </form>

        <div className="evolv-auth-footer">
          <span>Already have an account?</span>
          <a
            href="/login"
            className="evolv-auth-link"
            onClick={(e) => {
              e.preventDefault()
              onNavigateLogin()
            }}
          >
            Sign in
          </a>
        </div>
      </main>
    </div>
  )
}
