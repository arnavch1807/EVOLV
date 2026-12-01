import { FOOD_UNITS, MEAL_CATEGORIES } from '../data/sampleFoods'
import type {
  FoodEntry,
  FoodUnit,
  MealCategory,
  MealRecord,
  NutritionTargets,
} from '../types/nutrition'

const MEALS_STORAGE_KEY = 'evolv_nutrition_meals_v1'
const TARGETS_STORAGE_KEY = 'evolv_nutrition_targets_v1'

const VALID_UNITS = new Set<string>(FOOD_UNITS.map((u) => u.value))
const VALID_CATEGORIES = new Set<string>(MEAL_CATEGORIES)

function isValidFoodEntry(item: unknown): item is FoodEntry {
  if (typeof item !== 'object' || item === null) {
    return false
  }
  const f = item as Record<string, unknown>
  return (
    typeof f.id === 'string' &&
    f.id.length > 0 &&
    typeof f.name === 'string' &&
    f.name.trim().length > 0 &&
    typeof f.quantity === 'number' &&
    Number.isFinite(f.quantity) &&
    f.quantity > 0 &&
    typeof f.unit === 'string' &&
    VALID_UNITS.has(f.unit) &&
    typeof f.calories === 'number' &&
    Number.isFinite(f.calories) &&
    f.calories >= 0 &&
    typeof f.proteinGrams === 'number' &&
    Number.isFinite(f.proteinGrams) &&
    f.proteinGrams >= 0 &&
    typeof f.carbsGrams === 'number' &&
    Number.isFinite(f.carbsGrams) &&
    f.carbsGrams >= 0 &&
    typeof f.fatsGrams === 'number' &&
    Number.isFinite(f.fatsGrams) &&
    f.fatsGrams >= 0
  )
}

function sanitizeMealRecord(item: unknown): MealRecord | null {
  if (typeof item !== 'object' || item === null) {
    return null
  }
  const m = item as Record<string, unknown>
  if (
    typeof m.id !== 'string' ||
    m.id.length === 0 ||
    typeof m.category !== 'string' ||
    !VALID_CATEGORIES.has(m.category) ||
    typeof m.date !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}$/.test(m.date) ||
    typeof m.timestamp !== 'string' ||
    !Array.isArray(m.foods)
  ) {
    return null
  }

  const validFoods = m.foods.filter(isValidFoodEntry)
  return {
    id: m.id,
    category: m.category as MealCategory,
    date: m.date,
    timestamp: m.timestamp,
    foods: validFoods,
    ...(typeof m.notes === 'string' && m.notes.trim()
      ? { notes: m.notes.trim() }
      : {}),
  }
}

export function loadMeals(): MealRecord[] {
  try {
    const raw = window.localStorage.getItem(MEALS_STORAGE_KEY)
    if (!raw) {
      return []
    }
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) {
      return []
    }
    const meals: MealRecord[] = []
    for (const item of parsed) {
      const clean = sanitizeMealRecord(item)
      if (clean) {
        meals.push(clean)
      }
    }
    return meals
  } catch {
    return []
  }
}

export function saveMeals(meals: MealRecord[]): void {
  try {
    window.localStorage.setItem(MEALS_STORAGE_KEY, JSON.stringify(meals))
  } catch {
    // Ignore storage quota or private-mode errors safely.
  }
}

export function loadNutritionTargets(): NutritionTargets {
  try {
    const raw = window.localStorage.getItem(TARGETS_STORAGE_KEY)
    if (!raw) {
      return {}
    }
    const parsed: unknown = JSON.parse(raw)
    if (typeof parsed !== 'object' || parsed === null) {
      return {}
    }
    const obj = parsed as Record<string, unknown>
    const targets: NutritionTargets = {}
    const keys: Array<keyof NutritionTargets> = [
      'calories',
      'proteinGrams',
      'carbsGrams',
      'fatsGrams',
    ]
    for (const key of keys) {
      const val = obj[key]
      if (typeof val === 'number' && Number.isFinite(val) && val > 0) {
        targets[key] = val
      }
    }
    return targets
  } catch {
    return {}
  }
}

export function saveNutritionTargets(targets: NutritionTargets): void {
  try {
    window.localStorage.setItem(TARGETS_STORAGE_KEY, JSON.stringify(targets))
  } catch {
    // Ignore storage quota or private-mode errors safely.
  }
}

export function getRecentFoods(
  meals: MealRecord[],
  limit = 6
): FoodEntry[] {
  const seen = new Set<string>()
  const recent: FoodEntry[] = []

  const sortedMeals = [...meals].sort((a, b) =>
    b.timestamp.localeCompare(a.timestamp)
  )

  for (const meal of sortedMeals) {
    for (let i = meal.foods.length - 1; i >= 0; i -= 1) {
      const food = meal.foods[i]
      const key = `${food.name.trim().toLowerCase()}::${food.unit as FoodUnit}`
      if (!seen.has(key)) {
        seen.add(key)
        recent.push(food)
        if (recent.length >= limit) {
          return recent
        }
      }
    }
  }

  return recent
}
