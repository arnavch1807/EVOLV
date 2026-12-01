import { getBrowserTimezone } from '../../config/env'
import { apiRequest } from '../apiClient'
import type {
  ExerciseTrendSummary,
  NutritionAnalyticsSummary,
  TrackedExerciseOption,
  TrainingActivitySummary,
  WorkoutOverviewMetrics,
} from '../progressAnalytics'
import type { MuscleGroup } from '../../types/workout'

interface BackendWorkoutProgressDto {
  start_date: string
  end_date: string
  interval: 'day' | 'week'
  timezone: string
  completed_workouts: number
  total_volume_kg: string | number
  completed_sets: number
  total_duration_seconds: number
  avg_duration_seconds: number | null
  active_days: number
  series: Array<{
    period_start: string
    period_end: string
    label: string
    workouts_count: number
    total_volume_kg: string | number
    completed_sets: number
    total_duration_seconds: number
  }>
}

interface BackendNutritionProgressDto {
  start_date: string
  end_date: string
  interval: 'day' | 'week'
  logged_days: number
  avg_calories: string | number | null
  avg_protein: string | number | null
  avg_carbohydrates: string | number | null
  avg_fats: string | number | null
  days_within_calorie_target: number | null
  days_meeting_protein_target: number | null
  series: Array<{
    period_start: string
    period_end: string
    label: string
    calories: string | number
    protein: string | number
    carbohydrates: string | number
    fats: string | number
  }>
}

interface BackendStrengthProgressDto {
  start_date: string
  end_date: string
  timezone: string
  exercises: Array<{
    exercise_id: string
    name: string
    muscle_group: MuscleGroup
    is_bodyweight: boolean
    session_count: number
  }>
  selected_exercise_id: string | null
  points: Array<{
    workout_id: string
    date: string
    workout_title: string
    completed_sets: number
    max_weight_kg: string | number
    max_reps: number
    total_reps: number
    session_volume_kg: string | number
  }>
  peak_weight_kg: string | number
  peak_reps: number
}

function toNum(val: string | number | null | undefined): number {
  if (val === null || val === undefined) {
    return 0
  }
  const parsed = typeof val === 'number' ? val : Number(val)
  return Number.isFinite(parsed) ? parsed : 0
}

function toOptNum(val: string | number | null | undefined): number | null {
  if (val === null || val === undefined) {
    return null
  }
  const parsed = typeof val === 'number' ? val : Number(val)
  return Number.isFinite(parsed) ? parsed : null
}

function formatShortLabel(isoDate: string): string {
  const parts = isoDate.split('-').map(Number)
  if (parts.length !== 3 || !parts.every(Number.isFinite)) {
    return isoDate
  }
  const [y, m, d] = parts
  return new Date(y, m - 1, d).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
  })
}

export async function fetchWorkoutProgress(
  params: {
    startDate?: string
    endDate?: string
    interval?: 'day' | 'week'
    tz?: string
  } = {},
  signal?: AbortSignal
): Promise<{
  overview: WorkoutOverviewMetrics
  activity: TrainingActivitySummary
}> {
  const dto = await apiRequest<BackendWorkoutProgressDto>('/progress/workouts', {
    params: {
      start_date: params.startDate,
      end_date: params.endDate,
      interval: params.interval ?? 'day',
      tz: params.tz ?? getBrowserTimezone(),
    },
    signal,
  })

  const totalDays = dto.series.reduce((sum, b) => {
    const start = new Date(`${b.period_start}T00:00:00Z`).getTime()
    const end = new Date(`${b.period_end}T00:00:00Z`).getTime()
    return sum + Math.max(1, Math.round((end - start) / 86400000) + 1)
  }, 0)

  return {
    overview: {
      completedWorkouts: dto.completed_workouts,
      totalVolumeKg: toNum(dto.total_volume_kg),
      completedSets: dto.completed_sets,
      avgDurationSeconds: dto.avg_duration_seconds,
    },
    activity: {
      buckets: dto.series.map((b) => ({
        key: b.label,
        label: formatShortLabel(b.period_start),
        workoutsCount: b.workouts_count,
        totalVolumeKg: toNum(b.total_volume_kg),
        isActive: b.workouts_count > 0,
      })),
      activeDays: dto.active_days,
      totalDays,
      isWeeklyBuckets: dto.interval === 'week',
    },
  }
}

export async function fetchNutritionProgress(
  params: { startDate?: string; endDate?: string; interval?: 'day' | 'week' } = {},
  signal?: AbortSignal
): Promise<NutritionAnalyticsSummary> {
  const dto = await apiRequest<BackendNutritionProgressDto>(
    '/progress/nutrition',
    {
      params: {
        start_date: params.startDate,
        end_date: params.endDate,
        interval: params.interval ?? 'day',
      },
      signal,
    }
  )

  return {
    loggedDays: dto.logged_days,
    avgCalories: toOptNum(dto.avg_calories),
    avgProteinGrams: toOptNum(dto.avg_protein),
    avgCarbsGrams: toOptNum(dto.avg_carbohydrates),
    avgFatsGrams: toOptNum(dto.avg_fats),
    daysWithinCalorieTarget: dto.days_within_calorie_target,
    daysMeetingProteinTarget: dto.days_meeting_protein_target,
    points: dto.series
      .filter((p) => toNum(p.calories) > 0 || toNum(p.protein) > 0 || toNum(p.carbohydrates) > 0 || toNum(p.fats) > 0)
      .map((p) => ({
        date: p.period_start,
        calories: toNum(p.calories),
        proteinGrams: toNum(p.protein),
        carbsGrams: toNum(p.carbohydrates),
        fatsGrams: toNum(p.fats),
      })),
  }
}

export async function fetchStrengthProgress(
  params: {
    startDate?: string
    endDate?: string
    exerciseId?: string
    tz?: string
  } = {},
  signal?: AbortSignal
): Promise<{
  exercises: TrackedExerciseOption[]
  selectedExerciseId: string
  trend: ExerciseTrendSummary | null
}> {
  const dto = await apiRequest<BackendStrengthProgressDto>('/progress/strength', {
    params: {
      start_date: params.startDate,
      end_date: params.endDate,
      exercise_id: params.exerciseId || undefined,
      tz: params.tz ?? getBrowserTimezone(),
    },
    signal,
  })

  const exercises: TrackedExerciseOption[] = dto.exercises.map((e) => ({
    exerciseId: e.exercise_id,
    name: e.name,
    muscleGroup: e.muscle_group,
    isBodyweight: e.is_bodyweight,
    sessionCount: e.session_count,
  }))

  const selectedOption = exercises.find(
    (e) => e.exerciseId === dto.selected_exercise_id
  )

  return {
    exercises,
    selectedExerciseId: dto.selected_exercise_id ?? '',
    trend: selectedOption
      ? {
          option: selectedOption,
          points: dto.points.map((pt) => ({
            workoutId: pt.workout_id,
            date: pt.date,
            workoutTitle: pt.workout_title,
            completedSets: pt.completed_sets,
            maxWeightKg: toNum(pt.max_weight_kg),
            maxReps: pt.max_reps,
            totalReps: pt.total_reps,
            sessionVolumeKg: toNum(pt.session_volume_kg),
          })),
          peakWeightKg: toNum(dto.peak_weight_kg),
          peakReps: dto.peak_reps,
        }
      : null,
  }
}
