import type {
  LevelUpModalData,
  ToastInput,
  WorkoutCompleteModalData,
} from '../types/feedback'
import type { FoodEntry, MealCategory } from '../types/nutrition'
import type { CompletedWorkout } from '../types/workout'
import type { XpSyncResult } from '../types/xp'

export function buildSetCompletedToast(
  exerciseName: string,
  setNumber: number
): ToastInput {
  return {
    kind: 'set_completed',
    title: `Set ${String(setNumber).padStart(2, '0')} Completed`,
    subtitle: exerciseName,
    durationMs: 2200,
  }
}

export function buildMealLoggedToast(
  food: Omit<FoodEntry, 'id'> | FoodEntry,
  category: MealCategory,
  xpResult: XpSyncResult
): ToastInput {
  const macroSummary = `${food.calories} kcal · P ${food.proteinGrams}g · C ${food.carbsGrams}g · F ${food.fatsGrams}g`
  return {
    kind: 'meal_logged',
    title: `${food.name} · ${category}`,
    subtitle: macroSummary,
    ...(xpResult.totalXpAwardedNow > 0
      ? { xpEarned: xpResult.totalXpAwardedNow }
      : {}),
    durationMs: 3600,
  }
}

export function buildActionToast(title: string, subtitle?: string): ToastInput {
  return {
    kind: 'action',
    title,
    ...(subtitle ? { subtitle } : {}),
    durationMs: 2800,
  }
}

export function buildWorkoutCompletedModal(
  workout: CompletedWorkout,
  xpResult: XpSyncResult
): WorkoutCompleteModalData {
  return {
    kind: 'workout_complete',
    title: workout.title,
    durationSeconds: workout.durationSeconds,
    exercisesCompleted: workout.exercises.length,
    setsCompleted: workout.completedSets,
    totalVolumeKg: workout.totalVolumeKg,
    xpEarned: xpResult.totalXpAwardedNow,
    levelUp: xpResult.leveledUp
      ? {
          previousLevel: xpResult.previousLevel,
          newLevel: xpResult.newLevel,
          progression: xpResult.progression,
        }
      : null,
  }
}

export function buildLevelUpModal(
  xpResult: XpSyncResult
): LevelUpModalData | null {
  if (!xpResult.leveledUp) {
    return null
  }
  return {
    kind: 'level_up',
    previousLevel: xpResult.previousLevel,
    newLevel: xpResult.newLevel,
    progression: xpResult.progression,
  }
}
