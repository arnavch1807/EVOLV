import { describe, expect, it } from 'vitest'
import {
  loadXpLedger,
  saveXpLedger,
  syncXpFromPersistedData,
  XP_LEDGER_STORAGE_KEY,
} from '../xpLedgerStorage'
import type { MealRecord } from '../../types/nutrition'
import type { CompletedWorkout } from '../../types/workout'

function createMemoryStorage(): Storage {
  const store = new Map<string, string>()
  return {
    get length() {
      return store.size
    },
    clear() {
      store.clear()
    },
    getItem(key: string) {
      return store.get(key) ?? null
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null
    },
    removeItem(key: string) {
      store.delete(key)
    },
    setItem(key: string, value: string) {
      store.set(key, value)
    },
  }
}

describe('xpLedgerStorage — persistence, backfill, and local-date safety', () => {
  it('initializes an empty ledger safely', () => {
    const storage = createMemoryStorage()
    expect(loadXpLedger(storage)).toEqual([])
  })

  it('handles malformed ledger JSON without crashing', () => {
    const storage = createMemoryStorage()
    storage.setItem(XP_LEDGER_STORAGE_KEY, '{not-valid-json')
    expect(loadXpLedger(storage)).toEqual([])

    storage.setItem(
      XP_LEDGER_STORAGE_KEY,
      JSON.stringify([
        { id: 'bad-event', type: 'unknown', xpAmount: -5 },
        {
          id: 'workout:w1',
          type: 'workout_completed',
          xpAmount: 10,
          sourceKey: 'w1',
          description: 'Completed workout: Push',
          activityTimestamp: '2026-12-01T10:00:00.000Z',
          awardedAt: '2026-12-01T10:00:00.000Z',
        },
        {
          id: 'workout:w1',
          type: 'workout_completed',
          xpAmount: 10,
          sourceKey: 'w1',
          description: 'Duplicate',
          activityTimestamp: '2026-12-01T10:00:00.000Z',
          awardedAt: '2026-12-01T10:00:00.000Z',
        },
      ])
    )
    const loaded = loadXpLedger(storage)
    expect(loaded).toHaveLength(1)
    expect(loaded[0].id).toBe('workout:w1')
  })

  it('backfills historical workouts and meals idempotently and preserves across reloads', () => {
    const storage = createMemoryStorage()
    const historicalWorkouts: CompletedWorkout[] = [
      {
        id: 'hist-w1',
        title: 'Push Day',
        startedAt: '2026-11-28T07:00:00.000Z',
        completedAt: '2026-11-28T07:50:00.000Z',
        durationSeconds: 3000,
        exercises: [
          {
            id: 'ex-1',
            exerciseId: 'chest-barbell-bench',
            name: 'Barbell Bench Press',
            muscleGroup: 'Chest',
            isBodyweight: false,
            sets: [
              { id: 's1', setNumber: 1, reps: 5, weightKg: 80, completed: true },
            ],
          },
        ],
        totalSets: 1,
        completedSets: 1,
        totalVolumeKg: 400,
      },
    ]

    const historicalMeals: MealRecord[] = [
      {
        id: 'hist-m1',
        category: 'Dinner',
        date: '2026-11-28',
        timestamp: '2026-11-29T01:00:00+05:30',
        foods: [
          {
            id: 'f1',
            name: 'Chicken Bowl',
            quantity: 1,
            unit: 'serving',
            calories: 550,
            proteinGrams: 45,
            carbsGrams: 55,
            fatsGrams: 12,
          },
        ],
      },
    ]

    // First sync backfills 10 + 2 = 12 XP
    const first = syncXpFromPersistedData(
      historicalWorkouts,
      historicalMeals,
      storage
    )
    expect(first.totalXpAwardedNow).toBe(12)
    expect(first.progression.totalXp).toBe(12)
    expect(first.ledger.map((e) => e.id)).toContain('meal:2026-11-28:Dinner')

    // Simulated reload: second sync awards 0 new XP and keeps 12 total XP
    const second = syncXpFromPersistedData(
      historicalWorkouts,
      historicalMeals,
      storage
    )
    expect(second.newlyAwarded).toHaveLength(0)
    expect(second.progression.totalXp).toBe(12)

    // Verify storage persisted cleanly
    const persisted = loadXpLedger(storage)
    expect(persisted).toHaveLength(2)

    // Save/load round-trip
    saveXpLedger(persisted, storage)
    expect(loadXpLedger(storage)).toHaveLength(2)
  })
})
