import type {
  FoodEntry,
  FoodUnit,
  MacroTotals,
  MealRecord,
  NutritionTargets,
  TargetProgress,
} from '../types/nutrition'

export interface RawFoodInput {
  name: string
  quantity: string
  unit: FoodUnit
  calories: string
  proteinGrams: string
  carbsGrams: string
  fatsGrams: string
  notes: string
}

export interface RawTargetsInput {
  calories: string
  proteinGrams: string
  carbsGrams: string
  fatsGrams: string
}

export function roundMacro(value: number): number {
  if (!Number.isFinite(value)) {
    return 0
  }
  return Math.round(value * 10) / 10
}

export function formatLocalDateISO(date: Date): string {
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

export function getTodayLocalDate(): string {
  return formatLocalDateISO(new Date())
}

export function shiftLocalDate(isoDate: string, deltaDays: number): string {
  const parts = isoDate.split('-').map(Number)
  if (parts.length !== 3 || !parts.every(Number.isFinite)) {
    return getTodayLocalDate()
  }
  const [year, month, day] = parts
  const shifted = new Date(year, month - 1, day + deltaDays)
  return formatLocalDateISO(shifted)
}

export function formatDisplayDate(isoDate: string): string {
  const today = getTodayLocalDate()
  const yesterday = shiftLocalDate(today, -1)
  const parts = isoDate.split('-').map(Number)

  if (parts.length !== 3 || !parts.every(Number.isFinite)) {
    return isoDate
  }
  const [year, month, day] = parts
  const formatted = new Date(year, month - 1, day).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  })

  if (isoDate === today) {
    return `Today · ${formatted}`
  }
  if (isoDate === yesterday) {
    return `Yesterday · ${formatted}`
  }
  return formatted
}

export function calculateFoodTotals(food: FoodEntry): MacroTotals {
  return {
    calories: Number.isFinite(food.calories) ? Math.max(0, roundMacro(food.calories)) : 0,
    proteinGrams: Number.isFinite(food.proteinGrams)
      ? Math.max(0, roundMacro(food.proteinGrams))
      : 0,
    carbsGrams: Number.isFinite(food.carbsGrams)
      ? Math.max(0, roundMacro(food.carbsGrams))
      : 0,
    fatsGrams: Number.isFinite(food.fatsGrams)
      ? Math.max(0, roundMacro(food.fatsGrams))
      : 0,
  }
}

export function calculateMealTotals(meal: MealRecord): MacroTotals {
  let calories = 0
  let proteinGrams = 0
  let carbsGrams = 0
  let fatsGrams = 0

  for (const food of meal.foods) {
    const totals = calculateFoodTotals(food)
    calories += totals.calories
    proteinGrams += totals.proteinGrams
    carbsGrams += totals.carbsGrams
    fatsGrams += totals.fatsGrams
  }

  return {
    calories: roundMacro(calories),
    proteinGrams: roundMacro(proteinGrams),
    carbsGrams: roundMacro(carbsGrams),
    fatsGrams: roundMacro(fatsGrams),
  }
}

export function calculateDailyTotals(meals: MealRecord[]): MacroTotals {
  let calories = 0
  let proteinGrams = 0
  let carbsGrams = 0
  let fatsGrams = 0

  for (const meal of meals) {
    const mealTotals = calculateMealTotals(meal)
    calories += mealTotals.calories
    proteinGrams += mealTotals.proteinGrams
    carbsGrams += mealTotals.carbsGrams
    fatsGrams += mealTotals.fatsGrams
  }

  return {
    calories: roundMacro(calories),
    proteinGrams: roundMacro(proteinGrams),
    carbsGrams: roundMacro(carbsGrams),
    fatsGrams: roundMacro(fatsGrams),
  }
}

export function calculateTargetProgress(
  consumed: number,
  target?: number
): TargetProgress {
  const safeConsumed = Number.isFinite(consumed)
    ? Math.max(0, roundMacro(consumed))
    : 0
  const hasTarget =
    typeof target === 'number' && Number.isFinite(target) && target > 0

  if (!hasTarget) {
    return {
      consumed: safeConsumed,
      target: null,
      remaining: null,
      overBy: 0,
      percent: 0,
      exceeded: false,
      hasTarget: false,
    }
  }

  const safeTarget = roundMacro(target)
  const exceeded = safeConsumed > safeTarget
  const remaining = exceeded ? 0 : roundMacro(safeTarget - safeConsumed)
  const overBy = exceeded ? roundMacro(safeConsumed - safeTarget) : 0
  const percent = Math.round((safeConsumed / safeTarget) * 100)

  return {
    consumed: safeConsumed,
    target: safeTarget,
    remaining,
    overBy,
    percent,
    exceeded,
    hasTarget: true,
  }
}

function parseStrictNumber(raw: string): number | null {
  const trimmed = raw.trim()
  if (trimmed === '') {
    return null
  }
  const num = Number(trimmed)
  return Number.isFinite(num) ? num : null
}

export function validateFoodInput(
  raw: RawFoodInput
):
  | { valid: true; value: Omit<FoodEntry, 'id'> }
  | { valid: false; error: string } {
  const name = raw.name.trim()
  if (!name) {
    return { valid: false, error: 'Food name is required.' }
  }

  const quantity = parseStrictNumber(raw.quantity)
  if (quantity === null || quantity <= 0) {
    return { valid: false, error: 'Quantity must be a positive number.' }
  }

  const calories = parseStrictNumber(raw.calories)
  if (calories === null || calories < 0) {
    return { valid: false, error: 'Calories must be 0 or greater.' }
  }

  const proteinGrams = parseStrictNumber(raw.proteinGrams)
  if (proteinGrams === null || proteinGrams < 0) {
    return { valid: false, error: 'Protein must be 0 or greater.' }
  }

  const carbsGrams = parseStrictNumber(raw.carbsGrams)
  if (carbsGrams === null || carbsGrams < 0) {
    return { valid: false, error: 'Carbohydrates must be 0 or greater.' }
  }

  const fatsGrams = parseStrictNumber(raw.fatsGrams)
  if (fatsGrams === null || fatsGrams < 0) {
    return { valid: false, error: 'Fat must be 0 or greater.' }
  }

  const trimmedNotes = raw.notes.trim()

  return {
    valid: true,
    value: {
      name,
      quantity: roundMacro(quantity),
      unit: raw.unit,
      calories: roundMacro(calories),
      proteinGrams: roundMacro(proteinGrams),
      carbsGrams: roundMacro(carbsGrams),
      fatsGrams: roundMacro(fatsGrams),
      ...(trimmedNotes ? { notes: trimmedNotes } : {}),
    },
  }
}

export function validateTargetsInput(
  raw: RawTargetsInput
):
  | { valid: true; value: NutritionTargets }
  | { valid: false; error: string } {
  const fields: Array<{
    key: keyof NutritionTargets
    label: string
    raw: string
  }> = [
    { key: 'calories', label: 'Daily calories', raw: raw.calories },
    { key: 'proteinGrams', label: 'Protein target', raw: raw.proteinGrams },
    { key: 'carbsGrams', label: 'Carbohydrate target', raw: raw.carbsGrams },
    { key: 'fatsGrams', label: 'Fat target', raw: raw.fatsGrams },
  ]

  const result: NutritionTargets = {}

  for (const field of fields) {
    const trimmed = field.raw.trim()
    if (trimmed === '') {
      continue
    }
    const parsed = Number(trimmed)
    if (!Number.isFinite(parsed) || parsed <= 0) {
      return {
        valid: false,
        error: `${field.label} must be a positive number when provided.`,
      }
    }
    result[field.key] = roundMacro(parsed)
  }

  return { valid: true, value: result }
}
