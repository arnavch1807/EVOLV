import { useCallback, useEffect, useState } from 'react'
import { DailyOverviewCards } from '../components/dashboard/DailyOverviewCards'
import { NutritionProgressChart } from '../components/dashboard/NutritionProgressChart'
import { NutritionSummaryCard } from '../components/dashboard/NutritionSummaryCard'
import { RecentActivityCard } from '../components/dashboard/RecentActivityCard'
import { WelcomeXpHero } from '../components/dashboard/WelcomeXpHero'
import { WorkoutProgressChart } from '../components/dashboard/WorkoutProgressChart'
import { ApiStateBanner } from '../components/ui/ApiStateBanner'
import { isAbortError } from '../services/apiClient'
import {
  fetchDashboardSummary,
  type DashboardViewModel,
} from '../services/api/dashboardApi'
import { getTodayLocalDate } from '../services/nutritionEngine'
import './DashboardPage.css'

const EMPTY_DASHBOARD: DashboardViewModel = {
  user: {
    username: 'Athlete',
    level: 1,
    rank: '',
    totalXp: 0,
    currentLevelXp: 0,
    nextLevelXp: 100,
  },
  dailyOverview: {
    workoutCompleted: false,
    workoutsPlanned: 1,
    caloriesConsumed: 0,
    calorieTarget: 0,
  },
  nutrition: {
    caloriesConsumed: 0,
    calorieTarget: 0,
    proteinGrams: 0,
    proteinTarget: 0,
    carbsGrams: 0,
    carbsTarget: 0,
    fatsGrams: 0,
    fatsTarget: 0,
  },
  hasNutritionTargets: false,
  workoutProgress: [],
  nutritionProgress: [],
  recentActivity: [],
}

/**
 * Main EVOLV progress dashboard page backed by GET /api/v1/dashboard/summary.
 */
export function DashboardPage() {
  const [dashboard, setDashboard] =
    useState<DashboardViewModel>(EMPTY_DASHBOARD)
  const [loading, setLoading] = useState(true)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)

  const loadDashboard = useCallback(async (signal?: AbortSignal) => {
    setLoading(true)
    setErrorMessage(null)
    try {
      const data = await fetchDashboardSummary(
        { date: getTodayLocalDate() },
        signal
      )
      setDashboard(data)
    } catch (err) {
      if (isAbortError(err)) {
        return
      }
      setErrorMessage(
        err instanceof Error ? err.message : 'Failed to load dashboard.'
      )
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    void loadDashboard(controller.signal)
    return () => controller.abort()
  }, [loadDashboard])

  return (
    <div className="evolv-dashboard">
      {errorMessage && (
        <ApiStateBanner
          message={errorMessage}
          onRetry={() => void loadDashboard()}
          onDismiss={() => setErrorMessage(null)}
        />
      )}

      {loading && (
        <ApiStateBanner message="Loading dashboard telemetry…" tone="info" />
      )}

      <WelcomeXpHero user={dashboard.user} />

      <section
        className="evolv-dashboard__telemetry"
        aria-label="Daily and nutrition performance"
      >
        <DailyOverviewCards overview={dashboard.dailyOverview} />
        <NutritionSummaryCard nutrition={dashboard.nutrition} />
      </section>

      <section
        className="evolv-dashboard__charts"
        aria-label="Workout and nutrition trends"
      >
        <WorkoutProgressChart data={dashboard.workoutProgress} />
        <NutritionProgressChart data={dashboard.nutritionProgress} />
      </section>

      <RecentActivityCard activities={dashboard.recentActivity} />
    </div>
  )
}
