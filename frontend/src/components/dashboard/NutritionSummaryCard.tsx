import type { NutritionSummary } from '../../types/evolv'
import { ProgressBar, type ProgressTone } from '../ui/ProgressBar'
import './NutritionSummaryCard.css'

export interface NutritionSummaryCardProps {
  nutrition: NutritionSummary
}

interface MacroRow {
  label: string
  consumed: number
  target: number
  tone: ProgressTone
}

function getSafePercent(value: number, target: number): number {
  if (!Number.isFinite(target) || target <= 0 || !Number.isFinite(value)) {
    return 0
  }
  return Math.round(Math.max(0, (value / target) * 100))
}

/**
 * Open nutrition performance panel displaying daily calories and macro targets.
 */
export function NutritionSummaryCard({ nutrition }: NutritionSummaryCardProps) {
  const safeCalories = Number.isFinite(nutrition.caloriesConsumed)
    ? Math.max(0, nutrition.caloriesConsumed)
    : 0
  const safeCalorieTarget = Number.isFinite(nutrition.calorieTarget)
    ? Math.max(0, nutrition.calorieTarget)
    : 0
  const remainingCalories = Math.max(0, safeCalorieTarget - safeCalories)
  const caloriePercent = getSafePercent(safeCalories, safeCalorieTarget)

  const macros: MacroRow[] = [
    {
      label: 'Protein',
      consumed: nutrition.proteinGrams,
      target: nutrition.proteinTarget,
      tone: 'protein',
    },
    {
      label: 'Carbs',
      consumed: nutrition.carbsGrams,
      target: nutrition.carbsTarget,
      tone: 'carbs',
    },
    {
      label: 'Fats',
      consumed: nutrition.fatsGrams,
      target: nutrition.fatsTarget,
      tone: 'fats',
    },
  ]

  return (
    <section
      className="evolv-nutrition"
      aria-label="Nutrition performance summary"
    >
      <div className="evolv-nutrition__header">
        <div>
          <p className="evolv-kicker">Nutrition Performance</p>
          <div className="evolv-nutrition__calorie-line evolv-tabular">
            <strong className="evolv-nutrition__calorie-value">
              {safeCalories.toLocaleString()}
            </strong>
            <span className="evolv-nutrition__calorie-target">
              / {safeCalorieTarget.toLocaleString()} kcal
            </span>
          </div>
        </div>

        <div className="evolv-nutrition__remaining-block evolv-tabular">
          <span className="evolv-kicker">Remaining</span>
          <strong className="evolv-nutrition__remaining-value">
            {remainingCalories.toLocaleString()} kcal
          </strong>
          <span className="evolv-nutrition__calorie-pct">
            {caloriePercent}% of target
          </span>
        </div>
      </div>

      <ProgressBar
        value={safeCalories}
        max={safeCalorieTarget}
        label="Daily calorie intake"
        tone="calories"
      />

      <div
        className="evolv-nutrition__macros"
        aria-label="Macronutrient breakdown"
      >
        {macros.map((macro) => {
          const safeValue = Number.isFinite(macro.consumed)
            ? Math.max(0, macro.consumed)
            : 0
          const safeTarget = Number.isFinite(macro.target)
            ? Math.max(0, macro.target)
            : 0
          const macroPercent = getSafePercent(safeValue, safeTarget)

          return (
            <div key={macro.label} className="evolv-nutrition__macro">
              <div className="evolv-nutrition__macro-top">
                <span className="evolv-kicker">{macro.label}</span>
                <span className="evolv-nutrition__macro-pct evolv-tabular">
                  {macroPercent}%
                </span>
              </div>
              <div className="evolv-nutrition__macro-numbers evolv-tabular">
                <strong>{safeValue}g</strong>
                <span>/ {safeTarget}g</span>
              </div>
              <ProgressBar
                value={safeValue}
                max={safeTarget}
                label={`${macro.label} intake`}
                tone={macro.tone}
              />
            </div>
          )
        })}
      </div>
    </section>
  )
}
