import { apiRequest } from '../apiClient'
import type {
  FoodEntry,
  FoodUnit,
  MacroTotals,
  MealCategory,
  MealRecord,
  NutritionTargets,
} from '../../types/nutrition'

export interface BackendMealEntryDto {
  id: string
  meal_id: string
  food_name: string
  quantity: string | number
  quantity_unit: FoodUnit
  calories: string | number
  protein: string | number
  carbohydrates: string | number
  fats: string | number
  notes: string | null
  xp_awarded?: boolean
  xp_amount?: number
  xp_event_key?: string | null
}

export interface BackendMacroTotalsDto {
  calories: string | number
  protein: string | number
  carbohydrates: string | number
  fats: string | number
}

export interface BackendMealDto {
  id: string
  category: MealCategory
  meal_date: string
  logged_at: string
  notes: string | null
  entries: BackendMealEntryDto[]
  totals: BackendMacroTotalsDto
  xp_awarded?: boolean
  xp_amount?: number
  xp_event_key?: string | null
}

export interface BackendDailyMealsResponse {
  meal_date: string
  meals: BackendMealDto[]
  daily_totals: BackendMacroTotalsDto
}

export interface BackendNutritionTargetDto {
  daily_calories: string | number | null
  protein_target: string | number | null
  carbohydrates_target: string | number | null
  fats_target: string | number | null
  has_targets: boolean
}

export interface MealXpAwardInfo {
  xpAwarded: boolean
  xpAmount: number
  xpEventKey: string | null
}

function toNum(val: string | number | null | undefined): number {
  if (val === null || val === undefined) {
    return 0
  }
  const parsed = typeof val === 'number' ? val : Number(val)
  return Number.isFinite(parsed) ? parsed : 0
}

function toOptionalNum(
  val: string | number | null | undefined
): number | undefined {
  if (val === null || val === undefined) {
    return undefined
  }
  const parsed = typeof val === 'number' ? val : Number(val)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined
}

function roundTwo(val: number): string {
  return (Math.round(val * 100) / 100).toFixed(2)
}

export function mapMealEntry(dto: BackendMealEntryDto): FoodEntry {
  return {
    id: dto.id,
    name: dto.food_name,
    quantity: toNum(dto.quantity),
    unit: dto.quantity_unit,
    calories: toNum(dto.calories),
    proteinGrams: toNum(dto.protein),
    carbsGrams: toNum(dto.carbohydrates),
    fatsGrams: toNum(dto.fats),
    ...(dto.notes ? { notes: dto.notes } : {}),
  }
}

export function mapMeal(dto: BackendMealDto): MealRecord {
  return {
    id: dto.id,
    category: dto.category,
    date: dto.meal_date,
    timestamp: dto.logged_at,
    foods: dto.entries.map(mapMealEntry),
    ...(dto.notes ? { notes: dto.notes } : {}),
  }
}

export function mapMacroTotals(dto: BackendMacroTotalsDto): MacroTotals {
  return {
    calories: toNum(dto.calories),
    proteinGrams: toNum(dto.protein),
    carbsGrams: toNum(dto.carbohydrates),
    fatsGrams: toNum(dto.fats),
  }
}

export function mapNutritionTargets(
  dto: BackendNutritionTargetDto
): NutritionTargets {
  return {
    calories: toOptionalNum(dto.daily_calories),
    proteinGrams: toOptionalNum(dto.protein_target),
    carbsGrams: toOptionalNum(dto.carbohydrates_target),
    fatsGrams: toOptionalNum(dto.fats_target),
  }
}

export async function fetchMealsByDate(
  mealDate: string,
  signal?: AbortSignal
): Promise<{ mealDate: string; meals: MealRecord[]; dailyTotals: MacroTotals }> {
  const data = await apiRequest<BackendDailyMealsResponse>('/nutrition/meals', {
    params: { meal_date: mealDate },
    signal,
  })
  return {
    mealDate: data.meal_date,
    meals: data.meals.map(mapMeal),
    dailyTotals: mapMacroTotals(data.daily_totals),
  }
}

function toEntryPayload(entry: Omit<FoodEntry, 'id'>) {
  return {
    food_name: entry.name,
    quantity: roundTwo(entry.quantity),
    quantity_unit: entry.unit,
    calories: roundTwo(entry.calories),
    protein: roundTwo(entry.proteinGrams),
    carbohydrates: roundTwo(entry.carbsGrams),
    fats: roundTwo(entry.fatsGrams),
    notes: entry.notes?.trim() ? entry.notes.trim() : null,
  }
}

export async function createMeal(payload: {
  category: MealCategory
  mealDate: string
  notes?: string | null
  entries?: Array<Omit<FoodEntry, 'id'>>
}): Promise<{ meal: MealRecord; xpAward: MealXpAwardInfo }> {
  const data = await apiRequest<BackendMealDto>('/nutrition/meals', {
    method: 'POST',
    body: {
      category: payload.category,
      meal_date: payload.mealDate,
      notes: payload.notes ?? null,
      entries: (payload.entries ?? []).map(toEntryPayload),
    },
  })
  return {
    meal: mapMeal(data),
    xpAward: {
      xpAwarded: Boolean(data.xp_awarded),
      xpAmount: data.xp_amount ?? 0,
      xpEventKey: data.xp_event_key ?? null,
    },
  }
}

export async function addMealEntry(
  mealId: string,
  entry: Omit<FoodEntry, 'id'>
): Promise<{ entry: FoodEntry; xpAward: MealXpAwardInfo }> {
  const data = await apiRequest<BackendMealEntryDto>(
    `/nutrition/meals/${mealId}/entries`,
    {
      method: 'POST',
      body: toEntryPayload(entry),
    }
  )
  return {
    entry: mapMealEntry(data),
    xpAward: {
      xpAwarded: Boolean(data.xp_awarded),
      xpAmount: data.xp_amount ?? 0,
      xpEventKey: data.xp_event_key ?? null,
    },
  }
}

export async function updateMealEntry(
  mealId: string,
  entryId: string,
  entry: Omit<FoodEntry, 'id'>
): Promise<FoodEntry> {
  const data = await apiRequest<BackendMealEntryDto>(
    `/nutrition/meals/${mealId}/entries/${entryId}`,
    {
      method: 'PATCH',
      body: toEntryPayload(entry),
    }
  )
  return mapMealEntry(data)
}

export async function deleteMealEntry(
  mealId: string,
  entryId: string
): Promise<void> {
  await apiRequest<void>(`/nutrition/meals/${mealId}/entries/${entryId}`, {
    method: 'DELETE',
  })
}

export async function deleteMeal(mealId: string): Promise<void> {
  await apiRequest<void>(`/nutrition/meals/${mealId}`, {
    method: 'DELETE',
  })
}

export async function fetchNutritionTargets(
  signal?: AbortSignal
): Promise<NutritionTargets> {
  const data = await apiRequest<BackendNutritionTargetDto>(
    '/nutrition/targets',
    { signal }
  )
  return mapNutritionTargets(data)
}

export async function upsertNutritionTargets(
  targets: NutritionTargets
): Promise<NutritionTargets> {
  const data = await apiRequest<BackendNutritionTargetDto>(
    '/nutrition/targets',
    {
      method: 'PUT',
      body: {
        daily_calories:
          targets.calories !== undefined ? roundTwo(targets.calories) : null,
        protein_target:
          targets.proteinGrams !== undefined
            ? roundTwo(targets.proteinGrams)
            : null,
        carbohydrates_target:
          targets.carbsGrams !== undefined
            ? roundTwo(targets.carbsGrams)
            : null,
        fats_target:
          targets.fatsGrams !== undefined ? roundTwo(targets.fatsGrams) : null,
      },
    }
  )
  return mapNutritionTargets(data)
}
