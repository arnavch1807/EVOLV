import { useCallback, useEffect, useState } from 'react'
import { AccountSessionsSection } from '../components/profile/AccountSessionsSection'
import { LegacyMigrationSection } from '../components/profile/LegacyMigrationSection'
import { ApiStateBanner } from '../components/ui/ApiStateBanner'
import { ProgressBar } from '../components/ui/ProgressBar'
import { isAbortError } from '../services/apiClient'
import { fetchXpLedger, fetchXpSummary } from '../services/api/xpApi'
import type { LevelProgression, XpLedgerEvent } from '../types/xp'
import './PageFoundation.css'
import './ProfilePage.css'

const EMPTY_PROGRESSION: LevelProgression = {
  level: 1,
  totalXp: 0,
  currentLevelThresholdXp: 0,
  nextLevelThresholdXp: 100,
  currentLevelXp: 0,
  xpForNextLevel: 100,
  xpRemaining: 100,
  progressPercent: 0,
}

function formatLedgerTime(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) {
    return iso
  }
  return d.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  })
}

/**
 * Athlete Profile page displaying authoritative backend XP, level progression,
 * XP ledger history, and safe legacy data migration controls.
 */
export function ProfilePage() {
  const [progression, setProgression] =
    useState<LevelProgression>(EMPTY_PROGRESSION)
  const [ledger, setLedger] = useState<XpLedgerEvent[]>([])
  const [totalLedgerEvents, setTotalLedgerEvents] = useState(0)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)

  const loadXpProfile = useCallback(async (signal?: AbortSignal) => {
    setErrorMessage(null)
    try {
      const [summary, ledgerResp] = await Promise.all([
        fetchXpSummary(signal),
        fetchXpLedger({ limit: 12, offset: 0 }, signal),
      ])
      setProgression(summary)
      setLedger(ledgerResp.items)
      setTotalLedgerEvents(ledgerResp.total)
    } catch (err) {
      if (isAbortError(err)) {
        return
      }
      setErrorMessage(
        err instanceof Error ? err.message : 'Failed to load XP profile.'
      )
    }
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    void loadXpProfile(controller.signal)
    return () => controller.abort()
  }, [loadXpProfile])

  const formattedLevel = String(progression.level).padStart(2, '0')
  const nextLevel = String(progression.level + 1).padStart(2, '0')

  return (
    <div className="evolv-page">
      {errorMessage && (
        <ApiStateBanner
          message={errorMessage}
          onRetry={() => void loadXpProfile()}
          onDismiss={() => setErrorMessage(null)}
        />
      )}

      <section className="evolv-page__header" aria-label="Profile overview">
        <p className="evolv-kicker">Identity &amp; Progression</p>
        <h1 className="evolv-page__title">Profile</h1>
        <p className="evolv-page__description">
          Your EVOLV level and XP progression calculated directly from
          persisted workout and meal activity in the EVOLV backend.
        </p>
      </section>

      <section
        className="evolv-profile__xp"
        aria-label="Level and XP summary"
      >
        <div className="evolv-profile__xp-top">
          <div className="evolv-profile__level evolv-tabular">
            <span className="evolv-profile__level-num">{formattedLevel}</span>
            <span className="evolv-kicker">Current Level</span>
          </div>

          <div className="evolv-profile__totals evolv-tabular">
            <div>
              <span className="evolv-kicker">Total XP</span>
              <strong className="evolv-profile__total-val">
                {progression.totalXp.toLocaleString()} XP
              </strong>
            </div>
            <div>
              <span className="evolv-kicker">To Level {nextLevel}</span>
              <strong>{progression.xpRemaining.toLocaleString()} XP left</strong>
            </div>
          </div>
        </div>

        <ProgressBar
          value={progression.currentLevelXp}
          max={progression.xpForNextLevel}
          label={`Level ${formattedLevel} progression`}
          tone="xp"
        />

        <div className="evolv-profile__xp-foot evolv-tabular">
          <span>
            {progression.currentLevelXp.toLocaleString()} /{' '}
            {progression.xpForNextLevel.toLocaleString()} XP
          </span>
          <span className="evolv-profile__pct">
            {Math.round(progression.progressPercent)}%
          </span>
        </div>
      </section>

      <AccountSessionsSection />

      <LegacyMigrationSection
        onMigrationVerified={() => void loadXpProfile()}
      />

      <section className="evolv-profile__ledger" aria-label="XP reward ledger">
        <div className="evolv-profile__ledger-head">
          <div>
            <p className="evolv-kicker">Reward History</p>
            <h2 className="evolv-profile__ledger-title">XP Ledger</h2>
          </div>
          <span className="evolv-profile__ledger-count evolv-tabular">
            {totalLedgerEvents}{' '}
            {totalLedgerEvents === 1 ? 'event' : 'events'}
          </span>
        </div>

        {ledger.length === 0 ? (
          <p className="evolv-profile__ledger-empty">
            No XP earned yet. Complete a workout (+10 XP) or log a meal
            category (+2 XP, up to 8 XP/day) to start progressing.
          </p>
        ) : (
          <ul className="evolv-profile__ledger-list">
            {ledger.map((ev) => (
              <li key={ev.id} className="evolv-profile__ledger-row">
                <div className="evolv-profile__ledger-main">
                  <span className="evolv-profile__ledger-type">
                    {ev.type === 'workout_completed' ? 'Workout' : 'Nutrition'}
                  </span>
                  <span className="evolv-profile__ledger-desc">
                    {ev.description}
                  </span>
                  <span className="evolv-profile__ledger-date evolv-tabular">
                    {formatLedgerTime(ev.activityTimestamp)}
                  </span>
                </div>
                <strong className="evolv-profile__ledger-xp evolv-tabular">
                  +{ev.xpAmount} XP
                </strong>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  )
}
