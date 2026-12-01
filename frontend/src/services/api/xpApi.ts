import { apiRequest } from '../apiClient'
import type { LevelProgression, XpLedgerEvent } from '../../types/xp'

export interface BackendXpSummaryDto {
  total_xp: number
  current_level: number
  current_level_xp: number
  next_level_xp: number
  xp_into_current_level: number
  xp_remaining: number
  progress_percentage: number
}

export interface BackendXpLedgerItemDto {
  id: string
  event_type: 'workout_completed' | 'meal_logged'
  source_type: 'workout' | 'meal'
  source_id: string | null
  event_key: string
  xp_amount: number
  description: string
  activity_at: string
  created_at: string
}

export function mapXpSummary(dto: BackendXpSummaryDto): LevelProgression {
  return {
    level: dto.current_level,
    totalXp: dto.total_xp,
    currentLevelThresholdXp: dto.current_level_xp,
    nextLevelThresholdXp: dto.next_level_xp,
    currentLevelXp: dto.xp_into_current_level,
    xpForNextLevel: dto.next_level_xp - dto.current_level_xp,
    xpRemaining: dto.xp_remaining,
    progressPercent: dto.progress_percentage,
  }
}

export async function fetchXpSummary(
  signal?: AbortSignal
): Promise<LevelProgression> {
  const data = await apiRequest<BackendXpSummaryDto>('/xp/summary', { signal })
  return mapXpSummary(data)
}

export async function fetchXpLedger(
  params: { limit?: number; offset?: number } = {},
  signal?: AbortSignal
): Promise<{ items: XpLedgerEvent[]; total: number }> {
  const data = await apiRequest<{
    items: BackendXpLedgerItemDto[]
    total: number
    limit: number
    offset: number
  }>('/xp/ledger', {
    params: {
      limit: params.limit ?? 20,
      offset: params.offset ?? 0,
    },
    signal,
  })
  return {
    total: data.total,
    items: data.items.map((row) => ({
      id: row.id,
      type: row.event_type,
      xpAmount: row.xp_amount,
      sourceKey: row.source_id ?? row.event_key,
      description: row.description,
      activityTimestamp: row.activity_at,
      awardedAt: row.created_at,
    })),
  }
}
