import { MEAL_CATEGORIES } from '../data/sampleFoods'
import { formatLocalDateISO } from './nutritionEngine'
import type { MealCategory, MealRecord } from '../types/nutrition'
import type { CompletedWorkout } from '../types/workout'
import type { LevelProgression, XpLedgerEvent } from '../types/xp'

export const WORKOUT_XP_REWARD = 10
export const MEAL_CATEGORY_XP_REWARD = 2
export const DAILY_NUTRITION_XP_CAP = 8

const VALID_MEAL_CATEGORIES = new Set<string>(MEAL_CATEGORIES)

/**
 * Returns the cumulative XP required to reach a given level L (L >= 1).
 * Level 1 begins at 0 XP. Each subsequent level k -> k+1 requires 100 + 25*(k-1) XP:
 *   L=1: 0, L=2: 100, L=3: 225, L=4: 375, L=5: 550, L=6: 750
 */
export function getTotalXpForLevel(level: number): number {
  if (!Number.isFinite(level) || level <= 1) {
    return 0
  }
  const L = Math.floor(level)
  return 100 * (L - 1) + (25 * (L - 1) * (L - 2)) / 2
}

/**
 * Deterministic level and progress calculation from total lifetime XP.
 */
export function calculateLevelProgression(totalXp: number): LevelProgression {
  const safeTotalXp = Number.isFinite(totalXp)
    ? Math.max(0, Math.floor(totalXp))
    : 0

  let level = 1
  while (getTotalXpForLevel(level + 1) <= safeTotalXp) {
    level += 1
  }

  const currentLevelThresholdXp = getTotalXpForLevel(level)
  const nextLevelThresholdXp = getTotalXpForLevel(level + 1)
  const currentLevelXp = safeTotalXp - currentLevelThresholdXp
  const xpForNextLevel = nextLevelThresholdXp - currentLevelThresholdXp
  const xpRemaining = nextLevelThresholdXp - safeTotalXp
  const progressPercent =
    xpForNextLevel > 0
      ? Math.min(100, Math.max(0, (currentLevelXp / xpForNextLevel) * 100))
      : 0

  return {
    level,
    totalXp: safeTotalXp,
    currentLevelThresholdXp,
    nextLevelThresholdXp,
    currentLevelXp,
    xpForNextLevel,
    xpRemaining,
    progressPercent,
  }
}

export function sumLedgerXp(ledger: readonly XpLedgerEvent[]): number {
  let total = 0
  for (const event of ledger) {
    if (Number.isFinite(event.xpAmount) && event.xpAmount > 0) {
      total += event.xpAmount
    }
  }
  return total
}

export function isValidCompletedWorkoutForXp(
  workout: CompletedWorkout
): boolean {
  if (
    !workout ||
    typeof workout.id !== 'string' ||
    workout.id.trim().length === 0 ||
    typeof workout.completedAt !== 'string' ||
    !Array.isArray(workout.exercises) ||
    workout.exercises.length === 0
  ) {
    return false
  }

  const completedMs = Date.parse(workout.completedAt)
  if (!Number.isFinite(completedMs)) {
    return false
  }

  let validCompletedSets = 0
  for (const ex of workout.exercises) {
    if (!Array.isArray(ex.sets)) {
      continue
    }
    for (const s of ex.sets) {
      if (s.completed && Number.isFinite(s.reps) && s.reps > 0) {
        validCompletedSets += 1
      }
    }
  }

  return validCompletedSets > 0 && workout.completedSets > 0
}

export function buildQualifyingWorkoutEvents(
  workouts: readonly CompletedWorkout[],
  awardedAt: string = new Date().toISOString()
): XpLedgerEvent[] {
  const events: XpLedgerEvent[] = []
  const seenIds = new Set<string>()

  for (const workout of workouts) {
    if (!isValidCompletedWorkoutForXp(workout)) {
      continue
    }
    const eventId = `workout:${workout.id}`
    if (seenIds.has(eventId)) {
      continue
    }
    seenIds.add(eventId)

    const title = workout.title.trim() || 'Training Session'
    events.push({
      id: eventId,
      type: 'workout_completed',
      xpAmount: WORKOUT_XP_REWARD,
      sourceKey: workout.id,
      description: `Completed workout: ${title}`,
      activityTimestamp: workout.completedAt,
      awardedAt,
    })
  }

  return events
}

function getMealLocalDate(meal: MealRecord): string | null {
  if (typeof meal.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(meal.date)) {
    return meal.date
  }
  const parsed = new Date(meal.timestamp)
  if (!Number.isNaN(parsed.getTime())) {
    return formatLocalDateISO(parsed)
  }
  return null
}

export function buildQualifyingMealEvents(
  meals: readonly MealRecord[],
  awardedAt: string = new Date().toISOString()
): XpLedgerEvent[] {
  const seenKeys = new Set<string>()
  const dailyXpCount = new Map<string, number>()
  const events: XpLedgerEvent[] = []

  // Process chronologically so the earliest qualifying timestamp represents the first meal
  const sorted = [...meals].sort((a, b) =>
    a.timestamp.localeCompare(b.timestamp)
  )

  for (const meal of sorted) {
    if (
      !Array.isArray(meal.foods) ||
      meal.foods.length === 0 ||
      !VALID_MEAL_CATEGORIES.has(meal.category)
    ) {
      continue
    }

    const localDate = getMealLocalDate(meal)
    if (!localDate) {
      continue
    }

    const category: MealCategory = meal.category
    const eventId = `meal:${localDate}:${category}`
    if (seenKeys.has(eventId)) {
      continue
    }

    const currentDayXp = dailyXpCount.get(localDate) ?? 0
    if (currentDayXp + MEAL_CATEGORY_XP_REWARD > DAILY_NUTRITION_XP_CAP) {
      continue
    }

    seenKeys.add(eventId)
    dailyXpCount.set(localDate, currentDayXp + MEAL_CATEGORY_XP_REWARD)

    events.push({
      id: eventId,
      type: 'meal_logged',
      xpAmount: MEAL_CATEGORY_XP_REWARD,
      sourceKey: `${localDate}:${category}`,
      description: `Logged ${category} (${localDate})`,
      activityTimestamp: meal.timestamp || localDate,
      awardedAt,
    })
  }

  return events
}

/**
 * Idempotently merges candidate XP events into an existing ledger.
 * Existing events are never duplicated, modified, or revoked.
 */
export function mergeXpLedger(
  existingLedger: readonly XpLedgerEvent[],
  candidates: readonly XpLedgerEvent[]
): { ledger: XpLedgerEvent[]; newlyAwarded: XpLedgerEvent[] } {
  const existingIds = new Set(existingLedger.map((e) => e.id))
  const mealXpByDate = new Map<string, number>()

  for (const existing of existingLedger) {
    if (existing.type === 'meal_logged' && existing.id.startsWith('meal:')) {
      const parts = existing.id.split(':')
      if (parts.length >= 3) {
        const date = parts[1]
        mealXpByDate.set(
          date,
          (mealXpByDate.get(date) ?? 0) + existing.xpAmount
        )
      }
    }
  }

  const newlyAwarded: XpLedgerEvent[] = []

  for (const candidate of candidates) {
    if (existingIds.has(candidate.id)) {
      continue
    }

    if (candidate.type === 'meal_logged' && candidate.id.startsWith('meal:')) {
      const parts = candidate.id.split(':')
      const date = parts[1] ?? ''
      const dayTotal = mealXpByDate.get(date) ?? 0
      if (dayTotal + candidate.xpAmount > DAILY_NUTRITION_XP_CAP) {
        continue
      }
      mealXpByDate.set(date, dayTotal + candidate.xpAmount)
    }

    existingIds.add(candidate.id)
    newlyAwarded.push(candidate)
  }

  return {
    ledger: [...existingLedger, ...newlyAwarded],
    newlyAwarded,
  }
}
