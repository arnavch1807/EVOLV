import type { ExerciseDefinition, MuscleGroup } from '../types/workout'

export const MUSCLE_GROUPS: readonly MuscleGroup[] = [
  'Chest',
  'Back',
  'Shoulders',
  'Biceps',
  'Triceps',
  'Legs',
  'Core',
] as const

export const EXERCISE_CATALOGUE: readonly ExerciseDefinition[] = [
  // Chest
  { id: 'chest-barbell-bench', name: 'Barbell Bench Press', muscleGroup: 'Chest' },
  { id: 'chest-incline-db', name: 'Incline Dumbbell Press', muscleGroup: 'Chest' },
  { id: 'chest-cable-fly', name: 'Cable Chest Fly', muscleGroup: 'Chest' },
  { id: 'chest-push-up', name: 'Push-Up', muscleGroup: 'Chest', isBodyweight: true },

  // Back
  { id: 'back-pull-up', name: 'Pull-Up', muscleGroup: 'Back', isBodyweight: true },
  { id: 'back-barbell-row', name: 'Barbell Bent-Over Row', muscleGroup: 'Back' },
  { id: 'back-lat-pulldown', name: 'Lat Pulldown', muscleGroup: 'Back' },
  { id: 'back-seated-row', name: 'Seated Cable Row', muscleGroup: 'Back' },

  // Shoulders
  { id: 'shoulders-ohp', name: 'Overhead Barbell Press', muscleGroup: 'Shoulders' },
  { id: 'shoulders-db-press', name: 'Seated Dumbbell Press', muscleGroup: 'Shoulders' },
  { id: 'shoulders-lat-raise', name: 'Lateral Raise', muscleGroup: 'Shoulders' },
  { id: 'shoulders-face-pull', name: 'Face Pull', muscleGroup: 'Shoulders' },

  // Biceps
  { id: 'biceps-bb-curl', name: 'Barbell Curl', muscleGroup: 'Biceps' },
  { id: 'biceps-incline-db', name: 'Incline Dumbbell Curl', muscleGroup: 'Biceps' },
  { id: 'biceps-hammer-curl', name: 'Hammer Curl', muscleGroup: 'Biceps' },

  // Triceps
  { id: 'triceps-pushdown', name: 'Cable Triceps Pushdown', muscleGroup: 'Triceps' },
  { id: 'triceps-skullcrusher', name: 'EZ-Bar Skullcrusher', muscleGroup: 'Triceps' },
  { id: 'triceps-dip', name: 'Parallel Bar Dip', muscleGroup: 'Triceps', isBodyweight: true },

  // Legs
  { id: 'legs-back-squat', name: 'Barbell Back Squat', muscleGroup: 'Legs' },
  { id: 'legs-rdl', name: 'Romanian Deadlift', muscleGroup: 'Legs' },
  { id: 'legs-leg-press', name: 'Leg Press', muscleGroup: 'Legs' },
  { id: 'legs-walking-lunge', name: 'Walking Lunge', muscleGroup: 'Legs' },
  { id: 'legs-calf-raise', name: 'Standing Calf Raise', muscleGroup: 'Legs' },

  // Core
  { id: 'core-hanging-leg-raise', name: 'Hanging Leg Raise', muscleGroup: 'Core', isBodyweight: true },
  { id: 'core-cable-crunch', name: 'Cable Crunch', muscleGroup: 'Core' },
  { id: 'core-ab-wheel', name: 'Ab Wheel Rollout', muscleGroup: 'Core', isBodyweight: true },
] as const
