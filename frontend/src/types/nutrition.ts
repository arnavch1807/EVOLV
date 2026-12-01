export type FoodUnit = 'g' | 'ml' | 'serving' | 'piece'

export type MealCategory = 'Breakfast' | 'Lunch' | 'Dinner' | 'Snacks'

export interface FoodEntry {
  id: string
  name: string
  quantity: number
  unit: FoodUnit
  calories: number
  proteinGrams: number
  carbsGrams: number
  fatsGrams: number
  notes?: string
}

export interface MealRecord {
  id: string
  category: MealCategory
  date: string
  timestamp: string
  foods: FoodEntry[]
  notes?: string
}

export interface NutritionTargets {
  calories?: number
  proteinGrams?: number
  carbsGrams?: number
  fatsGrams?: number
}

export interface MacroTotals {
  calories: number
  proteinGrams: number
  carbsGrams: number
  fatsGrams: number
}

export interface TargetProgress {
  consumed: number
  target: number | null
  remaining: number | null
  overBy: number
  percent: number
  exceeded: boolean
  hasTarget: boolean
}

export interface SampleFoodDefinition {
  id: string
  name: string
  defaultQuantity: number
  unit: FoodUnit
  calories: number
  proteinGrams: number
  carbsGrams: number
  fatsGrams: number
}
