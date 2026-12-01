import { afterEach, describe, expect, it, vi } from 'vitest'
import * as migrationApi from '../api/migrationApi'
import {
  createLegacyBackup,
  LEGACY_BACKUP_STORAGE_KEY,
} from '../migration/legacyBackup'
import {
  buildLegacyMigrationPreview,
  LEGACY_STORAGE_KEYS,
} from '../migration/legacyParser'
import {
  clearVerifiedLegacyStorage,
  MIGRATION_COMPLETED_KEY,
  runSafeLegacyMigration,
} from '../migration/migrationRunner'

class MemoryStorage implements Storage {
  private map = new Map<string, string>()

  get length(): number {
    return this.map.size
  }

  clear(): void {
    this.map.clear()
  }

  getItem(key: string): string | null {
    return this.map.get(key) ?? null
  }

  key(index: number): string | null {
    return Array.from(this.map.keys())[index] ?? null
  }

  removeItem(key: string): void {
    this.map.delete(key)
  }

  setItem(key: string, value: string): void {
    this.map.set(key, value)
  }
}

describe('legacy migration parser, backup, and runner', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('handles empty storage cleanly', () => {
    const storage = new MemoryStorage()
    const preview = buildLegacyMigrationPreview(storage)
    expect(preview.hasAnyLegacyData).toBe(false)
    expect(preview.counts.eligibleRecords).toBe(0)
    expect(preview.issues).toEqual([])
  })

  it('parses valid records, bodyweight null weights, zero macros, and flags malformed/orphaned items without modifying storage', () => {
    const storage = new MemoryStorage()
    const rawActive = JSON.stringify({
      id: 'w-active',
      title: 'Live',
      startedAt: '2026-12-01T10:00:00Z',
      exercises: [
        {
          id: 'ex-1',
          exerciseId: 'chest-push-up',
          name: 'Push-Up',
          muscleGroup: 'Chest',
          isBodyweight: true,
          sets: [{ id: 's-1', setNumber: 1, reps: 15, weightKg: 0, completed: true }],
        },
      ],
    })
    storage.setItem(LEGACY_STORAGE_KEYS.activeWorkout, rawActive)
    storage.setItem(
      LEGACY_STORAGE_KEYS.workoutHistory,
      JSON.stringify([
        {
          id: 'w-1',
          title: 'Push',
          startedAt: '2026-11-29T09:00:00Z',
          completedAt: '2026-11-29T09:45:00Z',
          durationSeconds: 2700,
          exercises: [],
        },
        {
          id: 'w-1',
          title: 'Duplicate',
          startedAt: '2026-11-29T09:00:00Z',
          completedAt: '2026-11-29T09:45:00Z',
          durationSeconds: 2700,
          exercises: [],
        },
        {
          id: 'w-bad',
          title: 'Bad TS',
          startedAt: 'not-a-date',
          exercises: [],
        },
      ])
    )
    storage.setItem(
      LEGACY_STORAGE_KEYS.nutritionMeals,
      JSON.stringify([
        {
          id: 'm-1',
          category: 'Breakfast',
          date: '2026-11-29',
          timestamp: '2026-11-29T08:00:00Z',
          foods: [
            {
              id: 'f-1',
              name: 'Black Coffee',
              quantity: 1,
              unit: 'serving',
              calories: 0,
              proteinGrams: 0,
              carbsGrams: 0,
              fatsGrams: 0,
            },
          ],
        },
        {
          id: 'm-bad',
          category: 'Brunch',
          date: '2026-11-29',
          timestamp: '2026-11-29T08:00:00Z',
          foods: [],
        },
      ])
    )
    storage.setItem(
      LEGACY_STORAGE_KEYS.xpLedger,
      JSON.stringify([
        {
          id: 'workout:w-1',
          type: 'workout_completed',
          xpAmount: 10,
          sourceKey: 'w-1',
          description: 'Completed workout: Push',
          activityTimestamp: '2026-11-29T09:45:00Z',
          awardedAt: '2026-11-29T09:45:05Z',
        },
        {
          id: 'workout:missing',
          type: 'workout_completed',
          xpAmount: 10,
          sourceKey: 'missing',
          description: 'Orphaned',
          activityTimestamp: '2026-11-28T09:45:00Z',
          awardedAt: '2026-11-28T09:45:05Z',
        },
      ])
    )

    const preview = buildLegacyMigrationPreview(storage)
    expect(preview.hasAnyLegacyData).toBe(true)
    expect(preview.counts.activeWorkouts).toBe(1)
    expect(preview.counts.completedWorkouts).toBe(1)
    expect(preview.counts.meals).toBe(1)
    expect(preview.counts.xpEvents).toBe(1)
    expect(preview.counts.skippedRecords).toBe(4) // dup workout, bad workout, bad meal, orphan xp
    expect(preview.payload.active_workout?.exercises[0].sets[0].weight_kg).toBeNull()
    expect(preview.payload.meals[0].entries[0].calories).toBe('0.00')
    // Preview never alters storage
    expect(storage.getItem(LEGACY_STORAGE_KEYS.activeWorkout)).toBe(rawActive)
  })

  it('creates non-overwriting backup including malformed records', () => {
    const storage = new MemoryStorage()
    storage.setItem(LEGACY_STORAGE_KEYS.workoutHistory, '{bad-json')

    const first = createLegacyBackup(storage, { triggerDownload: false })
    expect(first.formatVersion).toBe('legacy-v1')
    expect(first.rawKeys[LEGACY_STORAGE_KEYS.workoutHistory]).toBe('{bad-json')

    storage.setItem(LEGACY_STORAGE_KEYS.workoutHistory, '[]')
    createLegacyBackup(storage, { triggerDownload: false })
    const preserved = JSON.parse(
      storage.getItem(LEGACY_BACKUP_STORAGE_KEY)!
    ) as { rawKeys: Record<string, string | null> }
    expect(preserved.rawKeys[LEGACY_STORAGE_KEYS.workoutHistory]).toBe('{bad-json')
  })

  it('recovers from timeout if server committed, verifies counts, and prevents premature cleanup', async () => {
    const storage = new MemoryStorage()
    storage.setItem(
      LEGACY_STORAGE_KEYS.workoutHistory,
      JSON.stringify([
        {
          id: 'w-1',
          title: 'Push',
          startedAt: '2026-11-29T09:00:00Z',
          completedAt: '2026-11-29T09:45:00Z',
          durationSeconds: 2700,
          exercises: [],
        },
      ])
    )
    const preview = buildLegacyMigrationPreview(storage)

    // Cannot clear before verification
    expect(() => clearVerifiedLegacyStorage(storage)).toThrow()

    const resultDto: migrationApi.LegacyMigrationResultDto = {
      migration_id: 'mig-v1-test',
      format_version: 'legacy-v1',
      status: 'completed',
      idempotent_replay: false,
      imported_workouts: 1,
      imported_active_workout: false,
      imported_meals: 0,
      imported_meal_entries: 0,
      imported_targets: false,
      imported_xp_events: 0,
      skipped_items: [],
      workout_id_map: { 'w-1': '00000000-0000-0000-0000-000000000001' },
      meal_id_map: {},
    }

    vi.spyOn(migrationApi, 'importLegacyV1').mockRejectedValueOnce(
      new Error('Network timeout')
    )
    vi.spyOn(migrationApi, 'fetchLegacyMigrationStatus').mockResolvedValue({
      migration_id: 'mig-v1-test',
      completed: true,
      result: resultDto,
      backend_workout_count: 1,
      backend_has_active_workout: false,
      backend_meal_count: 0,
      backend_meal_entry_count: 0,
      backend_has_targets: false,
      backend_xp_event_count: 0,
      backend_total_xp: 0,
    })

    const summary = await runSafeLegacyMigration(preview, storage, {
      triggerBackupDownload: false,
    })
    expect(summary.verified).toBe(true)
    expect(storage.getItem(MIGRATION_COMPLETED_KEY)).not.toBeNull()
    // Legacy keys still intact until explicit cleanup
    expect(storage.getItem(LEGACY_STORAGE_KEYS.workoutHistory)).not.toBeNull()

    clearVerifiedLegacyStorage(storage)
    expect(storage.getItem(LEGACY_STORAGE_KEYS.workoutHistory)).toBeNull()
    expect(storage.getItem(MIGRATION_COMPLETED_KEY)).not.toBeNull()
    expect(storage.getItem(LEGACY_BACKUP_STORAGE_KEY)).not.toBeNull()
  })

  it('flags verification mismatch and does not mark migration complete', async () => {
    const storage = new MemoryStorage()
    storage.setItem(
      LEGACY_STORAGE_KEYS.workoutHistory,
      JSON.stringify([
        {
          id: 'w-1',
          title: 'Push',
          startedAt: '2026-11-29T09:00:00Z',
          completedAt: '2026-11-29T09:45:00Z',
          durationSeconds: 2700,
          exercises: [],
        },
      ])
    )
    const preview = buildLegacyMigrationPreview(storage)

    vi.spyOn(migrationApi, 'importLegacyV1').mockResolvedValueOnce({
      migration_id: 'mig-v1-test',
      format_version: 'legacy-v1',
      status: 'completed',
      idempotent_replay: false,
      imported_workouts: 1,
      imported_active_workout: false,
      imported_meals: 0,
      imported_meal_entries: 0,
      imported_targets: false,
      imported_xp_events: 0,
      skipped_items: [],
      workout_id_map: {},
      meal_id_map: {},
    })
    vi.spyOn(migrationApi, 'fetchLegacyMigrationStatus')
      .mockResolvedValueOnce({
        migration_id: 'mig-v1-test',
        completed: false,
        result: null,
        backend_workout_count: 5, // pre-existing backend workouts
        backend_has_active_workout: false,
        backend_meal_count: 0,
        backend_meal_entry_count: 0,
        backend_has_targets: false,
        backend_xp_event_count: 0,
        backend_total_xp: 0,
      })
      .mockResolvedValueOnce({
        migration_id: 'mig-v1-test',
        completed: true,
        result: null,
        backend_workout_count: 5, // expected 5 + 1 = 6, so 5 is a mismatch!
        backend_has_active_workout: false,
        backend_meal_count: 0,
        backend_meal_entry_count: 0,
        backend_has_targets: false,
        backend_xp_event_count: 0,
        backend_total_xp: 0,
      })

    const summary = await runSafeLegacyMigration(preview, storage, {
      triggerBackupDownload: false,
    })
    expect(summary.verified).toBe(false)
    expect(summary.mismatchReason).toContain('workout count')
    expect(storage.getItem(MIGRATION_COMPLETED_KEY)).toBeNull()
  })
})
