import { useState } from 'react'
import { formatDuration } from '../../services/workoutStorage'
import type { CompletedWorkout } from '../../types/workout'
import './WorkoutHistoryList.css'

export interface WorkoutHistoryListProps {
  workouts: CompletedWorkout[]
  onExpandWorkout?: (workoutId: string) => void
}

function formatCompletedDate(isoString: string): string {
  const date = new Date(isoString)
  if (Number.isNaN(date.getTime())) {
    return isoString
  }
  return date.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  })
}

/**
 * Displays previously completed workouts with expandable exercise and set details.
 */
export function WorkoutHistoryList({
  workouts,
  onExpandWorkout,
}: WorkoutHistoryListProps) {
  const [expandedId, setExpandedId] = useState<string | null>(null)

  const toggleExpand = (id: string) => {
    const next = expandedId === id ? null : id
    setExpandedId(next)
    if (next && onExpandWorkout) {
      onExpandWorkout(next)
    }
  }

  return (
    <section className="evolv-history" aria-label="Workout history">
      <div className="evolv-history__header">
        <div>
          <p className="evolv-kicker">Training Archive</p>
          <h2 className="evolv-history__heading">Workout History</h2>
        </div>
        {workouts.length > 0 && (
          <span className="evolv-history__count evolv-tabular">
            {workouts.length} {workouts.length === 1 ? 'session' : 'sessions'}
          </span>
        )}
      </div>

      {workouts.length === 0 ? (
        <div className="evolv-history__empty">
          <p className="evolv-history__empty-title">No workouts logged yet.</p>
          <p className="evolv-history__empty-copy">
            Start a session above to record exercises, sets, reps, and weights.
            Completed workouts will appear here.
          </p>
        </div>
      ) : (
        <ul className="evolv-history__list">
          {workouts.map((workout) => {
            const isExpanded = expandedId === workout.id
            return (
              <li key={workout.id} className="evolv-history__item">
                <button
                  type="button"
                  className="evolv-history__row"
                  aria-expanded={isExpanded}
                  onClick={() => toggleExpand(workout.id)}
                >
                  <div className="evolv-history__main">
                    <strong className="evolv-history__title">
                      {workout.title}
                    </strong>
                    <span className="evolv-history__meta evolv-tabular">
                      {formatCompletedDate(workout.completedAt)} ·{' '}
                      {formatDuration(workout.durationSeconds)} ·{' '}
                      {workout.exercises.length}{' '}
                      {workout.exercises.length === 1
                        ? 'exercise'
                        : 'exercises'}{' '}
                      · {workout.completedSets} sets
                    </span>
                  </div>

                  <div className="evolv-history__right evolv-tabular">
                    <span className="evolv-history__volume">
                      {workout.totalVolumeKg.toLocaleString()} kg
                    </span>
                    <span className="evolv-history__toggle">
                      {isExpanded ? 'Hide' : 'Details'}
                    </span>
                  </div>
                </button>

                {isExpanded && (
                  <div className="evolv-history__details">
                    {workout.exercises.map((exercise) => (
                      <div
                        key={exercise.id}
                        className="evolv-history__exercise"
                      >
                        <div className="evolv-history__exercise-head">
                          <span className="evolv-history__exercise-name">
                            {exercise.name}
                          </span>
                          <span className="evolv-kicker">
                            {exercise.muscleGroup}
                          </span>
                        </div>
                        <div className="evolv-history__sets evolv-tabular">
                          {exercise.sets.map((set) => (
                            <span
                              key={set.id}
                              className={
                                set.completed
                                  ? 'evolv-history__set evolv-history__set--done'
                                  : 'evolv-history__set'
                              }
                            >
                              #{set.setNumber}:{' '}
                              {exercise.isBodyweight && set.weightKg === 0
                                ? 'BW'
                                : `${set.weightKg}kg`}{' '}
                              × {set.reps}
                              {set.completed ? ' ✓' : ''}
                            </span>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}
