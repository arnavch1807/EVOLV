import { useEffect, useState, type FormEvent } from 'react'
import { MUSCLE_GROUPS } from '../../data/exercises'
import { isAbortError } from '../../services/apiClient'
import { createExercise, fetchExercises } from '../../services/api/exercisesApi'
import type { ExerciseDefinition, MuscleGroup } from '../../types/workout'
import './ExercisePickerModal.css'

export interface ExercisePickerModalProps {
  existingExerciseIds: string[]
  onSelect: (exercise: ExerciseDefinition) => void
  onClose: () => void
  exercises?: ExerciseDefinition[]
}

/**
 * Searchable, muscle-group-filtered exercise catalogue modal.
 */
export function ExercisePickerModal({
  existingExerciseIds,
  onSelect,
  onClose,
  exercises: exercisesProp,
}: ExercisePickerModalProps) {
  const [query, setQuery] = useState('')
  const [selectedGroup, setSelectedGroup] = useState<MuscleGroup | 'All'>('All')
  const [loadedExercises, setLoadedExercises] = useState<ExerciseDefinition[]>(
    () => exercisesProp ?? []
  )
  const [loading, setLoading] = useState(!exercisesProp)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [retryTick, setRetryTick] = useState(0)
  const [creatingCustom, setCreatingCustom] = useState(false)
  const [customName, setCustomName] = useState('')
  const [customGroup, setCustomGroup] = useState<MuscleGroup>('Chest')
  const [customBodyweight, setCustomBodyweight] = useState(false)
  const [customSubmitting, setCustomSubmitting] = useState(false)
  const [customError, setCustomError] = useState<string | null>(null)

  useEffect(() => {
    if (exercisesProp) {
      setLoadedExercises(exercisesProp)
      setLoading(false)
      setLoadError(null)
      return
    }
    const controller = new AbortController()
    setLoading(true)
    setLoadError(null)

    fetchExercises({ limit: 100 }, controller.signal)
      .then((items) => {
        setLoadedExercises(items)
        setLoading(false)
      })
      .catch((err) => {
        if (isAbortError(err)) {
          return
        }
        setLoadError(
          err instanceof Error ? err.message : 'Failed to load exercise catalogue.'
        )
        setLoading(false)
      })

    return () => controller.abort()
  }, [exercisesProp, retryTick])

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose()
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [onClose])

  const normalizedQuery = query.trim().toLowerCase()
  const filtered = loadedExercises.filter((exercise) => {
    const matchesGroup =
      selectedGroup === 'All' || exercise.muscleGroup === selectedGroup
    const matchesQuery =
      normalizedQuery === '' ||
      exercise.name.toLowerCase().includes(normalizedQuery) ||
      exercise.muscleGroup.toLowerCase().includes(normalizedQuery)
    return matchesGroup && matchesQuery
  })

  const openCustomForm = () => {
    setCustomName(query.trim())
    setCustomGroup(selectedGroup === 'All' ? 'Chest' : selectedGroup)
    setCustomBodyweight(false)
    setCustomError(null)
    setCreatingCustom(true)
  }

  const handleCreateCustomSubmit = async (event: FormEvent) => {
    event.preventDefault()
    const trimmed = customName.trim()
    if (trimmed.length < 2) {
      setCustomError('Enter an exercise name (at least 2 characters).')
      return
    }
    setCustomSubmitting(true)
    setCustomError(null)
    try {
      const created = await createExercise({
        name: trimmed,
        muscleGroup: customGroup,
        isBodyweight: customBodyweight,
      })
      setLoadedExercises((prev) => [created, ...prev])
      setCreatingCustom(false)
      onSelect(created)
    } catch (err) {
      setCustomError(
        err instanceof Error ? err.message : 'Unable to create custom exercise.'
      )
    } finally {
      setCustomSubmitting(false)
    }
  }

  return (
    <div
      className="evolv-picker__backdrop"
      role="presentation"
      onClick={onClose}
    >
      <div
        className="evolv-picker__dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="exercise-picker-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="evolv-picker__header">
          <div>
            <p className="evolv-kicker">Exercise Catalogue</p>
            <h2 id="exercise-picker-title" className="evolv-picker__title">
              Add Exercise
            </h2>
          </div>
          <div className="evolv-picker__header-actions">
            {!creatingCustom && (
              <button
                type="button"
                className="evolv-picker__create-trigger"
                onClick={openCustomForm}
              >
                + Custom Exercise
              </button>
            )}
            <button
              type="button"
              className="evolv-picker__close"
              onClick={onClose}
              aria-label="Close exercise selector"
            >
              Close
            </button>
          </div>
        </div>

        <div className="evolv-picker__controls">
          <input
            type="search"
            className="evolv-picker__search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search exercises or muscle group..."
            aria-label="Search exercises"
            autoFocus
          />

          <div
            className="evolv-picker__filters"
            role="tablist"
            aria-label="Filter by muscle group"
          >
            {(['All', ...MUSCLE_GROUPS] as const).map((group) => {
              const active = selectedGroup === group
              return (
                <button
                  key={group}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  className={
                    active
                      ? 'evolv-picker__filter evolv-picker__filter--active'
                      : 'evolv-picker__filter'
                  }
                  onClick={() => setSelectedGroup(group)}
                >
                  {group}
                </button>
              )
            })}
          </div>
        </div>

        <div className="evolv-picker__list-wrap">
          {creatingCustom ? (
            <form
              className="evolv-picker__custom-form"
              onSubmit={(e) => {
                void handleCreateCustomSubmit(e)
              }}
            >
              <div className="evolv-picker__custom-head">
                <p className="evolv-kicker">Custom Exercise</p>
                <p className="evolv-picker__custom-sub">
                  Save to your catalogue and add directly to this workout.
                </p>
              </div>

              {customError && (
                <p className="evolv-picker__custom-error" role="alert">
                  {customError}
                </p>
              )}

              <label className="evolv-picker__field">
                <span>Exercise Name</span>
                <input
                  type="text"
                  className="evolv-picker__input"
                  value={customName}
                  onChange={(e) => setCustomName(e.target.value)}
                  placeholder="e.g., Cable Lateral Raise"
                  maxLength={120}
                  autoFocus
                  required
                />
              </label>

              <label className="evolv-picker__field">
                <span>Muscle Group</span>
                <select
                  className="evolv-picker__input"
                  value={customGroup}
                  onChange={(e) => setCustomGroup(e.target.value as MuscleGroup)}
                >
                  {MUSCLE_GROUPS.map((group) => (
                    <option key={group} value={group}>
                      {group}
                    </option>
                  ))}
                </select>
              </label>

              <label className="evolv-picker__checkbox">
                <input
                  type="checkbox"
                  checked={customBodyweight}
                  onChange={(e) => setCustomBodyweight(e.target.checked)}
                />
                <span>Bodyweight exercise (optional added load)</span>
              </label>

              <div className="evolv-picker__custom-actions">
                <button
                  type="button"
                  className="evolv-picker__close"
                  onClick={() => setCreatingCustom(false)}
                  disabled={customSubmitting}
                >
                  Back to List
                </button>
                <button
                  type="submit"
                  className="evolv-picker__create-submit"
                  disabled={customSubmitting}
                >
                  {customSubmitting ? 'Saving…' : 'Create & Add'}
                </button>
              </div>
            </form>
          ) : loading ? (
            <p className="evolv-picker__empty">Loading exercise catalogue…</p>
          ) : loadError ? (
            <div className="evolv-picker__empty">
              <p>{loadError}</p>
              <button
                type="button"
                className="evolv-picker__action"
                onClick={() => setRetryTick((t) => t + 1)}
              >
                Retry
              </button>
            </div>
          ) : filtered.length === 0 ? (
            <div className="evolv-picker__empty">
              <p>No exercises match &ldquo;{query.trim()}&rdquo;.</p>
              <button
                type="button"
                className="evolv-picker__create-trigger"
                onClick={openCustomForm}
              >
                + Create &ldquo;{query.trim() || 'Custom Exercise'}&rdquo;
              </button>
            </div>
          ) : (
            <ul className="evolv-picker__list">
              {filtered.map((exercise) => {
                const alreadyAdded = existingExerciseIds.includes(exercise.id)
                return (
                  <li key={exercise.id} className="evolv-picker__item">
                    <button
                      type="button"
                      className="evolv-picker__option"
                      disabled={alreadyAdded}
                      onClick={() => onSelect(exercise)}
                    >
                      <span className="evolv-picker__option-main">
                        <span className="evolv-picker__option-name">
                          {exercise.name}
                        </span>
                        <span className="evolv-picker__option-meta">
                          {exercise.muscleGroup}
                          {exercise.isBodyweight ? ' · Bodyweight' : ''}
                        </span>
                      </span>
                      <span
                        className={
                          alreadyAdded
                            ? 'evolv-picker__action evolv-picker__action--added'
                            : 'evolv-picker__action'
                        }
                      >
                        {alreadyAdded ? 'Added' : '+ Add'}
                      </span>
                    </button>
                  </li>
                )
              })}
            </ul>
          )}
        </div>

        {!creatingCustom && (
          <div className="evolv-picker__footer">
            <span className="evolv-picker__footer-hint">
              Missing a movement?
            </span>
            <button
              type="button"
              className="evolv-picker__create-trigger"
              onClick={openCustomForm}
            >
              + Create Custom Exercise
            </button>
          </div>
        )}
      </div>
    </div>
  )
}
