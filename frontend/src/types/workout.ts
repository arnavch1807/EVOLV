export type MuscleGroup =
  | 'Chest'
  | 'Back'
  | 'Shoulders'
  | 'Biceps'
  | 'Triceps'
  | 'Legs'
  | 'Core'

export interface ExerciseDefinition {
  id: string
  name: string
  muscleGroup: MuscleGroup
  isBodyweight?: boolean
}

export interface WorkoutSet {
  id: string
  setNumber: number
  reps: number
  weightKg: number
  completed: boolean
}

export interface WorkoutExercise {
  id: string
  exerciseId: string
  name: string
  muscleGroup: MuscleGroup
  isBodyweight: boolean
  sets: WorkoutSet[]
}

export interface ActiveWorkoutSession {
  id: string
  title: string
  startedAt: string
  exercises: WorkoutExercise[]
}

export interface CompletedWorkout {
  id: string
  title: string
  startedAt: string
  completedAt: string
  durationSeconds: number
  exercises: WorkoutExercise[]
  totalSets: number
  completedSets: number
  totalVolumeKg: number
}
