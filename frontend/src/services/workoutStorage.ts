import type {
  ActiveWorkoutSession,
  CompletedWorkout,
  WorkoutExercise,
} from '../types/workout'

const ACTIVE_WORKOUT_KEY = 'evolv_active_workout_v1'
const WORKOUT_HISTORY_KEY = 'evolv_workout_history_v1'

export function createId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}-${crypto.randomUUID()}`
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
}

export function loadActiveWorkout(): ActiveWorkoutSession | null {
  try {
    const raw = window.localStorage.getItem(ACTIVE_WORKOUT_KEY)
    if (!raw) {
      return null
    }
    const parsed: unknown = JSON.parse(raw)
    if (
      typeof parsed === 'object' &&
      parsed !== null &&
      'id' in parsed &&
      'startedAt' in parsed &&
      'exercises' in parsed &&
      Array.isArray((parsed as ActiveWorkoutSession).exercises)
    ) {
      return parsed as ActiveWorkoutSession
    }
    return null
  } catch {
    return null
  }
}

export function saveActiveWorkout(session: ActiveWorkoutSession | null): void {
  try {
    if (!session) {
      window.localStorage.removeItem(ACTIVE_WORKOUT_KEY)
      return
    }
    window.localStorage.setItem(ACTIVE_WORKOUT_KEY, JSON.stringify(session))
  } catch {
    // Ignore storage quota or private-mode errors safely.
  }
}

export function loadWorkoutHistory(): CompletedWorkout[] {
  try {
    const raw = window.localStorage.getItem(WORKOUT_HISTORY_KEY)
    if (!raw) {
      return []
    }
    const parsed: unknown = JSON.parse(raw)
    return Array.isArray(parsed) ? (parsed as CompletedWorkout[]) : []
  } catch {
    return []
  }
}

export function saveWorkoutHistory(history: CompletedWorkout[]): void {
  try {
    window.localStorage.setItem(WORKOUT_HISTORY_KEY, JSON.stringify(history))
  } catch {
    // Ignore storage quota or private-mode errors safely.
  }
}

export function calculateWorkoutStats(exercises: WorkoutExercise[]): {
  totalSets: number
  completedSets: number
  totalVolumeKg: number
} {
  let totalSets = 0
  let completedSets = 0
  let totalVolumeKg = 0

  for (const exercise of exercises) {
    for (const set of exercise.sets) {
      totalSets += 1
      if (set.completed) {
        completedSets += 1
        const reps = Number.isFinite(set.reps) ? Math.max(0, set.reps) : 0
        const weight = Number.isFinite(set.weightKg)
          ? Math.max(0, set.weightKg)
          : 0
        totalVolumeKg += reps * weight
      }
    }
  }

  return {
    totalSets,
    completedSets,
    totalVolumeKg: Math.round(totalVolumeKg * 10) / 10,
  }
}

export function formatDuration(totalSeconds: number): string {
  const safeSeconds = Math.max(0, Math.floor(totalSeconds))
  const hours = Math.floor(safeSeconds / 3600)
  const minutes = Math.floor((safeSeconds % 3600) / 60)
  const seconds = safeSeconds % 60

  const mm = String(minutes).padStart(2, '0')
  const ss = String(seconds).padStart(2, '0')
  if (hours > 0) {
    return `${hours}:${mm}:${ss}`
  }
  return `${mm}:${ss}`
}
