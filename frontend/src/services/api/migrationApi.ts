import { apiRequest } from '../apiClient'
import type {
  ParsedLegacyMeal,
  ParsedLegacyTargets,
  ParsedLegacyWorkout,
  ParsedLegacyXpEvent,
} from '../migration/legacyParser'

export interface LegacyMigrationImportPayload {
  migration_id: string
  format_version: 'legacy-v1'
  active_workout: ParsedLegacyWorkout | null
  workout_history: ParsedLegacyWorkout[]
  meals: ParsedLegacyMeal[]
  nutrition_targets: ParsedLegacyTargets | null
  xp_events: ParsedLegacyXpEvent[]
}

export interface SkippedMigrationItemDto {
  entity_type: 'active_workout' | 'workout' | 'meal' | 'nutrition_targets' | 'xp_event'
  legacy_id: string
  reason: string
  status: 'skipped' | 'already_present' | 'conflict'
}

export interface LegacyMigrationResultDto {
  migration_id: string
  format_version: 'legacy-v1'
  status: 'completed'
  idempotent_replay: boolean
  imported_workouts: number
  imported_active_workout: boolean
  imported_meals: number
  imported_meal_entries: number
  imported_targets: boolean
  imported_xp_events: number
  skipped_items: SkippedMigrationItemDto[]
  workout_id_map: Record<string, string>
  meal_id_map: Record<string, string>
}

export interface LegacyMigrationStatusDto {
  migration_id: string | null
  completed: boolean
  result: LegacyMigrationResultDto | null
  backend_workout_count: number
  backend_has_active_workout: boolean
  backend_meal_count: number
  backend_meal_entry_count: number
  backend_has_targets: boolean
  backend_xp_event_count: number
  backend_total_xp: number
}

export async function importLegacyV1(
  payload: LegacyMigrationImportPayload
): Promise<LegacyMigrationResultDto> {
  return apiRequest<LegacyMigrationResultDto>('/migrations/legacy-v1/import', {
    method: 'POST',
    body: payload,
  })
}

export async function fetchLegacyMigrationStatus(
  migrationId?: string | null,
  signal?: AbortSignal
): Promise<LegacyMigrationStatusDto> {
  return apiRequest<LegacyMigrationStatusDto>('/migrations/legacy-v1/status', {
    params: { migration_id: migrationId ?? undefined },
    signal,
  })
}
