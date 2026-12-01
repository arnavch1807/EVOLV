import type { LevelProgression } from './xp'

export type ToastKind = 'set_completed' | 'meal_logged' | 'action'

export interface ToastInput {
  kind: ToastKind
  title: string
  subtitle?: string
  xpEarned?: number
  durationMs?: number
}

export interface ToastItem extends ToastInput {
  id: string
  exiting?: boolean
}

export interface LevelUpPayload {
  previousLevel: number
  newLevel: number
  progression: LevelProgression
}

export interface WorkoutCompleteModalData {
  kind: 'workout_complete'
  title: string
  durationSeconds: number
  exercisesCompleted: number
  setsCompleted: number
  totalVolumeKg: number
  xpEarned: number
  levelUp: LevelUpPayload | null
}

export interface LevelUpModalData {
  kind: 'level_up'
  previousLevel: number
  newLevel: number
  progression: LevelProgression
}

export type FeedbackModalData = WorkoutCompleteModalData | LevelUpModalData
