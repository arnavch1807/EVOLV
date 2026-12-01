import { getBrowserTimezone } from '../../config/env'
import { apiRequest } from '../apiClient'
import type {
  DailyOverview,
  NutritionProgress,
  NutritionSummary,
  RecentActivity,
  UserProgress,
  WorkoutProgress,
} from '../../types/evolv'
import type { BackendXpSummaryDto } from './xpApi'

interface BackendDashboardSummaryDto {
  date: string
  timezone: string
  display_name: string
  xp: BackendXpSummaryDto
  workout_overview: {
    total_completed_workouts: number
    workouts_completed_today: number
    workouts_completed_this_week: number
    completed_today: boolean
    total_training_duration_seconds: number
    most_recent_workout: {
      id: string
      title: string
      completed_at: string
      duration_seconds: number | null
      total_volume_kg: string | number
    } | null
  }
  nutrition_overview: {
    date: string
    totals: {
      calories: string | number
      protein: string | number
      carbohydrates: string | number
      fats: string | number
    }
    targets: {
      daily_calories: string | number | null
      protein_target: string | number | null
      carbohydrates_target: string | number | null
      fats_target: string | number | null
      has_targets: boolean
    }
    target_progress: {
      calories_percent: number | null
      protein_percent: number | null
      carbohydrates_percent: number | null
      fats_percent: number | null
    }
  }
  workout_trend: Array<{
    date: string
    workouts_count: number
    total_volume_kg: string | number
    total_duration_seconds: number
  }>
  nutrition_trend: Array<{
    date: string
    calories: string | number
    protein: string | number
    carbohydrates: string | number
    fats: string | number
  }>
  recent_activity: Array<{
    id: string
    event_type: 'workout_completed' | 'meal_logged'
    source_type: 'workout' | 'meal'
    source_id: string | null
    description: string
    xp_amount: number
    activity_at: string
    created_at: string
  }>
}

export interface DashboardViewModel {
  user: UserProgress
  dailyOverview: DailyOverview
  nutrition: NutritionSummary
  hasNutritionTargets: boolean
  workoutProgress: WorkoutProgress[]
  nutritionProgress: NutritionProgress[]
  recentActivity: RecentActivity[]
}

function toNum(val: string | number | null | undefined): number {
  if (val === null || val === undefined) {
    return 0
  }
  const parsed = typeof val === 'number' ? val : Number(val)
  return Number.isFinite(parsed) ? parsed : 0
}

export async function fetchDashboardSummary(
  params: { date?: string; tz?: string; activityLimit?: number } = {},
  signal?: AbortSignal
): Promise<DashboardViewModel> {
  const tz = params.tz ?? getBrowserTimezone()
  const dto = await apiRequest<BackendDashboardSummaryDto>('/dashboard/summary', {
    params: {
      date: params.date,
      tz,
      activity_limit: params.activityLimit ?? 10,
    },
    signal,
  })

  const caloriesConsumed = toNum(dto.nutrition_overview.totals.calories)
  const calorieTarget = toNum(dto.nutrition_overview.targets.daily_calories)

  return {
    user: {
      username: dto.display_name,
      level: dto.xp.current_level,
      rank: '',
      totalXp: dto.xp.total_xp,
      currentLevelXp: dto.xp.xp_into_current_level,
      nextLevelXp: dto.xp.next_level_xp - dto.xp.current_level_xp,
    },
    dailyOverview: {
      workoutCompleted: dto.workout_overview.completed_today,
      workoutsPlanned: 1,
      caloriesConsumed,
      calorieTarget,
    },
    nutrition: {
      caloriesConsumed,
      calorieTarget,
      proteinGrams: toNum(dto.nutrition_overview.totals.protein),
      proteinTarget: toNum(dto.nutrition_overview.targets.protein_target),
      carbsGrams: toNum(dto.nutrition_overview.totals.carbohydrates),
      carbsTarget: toNum(dto.nutrition_overview.targets.carbohydrates_target),
      fatsGrams: toNum(dto.nutrition_overview.totals.fats),
      fatsTarget: toNum(dto.nutrition_overview.targets.fats_target),
    },
    hasNutritionTargets: dto.nutrition_overview.targets.has_targets,
    workoutProgress: dto.workout_trend.map((pt) => ({
      date: pt.date,
      totalVolumeKg: toNum(pt.total_volume_kg),
    })),
    nutritionProgress: dto.nutrition_trend.map((pt) => ({
      date: pt.date,
      caloriesConsumed: toNum(pt.calories),
      proteinGrams: toNum(pt.protein),
    })),
    recentActivity: dto.recent_activity.map((item, idx) => ({
      id: idx + 1,
      type: item.source_type,
      title: item.description,
      date: item.activity_at.slice(0, 10),
      xpEarned: item.xp_amount,
    })),
  }
}
