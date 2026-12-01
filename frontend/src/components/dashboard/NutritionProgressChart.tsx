import type { NutritionProgress } from '../../types/evolv'
import './NutritionProgressChart.css'

export interface NutritionProgressChartProps {
  data: NutritionProgress[]
}

const VIEW_WIDTH = 560
const VIEW_HEIGHT = 240
const PADDING_TOP = 24
const PADDING_RIGHT = 50
const PADDING_BOTTOM = 38
const PADDING_LEFT = 52

const PLOT_WIDTH = VIEW_WIDTH - PADDING_LEFT - PADDING_RIGHT
const PLOT_HEIGHT = VIEW_HEIGHT - PADDING_TOP - PADDING_BOTTOM
const BASELINE_Y = PADDING_TOP + PLOT_HEIGHT

function formatShortDate(isoDate: string): string {
  const parts = isoDate.split('-').map(Number)
  if (parts.length === 3 && parts.every(Number.isFinite)) {
    const [year, month, day] = parts
    const date = new Date(year, month - 1, day)
    return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
  }
  return isoDate
}

function formatCalorieTick(kcal: number): string {
  if (kcal >= 1000) {
    const k = kcal / 1000
    return `${Number.isInteger(k) ? k : k.toFixed(1)}k`
  }
  return `${Math.round(kcal)}`
}

/**
 * Open seven-day dual-scale nutrition chart: calories (left axis) and protein (right axis).
 */
export function NutritionProgressChart({ data }: NutritionProgressChartProps) {
  if (data.length === 0) {
    return (
      <section
        className="evolv-nutrition-chart"
        aria-label="Nutrition analytics"
      >
        <div className="evolv-nutrition-chart__header">
          <div>
            <p className="evolv-kicker">Nutrition Analytics</p>
            <h2 className="evolv-nutrition-chart__heading">
              Intake Consistency
            </h2>
          </div>
        </div>
        <p className="evolv-nutrition-chart__empty">
          No nutrition progress data available yet.
        </p>
      </section>
    )
  }

  const sanitized = data.map((entry) => ({
    date: entry.date,
    dateLabel: formatShortDate(entry.date),
    calories: Number.isFinite(entry.caloriesConsumed)
      ? Math.max(0, entry.caloriesConsumed)
      : 0,
    protein: Number.isFinite(entry.proteinGrams)
      ? Math.max(0, entry.proteinGrams)
      : 0,
  }))

  const maxCalories = Math.max(...sanitized.map((d) => d.calories))
  const maxProtein = Math.max(...sanitized.map((d) => d.protein))
  const calYMax = maxCalories > 0 ? maxCalories : 2000
  const protYMax = maxProtein > 0 ? maxProtein : 100

  const avgCalories = Math.round(
    sanitized.reduce((sum, d) => sum + d.calories, 0) / sanitized.length
  )
  const avgProtein = Math.round(
    sanitized.reduce((sum, d) => sum + d.protein, 0) / sanitized.length
  )

  const slotWidth = PLOT_WIDTH / sanitized.length
  const barWidth = Math.min(28, slotWidth * 0.44)
  const yTicks = [0, 0.5, 1]

  const plotted = sanitized.map((entry, index) => {
    const centerX = PADDING_LEFT + slotWidth * index + slotWidth / 2
    const calHeight =
      entry.calories > 0
        ? Math.max(3, (entry.calories / calYMax) * PLOT_HEIGHT)
        : 0
    const calY = BASELINE_Y - calHeight
    const protY = BASELINE_Y - (entry.protein / protYMax) * PLOT_HEIGHT

    return {
      ...entry,
      centerX,
      barX: centerX - barWidth / 2,
      calHeight,
      calY,
      protY,
    }
  })

  const proteinLinePoints = plotted
    .map((point) => `${point.centerX},${point.protY}`)
    .join(' ')

  return (
    <section
      className="evolv-nutrition-chart"
      aria-label="Nutrition analytics"
    >
      <div className="evolv-nutrition-chart__header">
        <div>
          <p className="evolv-kicker">Nutrition Analytics</p>
          <h2 className="evolv-nutrition-chart__heading">
            Intake Consistency
          </h2>
        </div>

        <div className="evolv-nutrition-chart__kpis evolv-tabular">
          <div className="evolv-nutrition-chart__kpi">
            <span className="evolv-kicker">Avg Calories</span>
            <strong className="evolv-nutrition-chart__avg-cal">
              {avgCalories.toLocaleString()} kcal
            </strong>
          </div>
          <div className="evolv-nutrition-chart__kpi">
            <span className="evolv-kicker">Avg Protein</span>
            <strong className="evolv-nutrition-chart__avg-prot">
              {avgProtein}g / day
            </strong>
          </div>
        </div>
      </div>

      <div className="evolv-nutrition-chart__canvas">
        <svg
          className="evolv-nutrition-chart__svg"
          viewBox={`0 0 ${VIEW_WIDTH} ${VIEW_HEIGHT}`}
          role="img"
          aria-label="Daily calorie consumption in kcal and protein intake in grams over the past seven days"
        >
          {yTicks.map((ratio) => {
            const y = BASELINE_Y - ratio * PLOT_HEIGHT
            return (
              <g key={ratio}>
                <line
                  x1={PADDING_LEFT}
                  y1={y}
                  x2={VIEW_WIDTH - PADDING_RIGHT}
                  y2={y}
                  className={
                    ratio === 0
                      ? 'evolv-nutrition-chart__baseline'
                      : 'evolv-nutrition-chart__grid-line'
                  }
                />
                <text
                  x={PADDING_LEFT - 10}
                  y={y + 4}
                  textAnchor="end"
                  className="evolv-nutrition-chart__axis-cal"
                >
                  {formatCalorieTick(calYMax * ratio)}
                </text>
                <text
                  x={VIEW_WIDTH - PADDING_RIGHT + 10}
                  y={y + 4}
                  textAnchor="start"
                  className="evolv-nutrition-chart__axis-prot"
                >
                  {Math.round(protYMax * ratio)}g
                </text>
              </g>
            )
          })}

          <text
            x={PADDING_LEFT - 10}
            y={PADDING_TOP - 8}
            textAnchor="end"
            className="evolv-nutrition-chart__unit-cal"
          >
            kcal
          </text>
          <text
            x={VIEW_WIDTH - PADDING_RIGHT + 10}
            y={PADDING_TOP - 8}
            textAnchor="start"
            className="evolv-nutrition-chart__unit-prot"
          >
            protein
          </text>

          {plotted.map((point) => (
            <g key={point.date} className="evolv-nutrition-chart__day-group">
              <title>
                {`${point.dateLabel}: ${point.calories.toLocaleString()} kcal, ${point.protein}g protein`}
              </title>

              {point.calHeight > 0 && (
                <rect
                  x={point.barX}
                  y={point.calY}
                  width={barWidth}
                  height={point.calHeight}
                  rx={2}
                  className="evolv-nutrition-chart__cal-bar"
                />
              )}

              <text
                x={point.centerX}
                y={BASELINE_Y + 22}
                textAnchor="middle"
                className="evolv-nutrition-chart__date-label"
              >
                {point.dateLabel}
              </text>
            </g>
          ))}

          {plotted.length > 1 && (
            <polyline
              fill="none"
              points={proteinLinePoints}
              className="evolv-nutrition-chart__prot-line"
            />
          )}

          {plotted.map((point) => (
            <circle
              key={`dot-${point.date}`}
              cx={point.centerX}
              cy={point.protY}
              r={4}
              className="evolv-nutrition-chart__prot-dot"
            >
              <title>
                {`${point.dateLabel}: ${point.calories.toLocaleString()} kcal, ${point.protein}g protein`}
              </title>
            </circle>
          ))}
        </svg>
      </div>

      <ul className="evolv-nutrition-chart__sr-only">
        {plotted.map((point) => (
          <li key={`sr-${point.date}`}>
            {point.dateLabel}: {point.calories.toLocaleString()} kcal,{' '}
            {point.protein}g protein
          </li>
        ))}
      </ul>

      <div className="evolv-nutrition-chart__legend">
        <span className="evolv-nutrition-chart__legend-item">
          <span
            className="evolv-nutrition-chart__swatch evolv-nutrition-chart__swatch--cal"
            aria-hidden="true"
          />
          Calories (kcal, left)
        </span>
        <span className="evolv-nutrition-chart__legend-item">
          <span
            className="evolv-nutrition-chart__swatch evolv-nutrition-chart__swatch--prot"
            aria-hidden="true"
          />
          Protein (g, right)
        </span>
      </div>
    </section>
  )
}
