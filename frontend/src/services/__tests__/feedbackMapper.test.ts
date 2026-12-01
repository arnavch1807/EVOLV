import { describe, expect, it } from 'vitest'
import {
  buildActionToast,
  buildLevelUpModal,
  buildMealLoggedToast,
  buildSetCompletedToast,
  buildWorkoutCompletedModal,
} from '../feedbackMapper'
import { calculateLevelProgression } from '../xpEngine'
import type { CompletedWorkout } from '../../types/workout'
import type { XpSyncResult } from '../../types/xp'

function makeSyncResult(overrides: Partial<XpSyncResult> = {}): XpSyncResult {
  const totalXp = overrides.progression?.totalXp ?? 10
  return {
    ledger: [],
    newlyAwarded: [],
    totalXpAwardedNow: 0,
    previousLevel: 1,
    newLevel: 1,
    leveledUp: false,
    progression: calculateLevelProgression(totalXp),
    ...overrides,
  }
}

const sampleWorkout: CompletedWorkout = {
  id: 'w-1',
  title: 'Upper Body Push',
  startedAt: '2026-12-01T09:00:00.000Z',
  completedAt: '2026-12-01T09:45:00.000Z',
  durationSeconds: 2700,
  exercises: [
    {
      id: 'ex-1',
      exerciseId: 'chest-barbell-bench',
      name: 'Barbell Bench Press',
      muscleGroup: 'Chest',
      isBodyweight: false,
      sets: [
        { id: 's1', setNumber: 1, reps: 8, weightKg: 60, completed: true },
      ],
    },
  ],
  totalSets: 1,
  completedSets: 1,
  totalVolumeKg: 480,
}

describe('feedbackMapper', () => {
  it('creates set completed toast without awarding XP', () => {
    const toast = buildSetCompletedToast('Barbell Bench Press', 2)
    expect(toast.kind).toBe('set_completed')
    expect(toast.title).toBe('Set 02 Completed')
    expect(toast.subtitle).toBe('Barbell Bench Press')
    expect(toast.xpEarned).toBeUndefined()
  })

  it('includes xpEarned on meal toast only when XP was genuinely awarded', () => {
    const food = {
      name: 'Oats',
      quantity: 60,
      unit: 'g' as const,
      calories: 230,
      proteinGrams: 8,
      carbsGrams: 40,
      fatsGrams: 4,
    }

    const awarded = buildMealLoggedToast(
      food,
      'Breakfast',
      makeSyncResult({ totalXpAwardedNow: 2 })
    )
    expect(awarded.xpEarned).toBe(2)
    expect(awarded.title).toBe('Oats · Breakfast')

    const duplicate = buildMealLoggedToast(
      food,
      'Breakfast',
      makeSyncResult({ totalXpAwardedNow: 0 })
    )
    expect(duplicate.xpEarned).toBeUndefined()
  })

  it('combines workout completion and level-up into one modal without stacking', () => {
    const syncWithLevelUp = makeSyncResult({
      totalXpAwardedNow: 10,
      previousLevel: 1,
      newLevel: 2,
      leveledUp: true,
      progression: calculateLevelProgression(104),
    })

    const modal = buildWorkoutCompletedModal(sampleWorkout, syncWithLevelUp)
    expect(modal.kind).toBe('workout_complete')
    expect(modal.xpEarned).toBe(10)
    expect(modal.levelUp).not.toBeNull()
    expect(modal.levelUp?.previousLevel).toBe(1)
    expect(modal.levelUp?.newLevel).toBe(2)
  })

  it('returns standalone level-up modal only when leveledUp is true', () => {
    expect(buildLevelUpModal(makeSyncResult({ leveledUp: false }))).toBeNull()

    const levelUp = buildLevelUpModal(
      makeSyncResult({
        previousLevel: 1,
        newLevel: 2,
        leveledUp: true,
        progression: calculateLevelProgression(100),
      })
    )
    expect(levelUp?.kind).toBe('level_up')
    expect(levelUp?.newLevel).toBe(2)
  })

  it('creates general action toast without XP for edits or target updates', () => {
    const toast = buildActionToast('Daily targets saved', 'Stored locally')
    expect(toast.kind).toBe('action')
    expect(toast.xpEarned).toBeUndefined()
  })
})
