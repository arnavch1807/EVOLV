/** Gamified progression state for the current user. */
export interface UserProgress {
  username: string
  level: number
  rank: string
  totalXp: number
  currentLevelXp: number
  nextLevelXp: number
}

/** High-level summary of today's workout and calorie goals. */
export interface DailyOverview {
  workoutCompleted: boolean
  workoutsPlanned: number
  caloriesConsumed: number
  calorieTarget: number
}

/** Today's macronutrient and calorie totals compared against daily targets. */
export interface NutritionSummary {
  caloriesConsumed: number
  calorieTarget: number
  proteinGrams: number
  proteinTarget: number
  carbsGrams: number
  carbsTarget: number
  fatsGrams: number
  fatsTarget: number
}

/** Single data point for workout volume over time. */
export interface WorkoutProgress {
  date: string
  totalVolumeKg: number
}

/** Single data point for daily calorie and protein intake over time. */
export interface NutritionProgress {
  date: string
  caloriesConsumed: number
  proteinGrams: number
}

/** Single entry in the recent workout/meal activity feed. */
export interface RecentActivity {
  id: number
  type: 'workout' | 'meal'
  title: string
  date: string
  xpEarned: number
}

/** Complete aggregated payload required to render the EVOLV dashboard. */
export interface DashboardSummary {
  user: UserProgress
  dailyOverview: DailyOverview
  nutrition: NutritionSummary
  workoutProgress: WorkoutProgress[]
  nutritionProgress: NutritionProgress[]
  recentActivity: RecentActivity[]
}
