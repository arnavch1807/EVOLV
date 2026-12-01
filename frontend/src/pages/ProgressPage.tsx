import { useCallback, useEffect, useState } from 'react'
import { NutritionAnalyticsSection } from '../components/progress/NutritionAnalyticsSection'
import { StrengthAnalyticsSection } from '../components/progress/StrengthAnalyticsSection'
import { TrainingActivityChart } from '../components/progress/TrainingActivityChart'
import { ApiStateBanner } from '../components/ui/ApiStateBanner'
import { WorkoutHistoryList } from '../components/workouts/WorkoutHistoryList'
import { isAbortError } from '../services/apiClient'
import {
  fetchNutritionProgress,
  fetchStrengthProgress,
  fetchWorkoutProgress,
} from '../services/api/progressApi'
import {
  fetchWorkoutDetail,
  fetchWorkoutHistory,
} from '../services/api/workoutsApi'
import { getTodayLocalDate, shiftLocalDate } from '../services/nutritionEngine'
import {
  DATE_RANGE_OPTIONS,
  type DateRangeKey,
  type ExerciseTrendSummary,
  type NutritionAnalyticsSummary,
  type TrackedExerciseOption,
  type TrainingActivitySummary,
  type WorkoutOverviewMetrics,
} from '../services/progressAnalytics'
import { formatDuration } from '../services/workoutStorage'
import type { CompletedWorkout } from '../types/workout'
import './ProgressPage.css'

const EMPTY_OVERVIEW: WorkoutOverviewMetrics = {
  completedWorkouts: 0,
  totalVolumeKg: 0,
  completedSets: 0,
  avgDurationSeconds: null,
}

const EMPTY_ACTIVITY: TrainingActivitySummary = {
  buckets: [],
  activeDays: 0,
  totalDays: 0,
  isWeeklyBuckets: false,
}

const EMPTY_NUTRITION: NutritionAnalyticsSummary = {
  loggedDays: 0,
  avgCalories: null,
  avgProteinGrams: null,
  avgCarbsGrams: null,
  avgFatsGrams: null,
  daysWithinCalorieTarget: null,
  daysMeetingProteinTarget: null,
  points: [],
}

function getDateWindow(range: DateRangeKey): {
  startDate: string
  endDate: string
  interval: 'day' | 'week'
} {
  const endDate = getTodayLocalDate()
  switch (range) {
    case '7d':
      return { startDate: shiftLocalDate(endDate, -6), endDate, interval: 'day' }
    case '30d':
      return {
        startDate: shiftLocalDate(endDate, -29),
        endDate,
        interval: 'day',
      }
    case '90d':
      return {
        startDate: shiftLocalDate(endDate, -89),
        endDate,
        interval: 'week',
      }
    case 'all':
      return {
        startDate: shiftLocalDate(endDate, -364),
        endDate,
        interval: 'week',
      }
  }
}

/**
 * Functional Progress & Analytics page backed by the FastAPI Progress & Workouts APIs.
 */
export function ProgressPage() {
  const [range, setRange] = useState<DateRangeKey>('30d')
  const [selectedExerciseId, setSelectedExerciseId] = useState('')
  const [overview, setOverview] =
    useState<WorkoutOverviewMetrics>(EMPTY_OVERVIEW)
  const [activity, setActivity] =
    useState<TrainingActivitySummary>(EMPTY_ACTIVITY)
  const [nutritionAnalytics, setNutritionAnalytics] =
    useState<NutritionAnalyticsSummary>(EMPTY_NUTRITION)
  const [trackedExercises, setTrackedExercises] = useState<
    TrackedExerciseOption[]
  >([])
  const [strengthTrend, setStrengthTrend] =
    useState<ExerciseTrendSummary | null>(null)
  const [historyWorkouts, setHistoryWorkouts] = useState<CompletedWorkout[]>([])
  const [loading, setLoading] = useState(true)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)

  const loadProgress = useCallback(
    async (
      currentRange: DateRangeKey,
      exerciseId: string,
      signal?: AbortSignal
    ) => {
      setLoading(true)
      setErrorMessage(null)
      const { startDate, endDate, interval } = getDateWindow(currentRange)
      try {
        const [workoutProg, nutritionProg, strengthProg, historyResp] =
          await Promise.all([
            fetchWorkoutProgress({ startDate, endDate, interval }, signal),
            fetchNutritionProgress({ startDate, endDate, interval }, signal),
            fetchStrengthProgress(
              { startDate, endDate, exerciseId },
              signal
            ),
            fetchWorkoutHistory(
              { startDate, endDate, limit: 50 },
              signal
            ),
          ])
        setOverview(workoutProg.overview)
        setActivity(workoutProg.activity)
        setNutritionAnalytics(nutritionProg)
        setTrackedExercises(strengthProg.exercises)
        setStrengthTrend(strengthProg.trend)
        if (strengthProg.selectedExerciseId && !exerciseId) {
          setSelectedExerciseId(strengthProg.selectedExerciseId)
        }
        setHistoryWorkouts(historyResp.items)
      } catch (err) {
        if (isAbortError(err)) {
          return
        }
        setErrorMessage(
          err instanceof Error
            ? err.message
            : 'Failed to load progress analytics.'
        )
      } finally {
        setLoading(false)
      }
    },
    []
  )

  useEffect(() => {
    const controller = new AbortController()
    void loadProgress(range, selectedExerciseId, controller.signal)
    return () => controller.abort()
  }, [range, selectedExerciseId, loadProgress])

  const handleExpandWorkout = async (workoutId: string) => {
    const existing = historyWorkouts.find((w) => w.id === workoutId)
    if (existing && existing.exercises.length > 0) {
      return
    }
    try {
      const detail = await fetchWorkoutDetail(workoutId)
      setHistoryWorkouts((prev) =>
        prev.map((w) => (w.id === workoutId ? detail : w))
      )
    } catch {
      // Keep summary visible if detail fetch fails
    }
  }

  const activeExerciseId = trackedExercises.some(
    (e) => e.exerciseId === selectedExerciseId
  )
    ? selectedExerciseId
    : (trackedExercises[0]?.exerciseId ?? '')

  return (
    <div className="evolv-progress-page">
      {errorMessage && (
        <ApiStateBanner
          message={errorMessage}
          onRetry={() => void loadProgress(range, selectedExerciseId)}
          onDismiss={() => setErrorMessage(null)}
        />
      )}

      <header className="evolv-progress-page__header">
        <div className="evolv-progress-page__identity">
          <p className="evolv-kicker">Analytics</p>
          <h1 className="evolv-progress-page__title">Progress</h1>
          <p className="evolv-progress-page__subtitle">
            Training volume, exercise progression, and nutrition consistency
            derived from your logged sessions.
          </p>
        </div>

        <div
          className="evolv-progress-page__ranges"
          role="group"
          aria-label="Select analytics date range"
        >
          {DATE_RANGE_OPTIONS.map((opt) => {
            const active = range === opt.key
            return (
              <button
                key={opt.key}
                type="button"
                aria-pressed={active}
                className={
                  active
                    ? 'evolv-progress-page__range-btn evolv-progress-page__range-btn--active'
                    : 'evolv-progress-page__range-btn'
                }
                onClick={() => setRange(opt.key)}
              >
                {opt.label}
              </button>
            )
          })}
        </div>
      </header>

      {loading && (
        <ApiStateBanner message="Loading progress analytics…" tone="info" />
      )}

      <section
        className="evolv-progress-page__overview evolv-tabular"
        aria-label="Training summary metrics"
      >
        <div className="evolv-progress-page__metric">
          <span className="evolv-kicker">Completed Workouts</span>
          <strong className="evolv-progress-page__metric-val">
            {overview.completedWorkouts}
          </strong>
        </div>

        <div className="evolv-progress-page__metric">
          <span className="evolv-kicker">Total Volume</span>
          <strong className="evolv-progress-page__metric-val evolv-progress-page__metric-val--accent">
            {overview.totalVolumeKg.toLocaleString()} kg
          </strong>
        </div>

        <div className="evolv-progress-page__metric">
          <span className="evolv-kicker">Completed Sets</span>
          <strong className="evolv-progress-page__metric-val">
            {overview.completedSets.toLocaleString()}
          </strong>
        </div>

        <div className="evolv-progress-page__metric">
          <span className="evolv-kicker">Avg Duration</span>
          <strong className="evolv-progress-page__metric-val">
            {overview.avgDurationSeconds !== null
              ? formatDuration(overview.avgDurationSeconds)
              : '—'}
          </strong>
        </div>
      </section>

      <div key={range} className="evolv-progress-page__body">
        <div className="evolv-progress-page__training-grid">
          <TrainingActivityChart summary={activity} />

          <StrengthAnalyticsSection
            workouts={historyWorkouts}
            exercises={trackedExercises}
            selectedExerciseId={activeExerciseId}
            onSelectExercise={setSelectedExerciseId}
            backendTrend={strengthTrend}
          />
        </div>

        <NutritionAnalyticsSection analytics={nutritionAnalytics} />

        <WorkoutHistoryList
          workouts={historyWorkouts}
          onExpandWorkout={(id) => void handleExpandWorkout(id)}
        />
      </div>
    </div>
  )
}
