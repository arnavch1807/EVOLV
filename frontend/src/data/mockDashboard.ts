import type { DashboardSummary } from '../types/evolv'

/**
 * Sample dashboard data used for Phase 1 UI development before connecting
 * the FastAPI + PostgreSQL backend.
 */
export const MOCK_DASHBOARD_DATA: DashboardSummary = {
  user: {
    username: 'Arnav',
    level: 8,
    rank: 'Rising Warrior',
    totalXp: 2450,
    currentLevelXp: 450,
    nextLevelXp: 1000,
  },
  dailyOverview: {
    workoutCompleted: true,
    workoutsPlanned: 1,
    caloriesConsumed: 1980,
    calorieTarget: 2400,
  },
  nutrition: {
    caloriesConsumed: 1980,
    calorieTarget: 2400,
    proteinGrams: 148,
    proteinTarget: 175,
    carbsGrams: 215,
    carbsTarget: 270,
    fatsGrams: 58,
    fatsTarget: 70,
  },
  workoutProgress: [
    { date: '2026-11-23', totalVolumeKg: 4200 },
    { date: '2026-11-24', totalVolumeKg: 0 },
    { date: '2026-11-25', totalVolumeKg: 5150 },
    { date: '2026-11-26', totalVolumeKg: 4680 },
    { date: '2026-11-27', totalVolumeKg: 0 },
    { date: '2026-11-28', totalVolumeKg: 5420 },
    { date: '2026-11-29', totalVolumeKg: 4950 },
  ],
  nutritionProgress: [
    { date: '2026-11-23', caloriesConsumed: 2320, proteinGrams: 168 },
    { date: '2026-11-24', caloriesConsumed: 2180, proteinGrams: 155 },
    { date: '2026-11-25', caloriesConsumed: 2410, proteinGrams: 176 },
    { date: '2026-11-26', caloriesConsumed: 2290, proteinGrams: 164 },
    { date: '2026-11-27', caloriesConsumed: 2050, proteinGrams: 142 },
    { date: '2026-11-28', caloriesConsumed: 2380, proteinGrams: 172 },
    { date: '2026-11-29', caloriesConsumed: 1980, proteinGrams: 148 },
  ],
  recentActivity: [
    {
      id: 1,
      type: 'workout',
      title: 'Upper Body Push & Core',
      date: '2026-11-29',
      xpEarned: 150,
    },
    {
      id: 2,
      type: 'meal',
      title: 'Grilled Chicken Rice Bowl',
      date: '2026-11-29',
      xpEarned: 35,
    },
    {
      id: 3,
      type: 'meal',
      title: 'Oats, Whey & Banana Shake',
      date: '2026-11-29',
      xpEarned: 25,
    },
    {
      id: 4,
      type: 'workout',
      title: 'Lower Body Strength',
      date: '2026-11-28',
      xpEarned: 175,
    },
    {
      id: 5,
      type: 'meal',
      title: 'Paneer & Quinoa Salad',
      date: '2026-11-28',
      xpEarned: 30,
    },
  ],
}
