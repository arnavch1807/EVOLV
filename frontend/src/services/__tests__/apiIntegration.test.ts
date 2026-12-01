import { afterEach, describe, expect, it, vi } from 'vitest'
import * as apiClient from '../apiClient'
import { fetchDashboardSummary } from '../api/dashboardApi'
import { fetchExercises } from '../api/exercisesApi'
import {
  createMeal,
  fetchMealsByDate,
  upsertNutritionTargets,
} from '../api/nutritionApi'
import {
  fetchNutritionProgress,
  fetchStrengthProgress,
  fetchWorkoutProgress,
} from '../api/progressApi'
import {
  completeWorkout,
  fetchActiveWorkout,
  updateWorkoutSet,
} from '../api/workoutsApi'
import { fetchXpSummary } from '../api/xpApi'

describe('backend API service mappers', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('maps exercises, active workout, bodyweight null weight, and completion XP', async () => {
    const spy = vi.spyOn(apiClient, 'apiRequest')

    spy.mockResolvedValueOnce({
      items: [
        {
          id: 'chest-push-up',
          name: 'Push-Up',
          muscle_group: 'Chest',
          is_bodyweight: true,
        },
      ],
      total: 1,
      limit: 100,
      offset: 0,
    })
    const exercises = await fetchExercises()
    expect(exercises[0]).toEqual({
      id: 'chest-push-up',
      name: 'Push-Up',
      muscleGroup: 'Chest',
      isBodyweight: true,
    })

    spy.mockResolvedValueOnce({ active_workout: null })
    expect(await fetchActiveWorkout()).toBeNull()

    spy.mockResolvedValueOnce({
      id: 'set-1',
      set_number: 1,
      repetitions: 15,
      weight: null,
      is_completed: true,
    })
    const updatedSet = await updateWorkoutSet('w-1', 'ex-1', 'set-1', {
      weight: null,
      isCompleted: true,
    })
    expect(updatedSet).toEqual({
      id: 'set-1',
      setNumber: 1,
      reps: 15,
      weightKg: 0,
      completed: true,
    })

    spy.mockResolvedValueOnce({
      id: 'w-1',
      title: 'Push',
      status: 'completed',
      started_at: '2026-12-01T10:00:00Z',
      completed_at: '2026-12-01T10:30:00Z',
      duration_seconds: 1800,
      exercise_count: 1,
      total_sets: 1,
      completed_sets: 1,
      total_volume_kg: 0,
      exercises: [],
      xp_awarded: true,
      xp_amount: 10,
      xp_event_key: 'workout:w-1',
    })
    const completion = await completeWorkout('w-1')
    expect(completion.xpAwarded).toBe(true)
    expect(completion.xpAmount).toBe(10)
    expect(completion.workout.durationSeconds).toBe(1800)
  })

  it('preserves local meal_date without UTC shift and maps nutrition targets & XP', async () => {
    const spy = vi.spyOn(apiClient, 'apiRequest')

    spy.mockResolvedValueOnce({
      meal_date: '2026-12-01',
      meals: [],
      daily_totals: {
        calories: '0.0',
        protein: '0.0',
        carbohydrates: '0.0',
        fats: '0.0',
      },
    })
    const day = await fetchMealsByDate('2026-12-01')
    expect(day.mealDate).toBe('2026-12-01')
    expect(day.meals).toEqual([])
    expect(day.dailyTotals.calories).toBe(0)

    spy.mockResolvedValueOnce({
      id: 'meal-1',
      category: 'Breakfast',
      meal_date: '2026-12-01',
      logged_at: '2026-12-01T08:00:00Z',
      notes: null,
      entries: [],
      totals: {
        calories: '300.0',
        protein: '20.0',
        carbohydrates: '35.0',
        fats: '8.0',
      },
      xp_awarded: true,
      xp_amount: 2,
      xp_event_key: 'meal:2026-12-01:Breakfast',
    })
    const created = await createMeal({
      category: 'Breakfast',
      mealDate: '2026-12-01',
      entries: [
        {
          name: 'Oats',
          quantity: 1,
          unit: 'serving',
          calories: 300,
          proteinGrams: 20,
          carbsGrams: 35,
          fatsGrams: 8,
        },
      ],
    })
    expect(created.xpAward.xpAwarded).toBe(true)
    expect(created.xpAward.xpAmount).toBe(2)

    spy.mockResolvedValueOnce({
      daily_calories: '2400.00',
      protein_target: null,
      carbohydrates_target: null,
      fats_target: null,
      has_targets: true,
    })
    const savedTargets = await upsertNutritionTargets({ calories: 2400 })
    expect(savedTargets).toEqual({
      calories: 2400,
      proteinGrams: undefined,
      carbsGrams: undefined,
      fatsGrams: undefined,
    })
  })

  it('maps XP summary, dashboard summary, and progress analytics', async () => {
    const spy = vi.spyOn(apiClient, 'apiRequest')

    spy.mockResolvedValueOnce({
      total_xp: 120,
      current_level: 2,
      current_level_xp: 100,
      next_level_xp: 225,
      xp_into_current_level: 20,
      xp_remaining: 105,
      progress_percentage: 16.0,
    })
    const xp = await fetchXpSummary()
    expect(xp).toEqual({
      level: 2,
      totalXp: 120,
      currentLevelThresholdXp: 100,
      nextLevelThresholdXp: 225,
      currentLevelXp: 20,
      xpForNextLevel: 125,
      xpRemaining: 105,
      progressPercent: 16.0,
    })

    spy.mockResolvedValueOnce({
      date: '2026-12-01',
      timezone: 'UTC',
      display_name: 'Arnav',
      xp: {
        total_xp: 10,
        current_level: 1,
        current_level_xp: 0,
        next_level_xp: 100,
        xp_into_current_level: 10,
        xp_remaining: 90,
        progress_percentage: 10.0,
      },
      workout_overview: {
        total_completed_workouts: 1,
        workouts_completed_today: 1,
        workouts_completed_this_week: 1,
        completed_today: true,
        total_training_duration_seconds: 1800,
        most_recent_workout: null,
      },
      nutrition_overview: {
        date: '2026-12-01',
        totals: { calories: '0.0', protein: '0.0', carbohydrates: '0.0', fats: '0.0' },
        targets: {
          daily_calories: null,
          protein_target: null,
          carbohydrates_target: null,
          fats_target: null,
          has_targets: false,
        },
        target_progress: {
          calories_percent: null,
          protein_percent: null,
          carbohydrates_percent: null,
          fats_percent: null,
        },
      },
      workout_trend: [
        { date: '2026-12-01', workouts_count: 1, total_volume_kg: '800.0', total_duration_seconds: 1800 },
      ],
      nutrition_trend: [
        { date: '2026-12-01', calories: '0.0', protein: '0.0', carbohydrates: '0.0', fats: '0.0' },
      ],
      recent_activity: [],
    })
    const dash = await fetchDashboardSummary({ date: '2026-12-01', tz: 'UTC' })
    expect(dash.hasNutritionTargets).toBe(false)
    expect(dash.dailyOverview.workoutCompleted).toBe(true)
    expect(dash.workoutProgress[0].totalVolumeKg).toBe(800)

    spy.mockResolvedValueOnce({
      start_date: '2026-11-30',
      end_date: '2026-12-01',
      interval: 'day',
      timezone: 'UTC',
      completed_workouts: 0,
      total_volume_kg: '0.0',
      completed_sets: 0,
      total_duration_seconds: 0,
      avg_duration_seconds: null,
      active_days: 0,
      series: [
        { period_start: '2026-11-30', period_end: '2026-11-30', label: '2026-11-30', workouts_count: 0, total_volume_kg: '0.0', completed_sets: 0, total_duration_seconds: 0 },
      ],
    })
    const wp = await fetchWorkoutProgress({ startDate: '2026-11-30', endDate: '2026-12-01' })
    expect(wp.activity.buckets[0].workoutsCount).toBe(0)

    spy.mockResolvedValueOnce({
      start_date: '2026-12-01',
      end_date: '2026-12-01',
      interval: 'day',
      logged_days: 0,
      avg_calories: null,
      avg_protein: null,
      avg_carbohydrates: null,
      avg_fats: null,
      days_within_calorie_target: null,
      days_meeting_protein_target: null,
      series: [],
    })
    const np = await fetchNutritionProgress()
    expect(np.loggedDays).toBe(0)

    spy.mockResolvedValueOnce({
      start_date: '2026-12-01',
      end_date: '2026-12-01',
      timezone: 'UTC',
      exercises: [],
      selected_exercise_id: null,
      points: [],
      peak_weight_kg: '0.0',
      peak_reps: 0,
    })
    const sp = await fetchStrengthProgress()
    expect(sp.exercises).toEqual([])
    expect(sp.trend).toBeNull()
  })
})
