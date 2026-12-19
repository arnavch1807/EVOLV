import { apiRequest } from '../apiClient'
import type { ExerciseDefinition, MuscleGroup } from '../../types/workout'

interface BackendExerciseDto {
  id: string
  name: string
  muscle_group: MuscleGroup
  is_bodyweight: boolean
}

interface BackendExerciseListResponse {
  items: BackendExerciseDto[]
  total: number
  limit: number
  offset: number
}

export async function fetchExercises(
  params: { muscleGroup?: MuscleGroup; search?: string; limit?: number } = {},
  signal?: AbortSignal
): Promise<ExerciseDefinition[]> {
  const data = await apiRequest<BackendExerciseListResponse>('/exercises', {
    includeDevUser: false,
    params: {
      muscle_group: params.muscleGroup,
      search: params.search,
      limit: params.limit ?? 100,
    },
    signal,
  })
  return data.items.map((item) => ({
    id: item.id,
    name: item.name,
    muscleGroup: item.muscle_group,
    isBodyweight: item.is_bodyweight,
  }))
}

export async function createExercise(
  payload: {
    name: string
    muscleGroup: MuscleGroup
    isBodyweight: boolean
  },
  signal?: AbortSignal
): Promise<ExerciseDefinition> {
  const item = await apiRequest<BackendExerciseDto>('/exercises', {
    method: 'POST',
    body: {
      name: payload.name,
      muscle_group: payload.muscleGroup,
      is_bodyweight: payload.isBodyweight,
    },
    signal,
  })
  return {
    id: item.id,
    name: item.name,
    muscleGroup: item.muscle_group,
    isBodyweight: item.is_bodyweight,
  }
}
