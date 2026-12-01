import {
  fetchLegacyMigrationStatus,
  importLegacyV1,
  type LegacyMigrationResultDto,
  type LegacyMigrationStatusDto,
} from '../api/migrationApi'
import { createLegacyBackup } from './legacyBackup'
import { LEGACY_STORAGE_KEYS, type LegacyMigrationPreview } from './legacyParser'

export const MIGRATION_ATTEMPT_KEY = 'evolv_migration_attempt_v1'
export const MIGRATION_COMPLETED_KEY = 'evolv_migration_completed_v1'

interface StoredAttempt {
  migrationId: string
  payloadDigest: string
}

export interface MigrationVerificationSummary {
  verified: boolean
  mismatchReason: string | null
  result: LegacyMigrationResultDto
  backendStatus: LegacyMigrationStatusDto
}

function computeSimpleDigest(text: string): string {
  let hash = 2166136261
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i)
    hash = Math.imul(hash, 16777619)
  }
  return (hash >>> 0).toString(16)
}

export function getOrCreateMigrationId(
  preview: LegacyMigrationPreview,
  storage: Storage | null = typeof window !== 'undefined' ? window.localStorage : null
): string {
  const digest = computeSimpleDigest(JSON.stringify(preview.payload))
  if (storage) {
    try {
      const raw = storage.getItem(MIGRATION_ATTEMPT_KEY)
      if (raw) {
        const parsed = JSON.parse(raw) as StoredAttempt
        if (parsed.payloadDigest === digest && parsed.migrationId) {
          return parsed.migrationId
        }
      }
    } catch {
      // Generate a fresh attempt ID below
    }
  }

  const suffix =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
  const migrationId = `mig-v1-${suffix}`
  if (storage) {
    storage.setItem(
      MIGRATION_ATTEMPT_KEY,
      JSON.stringify({ migrationId, payloadDigest: digest } satisfies StoredAttempt)
    )
  }
  return migrationId
}

export async function runSafeLegacyMigration(
  preview: LegacyMigrationPreview,
  storage: Storage | null = typeof window !== 'undefined' ? window.localStorage : null,
  options: { triggerBackupDownload?: boolean } = { triggerBackupDownload: true }
): Promise<MigrationVerificationSummary> {
  // 1. Mandatory non-destructive backup before any backend import
  createLegacyBackup(storage, {
    triggerDownload: options.triggerBackupDownload ?? true,
  })

  // 2. Capture pre-import backend counts for delta verification, then import with stable migration_id
  const migrationId = getOrCreateMigrationId(preview, storage)
  const preStatus = await fetchLegacyMigrationStatus(migrationId).catch(
    () => null
  )
  let result: LegacyMigrationResultDto

  try {
    result = await importLegacyV1({
      migration_id: migrationId,
      ...preview.payload,
    })
  } catch (err) {
    // On uncertain network/timeout error, check if server actually committed!
    const statusCheck = await fetchLegacyMigrationStatus(migrationId).catch(
      () => null
    )
    if (statusCheck?.completed && statusCheck.result) {
      result = statusCheck.result
    } else {
      throw err
    }
  }

  // 3. Post-import verification against authoritative backend state
  const backendStatus = await fetchLegacyMigrationStatus(migrationId)
  const isReplay = result.idempotent_replay || Boolean(preStatus?.completed)
  const baseWorkouts = isReplay ? 0 : (preStatus?.backend_workout_count ?? 0)
  const baseMeals = isReplay ? 0 : (preStatus?.backend_meal_count ?? 0)
  const baseEntries = isReplay ? 0 : (preStatus?.backend_meal_entry_count ?? 0)
  const baseXpEvents = isReplay ? 0 : (preStatus?.backend_xp_event_count ?? 0)

  let verified = backendStatus.completed
  let mismatchReason: string | null = null

  if (!verified) {
    mismatchReason = 'Backend migration completion record was not found.'
  } else if (
    backendStatus.backend_workout_count <
    baseWorkouts + result.imported_workouts
  ) {
    verified = false
    mismatchReason = 'Verified backend workout count is lower than expected.'
  } else if (
    backendStatus.backend_meal_count <
    baseMeals + result.imported_meals
  ) {
    verified = false
    mismatchReason = 'Verified backend meal count is lower than expected.'
  } else if (
    backendStatus.backend_meal_entry_count <
    baseEntries + result.imported_meal_entries
  ) {
    verified = false
    mismatchReason =
      'Verified backend meal entry count is lower than expected.'
  } else if (
    backendStatus.backend_xp_event_count <
    baseXpEvents + result.imported_xp_events
  ) {
    verified = false
    mismatchReason = 'Verified backend XP ledger count is lower than expected.'
  } else if (result.imported_targets && !backendStatus.backend_has_targets) {
    verified = false
    mismatchReason = 'Imported nutrition targets were not persisted.'
  } else if (
    result.imported_active_workout &&
    !backendStatus.backend_has_active_workout
  ) {
    verified = false
    mismatchReason = 'Imported active workout was not persisted.'
  }

  if (verified && storage) {
    storage.setItem(
      MIGRATION_COMPLETED_KEY,
      JSON.stringify({
        migrationId,
        completedAt: new Date().toISOString(),
      })
    )
  }

  return {
    verified,
    mismatchReason,
    result,
    backendStatus,
  }
}

export function clearVerifiedLegacyStorage(
  storage: Storage | null = typeof window !== 'undefined' ? window.localStorage : null
): void {
  if (!storage) {
    return
  }
  const completed = storage.getItem(MIGRATION_COMPLETED_KEY)
  if (!completed) {
    throw new Error('Cannot clear legacy data before migration is verified complete.')
  }
  for (const key of Object.values(LEGACY_STORAGE_KEYS)) {
    storage.removeItem(key)
  }
  storage.removeItem(MIGRATION_ATTEMPT_KEY)
}
