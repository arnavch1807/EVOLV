import { useCallback, useEffect, useRef, useState } from 'react'
import { ApiStateBanner } from '../components/ui/ApiStateBanner'
import { ActiveWorkoutView } from '../components/workouts/ActiveWorkoutView'
import { WorkoutHistoryList } from '../components/workouts/WorkoutHistoryList'
import { useFeedback } from '../context/useFeedback'
import { isAbortError } from '../services/apiClient'
import {
  addExerciseToWorkout,
  addWorkoutSet,
  cancelWorkout,
  completeWorkout,
  deleteWorkoutSet,
  fetchActiveWorkout,
  fetchWorkoutDetail,
  fetchWorkoutHistory,
  removeExerciseFromWorkout,
  startWorkout,
  updateWorkoutSet,
} from '../services/api/workoutsApi'
import { fetchXpSummary } from '../services/api/xpApi'
import {
  buildActionToast,
  buildWorkoutCompletedModal,
} from '../services/feedbackMapper'
import { formatDuration } from '../services/workoutStorage'
import type {
  ActiveWorkoutSession,
  CompletedWorkout,
  ExerciseDefinition,
  WorkoutSet,
} from '../types/workout'
import type { LevelProgression } from '../types/xp'
import './WorkoutsPage.css'

interface CompletionXpSummary {
  xpEarned: number
  leveledUp: boolean
  newLevel: number
}

/**
 * Functional Workouts page backed by the FastAPI Workout & XP REST APIs.
 */
export function WorkoutsPage() {
  const [activeSession, setActiveSession] =
    useState<ActiveWorkoutSession | null>(null)
  const [history, setHistory] = useState<CompletedWorkout[]>([])
  const [lastCompleted, setLastCompleted] = useState<CompletedWorkout | null>(
    null
  )
  const [completionXp, setCompletionXp] =
    useState<CompletionXpSummary | null>(null)
  const [xpProgression, setXpProgression] = useState<LevelProgression | null>(
    null
  )
  const [loading, setLoading] = useState(true)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const submittingRef = useRef(false)
  const { openModal, showToast } = useFeedback()

  const loadWorkoutsData = useCallback(async (signal?: AbortSignal) => {
    setLoading(true)
    setErrorMessage(null)
    try {
      const [active, historyResp, xpSummary] = await Promise.all([
        fetchActiveWorkout(signal),
        fetchWorkoutHistory({ limit: 50 }, signal),
        fetchXpSummary(signal),
      ])
      setActiveSession(active)
      setHistory(historyResp.items)
      setXpProgression(xpSummary)
    } catch (err) {
      if (isAbortError(err)) {
        return
      }
      setErrorMessage(
        err instanceof Error ? err.message : 'Failed to load workouts.'
      )
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    void loadWorkoutsData(controller.signal)
    return () => controller.abort()
  }, [loadWorkoutsData])

  const refreshActiveWorkout = useCallback(async (workoutId?: string) => {
    const updated = await fetchActiveWorkout()
    if (updated) {
      setActiveSession(updated)
      return updated
    }
    if (workoutId) {
      setActiveSession(null)
    }
    return null
  }, [])

  const handleStartWorkout = async () => {
    if (submittingRef.current) {
      return
    }
    submittingRef.current = true
    setIsSubmitting(true)
    setErrorMessage(null)
    try {
      const created = await startWorkout('Training Session')
      setLastCompleted(null)
      setCompletionXp(null)
      setActiveSession(created)
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Unable to start workout.'
      )
    } finally {
      submittingRef.current = false
      setIsSubmitting(false)
    }
  }

  const handleAddExercise = async (definition: ExerciseDefinition) => {
    if (!activeSession || submittingRef.current) {
      return
    }
    submittingRef.current = true
    setIsSubmitting(true)
    setErrorMessage(null)
    try {
      const createdEx = await addExerciseToWorkout(
        activeSession.id,
        definition.id
      )
      await addWorkoutSet(activeSession.id, createdEx.id, {
        repetitions: 10,
        weight: definition.isBodyweight ? null : 20,
        isCompleted: false,
      })
      await refreshActiveWorkout(activeSession.id)
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Unable to add exercise.'
      )
    } finally {
      submittingRef.current = false
      setIsSubmitting(false)
    }
  }

  const handleRemoveExercise = async (exerciseInstanceId: string) => {
    if (!activeSession || submittingRef.current) {
      return
    }
    submittingRef.current = true
    setIsSubmitting(true)
    setErrorMessage(null)
    try {
      await removeExerciseFromWorkout(activeSession.id, exerciseInstanceId)
      await refreshActiveWorkout(activeSession.id)
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Unable to remove exercise.'
      )
    } finally {
      submittingRef.current = false
      setIsSubmitting(false)
    }
  }

  const handleAddSet = async (exerciseInstanceId: string) => {
    if (!activeSession || submittingRef.current) {
      return
    }
    const exercise = activeSession.exercises.find(
      (ex) => ex.id === exerciseInstanceId
    )
    if (!exercise) {
      return
    }
    const lastSet = exercise.sets[exercise.sets.length - 1]
    const defaultWeight = exercise.isBodyweight
      ? null
      : lastSet
        ? lastSet.weightKg
        : 20

    submittingRef.current = true
    setIsSubmitting(true)
    setErrorMessage(null)
    try {
      await addWorkoutSet(activeSession.id, exerciseInstanceId, {
        repetitions: lastSet ? lastSet.reps : 10,
        weight: defaultWeight,
        isCompleted: false,
      })
      await refreshActiveWorkout(activeSession.id)
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Unable to add set.')
    } finally {
      submittingRef.current = false
      setIsSubmitting(false)
    }
  }

  const handleUpdateSet = async (
    exerciseInstanceId: string,
    setId: string,
    patch: Partial<Pick<WorkoutSet, 'reps' | 'weightKg' | 'completed'>>
  ) => {
    if (!activeSession) {
      return
    }
    const exercise = activeSession.exercises.find(
      (ex) => ex.id === exerciseInstanceId
    )
    setErrorMessage(null)
    try {
      const updatedSet = await updateWorkoutSet(
        activeSession.id,
        exerciseInstanceId,
        setId,
        {
          ...(patch.reps !== undefined ? { repetitions: patch.reps } : {}),
          ...('weightKg' in patch
            ? {
                weight:
                  exercise?.isBodyweight && patch.weightKg === 0
                    ? null
                    : (patch.weightKg ?? null),
              }
            : {}),
          ...(patch.completed !== undefined
            ? { isCompleted: patch.completed }
            : {}),
        }
      )
      setActiveSession((prev) =>
        prev
          ? {
              ...prev,
              exercises: prev.exercises.map((ex) =>
                ex.id === exerciseInstanceId
                  ? {
                      ...ex,
                      sets: ex.sets.map((s) =>
                        s.id === setId ? updatedSet : s
                      ),
                    }
                  : ex
              ),
            }
          : null
      )
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Unable to update set.'
      )
    }
  }

  const handleRemoveSet = async (exerciseInstanceId: string, setId: string) => {
    if (!activeSession || submittingRef.current) {
      return
    }
    submittingRef.current = true
    setIsSubmitting(true)
    setErrorMessage(null)
    try {
      await deleteWorkoutSet(activeSession.id, exerciseInstanceId, setId)
      await refreshActiveWorkout(activeSession.id)
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Unable to delete set.'
      )
    } finally {
      submittingRef.current = false
      setIsSubmitting(false)
    }
  }

  const handleFinishSession = async (): Promise<string | null> => {
    if (!activeSession || submittingRef.current) {
      return null
    }
    submittingRef.current = true
    setIsSubmitting(true)
    setErrorMessage(null)
    try {
      const result = await completeWorkout(activeSession.id)
      const previousLevel = xpProgression?.level ?? 1
      const nextProgression = await fetchXpSummary()
      setXpProgression(nextProgression)

      const leveledUp =
        result.xpAwarded && nextProgression.level > previousLevel
      setCompletionXp({
        xpEarned: result.xpAmount,
        leveledUp,
        newLevel: nextProgression.level,
      })
      setLastCompleted(result.workout)
      setActiveSession(null)
      setHistory((prev) => [result.workout, ...prev])
      openModal(
        buildWorkoutCompletedModal(result.workout, {
          ledger: [],
          newlyAwarded: [],
          totalXpAwardedNow: result.xpAmount,
          previousLevel,
          newLevel: nextProgression.level,
          leveledUp,
          progression: nextProgression,
        })
      )
      return null
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Unable to complete workout.'
      return msg
    } finally {
      submittingRef.current = false
      setIsSubmitting(false)
    }
  }

  const handleCancelSession = async () => {
    if (!activeSession || submittingRef.current) {
      return
    }
    submittingRef.current = true
    setIsSubmitting(true)
    setErrorMessage(null)
    try {
      await cancelWorkout(activeSession.id)
      setActiveSession(null)
      showToast(buildActionToast('Workout session discarded'))
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Unable to cancel workout.'
      )
    } finally {
      submittingRef.current = false
      setIsSubmitting(false)
    }
  }

  const handleExpandWorkout = async (workoutId: string) => {
    const existing = history.find((w) => w.id === workoutId)
    if (existing && existing.exercises.length > 0) {
      return
    }
    try {
      const detail = await fetchWorkoutDetail(workoutId)
      setHistory((prev) => prev.map((w) => (w.id === workoutId ? detail : w)))
    } catch {
      // Keep summary visible if detail fetch fails
    }
  }

  if (activeSession) {
    return (
      <>
        {errorMessage && (
          <ApiStateBanner
            message={errorMessage}
            onDismiss={() => setErrorMessage(null)}
          />
        )}
        <ActiveWorkoutView
          session={activeSession}
          isSubmitting={isSubmitting}
          onAddExercise={handleAddExercise}
          onRemoveExercise={handleRemoveExercise}
          onAddSet={handleAddSet}
          onUpdateSet={handleUpdateSet}
          onRemoveSet={handleRemoveSet}
          onFinishSession={handleFinishSession}
          onCancelSession={handleCancelSession}
        />
      </>
    )
  }

  const latestWorkout = history[0] ?? null

  return (
    <div className="evolv-workouts">
      {errorMessage && (
        <ApiStateBanner
          message={errorMessage}
          onRetry={() => void loadWorkoutsData()}
          onDismiss={() => setErrorMessage(null)}
        />
      )}

      <section className="evolv-workouts__hero" aria-label="Workouts overview">
        <div className="evolv-workouts__intro">
          <p className="evolv-kicker">Training Workspace</p>
          <h1 className="evolv-workouts__title">Workouts</h1>
          <p className="evolv-workouts__subtitle">
            Log every exercise, set, rep, and load with precision.
          </p>
        </div>

        <button
          type="button"
          className="evolv-workouts__start-btn"
          disabled={loading || isSubmitting}
          onClick={() => void handleStartWorkout()}
        >
          {isSubmitting ? 'Starting…' : 'Start Workout'}
        </button>
      </section>

      {loading && (
        <ApiStateBanner message="Loading workouts from server…" tone="info" />
      )}

      {lastCompleted && (
        <section
          className="evolv-workouts__complete"
          aria-label="Workout completed summary"
        >
          <div className="evolv-workouts__complete-head">
            <div className="evolv-workouts__complete-identity">
              <span className="evolv-workouts__complete-badge">
                <span className="evolv-workouts__complete-dot" aria-hidden="true" />
                Session Complete
              </span>
              <h2 className="evolv-workouts__complete-title">
                {lastCompleted.title}
              </h2>
            </div>
            <button
              type="button"
              className="evolv-workouts__banner-dismiss"
              onClick={() => setLastCompleted(null)}
            >
              Dismiss
            </button>
          </div>

          <div className="evolv-workouts__complete-metrics evolv-tabular">
            <div className="evolv-workouts__complete-metric">
              <span className="evolv-kicker">Duration</span>
              <strong className="evolv-workouts__complete-num">
                {formatDuration(lastCompleted.durationSeconds)}
              </strong>
            </div>
            <div className="evolv-workouts__complete-metric">
              <span className="evolv-kicker">Exercises</span>
              <strong className="evolv-workouts__complete-num">
                {lastCompleted.exercises.length}
              </strong>
            </div>
            <div className="evolv-workouts__complete-metric">
              <span className="evolv-kicker">Completed Sets</span>
              <strong className="evolv-workouts__complete-num">
                {lastCompleted.completedSets}
              </strong>
            </div>
            <div className="evolv-workouts__complete-metric">
              <span className="evolv-kicker">Total Volume</span>
              <strong className="evolv-workouts__complete-num evolv-workouts__accent-num">
                {lastCompleted.totalVolumeKg.toLocaleString()} kg
              </strong>
            </div>
            {completionXp && completionXp.xpEarned > 0 && (
              <div className="evolv-workouts__complete-metric">
                <span className="evolv-kicker">
                  {completionXp.leveledUp
                    ? `Level Up → LVL ${String(completionXp.newLevel).padStart(2, '0')}`
                    : 'XP Earned'}
                </span>
                <strong className="evolv-workouts__complete-num evolv-workouts__accent-num">
                  +{completionXp.xpEarned} XP
                </strong>
              </div>
            )}
          </div>
        </section>
      )}

      {latestWorkout && (
        <section
          className="evolv-workouts__recent"
          aria-label="Most recent workout summary"
        >
          <div className="evolv-workouts__recent-cell">
            <span className="evolv-kicker">Last Session</span>
            <strong>{latestWorkout.title}</strong>
          </div>
          <div className="evolv-workouts__recent-cell evolv-tabular">
            <span className="evolv-kicker">Duration</span>
            <strong>{formatDuration(latestWorkout.durationSeconds)}</strong>
          </div>
          <div className="evolv-workouts__recent-cell evolv-tabular">
            <span className="evolv-kicker">Sets Logged</span>
            <strong>{latestWorkout.completedSets}</strong>
          </div>
          <div className="evolv-workouts__recent-cell evolv-tabular">
            <span className="evolv-kicker">Volume</span>
            <strong className="evolv-workouts__accent-num">
              {latestWorkout.totalVolumeKg.toLocaleString()} kg
            </strong>
          </div>
        </section>
      )}

      <WorkoutHistoryList
        workouts={history}
        onExpandWorkout={(id) => void handleExpandWorkout(id)}
      />
    </div>
  )
}
