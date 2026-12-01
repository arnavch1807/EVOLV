import { useState } from 'react'
import { MEAL_CATEGORIES } from '../../data/sampleFoods'
import { calculateMealTotals } from '../../services/nutritionEngine'
import type { FoodEntry, MealCategory, MealRecord } from '../../types/nutrition'
import './MealTimeline.css'

export interface MealTimelineProps {
  meals: MealRecord[]
  onAddFood: (category: MealCategory) => void
  onEditFood: (category: MealCategory, food: FoodEntry) => void
  onRemoveFood: (mealId: string, foodId: string) => void
}

/**
 * V2 Editorial meal timeline distinguishing logged meals from quiet empty slots.
 */
export function MealTimeline({
  meals,
  onAddFood,
  onEditFood,
  onRemoveFood,
}: MealTimelineProps) {
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({})

  const toggleCollapse = (category: MealCategory) => {
    setCollapsed((prev) => ({ ...prev, [category]: !prev[category] }))
  }

  return (
    <section className="evolv-timeline" aria-label="Meal timeline">
      <div className="evolv-timeline__header">
        <div>
          <p className="evolv-kicker">Daily Intake</p>
          <h2 className="evolv-timeline__heading">Meal Timeline</h2>
        </div>
      </div>

      <div className="evolv-timeline__groups">
        {MEAL_CATEGORIES.map((category, index) => {
          const meal = meals.find((m) => m.category === category)
          const foods = meal ? meal.foods : []
          const hasFoods = foods.length > 0
          const isCollapsed = Boolean(collapsed[category])
          const totals = meal
            ? calculateMealTotals(meal)
            : { calories: 0, proteinGrams: 0, carbsGrams: 0, fatsGrams: 0 }

          return (
            <section
              key={category}
              className={
                hasFoods ? 'evolv-meal evolv-meal--active' : 'evolv-meal'
              }
              aria-label={`${category} meal section`}
            >
              <header className="evolv-meal__head">
                <div className="evolv-meal__identity">
                  <span
                    className={
                      hasFoods
                        ? 'evolv-meal__index evolv-meal__index--active evolv-tabular'
                        : 'evolv-meal__index evolv-tabular'
                    }
                  >
                    {String(index + 1).padStart(2, '0')}
                  </span>

                  <div>
                    <div className="evolv-meal__title-row">
                      <h3 className="evolv-meal__name">{category}</h3>
                      {hasFoods ? (
                        <span className="evolv-meal__count evolv-tabular">
                          {foods.length} {foods.length === 1 ? 'item' : 'items'}
                        </span>
                      ) : (
                        <span className="evolv-meal__empty-inline">
                          No entries logged
                        </span>
                      )}
                    </div>

                    {hasFoods && (
                      <p className="evolv-meal__macros evolv-tabular">
                        <span className="evolv-meal__cal">
                          {totals.calories.toLocaleString()} kcal
                        </span>
                        <span>· Protein {totals.proteinGrams}g</span>
                        <span>· Carbs {totals.carbsGrams}g</span>
                        <span>· Fat {totals.fatsGrams}g</span>
                      </p>
                    )}
                  </div>
                </div>

                <div className="evolv-meal__head-actions">
                  {hasFoods && (
                    <button
                      type="button"
                      className="evolv-meal__toggle-btn"
                      aria-expanded={!isCollapsed}
                      onClick={() => toggleCollapse(category)}
                    >
                      {isCollapsed ? 'Show' : 'Hide'}
                    </button>
                  )}
                  <button
                    type="button"
                    className="evolv-meal__add-btn"
                    onClick={() => onAddFood(category)}
                  >
                    + Add Food
                  </button>
                </div>
              </header>

              {hasFoods && !isCollapsed && (
                <ul
                  className="evolv-meal__foods"
                  aria-label={`${category} food entries`}
                >
                  {foods.map((food) => (
                    <li key={food.id} className="evolv-food-row">
                      <div className="evolv-food-row__main">
                        <div className="evolv-food-row__title-line">
                          <strong className="evolv-food-row__name">
                            {food.name}
                          </strong>
                          <span className="evolv-food-row__qty evolv-tabular">
                            {food.quantity} {food.unit}
                          </span>
                        </div>
                        <p className="evolv-food-row__macros evolv-tabular">
                          <span className="evolv-food-row__cal">
                            {food.calories} kcal
                          </span>
                          <span className="evolv-food-row__macro-p">
                            P {food.proteinGrams}g
                          </span>
                          <span className="evolv-food-row__macro-c">
                            C {food.carbsGrams}g
                          </span>
                          <span className="evolv-food-row__macro-f">
                            F {food.fatsGrams}g
                          </span>
                        </p>
                        {food.notes && (
                          <p className="evolv-food-row__notes">{food.notes}</p>
                        )}
                      </div>

                      <div className="evolv-food-row__actions">
                        <button
                          type="button"
                          className="evolv-food-row__btn"
                          aria-label={`Edit ${food.name}`}
                          onClick={() => onEditFood(category, food)}
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          className="evolv-food-row__btn evolv-food-row__btn--del"
                          aria-label={`Remove ${food.name}`}
                          onClick={() =>
                            meal && onRemoveFood(meal.id, food.id)
                          }
                        >
                          ×
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          )
        })}
      </div>
    </section>
  )
}
