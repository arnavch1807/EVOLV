import {
  calculateDailyTotals,
  formatLocalDateISO,
  getTodayLocalDate,
  roundMacro,
  shiftLocalDate,
} from './nutritionEngine'
import type { MealRecord, NutritionTargets } from '../types/nutrition'
import type { CompletedWorkout, MuscleGroup } from '../types/workout'

export type DateRangeKey = '7d' | '30d' | '90d' | 'all'

export const DATE_RANGE_OPTIONS: readonly {
  key: DateRangeKey
  label: string
}[] = [
  { key: '7d', label: '7 Days' },
  { key: '30d', label: '30 Days' },
  { key: '90d', label: '90 Days' },
  { key: 'all', label: 'All Time' },
] as const

export interface WorkoutOverviewMetrics {
  completedWorkouts: number
  totalVolumeKg: number
  completedSets: number
  avgDurationSeconds: number | null
}

export interface ActivityBucket {
  key: string
  label: string
  workoutsCount: number
  totalVolumeKg: number
  isActive: boolean
}

export interface TrainingActivitySummary {
  buckets: ActivityBucket[]
  activeDays: number
  totalDays: number
  isWeeklyBuckets: boolean
}

export interface TrackedExerciseOption {
  exerciseId: string
  name: string
  muscleGroup: MuscleGroup
  isBodyweight: boolean
  sessionCount: number
}

export interface ExerciseSessionPoint {
  workoutId: string
  date: string
  workoutTitle: string
  completedSets: number
  maxWeightKg: number
  maxReps: number
  totalReps: number
  sessionVolumeKg: number
}

export interface ExerciseTrendSummary {
  option: TrackedExerciseOption
  points: ExerciseSessionPoint[]
  peakWeightKg: number
  peakReps: number
}

export interface NutritionDayPoint {
  date: string
  calories: number
  proteinGrams: number
  carbsGrams: number
  fatsGrams: number
}

export interface NutritionAnalyticsSummary {
  loggedDays: number
  avgCalories: number | null
  avgProteinGrams: number | null
  avgCarbsGrams: number | null
  avgFatsGrams: number | null
  daysWithinCalorieTarget: number | null
  daysMeetingProteinTarget: number | null
  points: NutritionDayPoint[]
}

export function getWorkoutLocalDate(completedAt: string): string | null {
  const date = new Date(completedAt)
  if (Number.isNaN(date.getTime())) {
    return null
  }
  return formatLocalDateISO(date)
}

export function getRangeCutoffDate(
  range: DateRangeKey,
  todayIso: string = getTodayLocalDate()
): string | null {
  switch (range) {
    case '7d':
      return shiftLocalDate(todayIso, -6)
    case '30d':
      return shiftLocalDate(todayIso, -29)
    case '90d':
      return shiftLocalDate(todayIso, -89)
    case 'all':
      return null
  }
}

export function filterWorkoutsByRange(
  workouts: CompletedWorkout[],
  range: DateRangeKey,
  todayIso: string = getTodayLocalDate()
): CompletedWorkout[] {
  const cutoff = getRangeCutoffDate(range, todayIso)
  return workouts
    .filter((w) => {
      const localDate = getWorkoutLocalDate(w.completedAt)
      if (!localDate) {
        return false
      }
      if (cutoff && localDate < cutoff) {
        return false
      }
      return localDate <= todayIso
    })
    .sort((a, b) => b.completedAt.localeCompare(a.completedAt))
}

export function filterMealsByRange(
  meals: MealRecord[],
  range: DateRangeKey,
  todayIso: string = getTodayLocalDate()
): MealRecord[] {
  const cutoff = getRangeCutoffDate(range, todayIso)
  return meals.filter((m) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(m.date)) {
      return false
    }
    if (cutoff && m.date < cutoff) {
      return false
    }
    return m.date <= todayIso
  })
}

export function computeWorkoutOverview(
  workouts: CompletedWorkout[]
): WorkoutOverviewMetrics {
  if (workouts.length === 0) {
    return {
      completedWorkouts: 0,
      totalVolumeKg: 0,
      completedSets: 0,
      avgDurationSeconds: null,
    }
  }

  let totalVolumeKg = 0
  let completedSets = 0
  let totalDuration = 0
  let durationCount = 0

  for (const w of workouts) {
    if (Number.isFinite(w.totalVolumeKg) && w.totalVolumeKg > 0) {
      totalVolumeKg += w.totalVolumeKg
    }
    if (Number.isFinite(w.completedSets) && w.completedSets > 0) {
      completedSets += w.completedSets
    }
    if (Number.isFinite(w.durationSeconds) && w.durationSeconds >= 0) {
      totalDuration += w.durationSeconds
      durationCount += 1
    }
  }

  return {
    completedWorkouts: workouts.length,
    totalVolumeKg: roundMacro(totalVolumeKg),
    completedSets,
    avgDurationSeconds:
      durationCount > 0 ? Math.round(totalDuration / durationCount) : null,
  }
}

function formatShortLocalDate(isoDate: string): string {
  const parts = isoDate.split('-').map(Number)
  if (parts.length !== 3 || !parts.every(Number.isFinite)) {
    return isoDate
  }
  const [year, month, day] = parts
  return new Date(year, month - 1, day).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
  })
}

function enumerateLocalDates(startIso: string, endIso: string): string[] {
  const dates: string[] = []
  let cursor = startIso
  let guard = 0
  while (cursor <= endIso && guard < 1500) {
    dates.push(cursor)
    cursor = shiftLocalDate(cursor, 1)
    guard += 1
  }
  return dates
}

export function computeTrainingActivity(
  workouts: CompletedWorkout[],
  range: DateRangeKey,
  todayIso: string = getTodayLocalDate()
): TrainingActivitySummary {
  const byDate = new Map<string, { count: number; volume: number }>()
  let earliestDate: string | null = null

  for (const w of workouts) {
    const localDate = getWorkoutLocalDate(w.completedAt)
    if (!localDate) {
      continue
    }
    if (!earliestDate || localDate < earliestDate) {
      earliestDate = localDate
    }
    const prev = byDate.get(localDate) ?? { count: 0, volume: 0 }
    byDate.set(localDate, {
      count: prev.count + 1,
      volume: roundMacro(
        prev.volume + (Number.isFinite(w.totalVolumeKg) ? w.totalVolumeKg : 0)
      ),
    })
  }

  const cutoff = getRangeCutoffDate(range, todayIso)
  const startDate = cutoff ?? earliestDate
  if (!startDate) {
    return { buckets: [], activeDays: 0, totalDays: 0, isWeeklyBuckets: false }
  }

  const allDates = enumerateLocalDates(startDate, todayIso)
  const activeDays = allDates.filter((d) => (byDate.get(d)?.count ?? 0) > 0).length

  if (allDates.length <= 35) {
    const buckets: ActivityBucket[] = allDates.map((d) => {
      const entry = byDate.get(d)
      return {
        key: d,
        label: formatShortLocalDate(d),
        workoutsCount: entry?.count ?? 0,
        totalVolumeKg: entry?.volume ?? 0,
        isActive: (entry?.count ?? 0) > 0,
      }
    })
    return {
      buckets,
      activeDays,
      totalDays: allDates.length,
      isWeeklyBuckets: false,
    }
  }

  // Group into 7-day buckets for 90d / multi-month All Time readability
  const buckets: ActivityBucket[] = []
  for (let i = 0; i < allDates.length; i += 7) {
    const slice = allDates.slice(i, i + 7)
    let count = 0
    let volume = 0
    for (const d of slice) {
      const entry = byDate.get(d)
      if (entry) {
        count += entry.count
        volume += entry.volume
      }
    }
    buckets.push({
      key: slice[0],
      label: formatShortLocalDate(slice[0]),
      workoutsCount: count,
      totalVolumeKg: roundMacro(volume),
      isActive: count > 0,
    })
  }

  return {
    buckets,
    activeDays,
    totalDays: allDates.length,
    isWeeklyBuckets: true,
  }
}

export function extractTrackedExercises(
  workouts: CompletedWorkout[]
): TrackedExerciseOption[] {
  const map = new Map<string, TrackedExerciseOption>()

  for (const w of workouts) {
    const seenInWorkout = new Set<string>()
    for (const ex of w.exercises) {
      const hasCompletedSet = ex.sets.some((s) => s.completed)
      if (!hasCompletedSet || seenInWorkout.has(ex.exerciseId)) {
        continue
      }
      seenInWorkout.add(ex.exerciseId)
      const existing = map.get(ex.exerciseId)
      if (existing) {
        existing.sessionCount += 1
      } else {
        map.set(ex.exerciseId, {
          exerciseId: ex.exerciseId,
          name: ex.name,
          muscleGroup: ex.muscleGroup,
          isBodyweight: ex.isBodyweight,
          sessionCount: 1,
        })
      }
    }
  }

  return Array.from(map.values()).sort(
    (a, b) => b.sessionCount - a.sessionCount || a.name.localeCompare(b.name)
  )
}

export function computeExerciseTrend(
  workouts: CompletedWorkout[],
  option: TrackedExerciseOption
): ExerciseTrendSummary {
  const chronological = [...workouts].sort((a, b) =>
    a.completedAt.localeCompare(b.completedAt)
  )

  const points: ExerciseSessionPoint[] = []
  let peakWeightKg = 0
  let peakReps = 0

  for (const w of chronological) {
    const matching = w.exercises.filter(
      (ex) => ex.exerciseId === option.exerciseId
    )
    if (matching.length === 0) {
      continue
    }

    let completedSets = 0
    let maxWeightKg = 0
    let maxReps = 0
    let totalReps = 0
    let sessionVolumeKg = 0

    for (const ex of matching) {
      for (const s of ex.sets) {
        if (!s.completed) {
          continue
        }
        completedSets += 1
        const reps = Number.isFinite(s.reps) ? Math.max(0, s.reps) : 0
        const weight = Number.isFinite(s.weightKg)
          ? Math.max(0, s.weightKg)
          : 0
        if (weight > maxWeightKg) {
          maxWeightKg = weight
        }
        if (reps > maxReps) {
          maxReps = reps
        }
        totalReps += reps
        sessionVolumeKg += reps * weight
      }
    }

    if (completedSets === 0) {
      continue
    }

    if (maxWeightKg > peakWeightKg) {
      peakWeightKg = maxWeightKg
    }
    if (maxReps > peakReps) {
      peakReps = maxReps
    }

    const localDate = getWorkoutLocalDate(w.completedAt) ?? w.completedAt
    points.push({
      workoutId: w.id,
      date: localDate,
      workoutTitle: w.title,
      completedSets,
      maxWeightKg: roundMacro(maxWeightKg),
      maxReps,
      totalReps,
      sessionVolumeKg: roundMacro(sessionVolumeKg),
    })
  }

  return {
    option,
    points,
    peakWeightKg: roundMacro(peakWeightKg),
    peakReps,
  }
}

export function computeNutritionAnalytics(
  meals: MealRecord[],
  targets: NutritionTargets
): NutritionAnalyticsSummary {
  const mealsByDate = new Map<string, MealRecord[]>()

  for (const meal of meals) {
    if (meal.foods.length === 0) {
      continue
    }
    const existing = mealsByDate.get(meal.date)
    if (existing) {
      existing.push(meal)
    } else {
      mealsByDate.set(meal.date, [meal])
    }
  }

  const sortedDates = Array.from(mealsByDate.keys()).sort()
  if (sortedDates.length === 0) {
    return {
      loggedDays: 0,
      avgCalories: null,
      avgProteinGrams: null,
      avgCarbsGrams: null,
      avgFatsGrams: null,
      daysWithinCalorieTarget: null,
      daysMeetingProteinTarget: null,
      points: [],
    }
  }

  const hasCalTarget =
    typeof targets.calories === 'number' &&
    Number.isFinite(targets.calories) &&
    targets.calories > 0
  const hasProtTarget =
    typeof targets.proteinGrams === 'number' &&
    Number.isFinite(targets.proteinGrams) &&
    targets.proteinGrams > 0

  let sumCal = 0
  let sumProt = 0
  let sumCarb = 0
  let sumFat = 0
  let withinCal = 0
  let meetingProt = 0
  const points: NutritionDayPoint[] = []

  for (const date of sortedDates) {
    const dayTotals = calculateDailyTotals(mealsByDate.get(date) ?? [])
    sumCal += dayTotals.calories
    sumProt += dayTotals.proteinGrams
    sumCarb += dayTotals.carbsGrams
    sumFat += dayTotals.fatsGrams

    if (hasCalTarget && targets.calories !== undefined) {
      if (dayTotals.calories <= targets.calories) {
        withinCal += 1
      }
    }
    if (hasProtTarget && targets.proteinGrams !== undefined) {
      if (dayTotals.proteinGrams >= targets.proteinGrams) {
        meetingProt += 1
      }
    }

    points.push({
      date,
      calories: dayTotals.calories,
      proteinGrams: dayTotals.proteinGrams,
      carbsGrams: dayTotals.carbsGrams,
      fatsGrams: dayTotals.fatsGrams,
    })
  }

  const count = sortedDates.length
  return {
    loggedDays: count,
    avgCalories: Math.round(sumCal / count),
    avgProteinGrams: roundMacro(sumProt / count),
    avgCarbsGrams: roundMacro(sumCarb / count),
    avgFatsGrams: roundMacro(sumFat / count),
    daysWithinCalorieTarget: hasCalTarget ? withinCal : null,
    daysMeetingProteinTarget: hasProtTarget ? meetingProt : null,
    points,
  }
}
