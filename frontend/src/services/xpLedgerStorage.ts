import { loadMeals } from './nutritionStorage'
import { loadWorkoutHistory } from './workoutStorage'
import {
  buildQualifyingMealEvents,
  buildQualifyingWorkoutEvents,
  calculateLevelProgression,
  mergeXpLedger,
  sumLedgerXp,
} from './xpEngine'
import type { MealRecord } from '../types/nutrition'
import type { CompletedWorkout } from '../types/workout'
import type { XpLedgerEvent, XpSyncResult } from '../types/xp'

export const XP_LEDGER_STORAGE_KEY = 'evolv_xp_ledger_v1'

function getDefaultStorage(): Storage | null {
  if (typeof window !== 'undefined' && window.localStorage) {
    return window.localStorage
  }
  return null
}

function isValidXpLedgerEvent(item: unknown): item is XpLedgerEvent {
  if (typeof item !== 'object' || item === null) {
    return false
  }
  const ev = item as Record<string, unknown>
  return (
    typeof ev.id === 'string' &&
    ev.id.length > 0 &&
    (ev.type === 'workout_completed' || ev.type === 'meal_logged') &&
    typeof ev.xpAmount === 'number' &&
    Number.isFinite(ev.xpAmount) &&
    ev.xpAmount > 0 &&
    typeof ev.sourceKey === 'string' &&
    typeof ev.description === 'string' &&
    typeof ev.activityTimestamp === 'string' &&
    typeof ev.awardedAt === 'string'
  )
}

export function loadXpLedger(
  storage: Storage | null = getDefaultStorage()
): XpLedgerEvent[] {
  if (!storage) {
    return []
  }
  try {
    const raw = storage.getItem(XP_LEDGER_STORAGE_KEY)
    if (!raw) {
      return []
    }
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) {
      return []
    }

    const seenIds = new Set<string>()
    const valid: XpLedgerEvent[] = []
    for (const item of parsed) {
      if (isValidXpLedgerEvent(item) && !seenIds.has(item.id)) {
        seenIds.add(item.id)
        valid.push(item)
      }
    }
    return valid
  } catch {
    return []
  }
}

export function saveXpLedger(
  ledger: readonly XpLedgerEvent[],
  storage: Storage | null = getDefaultStorage()
): void {
  if (!storage) {
    return
  }
  try {
    storage.setItem(XP_LEDGER_STORAGE_KEY, JSON.stringify(ledger))
  } catch {
    // Ignore storage quota or private-mode errors safely.
  }
}

/**
 * Synchronizes the persistent XP ledger against persisted workout and nutrition records.
 * Idempotent: safe to run on startup and after every qualifying user action.
 */
export function syncXpFromPersistedData(
  workouts: readonly CompletedWorkout[] = loadWorkoutHistory(),
  meals: readonly MealRecord[] = loadMeals(),
  storage: Storage | null = getDefaultStorage(),
  nowIso: string = new Date().toISOString()
): XpSyncResult {
  const existingLedger = loadXpLedger(storage)
  const previousTotalXp = sumLedgerXp(existingLedger)
  const previousLevel = calculateLevelProgression(previousTotalXp).level

  const workoutEvents = buildQualifyingWorkoutEvents(workouts, nowIso)
  const mealEvents = buildQualifyingMealEvents(meals, nowIso)
  const { ledger, newlyAwarded } = mergeXpLedger(existingLedger, [
    ...workoutEvents,
    ...mealEvents,
  ])

  if (newlyAwarded.length > 0) {
    saveXpLedger(ledger, storage)
  }

  const totalXp = sumLedgerXp(ledger)
  const progression = calculateLevelProgression(totalXp)
  const totalXpAwardedNow = sumLedgerXp(newlyAwarded)

  return {
    ledger,
    newlyAwarded,
    totalXpAwardedNow,
    previousLevel,
    newLevel: progression.level,
    leveledUp: progression.level > previousLevel,
    progression,
  }
}
