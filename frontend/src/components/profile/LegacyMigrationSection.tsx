import { useCallback, useEffect, useRef, useState } from 'react'
import { isAbortError } from '../../services/apiClient'
import {
  fetchLegacyMigrationStatus,
  type LegacyMigrationStatusDto,
} from '../../services/api/migrationApi'
import {
  buildLegacyMigrationPreview,
  type LegacyMigrationPreview,
} from '../../services/migration/legacyParser'
import {
  clearVerifiedLegacyStorage,
  MIGRATION_COMPLETED_KEY,
  runSafeLegacyMigration,
  type MigrationVerificationSummary,
} from '../../services/migration/migrationRunner'
import { ApiStateBanner } from '../ui/ApiStateBanner'
import './LegacyMigrationSection.css'

export interface LegacyMigrationSectionProps {
  onMigrationVerified?: () => void
}

export function LegacyMigrationSection({
  onMigrationVerified,
}: LegacyMigrationSectionProps) {
  const [preview, setPreview] = useState<LegacyMigrationPreview>(() =>
    buildLegacyMigrationPreview()
  )
  const [backendStatus, setBackendStatus] =
    useState<LegacyMigrationStatusDto | null>(null)
  const [phase, setPhase] = useState<
    'idle' | 'preview' | 'importing' | 'verified' | 'error'
  >('idle')
  const [verification, setVerification] =
    useState<MigrationVerificationSummary | null>(null)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)
  const [cleanedUp, setCleanedUp] = useState<boolean>(() => {
    if (typeof window === 'undefined' || !window.localStorage) {
      return false
    }
    return Boolean(window.localStorage.getItem(MIGRATION_COMPLETED_KEY)) &&
      !buildLegacyMigrationPreview().hasAnyLegacyData
  })
  const runningRef = useRef(false)

  const refreshStatus = useCallback(async (signal?: AbortSignal) => {
    setPreview(buildLegacyMigrationPreview())
    try {
      const status = await fetchLegacyMigrationStatus(undefined, signal)
      setBackendStatus(status)
    } catch (err) {
      if (!isAbortError(err)) {
        // Non-blocking: user can still inspect local preview
      }
    }
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    void refreshStatus(controller.signal)
    return () => controller.abort()
  }, [refreshStatus])

  const handleConfirmImport = async () => {
    if (runningRef.current) {
      return
    }
    runningRef.current = true
    setPhase('importing')
    setErrorMessage(null)

    try {
      const summary = await runSafeLegacyMigration(preview)
      setVerification(summary)
      if (!summary.verified) {
        setPhase('error')
        setErrorMessage(
          summary.mismatchReason ?? 'Server verification failed after import.'
        )
        return
      }
      setPhase('verified')
      setBackendStatus(summary.backendStatus)
      onMigrationVerified?.()
    } catch (err) {
      setPhase('error')
      setErrorMessage(
        err instanceof Error
          ? err.message
          : 'Migration failed. Your local data remains untouched.'
      )
    } finally {
      runningRef.current = false
    }
  }

  const handleCleanupLegacy = () => {
    clearVerifiedLegacyStorage()
    setCleanedUp(true)
    setPreview(buildLegacyMigrationPreview())
  }

  if (cleanedUp) {
    return (
      <section className="evolv-mig" aria-label="Historical data migration">
        <div className="evolv-mig__head">
          <div>
            <p className="evolv-kicker">Data Migration</p>
            <h2 className="evolv-mig__title">Legacy Data Migrated</h2>
          </div>
          <span className="evolv-mig__badge evolv-mig__badge--done">
            Verified
          </span>
        </div>
        <p className="evolv-mig__copy">
          Your historical data is persisted in the EVOLV backend and legacy
          browser copies have been cleared.
        </p>
      </section>
    )
  }

  if (!preview.hasAnyLegacyData) {
    return (
      <section className="evolv-mig" aria-label="Historical data migration">
        <div className="evolv-mig__head">
          <div>
            <p className="evolv-kicker">Data Migration</p>
            <h2 className="evolv-mig__title">Legacy Browser Data</h2>
          </div>
          <span className="evolv-mig__badge">Up to Date</span>
        </div>
        <p className="evolv-mig__copy">
          No legacy browser-only workout, nutrition, or XP records were found on
          this device.
        </p>
      </section>
    )
  }

  const { counts } = preview
  const backendHasExistingData =
    backendStatus !== null &&
    (backendStatus.backend_workout_count > 0 ||
      backendStatus.backend_has_active_workout ||
      backendStatus.backend_meal_count > 0 ||
      backendStatus.backend_has_targets ||
      backendStatus.backend_xp_event_count > 0)

  return (
    <section className="evolv-mig" aria-label="Historical data migration">
      <div className="evolv-mig__head">
        <div>
          <p className="evolv-kicker">Data Migration</p>
          <h2 className="evolv-mig__title">Import Legacy Browser Data</h2>
        </div>
        <span className="evolv-mig__badge">
          {phase === 'verified' ? 'Verified' : 'Pending Review'}
        </span>
      </div>

      <p className="evolv-mig__copy">
        Historical localStorage records were detected on this device. Review the
        preview below before creating a backup and importing into the backend.
      </p>

      {errorMessage && (
        <ApiStateBanner
          message={errorMessage}
          onRetry={() => void handleConfirmImport()}
          onDismiss={() => setErrorMessage(null)}
        />
      )}

      {phase === 'idle' && (
        <div className="evolv-mig__actions">
          <button
            type="button"
            className="evolv-mig__btn evolv-mig__btn--primary"
            onClick={() => setPhase('preview')}
          >
            Review Migration Preview
          </button>
        </div>
      )}

      {(phase === 'preview' || phase === 'importing' || phase === 'error') && (
        <div className="evolv-mig__preview">
          <div className="evolv-mig__grid evolv-tabular">
            <div className="evolv-mig__stat">
              <span className="evolv-kicker">Completed Workouts</span>
              <strong>{counts.completedWorkouts}</strong>
            </div>
            <div className="evolv-mig__stat">
              <span className="evolv-kicker">Active Workout</span>
              <strong>{counts.activeWorkouts}</strong>
            </div>
            <div className="evolv-mig__stat">
              <span className="evolv-kicker">Sets</span>
              <strong>{counts.workoutSets}</strong>
            </div>
            <div className="evolv-mig__stat">
              <span className="evolv-kicker">Meals / Entries</span>
              <strong>
                {counts.meals} / {counts.foodEntries}
              </strong>
            </div>
            <div className="evolv-mig__stat">
              <span className="evolv-kicker">XP Events</span>
              <strong>{counts.xpEvents}</strong>
            </div>
            <div className="evolv-mig__stat">
              <span className="evolv-kicker">Skipped / Invalid</span>
              <strong>{counts.skippedRecords}</strong>
            </div>
          </div>

          {backendHasExistingData && (
            <p className="evolv-mig__notice">
              Existing backend records detected ({backendStatus.backend_workout_count}{' '}
              workouts, {backendStatus.backend_meal_count} meals,{' '}
              {backendStatus.backend_total_xp} XP). Conflicts will be preserved
              without overwriting.
            </p>
          )}

          {preview.issues.length > 0 && (
            <ul className="evolv-mig__issues">
              {preview.issues.map((issue, idx) => (
                <li key={`${issue.legacyId}-${idx}`}>
                  <strong>{issue.entityType}</strong> ({issue.legacyId}):{' '}
                  {issue.reason}
                </li>
              ))}
            </ul>
          )}

          <div className="evolv-mig__actions">
            <button
              type="button"
              className="evolv-mig__btn evolv-mig__btn--primary"
              disabled={phase === 'importing'}
              onClick={() => void handleConfirmImport()}
            >
              {phase === 'importing'
                ? 'Backing up, importing & verifying…'
                : 'Backup & Import to Backend'}
            </button>
            <button
              type="button"
              className="evolv-mig__btn"
              disabled={phase === 'importing'}
              onClick={() => setPhase('idle')}
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {phase === 'verified' && verification && (
        <div className="evolv-mig__verified">
          <p className="evolv-mig__copy">
            Import verified against backend state: {verification.result.imported_workouts}{' '}
            workouts, {verification.result.imported_meals} meals (
            {verification.result.imported_meal_entries} entries), and{' '}
            {verification.result.imported_xp_events} XP events imported. Backend
            total: {verification.backendStatus.backend_total_xp} XP.
          </p>

          {verification.result.skipped_items.length > 0 && (
            <ul className="evolv-mig__issues">
              {verification.result.skipped_items.map((item, idx) => (
                <li key={`${item.legacy_id}-${idx}`}>
                  <strong>{item.status}</strong> ({item.entity_type} {item.legacy_id}):{' '}
                  {item.reason}
                </li>
              ))}
            </ul>
          )}

          <div className="evolv-mig__actions">
            <button
              type="button"
              className="evolv-mig__btn evolv-mig__btn--primary"
              onClick={handleCleanupLegacy}
            >
              Clear Legacy Local Data
            </button>
          </div>
        </div>
      )}
    </section>
  )
}
