import { useEffect, useState } from 'react'
import { useFeedback } from '../../context/useFeedback'
import { buildSetCompletedToast } from '../../services/feedbackMapper'
import { calculateWorkoutStats, formatDuration } from '../../services/workoutStorage'
import type {
  ActiveWorkoutSession,
  ExerciseDefinition,
  WorkoutSet,
} from '../../types/workout'
import { ProgressBar } from '../ui/ProgressBar'
import { ExercisePickerModal } from './ExercisePickerModal'
import './ActiveWorkoutView.css'

export interface ActiveWorkoutViewProps {
  session: ActiveWorkoutSession
  isSubmitting?: boolean
  onAddExercise: (exercise: ExerciseDefinition) => Promise<void>
  onRemoveExercise: (exerciseInstanceId: string) => Promise<void>
  onAddSet: (exerciseInstanceId: string) => Promise<void>
  onUpdateSet: (
    exerciseInstanceId: string,
    setId: string,
    patch: Partial<Pick<WorkoutSet, 'reps' | 'weightKg' | 'completed'>>
  ) => Promise<void>
  onRemoveSet: (exerciseInstanceId: string, setId: string) => Promise<void>
  onFinishSession: () => Promise<string | null>
  onCancelSession: () => Promise<void>
}

function getElapsedSeconds(startedAt: string): number {
  const startedMs = Date.parse(startedAt)
  if (!Number.isFinite(startedMs)) {
    return 0
  }
  return Math.max(0, Math.floor((Date.now() - startedMs) / 1000))
}

/**
 * V3 athlete live training console for logging exercises, sets, reps, and loads.
 */
export function ActiveWorkoutView({
  session,
  isSubmitting = false,
  onAddExercise,
  onRemoveExercise,
  onAddSet,
  onUpdateSet,
  onRemoveSet,
  onFinishSession,
  onCancelSession,
}: ActiveWorkoutViewProps) {
  const [elapsedSeconds, setElapsedSeconds] = useState<number>(() =>
    getElapsedSeconds(session.startedAt)
  )
  const [pickerOpen, setPickerOpen] = useState(false)
  const [confirmingCancel, setConfirmingCancel] = useState(false)
  const [validationError, setValidationError] = useState<string | null>(null)
  const { showToast } = useFeedback()

  useEffect(() => {
    const timer = window.setInterval(() => {
      setElapsedSeconds(getElapsedSeconds(session.startedAt))
    }, 1000)
    return () => window.clearInterval(timer)
  }, [session.startedAt])

  const stats = calculateWorkoutStats(session.exercises)
  const existingExerciseIds = session.exercises.map((ex) => ex.exerciseId)
  const sessionStatus =
    stats.completedSets > 0 ? 'In Progress' : 'Ready to Log'
  const completionPct =
    stats.totalSets > 0
      ? Math.round((stats.completedSets / stats.totalSets) * 100)
      : 0

  const handleAddExercise = async (definition: ExerciseDefinition) => {
    setValidationError(null)
    setPickerOpen(false)
    await onAddExercise(definition)
  }

  const handleRemoveExercise = async (exerciseInstanceId: string) => {
    setValidationError(null)
    await onRemoveExercise(exerciseInstanceId)
  }

  const handleAddSet = async (exerciseInstanceId: string) => {
    setValidationError(null)
    await onAddSet(exerciseInstanceId)
  }

  const handleUpdateSet = async (
    exerciseInstanceId: string,
    setId: string,
    patch: Partial<Pick<WorkoutSet, 'reps' | 'weightKg' | 'completed'>>
  ) => {
    setValidationError(null)
    await onUpdateSet(exerciseInstanceId, setId, patch)
  }

  const handleRemoveSet = async (exerciseInstanceId: string, setId: string) => {
    setValidationError(null)
    await onRemoveSet(exerciseInstanceId, setId)
  }

  const handleFinishClick = async () => {
    if (isSubmitting) {
      return
    }
    const error = await onFinishSession()
    if (error) {
      setValidationError(error)
    }
  }

  return (
    <div className="evolv-aw">
      <header
        className="evolv-aw__command"
        aria-label="Active workout session header"
      >
        <div className="evolv-aw__identity">
          <div className="evolv-aw__status-row">
            <span className="evolv-aw__live-badge">
              <span className="evolv-aw__live-dot" aria-hidden="true" />
              Active Session
            </span>
            <span className="evolv-aw__state-label">{sessionStatus}</span>
          </div>

          <input
            id="active-workout-title"
            type="text"
            className="evolv-aw__title-input"
            value={session.title}
            readOnly
            aria-label="Workout session title"
            maxLength={60}
          />
        </div>

        <div className="evolv-aw__command-right">
          <div className="evolv-aw__timer-block">
            <span className="evolv-kicker">Elapsed</span>
            <time
              className="evolv-aw__timer evolv-tabular"
              aria-label="Session duration"
            >
              {formatDuration(elapsedSeconds)}
            </time>
          </div>

          <div className="evolv-aw__header-actions">
            <button
              type="button"
              className="evolv-btn evolv-btn--primary"
              disabled={isSubmitting}
              onClick={() => void handleFinishClick()}
            >
              {isSubmitting ? 'Saving…' : 'Finish Workout'}
            </button>

            {confirmingCancel ? (
              <div className="evolv-aw__confirm-cancel">
                <button
                  type="button"
                  className="evolv-btn evolv-btn--danger"
                  disabled={isSubmitting}
                  onClick={() => void onCancelSession()}
                >
                  Discard
                </button>
                <button
                  type="button"
                  className="evolv-btn evolv-btn--ghost"
                  onClick={() => setConfirmingCancel(false)}
                >
                  Keep
                </button>
              </div>
            ) : (
              <button
                type="button"
                className="evolv-btn evolv-btn--ghost"
                onClick={() => setConfirmingCancel(true)}
              >
                Cancel
              </button>
            )}
          </div>
        </div>
      </header>

      <div className="evolv-aw__workspace">
        <aside className="evolv-aw__rail" aria-label="Session telemetry">
          <div className="evolv-aw__telemetry-panel">
            <div className="evolv-aw__telemetry-block">
              <div className="evolv-aw__telemetry-top">
                <span className="evolv-kicker">Session Progress</span>
                <span className="evolv-aw__pct evolv-tabular">
                  {completionPct}%
                </span>
              </div>
              <ProgressBar
                value={stats.completedSets}
                max={stats.totalSets}
                label="Session set completion"
                tone="xp"
              />
              <span className="evolv-aw__sets-meta evolv-tabular">
                {stats.completedSets} of {stats.totalSets} sets completed
              </span>
            </div>

            <div className="evolv-aw__telemetry-split evolv-tabular">
              <div className="evolv-aw__stat evolv-aw__stat--volume">
                <span className="evolv-kicker">Total Volume</span>
                <strong
                  key={stats.totalVolumeKg}
                  className="evolv-aw__stat-val evolv-aw__stat-val--accent"
                >
                  {stats.totalVolumeKg.toLocaleString()}
                  <span className="evolv-aw__stat-unit">kg</span>
                </strong>
                <span className="evolv-aw__stat-hint">Completed load &times; reps</span>
              </div>

              <div className="evolv-aw__stat evolv-aw__stat--exercises">
                <span className="evolv-kicker">Exercises</span>
                <strong
                  key={session.exercises.length}
                  className="evolv-aw__stat-val"
                >
                  {session.exercises.length}
                </strong>
                <span className="evolv-aw__stat-hint">
                  {stats.totalSets} {stats.totalSets === 1 ? 'set' : 'sets'} logged
                </span>
              </div>
            </div>

            <button
              type="button"
              className="evolv-btn evolv-btn--secondary evolv-btn--full"
              onClick={() => setPickerOpen(true)}
            >
              + Add Exercise
            </button>
          </div>
        </aside>

        <div className="evolv-aw__stage">
          {validationError && (
            <p className="evolv-aw__error" role="alert">
              {validationError}
            </p>
          )}

          {session.exercises.length === 0 ? (
            <div className="evolv-aw__empty">
              <p className="evolv-kicker">Training Stage</p>
              <h2 className="evolv-aw__empty-title">Ready when you are.</h2>
              <p className="evolv-aw__empty-copy">
                Add your first exercise to start recording sets, repetitions,
                and load.
              </p>
              <button
                type="button"
                className="evolv-btn evolv-btn--primary"
                onClick={() => setPickerOpen(true)}
              >
                + Add Exercise
              </button>
            </div>
          ) : (
            <div className="evolv-aw__exercises">
              {session.exercises.map((exercise, exerciseIndex) => {
                const exCompleted = exercise.sets.filter(
                  (s) => s.completed
                ).length
                const exTotal = exercise.sets.length

                return (
                  <section
                    key={exercise.id}
                    className="evolv-ex"
                    aria-label={exercise.name}
                  >
                    <header className="evolv-ex__header">
                      <div className="evolv-ex__identity">
                        <span className="evolv-ex__index evolv-tabular">
                          {String(exerciseIndex + 1).padStart(2, '0')}
                        </span>
                        <div>
                          <span className="evolv-kicker">
                            {exercise.muscleGroup} ·{' '}
                            {exercise.isBodyweight ? 'Bodyweight' : 'Weighted'}
                          </span>
                          <h2 className="evolv-ex__name">{exercise.name}</h2>
                        </div>
                      </div>

                      <div className="evolv-ex__meta">
                        <span className="evolv-ex__progress evolv-tabular">
                          {exCompleted}/{exTotal} sets
                        </span>
                        <button
                          type="button"
                          className="evolv-ex__remove"
                          onClick={() => handleRemoveExercise(exercise.id)}
                          aria-label={`Remove ${exercise.name}`}
                        >
                          Remove
                        </button>
                      </div>
                    </header>

                    <ProgressBar
                      value={exCompleted}
                      max={exTotal}
                      label={`${exercise.name} completion`}
                      tone="xp"
                    />

                    {exercise.sets.length > 0 && (
                      <div className="evolv-sets">
                        {exercise.sets.map((set) => (
                          <div
                            key={set.id}
                            className={
                              set.completed
                                ? 'evolv-set evolv-set--done'
                                : 'evolv-set'
                            }
                          >
                            <div className="evolv-set__num evolv-tabular">
                              <span className="evolv-kicker">Set</span>
                              <strong>
                                {String(set.setNumber).padStart(2, '0')}
                              </strong>
                            </div>

                            <label className="evolv-set__field">
                              <span className="evolv-kicker">
                                {exercise.isBodyweight
                                  ? '+Kg (BW)'
                                  : 'Weight (Kg)'}
                              </span>
                              <input
                                type="number"
                                min={0}
                                step={0.5}
                                inputMode="decimal"
                                className="evolv-set__input evolv-tabular"
                                value={set.weightKg}
                                placeholder={exercise.isBodyweight ? 'BW' : '0'}
                                aria-label={`${exercise.name} set ${set.setNumber} weight in kg`}
                                onFocus={(e) => e.currentTarget.select()}
                                onChange={(e) => {
                                  const parsed = Number(e.target.value)
                                  handleUpdateSet(exercise.id, set.id, {
                                    weightKg:
                                      Number.isFinite(parsed) && parsed >= 0
                                        ? parsed
                                        : 0,
                                  })
                                }}
                              />
                            </label>

                            <label className="evolv-set__field">
                              <span className="evolv-kicker">Reps</span>
                              <input
                                type="number"
                                min={1}
                                step={1}
                                inputMode="numeric"
                                className="evolv-set__input evolv-tabular"
                                value={set.reps}
                                aria-label={`${exercise.name} set ${set.setNumber} repetitions`}
                                onFocus={(e) => e.currentTarget.select()}
                                onChange={(e) => {
                                  const parsed = Math.floor(
                                    Number(e.target.value)
                                  )
                                  handleUpdateSet(exercise.id, set.id, {
                                    reps:
                                      Number.isFinite(parsed) && parsed >= 0
                                        ? parsed
                                        : 0,
                                  })
                                }}
                              />
                            </label>

                            <div className="evolv-set__controls">
                              <button
                                type="button"
                                className={
                                  set.completed
                                    ? 'evolv-set__done-btn evolv-set__done-btn--done'
                                    : 'evolv-set__done-btn'
                                }
                                aria-pressed={set.completed}
                                aria-label={
                                  set.completed
                                    ? `Undo completion for ${exercise.name} set ${set.setNumber}`
                                    : `Complete ${exercise.name} set ${set.setNumber}`
                                }
                                onClick={() => {
                                  const nextCompleted = !set.completed
                                  handleUpdateSet(exercise.id, set.id, {
                                    completed: nextCompleted,
                                  })
                                  if (nextCompleted) {
                                    showToast(
                                      buildSetCompletedToast(
                                        exercise.name,
                                        set.setNumber
                                      )
                                    )
                                  }
                                }}
                              >
                                {set.completed ? '✓ Done' : 'Complete'}
                              </button>

                              <button
                                type="button"
                                className="evolv-set__delete"
                                aria-label={`Remove ${exercise.name} set ${set.setNumber}`}
                                onClick={() =>
                                  handleRemoveSet(exercise.id, set.id)
                                }
                              >
                                ×
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}

                    <button
                      type="button"
                      className="evolv-ex__add-set"
                      onClick={() => handleAddSet(exercise.id)}
                    >
                      + Add Set
                    </button>
                  </section>
                )
              })}

              <div className="evolv-aw__stage-footer">
                <button
                  type="button"
                  className="evolv-btn evolv-btn--secondary"
                  onClick={() => setPickerOpen(true)}
                >
                  + Add Another Exercise
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {pickerOpen && (
        <ExercisePickerModal
          existingExerciseIds={existingExerciseIds}
          onSelect={handleAddExercise}
          onClose={() => setPickerOpen(false)}
        />
      )}
    </div>
  )
}
