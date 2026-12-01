import { calculateTargetProgress } from '../../services/nutritionEngine'
import type { MacroTotals, NutritionTargets } from '../../types/nutrition'
import { ProgressBar, type ProgressTone } from '../ui/ProgressBar'
import './DailyNutritionOverview.css'

export interface DailyNutritionOverviewProps {
  totals: MacroTotals
  targets: NutritionTargets
  onOpenTargets: () => void
}

interface MetricRowConfig {
  key: keyof MacroTotals
  label: string
  unit: string
  tone: ProgressTone
  consumed: number
  target?: number
}

/**
 * V2 Daily nutrition overview with calorie anchor and structured macro telemetry.
 */
export function DailyNutritionOverview({
  totals,
  targets,
  onOpenTargets,
}: DailyNutritionOverviewProps) {
  const calorieProgress = calculateTargetProgress(
    totals.calories,
    targets.calories
  )

  const macros: MetricRowConfig[] = [
    {
      key: 'proteinGrams',
      label: 'Protein',
      unit: 'g',
      tone: 'protein',
      consumed: totals.proteinGrams,
      target: targets.proteinGrams,
    },
    {
      key: 'carbsGrams',
      label: 'Carbohydrates',
      unit: 'g',
      tone: 'carbs',
      consumed: totals.carbsGrams,
      target: targets.carbsGrams,
    },
    {
      key: 'fatsGrams',
      label: 'Fat',
      unit: 'g',
      tone: 'fats',
      consumed: totals.fatsGrams,
      target: targets.fatsGrams,
    },
  ]

  return (
    <section
      className="evolv-nut-overview"
      aria-label="Daily nutrition overview"
    >
      <div className="evolv-nut-overview__calorie-block">
        <div className="evolv-nut-overview__head">
          <div>
            <p className="evolv-kicker">Daily Energy</p>
            <div className="evolv-nut-overview__cal-line evolv-tabular">
              <strong className="evolv-nut-overview__cal-val">
                {totals.calories.toLocaleString()}
              </strong>
              <span className="evolv-nut-overview__cal-unit">
                {calorieProgress.hasTarget && calorieProgress.target !== null
                  ? `/ ${calorieProgress.target.toLocaleString()} kcal`
                  : 'kcal'}
              </span>
            </div>
          </div>

          <div className="evolv-nut-overview__status evolv-tabular">
            {calorieProgress.hasTarget ? (
              calorieProgress.exceeded ? (
                <span className="evolv-nut-overview__status-text evolv-nut-overview__status-text--over">
                  Exceeded by {calorieProgress.overBy.toLocaleString()} kcal
                </span>
              ) : (
                <span className="evolv-nut-overview__status-text">
                  {calorieProgress.remaining?.toLocaleString()} kcal remaining ·{' '}
                  {calorieProgress.percent}%
                </span>
              )
            ) : (
              <button
                type="button"
                className="evolv-nut-overview__set-link"
                onClick={onOpenTargets}
              >
                + Configure calorie target
              </button>
            )}
          </div>
        </div>

        {calorieProgress.hasTarget && calorieProgress.target !== null && (
          <ProgressBar
            value={calorieProgress.consumed}
            max={calorieProgress.target}
            label="Daily calorie intake"
            tone="calories"
          />
        )}
      </div>

      <div
        className="evolv-nut-overview__macros"
        aria-label="Daily macronutrients"
      >
        {macros.map((macro) => {
          const progress = calculateTargetProgress(macro.consumed, macro.target)

          return (
            <div
              key={macro.key}
              className={`evolv-nut-overview__macro evolv-nut-overview__macro--${macro.tone}`}
            >
              <div className="evolv-nut-overview__macro-top">
                <span className="evolv-nut-overview__macro-label">
                  {macro.label}
                </span>
                {progress.hasTarget ? (
                  <span
                    className={
                      progress.exceeded
                        ? 'evolv-nut-overview__macro-badge evolv-nut-overview__macro-badge--over evolv-tabular'
                        : 'evolv-nut-overview__macro-badge evolv-tabular'
                    }
                  >
                    {progress.exceeded
                      ? `Exceeded by ${progress.overBy}${macro.unit}`
                      : `${progress.remaining}${macro.unit} left (${progress.percent}%)`}
                  </span>
                ) : (
                  <span className="evolv-nut-overview__no-target">
                    No target configured
                  </span>
                )}
              </div>

              <div className="evolv-nut-overview__macro-nums evolv-tabular">
                <strong>
                  {macro.consumed}
                  {macro.unit}
                </strong>
                {progress.hasTarget && progress.target !== null && (
                  <span>
                    / {progress.target}
                    {macro.unit}
                  </span>
                )}
              </div>

              {progress.hasTarget && progress.target !== null && (
                <ProgressBar
                  value={progress.consumed}
                  max={progress.target}
                  label={`${macro.label} intake`}
                  tone={macro.tone}
                />
              )}
            </div>
          )
        })}
      </div>
    </section>
  )
}
