export type XpEventType = 'workout_completed' | 'meal_logged'

export interface XpLedgerEvent {
  id: string
  type: XpEventType
  xpAmount: number
  sourceKey: string
  description: string
  activityTimestamp: string
  awardedAt: string
}

export interface LevelProgression {
  level: number
  totalXp: number
  currentLevelThresholdXp: number
  nextLevelThresholdXp: number
  currentLevelXp: number
  xpForNextLevel: number
  xpRemaining: number
  progressPercent: number
}

export interface XpSyncResult {
  ledger: XpLedgerEvent[]
  newlyAwarded: XpLedgerEvent[]
  totalXpAwardedNow: number
  previousLevel: number
  newLevel: number
  leveledUp: boolean
  progression: LevelProgression
}
