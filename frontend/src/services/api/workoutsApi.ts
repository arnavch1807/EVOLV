import { apiRequest } from '../apiClient'
import type {
  ActiveWorkoutSession,
  CompletedWorkout,
  MuscleGroup,
  WorkoutExercise,
  WorkoutSet,
} from '../../types/workout'

export interface BackendWorkoutSetDto {
  id: string
  set_number: number
  repetitions: number
  weight: string | number | null
  is_completed: boolean
}

export interface BackendWorkoutExerciseDto {
  id: string
  exercise_id: string | null
  name: string
  muscle_group: MuscleGroup
  is_bodyweight: boolean
  position: number
  sets: BackendWorkoutSetDto[]
}

export interface BackendWorkoutDetailDto {
  id: string
  title: string
  status: 'active' | 'completed' | 'cancelled'
  started_at: string
  completed_at: string | null
  duration_seconds: number | null
  exercise_count: number
  total_sets: number
  completed_sets: number
  total_volume_kg: number
  exercises: BackendWorkoutExerciseDto[]
  xp_awarded?: boolean
  xp_amount?: number
  xp_event_key?: string | null
}

export interface BackendWorkoutSummaryDto {
  id: string
  title: string
  status: 'active' | 'completed' | 'cancelled'
  started_at: string
  completed_at: string | null
  duration_seconds: number | null
  exercise_count: number
  total_sets: number
  completed_sets: number
  total_volume_kg: number
}

export interface WorkoutCompletionResult {
  workout: CompletedWorkout
  xpAwarded: boolean
  xpAmount: number
  xpEventKey: string | null
}

function parseWeightKg(raw: string | number | null): number {
  if (raw === null || raw === undefined) {
    return 0
  }
  const num = typeof raw === 'number' ? raw : Number(raw)
  return Number.isFinite(num) ? num : 0
}

export function mapWorkoutSet(dto: BackendWorkoutSetDto): WorkoutSet {
  return {
    id: dto.id,
    setNumber: dto.set_number,
    reps: dto.repetitions,
    weightKg: parseWeightKg(dto.weight),
    completed: dto.is_completed,
  }
}

export function mapWorkoutExercise(
  dto: BackendWorkoutExerciseDto
): WorkoutExercise {
  return {
    id: dto.id,
    exerciseId: dto.exercise_id ?? dto.id,
    name: dto.name,
    muscleGroup: dto.muscle_group,
    isBodyweight: dto.is_bodyweight,
    sets: dto.sets.map(mapWorkoutSet),
  }
}

export function mapActiveWorkout(
  dto: BackendWorkoutDetailDto
): ActiveWorkoutSession {
  return {
    id: dto.id,
    title: dto.title,
    startedAt: dto.started_at,
    exercises: dto.exercises.map(mapWorkoutExercise),
  }
}

export function mapCompletedWorkout(
  dto: BackendWorkoutDetailDto
): CompletedWorkout {
  return {
    id: dto.id,
    title: dto.title,
    startedAt: dto.started_at,
    completedAt: dto.completed_at ?? dto.started_at,
    durationSeconds: dto.duration_seconds ?? 0,
    exercises: dto.exercises.map(mapWorkoutExercise),
    totalSets: dto.total_sets,
    completedSets: dto.completed_sets,
    totalVolumeKg: dto.total_volume_kg,
  }
}

export function mapWorkoutSummaryToCompleted(
  dto: BackendWorkoutSummaryDto
): CompletedWorkout {
  return {
    id: dto.id,
    title: dto.title,
    startedAt: dto.started_at,
    completedAt: dto.completed_at ?? dto.started_at,
    durationSeconds: dto.duration_seconds ?? 0,
    exercises: [],
    totalSets: dto.total_sets,
    completedSets: dto.completed_sets,
    totalVolumeKg: dto.total_volume_kg,
  }
}

export async function fetchActiveWorkout(
  signal?: AbortSignal
): Promise<ActiveWorkoutSession | null> {
  const data = await apiRequest<{
    active_workout: BackendWorkoutDetailDto | null
  }>('/workouts/active', { signal })
  return data.active_workout ? mapActiveWorkout(data.active_workout) : null
}

export async function startWorkout(
  title: string = 'Training Session'
): Promise<ActiveWorkoutSession> {
  const data = await apiRequest<BackendWorkoutDetailDto>('/workouts', {
    method: 'POST',
    body: { title },
  })
  return mapActiveWorkout(data)
}

export async function fetchWorkoutDetail(
  workoutId: string,
  signal?: AbortSignal
): Promise<CompletedWorkout> {
  const data = await apiRequest<BackendWorkoutDetailDto>(
    `/workouts/${workoutId}`,
    { signal }
  )
  return mapCompletedWorkout(data)
}

export async function fetchWorkoutHistory(
  params: {
    limit?: number
    offset?: number
    startDate?: string
    endDate?: string
  } = {},
  signal?: AbortSignal
): Promise<{ items: CompletedWorkout[]; total: number }> {
  const data = await apiRequest<{
    items: BackendWorkoutSummaryDto[]
    total: number
    limit: number
    offset: number
  }>('/workouts', {
    params: {
      limit: params.limit ?? 50,
      offset: params.offset ?? 0,
      start_date: params.startDate,
      end_date: params.endDate,
    },
    signal,
  })
  return {
    items: data.items.map(mapWorkoutSummaryToCompleted),
    total: data.total,
  }
}

export async function addExerciseToWorkout(
  workoutId: string,
  exerciseId: string
): Promise<WorkoutExercise> {
  const data = await apiRequest<BackendWorkoutExerciseDto>(
    `/workouts/${workoutId}/exercises`,
    {
      method: 'POST',
      body: { exercise_id: exerciseId },
    }
  )
  return mapWorkoutExercise(data)
}

export async function removeExerciseFromWorkout(
  workoutId: string,
  workoutExerciseId: string
): Promise<void> {
  await apiRequest<void>(`/workouts/${workoutId}/exercises/${workoutExerciseId}`, {
    method: 'DELETE',
  })
}

export async function addWorkoutSet(
  workoutId: string,
  workoutExerciseId: string,
  payload: { repetitions: number; weight: number | null; isCompleted?: boolean }
): Promise<WorkoutSet> {
  const data = await apiRequest<BackendWorkoutSetDto>(
    `/workouts/${workoutId}/exercises/${workoutExerciseId}/sets`,
    {
      method: 'POST',
      body: {
        repetitions: payload.repetitions,
        weight: payload.weight,
        is_completed: payload.isCompleted ?? false,
      },
    }
  )
  return mapWorkoutSet(data)
}

export async function updateWorkoutSet(
  workoutId: string,
  workoutExerciseId: string,
  setId: string,
  patch: { repetitions?: number; weight?: number | null; isCompleted?: boolean }
): Promise<WorkoutSet> {
  const body: Record<string, unknown> = {}
  if (patch.repetitions !== undefined) {
    body.repetitions = patch.repetitions
  }
  if ('weight' in patch) {
    body.weight = patch.weight
  }
  if (patch.isCompleted !== undefined) {
    body.is_completed = patch.isCompleted
  }

  const data = await apiRequest<BackendWorkoutSetDto>(
    `/workouts/${workoutId}/exercises/${workoutExerciseId}/sets/${setId}`,
    {
      method: 'PATCH',
      body,
    }
  )
  return mapWorkoutSet(data)
}

export async function deleteWorkoutSet(
  workoutId: string,
  workoutExerciseId: string,
  setId: string
): Promise<void> {
  await apiRequest<void>(
    `/workouts/${workoutId}/exercises/${workoutExerciseId}/sets/${setId}`,
    {
      method: 'DELETE',
    }
  )
}

export async function completeWorkout(
  workoutId: string
): Promise<WorkoutCompletionResult> {
  const data = await apiRequest<BackendWorkoutDetailDto>(
    `/workouts/${workoutId}/complete`,
    {
      method: 'POST',
    }
  )
  return {
    workout: mapCompletedWorkout(data),
    xpAwarded: Boolean(data.xp_awarded),
    xpAmount: data.xp_amount ?? 0,
    xpEventKey: data.xp_event_key ?? null,
  }
}

export async function cancelWorkout(workoutId: string): Promise<void> {
  await apiRequest<BackendWorkoutDetailDto>(`/workouts/${workoutId}/cancel`, {
    method: 'POST',
  })
}
