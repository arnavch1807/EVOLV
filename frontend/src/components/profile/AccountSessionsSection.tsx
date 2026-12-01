import { useCallback, useEffect, useState } from 'react'
import { useAuth } from '../../contexts/AuthContext'
import {
  fetchUserSessions,
  revokeAllUserSessions,
  revokeUserSession,
} from '../../services/api/authApi'
import { isAbortError } from '../../services/apiClient'
import type { UserSessionItem } from '../../types/auth'
import './AccountSessionsSection.css'

function formatSessionDate(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) {
    return iso
  }
  return date.toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
}

export function AccountSessionsSection() {
  const { user, logout, clearLocalSession } = useAuth()
  const [sessions, setSessions] = useState<UserSessionItem[]>([])
  const [loadingSessions, setLoadingSessions] = useState(true)
  const [busyAction, setBusyAction] = useState<string | null>(null)
  const [confirmRevokeAll, setConfirmRevokeAll] = useState(false)
  const [statusMessage, setStatusMessage] = useState<string | null>(null)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)

  const loadSessions = useCallback(async (signal?: AbortSignal) => {
    setLoadingSessions(true)
    setErrorMessage(null)
    try {
      const resp = await fetchUserSessions(signal)
      setSessions(resp.items)
    } catch (err) {
      if (isAbortError(err)) {
        return
      }
      setErrorMessage(
        err instanceof Error ? err.message : 'Unable to load active sessions.'
      )
    } finally {
      setLoadingSessions(false)
    }
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    void loadSessions(controller.signal)
    return () => controller.abort()
  }, [loadSessions])

  const handleLogout = async () => {
    setBusyAction('logout')
    setErrorMessage(null)
    setStatusMessage(null)
    await logout()
    setBusyAction(null)
  }

  const handleRevokeSession = async (session: UserSessionItem) => {
    setBusyAction(`revoke-${session.id}`)
    setErrorMessage(null)
    setStatusMessage(null)
    try {
      await revokeUserSession(session.id)
      if (session.is_current) {
        clearLocalSession('Your current session was revoked. Please sign in again.')
        return
      }
      setStatusMessage('Session revoked.')
      await loadSessions()
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Failed to revoke session.'
      )
    } finally {
      setBusyAction(null)
    }
  }

  const handleRevokeAll = async () => {
    setBusyAction('revoke-all')
    setErrorMessage(null)
    setStatusMessage(null)
    try {
      await revokeAllUserSessions(false)
      clearLocalSession('All sessions have been signed out.')
    } catch (err) {
      setErrorMessage(
        err instanceof Error
          ? err.message
          : 'Failed to revoke all sessions. Please try again.'
      )
    } finally {
      setBusyAction(null)
      setConfirmRevokeAll(false)
    }
  }

  if (!user) {
    return null
  }

  return (
    <section className="evolv-account" aria-label="Account and active sessions">
      <div className="evolv-account__head">
        <div>
          <p className="evolv-kicker">Authenticated Account</p>
          <h2 className="evolv-account__title">{user.display_name}</h2>
          <div className="evolv-account__meta">
            <span>{user.email ?? 'No email'}</span>
            <span className="evolv-account__badge">
              {user.is_email_verified ? 'Verified' : 'Email unverified'}
            </span>
          </div>
        </div>

        <div className="evolv-account__actions">
          <button
            type="button"
            className="evolv-account__btn"
            onClick={() => void handleLogout()}
            disabled={busyAction !== null}
          >
            {busyAction === 'logout' ? 'Signing out...' : 'Log Out'}
          </button>
          <button
            type="button"
            className="evolv-account__btn evolv-account__btn--danger"
            onClick={() => setConfirmRevokeAll(true)}
            disabled={busyAction !== null}
          >
            Sign Out All Devices
          </button>
        </div>
      </div>

      {confirmRevokeAll && (
        <div className="evolv-account__confirm" role="alert">
          <span>
            Revoke all active sessions including this device? You will need to
            sign in again.
          </span>
          <div className="evolv-account__actions">
            <button
              type="button"
              className="evolv-account__btn evolv-account__btn--danger"
              onClick={() => void handleRevokeAll()}
              disabled={busyAction === 'revoke-all'}
            >
              {busyAction === 'revoke-all'
                ? 'Revoking...'
                : 'Confirm Sign Out All'}
            </button>
            <button
              type="button"
              className="evolv-account__btn"
              onClick={() => setConfirmRevokeAll(false)}
              disabled={busyAction === 'revoke-all'}
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {statusMessage && (
        <p className="evolv-account__msg" role="status">
          {statusMessage}
        </p>
      )}
      {errorMessage && (
        <p className="evolv-account__err" role="alert">
          {errorMessage}
        </p>
      )}

      <div>
        <p className="evolv-kicker">Active Sessions ({sessions.length})</p>
        {loadingSessions ? (
          <p className="evolv-account__session-dates">Loading sessions...</p>
        ) : sessions.length === 0 ? (
          <p className="evolv-account__session-dates">No active sessions found.</p>
        ) : (
          <ul className="evolv-account__sessions">
            {sessions.map((sess) => (
              <li key={sess.id} className="evolv-account__session-row">
                <div className="evolv-account__session-info">
                  <div className="evolv-account__meta">
                    <span className="evolv-account__session-agent">
                      {sess.user_agent || 'Browser / API Session'}
                    </span>
                    {sess.is_current && (
                      <span className="evolv-account__badge evolv-account__badge--current">
                        Current session
                      </span>
                    )}
                  </div>
                  <span className="evolv-account__session-dates evolv-tabular">
                    Last used: {formatSessionDate(sess.last_used_at)} · Expires:{' '}
                    {formatSessionDate(sess.expires_at)}
                  </span>
                </div>
                <button
                  type="button"
                  className="evolv-account__btn"
                  onClick={() => void handleRevokeSession(sess)}
                  disabled={busyAction !== null}
                >
                  {busyAction === `revoke-${sess.id}` ? 'Revoking...' : 'Revoke'}
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  )
}
