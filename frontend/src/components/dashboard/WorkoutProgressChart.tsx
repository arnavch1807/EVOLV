import type { WorkoutProgress } from '../../types/evolv'
import './WorkoutProgressChart.css'

export interface WorkoutProgressChartProps {
  data: WorkoutProgress[]
}

const VIEW_WIDTH = 560
const VIEW_HEIGHT = 240
const PADDING_TOP = 24
const PADDING_RIGHT = 14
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

function formatVolumeTick(kg: number): string {
  if (kg >= 1000) {
    const k = kg / 1000
    return `${Number.isInteger(k) ? k : k.toFixed(1)}k`
  }
  return `${Math.round(kg)}`
}

/**
 * Open seven-day workout volume bar chart rendered with native inline SVG.
 */
export function WorkoutProgressChart({ data }: WorkoutProgressChartProps) {
  if (data.length === 0) {
    return (
      <section className="evolv-workout-chart" aria-label="Workout analytics">
        <div className="evolv-workout-chart__header">
          <div>
            <p className="evolv-kicker">Workout Analytics</p>
            <h2 className="evolv-workout-chart__heading">Volume Load</h2>
          </div>
        </div>
        <p className="evolv-workout-chart__empty">
          No workout volume data available yet.
        </p>
      </section>
    )
  }

  const volumes = data.map((entry) =>
    Number.isFinite(entry.totalVolumeKg) ? Math.max(0, entry.totalVolumeKg) : 0
  )
  const maxVolume = Math.max(...volumes)
  const yMax = maxVolume > 0 ? maxVolume : 1000
  const totalVolume = volumes.reduce((sum, v) => sum + v, 0)
  const trainingDays = volumes.filter((v) => v > 0).length

  const slotWidth = PLOT_WIDTH / data.length
  const barWidth = Math.min(38, slotWidth * 0.56)
  const yTicks = [0, 0.5, 1]

  return (
    <section className="evolv-workout-chart" aria-label="Workout analytics">
      <div className="evolv-workout-chart__header">
        <div>
          <p className="evolv-kicker">Workout Analytics</p>
          <h2 className="evolv-workout-chart__heading">Volume Load</h2>
        </div>

        <div className="evolv-workout-chart__kpis evolv-tabular">
          <div className="evolv-workout-chart__kpi">
            <span className="evolv-kicker">7D Total</span>
            <strong className="evolv-workout-chart__total">
              {totalVolume.toLocaleString()} kg
            </strong>
          </div>
          <div className="evolv-workout-chart__kpi">
            <span className="evolv-kicker">Peak</span>
            <strong className="evolv-workout-chart__peak">
              {maxVolume.toLocaleString()} kg
            </strong>
          </div>
          <div className="evolv-workout-chart__kpi">
            <span className="evolv-kicker">Active</span>
            <strong className="evolv-workout-chart__peak">
              {trainingDays}/{data.length}d
            </strong>
          </div>
        </div>
      </div>

      <div className="evolv-workout-chart__canvas">
        <svg
          className="evolv-workout-chart__svg"
          viewBox={`0 0 ${VIEW_WIDTH} ${VIEW_HEIGHT}`}
          role="img"
          aria-label="Workout volume in kilograms over the past seven days"
        >
          {yTicks.map((ratio) => {
            const y = BASELINE_Y - ratio * PLOT_HEIGHT
            const tickValue = yMax * ratio

            return (
              <g key={ratio}>
                <line
                  x1={PADDING_LEFT}
                  y1={y}
                  x2={VIEW_WIDTH - PADDING_RIGHT}
                  y2={y}
                  className={
                    ratio === 0
                      ? 'evolv-workout-chart__baseline'
                      : 'evolv-workout-chart__grid-line'
                  }
                />
                <text
                  x={PADDING_LEFT - 10}
                  y={y + 4}
                  textAnchor="end"
                  className="evolv-workout-chart__axis-label"
                >
                  {formatVolumeTick(tickValue)}
                </text>
              </g>
            )
          })}

          <text
            x={PADDING_LEFT - 10}
            y={PADDING_TOP - 8}
            textAnchor="end"
            className="evolv-workout-chart__unit"
          >
            kg
          </text>

          {data.map((entry, index) => {
            const safeVolume = volumes[index]
            const isRestDay = safeVolume === 0
            const isPeak = maxVolume > 0 && safeVolume === maxVolume
            const centerX = PADDING_LEFT + slotWidth * index + slotWidth / 2
            const barX = centerX - barWidth / 2
            const barHeight = isRestDay
              ? 0
              : Math.max(4, (safeVolume / yMax) * PLOT_HEIGHT)
            const barY = BASELINE_Y - barHeight
            const dateLabel = formatShortDate(entry.date)
            const tooltipText = isRestDay
              ? `${dateLabel}: Rest day (0 kg)`
              : `${dateLabel}: ${safeVolume.toLocaleString()} kg`

            return (
              <g key={entry.date} className="evolv-workout-chart__bar-group">
                <title>{tooltipText}</title>

                {isRestDay ? (
                  <g>
                    <line
                      x1={barX + 5}
                      y1={BASELINE_Y - 3}
                      x2={barX + barWidth - 5}
                      y2={BASELINE_Y - 3}
                      className="evolv-workout-chart__rest-mark"
                    />
                    <text
                      x={centerX}
                      y={BASELINE_Y - 12}
                      textAnchor="middle"
                      className="evolv-workout-chart__rest-label"
                    >
                      REST
                    </text>
                  </g>
                ) : (
                  <g>
                    <rect
                      x={barX}
                      y={barY}
                      width={barWidth}
                      height={barHeight}
                      rx={2}
                      className={
                        isPeak
                          ? 'evolv-workout-chart__bar evolv-workout-chart__bar--peak'
                          : 'evolv-workout-chart__bar'
                      }
                    />
                    {isPeak && (
                      <text
                        x={centerX}
                        y={barY - 6}
                        textAnchor="middle"
                        className="evolv-workout-chart__peak-label"
                      >
                        {formatVolumeTick(safeVolume)}
                      </text>
                    )}
                  </g>
                )}

                <text
                  x={centerX}
                  y={BASELINE_Y + 22}
                  textAnchor="middle"
                  className="evolv-workout-chart__axis-label"
                >
                  {dateLabel}
                </text>
              </g>
            )
          })}
        </svg>
      </div>

      <div className="evolv-workout-chart__legend">
        <span className="evolv-workout-chart__legend-item">
          <span
            className="evolv-workout-chart__swatch evolv-workout-chart__swatch--train"
            aria-hidden="true"
          />
          Training volume (kg)
        </span>
        <span className="evolv-workout-chart__legend-item">
          <span
            className="evolv-workout-chart__swatch evolv-workout-chart__swatch--rest"
            aria-hidden="true"
          />
          Rest day
        </span>
      </div>
    </section>
  )
}
