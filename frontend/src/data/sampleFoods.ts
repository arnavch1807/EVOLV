import type {
  FoodUnit,
  MealCategory,
  SampleFoodDefinition,
} from '../types/nutrition'

export const MEAL_CATEGORIES: readonly MealCategory[] = [
  'Breakfast',
  'Lunch',
  'Dinner',
  'Snacks',
] as const

export const FOOD_UNITS: readonly { value: FoodUnit; label: string }[] = [
  { value: 'g', label: 'Grams (g)' },
  { value: 'ml', label: 'Millilitres (ml)' },
  { value: 'serving', label: 'Serving' },
  { value: 'piece', label: 'Piece' },
] as const

/**
 * Clearly labelled sample food catalogue for quick-entry convenience.
 * Values are illustrative only and never auto-applied without user selection.
 */
export const SAMPLE_FOODS: readonly SampleFoodDefinition[] = [
  {
    id: 'sample-chicken-breast',
    name: 'Chicken Breast (Cooked)',
    defaultQuantity: 150,
    unit: 'g',
    calories: 248,
    proteinGrams: 46.5,
    carbsGrams: 0,
    fatsGrams: 5.4,
  },
  {
    id: 'sample-boiled-eggs',
    name: 'Whole Eggs',
    defaultQuantity: 2,
    unit: 'piece',
    calories: 144,
    proteinGrams: 12.6,
    carbsGrams: 0.8,
    fatsGrams: 9.6,
  },
  {
    id: 'sample-rolled-oats',
    name: 'Rolled Oats',
    defaultQuantity: 60,
    unit: 'g',
    calories: 230,
    proteinGrams: 8,
    carbsGrams: 40,
    fatsGrams: 4.2,
  },
  {
    id: 'sample-whey-scoop',
    name: 'Whey Protein Isolate',
    defaultQuantity: 1,
    unit: 'serving',
    calories: 120,
    proteinGrams: 25,
    carbsGrams: 2,
    fatsGrams: 1,
  },
  {
    id: 'sample-cooked-rice',
    name: 'Cooked White Rice',
    defaultQuantity: 150,
    unit: 'g',
    calories: 195,
    proteinGrams: 4,
    carbsGrams: 42,
    fatsGrams: 0.4,
  },
  {
    id: 'sample-greek-yogurt',
    name: 'Plain Greek Yogurt',
    defaultQuantity: 150,
    unit: 'g',
    calories: 90,
    proteinGrams: 15,
    carbsGrams: 5.5,
    fatsGrams: 0.5,
  },
  {
    id: 'sample-milk',
    name: 'Low-Fat Milk',
    defaultQuantity: 250,
    unit: 'ml',
    calories: 110,
    proteinGrams: 8.5,
    carbsGrams: 12,
    fatsGrams: 2.5,
  },
  {
    id: 'sample-banana',
    name: 'Banana (Medium)',
    defaultQuantity: 1,
    unit: 'piece',
    calories: 105,
    proteinGrams: 1.3,
    carbsGrams: 27,
    fatsGrams: 0.4,
  },
] as const
