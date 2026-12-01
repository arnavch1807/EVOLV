import { FOOD_UNITS, MEAL_CATEGORIES } from '../../data/sampleFoods'
import { MUSCLE_GROUPS } from '../../data/exercises'
import type { FoodUnit, MealCategory } from '../../types/nutrition'
import type { MuscleGroup } from '../../types/workout'

export const LEGACY_STORAGE_KEYS = {
  activeWorkout: 'evolv_active_workout_v1',
  workoutHistory: 'evolv_workout_history_v1',
  nutritionMeals: 'evolv_nutrition_meals_v1',
  nutritionTargets: 'evolv_nutrition_targets_v1',
  xpLedger: 'evolv_xp_ledger_v1',
} as const

const VALID_MUSCLE_GROUPS = new Set<string>(MUSCLE_GROUPS)
const VALID_UNITS = new Set<string>(FOOD_UNITS.map((u) => u.value))
const VALID_CATEGORIES = new Set<string>(MEAL_CATEGORIES)

export interface ParsedLegacySet {
  legacy_id: string
  set_number: number
  repetitions: number
  weight_kg: string | null
  is_completed: boolean
}

export interface ParsedLegacyExercise {
  legacy_id: string
  exercise_id: string | null
  name: string
  muscle_group: MuscleGroup
  is_bodyweight: boolean
  sets: ParsedLegacySet[]
}

export interface ParsedLegacyWorkout {
  legacy_id: string
  title: string
  status: 'active' | 'completed' | 'cancelled'
  started_at: string
  completed_at: string | null
  duration_seconds: number | null
  exercises: ParsedLegacyExercise[]
}

export interface ParsedLegacyMealEntry {
  legacy_id: string
  food_name: string
  quantity: string
  quantity_unit: FoodUnit
  calories: string
  protein: string
  carbohydrates: string
  fats: string
  notes: string | null
}

export interface ParsedLegacyMeal {
  legacy_id: string
  category: MealCategory
  meal_date: string
  logged_at: string
  notes: string | null
  entries: ParsedLegacyMealEntry[]
}

export interface ParsedLegacyTargets {
  daily_calories: string | null
  protein_target: string | null
  carbohydrates_target: string | null
  fats_target: string | null
}

export interface ParsedLegacyXpEvent {
  legacy_id: string
  event_type: 'workout_completed' | 'meal_logged'
  xp_amount: number
  source_key: string
  description: string
  activity_at: string
  awarded_at: string
}

export interface PreviewIssue {
  entityType: 'active_workout' | 'workout' | 'meal' | 'nutrition_targets' | 'xp_event'
  legacyId: string
  reason: string
  kind: 'invalid' | 'duplicate' | 'orphaned'
}

export interface LegacyMigrationPreview {
  hasAnyLegacyData: boolean
  counts: {
    activeWorkouts: number
    completedWorkouts: number
    cancelledWorkouts: number
    workoutExercises: number
    workoutSets: number
    meals: number
    foodEntries: number
    hasTargets: boolean
    xpEvents: number
    eligibleRecords: number
    skippedRecords: number
  }
  issues: PreviewIssue[]
  payload: {
    format_version: 'legacy-v1'
    active_workout: ParsedLegacyWorkout | null
    workout_history: ParsedLegacyWorkout[]
    meals: ParsedLegacyMeal[]
    nutrition_targets: ParsedLegacyTargets | null
    xp_events: ParsedLegacyXpEvent[]
  }
}

function isValidIsoTimestamp(value: unknown): value is string {
  if (typeof value !== 'string' || !value.trim()) {
    return false
  }
  const parsed = Date.parse(value)
  return Number.isFinite(parsed)
}

function toFixedTwo(value: number): string {
  return (Math.round(value * 100) / 100).toFixed(2)
}

function parseWorkoutRecord(
  raw: unknown,
  expectedStatus: 'active' | 'completed'
): { workout: ParsedLegacyWorkout | null; reason?: string; legacyId: string } {
  if (typeof raw !== 'object' || raw === null) {
    return { workout: null, legacyId: 'unknown', reason: 'Workout record is not an object.' }
  }
  const obj = raw as Record<string, unknown>
  const legacyId = typeof obj.id === 'string' && obj.id.trim() ? obj.id.trim() : 'unknown'
  if (legacyId === 'unknown') {
    return { workout: null, legacyId, reason: 'Workout is missing a valid id.' }
  }
  if (!isValidIsoTimestamp(obj.startedAt)) {
    return { workout: null, legacyId, reason: 'Workout has an invalid startedAt timestamp.' }
  }

  const rawStatus =
    obj.status === 'cancelled' || obj.status === 'active' || obj.status === 'completed'
      ? obj.status
      : expectedStatus

  let completedAt: string | null = null
  let durationSeconds: number | null = null
  if (rawStatus === 'completed') {
    if (!isValidIsoTimestamp(obj.completedAt)) {
      return { workout: null, legacyId, reason: 'Completed workout is missing a valid completedAt timestamp.' }
    }
    completedAt = obj.completedAt
    if (
      typeof obj.durationSeconds !== 'number' ||
      !Number.isFinite(obj.durationSeconds) ||
      obj.durationSeconds < 0
    ) {
      return { workout: null, legacyId, reason: 'Completed workout has invalid durationSeconds.' }
    }
    durationSeconds = Math.floor(obj.durationSeconds)
  }

  if (!Array.isArray(obj.exercises)) {
    return { workout: null, legacyId, reason: 'Workout exercises field is not an array.' }
  }

  const parsedExercises: ParsedLegacyExercise[] = []
  for (let exIdx = 0; exIdx < obj.exercises.length; exIdx += 1) {
    const rawEx = obj.exercises[exIdx]
    if (typeof rawEx !== 'object' || rawEx === null) {
      return { workout: null, legacyId, reason: 'Workout contains a malformed exercise.' }
    }
    const exObj = rawEx as Record<string, unknown>
    const exName = typeof exObj.name === 'string' ? exObj.name.trim() : ''
    const muscleGroup =
      typeof exObj.muscleGroup === 'string' && VALID_MUSCLE_GROUPS.has(exObj.muscleGroup)
        ? (exObj.muscleGroup as MuscleGroup)
        : null
    if (!exName || !muscleGroup) {
      return { workout: null, legacyId, reason: 'Workout exercise has invalid name or muscleGroup.' }
    }

    const isBodyweight = Boolean(exObj.isBodyweight)
    const rawSets = Array.isArray(exObj.sets) ? exObj.sets : []
    const parsedSets: ParsedLegacySet[] = []
    for (let sIdx = 0; sIdx < rawSets.length; sIdx += 1) {
      const rawSet = rawSets[sIdx]
      if (typeof rawSet !== 'object' || rawSet === null) {
        return { workout: null, legacyId, reason: 'Workout exercise contains a malformed set.' }
      }
      const sObj = rawSet as Record<string, unknown>
      const reps = sObj.reps
      const weightKg = sObj.weightKg
      if (typeof reps !== 'number' || !Number.isFinite(reps) || reps < 0) {
        return { workout: null, legacyId, reason: 'Workout set has invalid reps.' }
      }
      if (
        weightKg !== null &&
        weightKg !== undefined &&
        (typeof weightKg !== 'number' || !Number.isFinite(weightKg) || weightKg < 0)
      ) {
        return { workout: null, legacyId, reason: 'Workout set has invalid weightKg.' }
      }
      parsedSets.push({
        legacy_id:
          typeof sObj.id === 'string' && sObj.id.trim()
            ? sObj.id.trim()
            : `${legacyId}-ex${exIdx}-s${sIdx + 1}`,
        set_number:
          typeof sObj.setNumber === 'number' && Number.isFinite(sObj.setNumber) && sObj.setNumber >= 1
            ? Math.floor(sObj.setNumber)
            : sIdx + 1,
        repetitions: Math.floor(reps),
        weight_kg:
          isBodyweight && (weightKg === null || weightKg === undefined || weightKg === 0)
            ? null
            : weightKg !== null && weightKg !== undefined
              ? toFixedTwo(weightKg)
              : null,
        is_completed: Boolean(sObj.completed),
      })
    }

    parsedExercises.push({
      legacy_id:
        typeof exObj.id === 'string' && exObj.id.trim()
          ? exObj.id.trim()
          : `${legacyId}-ex${exIdx}`,
      exercise_id:
        typeof exObj.exerciseId === 'string' && exObj.exerciseId.trim()
          ? exObj.exerciseId.trim()
          : null,
      name: exName.slice(0, 120),
      muscle_group: muscleGroup,
      is_bodyweight: isBodyweight,
      sets: parsedSets,
    })
  }

  const title =
    typeof obj.title === 'string' && obj.title.trim()
      ? obj.title.trim().slice(0, 60)
      : 'Training Session'

  return {
    legacyId,
    workout: {
      legacy_id: legacyId,
      title,
      status: rawStatus,
      started_at: obj.startedAt,
      completed_at: completedAt,
      duration_seconds: durationSeconds,
      exercises: parsedExercises,
    },
  }
}

export function buildLegacyMigrationPreview(
  storage: Storage | null = typeof window !== 'undefined' ? window.localStorage : null
): LegacyMigrationPreview {
  const issues: PreviewIssue[] = []
  let hasAnyLegacyData = false

  let activeWorkout: ParsedLegacyWorkout | null = null
  const workoutHistory: ParsedLegacyWorkout[] = []
  const meals: ParsedLegacyMeal[] = []
  let nutritionTargets: ParsedLegacyTargets | null = null
  const xpEvents: ParsedLegacyXpEvent[] = []

  if (!storage) {
    return {
      hasAnyLegacyData: false,
      counts: {
        activeWorkouts: 0,
        completedWorkouts: 0,
        cancelledWorkouts: 0,
        workoutExercises: 0,
        workoutSets: 0,
        meals: 0,
        foodEntries: 0,
        hasTargets: false,
        xpEvents: 0,
        eligibleRecords: 0,
        skippedRecords: 0,
      },
      issues: [],
      payload: {
        format_version: 'legacy-v1',
        active_workout: null,
        workout_history: [],
        meals: [],
        nutrition_targets: null,
        xp_events: [],
      },
    }
  }

  // 1. Active workout
  const rawActive = storage.getItem(LEGACY_STORAGE_KEYS.activeWorkout)
  if (rawActive !== null) {
    hasAnyLegacyData = true
    try {
      const parsed = JSON.parse(rawActive) as unknown
      const res = parseWorkoutRecord(parsed, 'active')
      if (res.workout) {
        activeWorkout = res.workout
      } else {
        issues.push({
          entityType: 'active_workout',
          legacyId: res.legacyId,
          reason: res.reason ?? 'Malformed active workout.',
          kind: 'invalid',
        })
      }
    } catch {
      issues.push({
        entityType: 'active_workout',
        legacyId: 'active_workout',
        reason: 'Malformed JSON in evolv_active_workout_v1.',
        kind: 'invalid',
      })
    }
  }

  // 2. Workout history
  const seenWorkoutIds = new Set<string>()
  const rawHistory = storage.getItem(LEGACY_STORAGE_KEYS.workoutHistory)
  if (rawHistory !== null) {
    hasAnyLegacyData = true
    try {
      const parsed = JSON.parse(rawHistory) as unknown
      if (!Array.isArray(parsed)) {
        issues.push({
          entityType: 'workout',
          legacyId: 'workout_history',
          reason: 'evolv_workout_history_v1 is not an array.',
          kind: 'invalid',
        })
      } else {
        for (const item of parsed) {
          const res = parseWorkoutRecord(item, 'completed')
          if (!res.workout) {
            issues.push({
              entityType: 'workout',
              legacyId: res.legacyId,
              reason: res.reason ?? 'Malformed workout.',
              kind: 'invalid',
            })
            continue
          }
          if (seenWorkoutIds.has(res.workout.legacy_id)) {
            issues.push({
              entityType: 'workout',
              legacyId: res.workout.legacy_id,
              reason: 'Duplicate workout ID in local history.',
              kind: 'duplicate',
            })
            continue
          }
          seenWorkoutIds.add(res.workout.legacy_id)
          workoutHistory.push(res.workout)
        }
      }
    } catch {
      issues.push({
        entityType: 'workout',
        legacyId: 'workout_history',
        reason: 'Malformed JSON in evolv_workout_history_v1.',
        kind: 'invalid',
      })
    }
  }

  // 3. Nutrition meals
  const seenMealDateCat = new Set<string>()
  const rawMeals = storage.getItem(LEGACY_STORAGE_KEYS.nutritionMeals)
  if (rawMeals !== null) {
    hasAnyLegacyData = true
    try {
      const parsed = JSON.parse(rawMeals) as unknown
      if (!Array.isArray(parsed)) {
        issues.push({
          entityType: 'meal',
          legacyId: 'nutrition_meals',
          reason: 'evolv_nutrition_meals_v1 is not an array.',
          kind: 'invalid',
        })
      } else {
        for (const rawMeal of parsed) {
          if (typeof rawMeal !== 'object' || rawMeal === null) {
            issues.push({
              entityType: 'meal',
              legacyId: 'unknown',
              reason: 'Meal record is not an object.',
              kind: 'invalid',
            })
            continue
          }
          const m = rawMeal as Record<string, unknown>
          const legacyId = typeof m.id === 'string' && m.id.trim() ? m.id.trim() : 'unknown'
          if (
            legacyId === 'unknown' ||
            typeof m.category !== 'string' ||
            !VALID_CATEGORIES.has(m.category) ||
            typeof m.date !== 'string' ||
            !/^\d{4}-\d{2}-\d{2}$/.test(m.date) ||
            !isValidIsoTimestamp(m.timestamp) ||
            !Array.isArray(m.foods)
          ) {
            issues.push({
              entityType: 'meal',
              legacyId,
              reason: 'Meal has invalid id, category, date, timestamp, or foods.',
              kind: 'invalid',
            })
            continue
          }

          const dateCatKey = `${m.date}:${m.category}`
          if (seenMealDateCat.has(dateCatKey)) {
            issues.push({
              entityType: 'meal',
              legacyId,
              reason: `Duplicate meal for ${m.date} (${m.category}).`,
              kind: 'duplicate',
            })
            continue
          }

          const parsedEntries: ParsedLegacyMealEntry[] = []
          let entryFailed = false
          for (let i = 0; i < m.foods.length; i += 1) {
            const rawFood = m.foods[i]
            if (typeof rawFood !== 'object' || rawFood === null) {
              entryFailed = true
              break
            }
            const f = rawFood as Record<string, unknown>
            if (
              typeof f.name !== 'string' ||
              !f.name.trim() ||
              typeof f.quantity !== 'number' ||
              !Number.isFinite(f.quantity) ||
              f.quantity <= 0 ||
              typeof f.unit !== 'string' ||
              !VALID_UNITS.has(f.unit) ||
              typeof f.calories !== 'number' ||
              !Number.isFinite(f.calories) ||
              f.calories < 0 ||
              typeof f.proteinGrams !== 'number' ||
              !Number.isFinite(f.proteinGrams) ||
              f.proteinGrams < 0 ||
              typeof f.carbsGrams !== 'number' ||
              !Number.isFinite(f.carbsGrams) ||
              f.carbsGrams < 0 ||
              typeof f.fatsGrams !== 'number' ||
              !Number.isFinite(f.fatsGrams) ||
              f.fatsGrams < 0
            ) {
              entryFailed = true
              break
            }
            parsedEntries.push({
              legacy_id:
                typeof f.id === 'string' && f.id.trim() ? f.id.trim() : `${legacyId}-food-${i}`,
              food_name: f.name.trim().slice(0, 80),
              quantity: toFixedTwo(f.quantity),
              quantity_unit: f.unit as FoodUnit,
              calories: toFixedTwo(f.calories),
              protein: toFixedTwo(f.proteinGrams),
              carbohydrates: toFixedTwo(f.carbsGrams),
              fats: toFixedTwo(f.fatsGrams),
              notes:
                typeof f.notes === 'string' && f.notes.trim()
                  ? f.notes.trim().slice(0, 120)
                  : null,
            })
          }

          if (entryFailed) {
            issues.push({
              entityType: 'meal',
              legacyId,
              reason: 'Meal contains an invalid food entry.',
              kind: 'invalid',
            })
            continue
          }

          seenMealDateCat.add(dateCatKey)
          meals.push({
            legacy_id: legacyId,
            category: m.category as MealCategory,
            meal_date: m.date,
            logged_at: m.timestamp,
            notes:
              typeof m.notes === 'string' && m.notes.trim()
                ? m.notes.trim().slice(0, 500)
                : null,
            entries: parsedEntries,
          })
        }
      }
    } catch {
      issues.push({
        entityType: 'meal',
        legacyId: 'nutrition_meals',
        reason: 'Malformed JSON in evolv_nutrition_meals_v1.',
        kind: 'invalid',
      })
    }
  }

  // 4. Nutrition targets
  const rawTargets = storage.getItem(LEGACY_STORAGE_KEYS.nutritionTargets)
  if (rawTargets !== null) {
    hasAnyLegacyData = true
    try {
      const parsed = JSON.parse(rawTargets) as unknown
      if (typeof parsed !== 'object' || parsed === null) {
        issues.push({
          entityType: 'nutrition_targets',
          legacyId: 'nutrition_targets',
          reason: 'Nutrition targets value is not an object.',
          kind: 'invalid',
        })
      } else {
        const t = parsed as Record<string, unknown>
        const pick = (k: string): string | null =>
          typeof t[k] === 'number' && Number.isFinite(t[k]) && (t[k] as number) > 0
            ? toFixedTwo(t[k] as number)
            : null
        const candidate: ParsedLegacyTargets = {
          daily_calories: pick('calories'),
          protein_target: pick('proteinGrams'),
          carbohydrates_target: pick('carbsGrams'),
          fats_target: pick('fatsGrams'),
        }
        if (
          candidate.daily_calories ||
          candidate.protein_target ||
          candidate.carbohydrates_target ||
          candidate.fats_target
        ) {
          nutritionTargets = candidate
        }
      }
    } catch {
      issues.push({
        entityType: 'nutrition_targets',
        legacyId: 'nutrition_targets',
        reason: 'Malformed JSON in evolv_nutrition_targets_v1.',
        kind: 'invalid',
      })
    }
  }

  // 5. XP ledger
  const seenXpIds = new Set<string>()
  const rawXp = storage.getItem(LEGACY_STORAGE_KEYS.xpLedger)
  if (rawXp !== null) {
    hasAnyLegacyData = true
    try {
      const parsed = JSON.parse(rawXp) as unknown
      if (!Array.isArray(parsed)) {
        issues.push({
          entityType: 'xp_event',
          legacyId: 'xp_ledger',
          reason: 'evolv_xp_ledger_v1 is not an array.',
          kind: 'invalid',
        })
      } else {
        for (const rawEv of parsed) {
          if (typeof rawEv !== 'object' || rawEv === null) {
            issues.push({
              entityType: 'xp_event',
              legacyId: 'unknown',
              reason: 'XP ledger entry is not an object.',
              kind: 'invalid',
            })
            continue
          }
          const ev = rawEv as Record<string, unknown>
          const legacyId = typeof ev.id === 'string' && ev.id.trim() ? ev.id.trim() : 'unknown'
          if (
            legacyId === 'unknown' ||
            (ev.type !== 'workout_completed' && ev.type !== 'meal_logged') ||
            typeof ev.xpAmount !== 'number' ||
            !Number.isFinite(ev.xpAmount) ||
            ev.xpAmount <= 0 ||
            typeof ev.sourceKey !== 'string' ||
            !ev.sourceKey.trim() ||
            typeof ev.description !== 'string' ||
            !ev.description.trim() ||
            !isValidIsoTimestamp(ev.activityTimestamp) ||
            !isValidIsoTimestamp(ev.awardedAt)
          ) {
            issues.push({
              entityType: 'xp_event',
              legacyId,
              reason: 'XP ledger entry has invalid fields or timestamps.',
              kind: 'invalid',
            })
            continue
          }

          if (seenXpIds.has(legacyId)) {
            issues.push({
              entityType: 'xp_event',
              legacyId,
              reason: 'Duplicate XP event ID in local ledger.',
              kind: 'duplicate',
            })
            continue
          }
          seenXpIds.add(legacyId)

          const sourceKey = ev.sourceKey.trim()
          const isOrphaned =
            ev.type === 'workout_completed'
              ? !seenWorkoutIds.has(sourceKey)
              : !seenMealDateCat.has(sourceKey)
          if (isOrphaned) {
            issues.push({
              entityType: 'xp_event',
              legacyId,
              reason: 'Orphaned XP event: referenced local workout or meal is missing.',
              kind: 'orphaned',
            })
            continue
          }

          xpEvents.push({
            legacy_id: legacyId,
            event_type: ev.type,
            xp_amount: Math.floor(ev.xpAmount),
            source_key: sourceKey,
            description: ev.description.trim().slice(0, 255),
            activity_at: ev.activityTimestamp,
            awarded_at: ev.awardedAt,
          })
        }
      }
    } catch {
      issues.push({
        entityType: 'xp_event',
        legacyId: 'xp_ledger',
        reason: 'Malformed JSON in evolv_xp_ledger_v1.',
        kind: 'invalid',
      })
    }
  }

  const allWorkouts = [
    ...(activeWorkout ? [activeWorkout] : []),
    ...workoutHistory,
  ]
  const workoutExercises = allWorkouts.reduce(
    (sum, w) => sum + w.exercises.length,
    0
  )
  const workoutSets = allWorkouts.reduce(
    (sum, w) => sum + w.exercises.reduce((sSum, ex) => sSum + ex.sets.length, 0),
    0
  )
  const foodEntries = meals.reduce((sum, m) => sum + m.entries.length, 0)
  const completedWorkouts = workoutHistory.filter(
    (w) => w.status === 'completed'
  ).length
  const cancelledWorkouts = workoutHistory.filter(
    (w) => w.status === 'cancelled'
  ).length

  const eligibleRecords =
    (activeWorkout ? 1 : 0) +
    workoutHistory.length +
    meals.length +
    (nutritionTargets ? 1 : 0) +
    xpEvents.length

  return {
    hasAnyLegacyData,
    counts: {
      activeWorkouts: activeWorkout ? 1 : 0,
      completedWorkouts,
      cancelledWorkouts,
      workoutExercises,
      workoutSets,
      meals: meals.length,
      foodEntries,
      hasTargets: nutritionTargets !== null,
      xpEvents: xpEvents.length,
      eligibleRecords,
      skippedRecords: issues.length,
    },
    issues,
    payload: {
      format_version: 'legacy-v1',
      active_workout: activeWorkout,
      workout_history: workoutHistory,
      meals,
      nutrition_targets: nutritionTargets,
      xp_events: xpEvents,
    },
  }
}
