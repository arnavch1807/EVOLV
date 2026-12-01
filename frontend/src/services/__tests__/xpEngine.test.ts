import { describe, expect, it } from 'vitest'
import {
  buildQualifyingMealEvents,
  buildQualifyingWorkoutEvents,
  calculateLevelProgression,
  getTotalXpForLevel,
  isValidCompletedWorkoutForXp,
  mergeXpLedger,
  sumLedgerXp,
} from '../xpEngine'
import type { MealRecord } from '../../types/nutrition'
import type { CompletedWorkout } from '../../types/workout'

function makeCompletedWorkout(
  overrides: Partial<CompletedWorkout> = {}
): CompletedWorkout {
  return {
    id: 'workout-1',
    title: 'Upper Body',
    startedAt: '2026-12-01T08:00:00.000Z',
    completedAt: '2026-12-01T08:45:00.000Z',
    durationSeconds: 2700,
    exercises: [
      {
        id: 'ex-1',
        exerciseId: 'chest-barbell-bench',
        name: 'Barbell Bench Press',
        muscleGroup: 'Chest',
        isBodyweight: false,
        sets: [
          {
            id: 'set-1',
            setNumber: 1,
            reps: 8,
            weightKg: 60,
            completed: true,
          },
        ],
      },
    ],
    totalSets: 1,
    completedSets: 1,
    totalVolumeKg: 480,
    ...overrides,
  }
}

function makeMeal(overrides: Partial<MealRecord> = {}): MealRecord {
  return {
    id: 'meal-1',
    category: 'Breakfast',
    date: '2026-12-01',
    timestamp: '2026-12-01T07:30:00.000Z',
    foods: [
      {
        id: 'food-1',
        name: 'Rolled Oats',
        quantity: 60,
        unit: 'g',
        calories: 230,
        proteinGrams: 8,
        carbsGrams: 40,
        fatsGrams: 4,
      },
    ],
    ...overrides,
  }
}

describe('xpEngine — level calculations', () => {
  it('matches all specification level thresholds', () => {
    expect(getTotalXpForLevel(1)).toBe(0)
    expect(getTotalXpForLevel(2)).toBe(100)
    expect(getTotalXpForLevel(3)).toBe(225)
    expect(getTotalXpForLevel(4)).toBe(375)
    expect(getTotalXpForLevel(5)).toBe(550)
    expect(getTotalXpForLevel(6)).toBe(750)
  })

  it('handles 0 XP correctly', () => {
    const prog = calculateLevelProgression(0)
    expect(prog.level).toBe(1)
    expect(prog.totalXp).toBe(0)
    expect(prog.currentLevelXp).toBe(0)
    expect(prog.xpForNextLevel).toBe(100)
    expect(prog.xpRemaining).toBe(100)
    expect(prog.progressPercent).toBe(0)
  })

  it('handles XP immediately below, at, and above a level threshold', () => {
    const below = calculateLevelProgression(99)
    expect(below.level).toBe(1)
    expect(below.currentLevelXp).toBe(99)
    expect(below.xpRemaining).toBe(1)
    expect(below.progressPercent).toBe(99)

    const exact = calculateLevelProgression(100)
    expect(exact.level).toBe(2)
    expect(exact.currentLevelThresholdXp).toBe(100)
    expect(exact.nextLevelThresholdXp).toBe(225)
    expect(exact.currentLevelXp).toBe(0)
    expect(exact.xpForNextLevel).toBe(125)
    expect(exact.xpRemaining).toBe(125)
    expect(exact.progressPercent).toBe(0)

    const above = calculateLevelProgression(101)
    expect(above.level).toBe(2)
    expect(above.currentLevelXp).toBe(1)
    expect(above.xpRemaining).toBe(124)
  })

  it('handles crossing multiple levels accurately', () => {
    const prog = calculateLevelProgression(600)
    expect(prog.level).toBe(5)
    expect(prog.currentLevelThresholdXp).toBe(550)
    expect(prog.nextLevelThresholdXp).toBe(750)
    expect(prog.currentLevelXp).toBe(50)
    expect(prog.xpForNextLevel).toBe(200)
    expect(prog.xpRemaining).toBe(150)
    expect(prog.progressPercent).toBe(25)
  })

  it('sanitizes negative and NaN XP safely', () => {
    expect(calculateLevelProgression(-50).level).toBe(1)
    expect(calculateLevelProgression(-50).totalXp).toBe(0)
    expect(calculateLevelProgression(Number.NaN).totalXp).toBe(0)
  })
})

describe('xpEngine — workout rewards', () => {
  it('awards 10 XP for a valid completed workout', () => {
    const events = buildQualifyingWorkoutEvents([makeCompletedWorkout()])
    expect(events).toHaveLength(1)
    expect(events[0].id).toBe('workout:workout-1')
    expect(events[0].xpAmount).toBe(10)
  })

  it('prevents duplicate XP on repeated synchronization', () => {
    const workout = makeCompletedWorkout()
    const first = mergeXpLedger([], buildQualifyingWorkoutEvents([workout]))
    const second = mergeXpLedger(
      first.ledger,
      buildQualifyingWorkoutEvents([workout])
    )
    expect(second.newlyAwarded).toHaveLength(0)
    expect(sumLedgerXp(second.ledger)).toBe(10)
  })

  it('rejects incomplete or invalid workouts', () => {
    const noExercises = makeCompletedWorkout({ exercises: [], completedSets: 0 })
    const noCompletedSets = makeCompletedWorkout({
      completedSets: 0,
      exercises: [
        {
          id: 'ex-1',
          exerciseId: 'chest-barbell-bench',
          name: 'Barbell Bench Press',
          muscleGroup: 'Chest',
          isBodyweight: false,
          sets: [
            { id: 's1', setNumber: 1, reps: 8, weightKg: 60, completed: false },
          ],
        },
      ],
    })
    const zeroReps = makeCompletedWorkout({
      exercises: [
        {
          id: 'ex-1',
          exerciseId: 'chest-barbell-bench',
          name: 'Barbell Bench Press',
          muscleGroup: 'Chest',
          isBodyweight: false,
          sets: [
            { id: 's1', setNumber: 1, reps: 0, weightKg: 60, completed: true },
          ],
        },
      ],
    })

    expect(isValidCompletedWorkoutForXp(noExercises)).toBe(false)
    expect(isValidCompletedWorkoutForXp(noCompletedSets)).toBe(false)
    expect(isValidCompletedWorkoutForXp(zeroReps)).toBe(false)
    expect(
      buildQualifyingWorkoutEvents([noExercises, noCompletedSets, zeroReps])
    ).toHaveLength(0)
  })

  it('awards 10 XP each for two distinct completed workouts', () => {
    const events = buildQualifyingWorkoutEvents([
      makeCompletedWorkout({ id: 'w1' }),
      makeCompletedWorkout({ id: 'w2' }),
    ])
    expect(events).toHaveLength(2)
    expect(sumLedgerXp(events)).toBe(20)
  })
})

describe('xpEngine — nutrition rewards', () => {
  it('awards 2 XP for the first meal of a category/date and ignores extra foods in the same category/date', () => {
    const breakfastWithTwoFoods = makeMeal({
      id: 'm1',
      category: 'Breakfast',
      date: '2026-12-01',
      foods: [
        {
          id: 'f1',
          name: 'Oats',
          quantity: 60,
          unit: 'g',
          calories: 230,
          proteinGrams: 8,
          carbsGrams: 40,
          fatsGrams: 4,
        },
        {
          id: 'f2',
          name: 'Whey',
          quantity: 1,
          unit: 'serving',
          calories: 120,
          proteinGrams: 25,
          carbsGrams: 2,
          fatsGrams: 1,
        },
      ],
    })

    const events = buildQualifyingMealEvents([breakfastWithTwoFoods])
    expect(events).toHaveLength(1)
    expect(events[0].id).toBe('meal:2026-12-01:Breakfast')
    expect(events[0].xpAmount).toBe(2)
  })

  it('caps daily nutrition rewards at 8 XP across all 4 categories on the same local date', () => {
    const meals: MealRecord[] = [
      makeMeal({ id: 'm1', category: 'Breakfast', date: '2026-12-01' }),
      makeMeal({ id: 'm2', category: 'Lunch', date: '2026-12-01' }),
      makeMeal({ id: 'm3', category: 'Dinner', date: '2026-12-01' }),
      makeMeal({ id: 'm4', category: 'Snacks', date: '2026-12-01' }),
    ]
    const events = buildQualifyingMealEvents(meals)
    expect(events).toHaveLength(4)
    expect(sumLedgerXp(events)).toBe(8)
  })

  it('awards XP again for the same category on another local date', () => {
    const meals: MealRecord[] = [
      makeMeal({ id: 'm1', category: 'Breakfast', date: '2026-12-01' }),
      makeMeal({ id: 'm2', category: 'Breakfast', date: '2026-12-02' }),
    ]
    const events = buildQualifyingMealEvents(meals)
    expect(events).toHaveLength(2)
    expect(sumLedgerXp(events)).toBe(4)
  })

  it('does not revoke or double-award XP when a meal is edited or deleted and recreated', () => {
    const initial = makeMeal({ id: 'm1', category: 'Lunch', date: '2026-12-01' })
    const firstSync = mergeXpLedger([], buildQualifyingMealEvents([initial]))
    expect(sumLedgerXp(firstSync.ledger)).toBe(2)

    // Meal deleted -> sync keeps previously earned XP
    const afterDelete = mergeXpLedger(firstSync.ledger, buildQualifyingMealEvents([]))
    expect(sumLedgerXp(afterDelete.ledger)).toBe(2)

    // Recreated Lunch on same date -> deterministic key meal:2026-12-01:Lunch prevents double reward
    const recreated = makeMeal({
      id: 'm2-new-id',
      category: 'Lunch',
      date: '2026-12-01',
    })
    const afterRecreate = mergeXpLedger(
      afterDelete.ledger,
      buildQualifyingMealEvents([recreated])
    )
    expect(afterRecreate.newlyAwarded).toHaveLength(0)
    expect(sumLedgerXp(afterRecreate.ledger)).toBe(2)
  })
})
