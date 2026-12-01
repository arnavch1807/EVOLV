import { useEffect, useRef, useState } from 'react'
import type { NutritionAnalyticsSummary } from '../../services/progressAnalytics'
import { pickReadableLabelIndices } from './chartLabels'
import './ProgressCharts.css'

export interface NutritionAnalyticsSectionProps {
  analytics: NutritionAnalyticsSummary
}

const VIEW_WIDTH = 620
const VIEW_HEIGHT = 236
const PAD_TOP = 22
const PAD_RIGHT = 50
const PAD_BOTTOM = 38
const PAD_LEFT = 52
const PLOT_W = VIEW_WIDTH - PAD_LEFT - PAD_RIGHT
const PLOT_H = VIEW_HEIGHT - PAD_TOP - PAD_BOTTOM
const BASELINE_Y = PAD_TOP + PLOT_H

function formatShortDate(isoDate: string): string {
  const parts = isoDate.split('-').map(Number)
  if (parts.length === 3 && parts.every(Number.isFinite)) {
    const [y, m, d] = parts
    return new Date(y, m - 1, d).toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
    })
  }
  return isoDate
}

function formatCalTick(kcal: number): string {
  if (kcal >= 1000) {
    const k = kcal / 1000
    return `${Number.isInteger(k) ? k : k.toFixed(1)}k`
  }
  return `${Math.round(kcal)}`
}

/**
 * Displays historical nutrition averages (across logged days only),
 * configured target adherence, and calorie/protein trends.
 */
export function NutritionAnalyticsSection({
  analytics,
}: NutritionAnalyticsSectionProps) {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const [containerWidth, setContainerWidth] = useState(560)

  useEffect(() => {
    const el = containerRef.current
    if (!el) {
      return
    }
    const update = () => setContainerWidth(el.clientWidth)
    update()

    if (typeof ResizeObserver !== 'undefined') {
      const observer = new ResizeObserver(update)
      observer.observe(el)
      return () => observer.disconnect()
    }
    window.addEventListener('resize', update)
    return () => window.removeEventListener('resize', update)
  }, [])

  const {
    loggedDays,
    avgCalories,
    avgProteinGrams,
    avgCarbsGrams,
    avgFatsGrams,
    daysWithinCalorieTarget,
    daysMeetingProteinTarget,
    points,
  } = analytics

  if (loggedDays === 0) {
    return (
      <section className="evolv-prog-section" aria-label="Nutrition analytics">
        <div className="evolv-prog-section__head">
          <div>
            <p className="evolv-kicker">Nutrition Analytics</p>
            <h2 className="evolv-prog-section__title">Intake &amp; Macros</h2>
          </div>
        </div>
        <div className="evolv-prog-empty-panel">
          <span className="evolv-kicker">No Logged Days in Range</span>
          <strong className="evolv-prog-empty-panel__title">
            Nutrition averages require logged meal data
          </strong>
          <p className="evolv-prog-empty-panel__copy">
            Days without recorded meals are excluded rather than counted as zero
            intake. Calorie, macro, and target-adherence trends will appear here
            as meals are recorded on the Nutrition page.
          </p>
        </div>
      </section>
    )
  }

  const maxCal = Math.max(...points.map((p) => p.calories))
  const maxProt = Math.max(...points.map((p) => p.proteinGrams))
  const calYMax = maxCal > 0 ? maxCal : 2000
  const protYMax = maxProt > 0 ? maxProt : 100

  const slotW = PLOT_W / points.length
  const barW = Math.max(6, Math.min(30, slotW * 0.46))
  const yTicks = [0, 0.5, 1]

  const plotted = points.map((p, idx) => {
    const centerX = PAD_LEFT + slotW * idx + slotW / 2
    const calH =
      p.calories > 0 ? Math.max(3, (p.calories / calYMax) * PLOT_H) : 0
    const calY = BASELINE_Y - calH
    const protY = BASELINE_Y - (p.proteinGrams / protYMax) * PLOT_H
    return {
      ...p,
      centerX,
      barX: centerX - barW / 2,
      calH,
      calY,
      protY,
      dateLabel: formatShortDate(p.date),
    }
  })

  const visibleLabels = pickReadableLabelIndices(
    plotted.length,
    plotted.map((p) => p.centerX),
    containerWidth,
    VIEW_WIDTH,
    60
  )
  const protLine = plotted.map((p) => `${p.centerX},${p.protY}`).join(' ')

  return (
    <section className="evolv-prog-section" aria-label="Nutrition analytics">
      <div className="evolv-prog-section__head">
        <div>
          <p className="evolv-kicker">
            Nutrition Analytics · {loggedDays} Logged{' '}
            {loggedDays === 1 ? 'Day' : 'Days'}
          </p>
          <h2 className="evolv-prog-section__title">Intake &amp; Macros</h2>
        </div>

        {(daysWithinCalorieTarget !== null ||
          daysMeetingProteinTarget !== null) && (
          <div className="evolv-prog-section__kpis evolv-tabular">
            {daysWithinCalorieTarget !== null && (
              <div className="evolv-prog-section__kpi">
                <span className="evolv-kicker">Within Calorie Target</span>
                <strong className="evolv-prog-section__cal">
                  {daysWithinCalorieTarget} / {loggedDays}d
                </strong>
              </div>
            )}
            {daysMeetingProteinTarget !== null && (
              <div className="evolv-prog-section__kpi">
                <span className="evolv-kicker">Met Protein Target</span>
                <strong className="evolv-prog-section__prot">
                  {daysMeetingProteinTarget} / {loggedDays}d
                </strong>
              </div>
            )}
          </div>
        )}
      </div>

      <div className="evolv-prog-section__kpis evolv-tabular">
        <div className="evolv-prog-section__kpi">
          <span className="evolv-kicker">Avg Calories</span>
          <strong className="evolv-prog-section__cal">
            {avgCalories?.toLocaleString() ?? '—'} kcal
          </strong>
        </div>
        <div className="evolv-prog-section__kpi">
          <span className="evolv-kicker">Avg Protein</span>
          <strong className="evolv-prog-section__prot">
            {avgProteinGrams ?? '—'}g
          </strong>
        </div>
        <div className="evolv-prog-section__kpi">
          <span className="evolv-kicker">Avg Carbs</span>
          <strong className="evolv-prog-section__carb">
            {avgCarbsGrams ?? '—'}g
          </strong>
        </div>
        <div className="evolv-prog-section__kpi">
          <span className="evolv-kicker">Avg Fat</span>
          <strong className="evolv-prog-section__fat">
            {avgFatsGrams ?? '—'}g
          </strong>
        </div>
      </div>

      <div ref={containerRef} className="evolv-prog-svg-wrap">
        <svg
          className="evolv-prog-svg"
          viewBox={`0 0 ${VIEW_WIDTH} ${VIEW_HEIGHT}`}
          role="img"
          aria-label={`Daily calories and protein across ${loggedDays} logged days`}
        >
          {yTicks.map((ratio) => {
            const y = BASELINE_Y - ratio * PLOT_H
            return (
              <g key={ratio}>
                <line
                  x1={PAD_LEFT}
                  y1={y}
                  x2={VIEW_WIDTH - PAD_RIGHT}
                  y2={y}
                  className={
                    ratio === 0
                      ? 'evolv-prog-svg__base'
                      : 'evolv-prog-svg__grid'
                  }
                />
                <text
                  x={PAD_LEFT - 10}
                  y={y + 4}
                  textAnchor="end"
                  className="evolv-prog-svg__tick-cal"
                >
                  {formatCalTick(calYMax * ratio)}
                </text>
                <text
                  x={VIEW_WIDTH - PAD_RIGHT + 10}
                  y={y + 4}
                  textAnchor="start"
                  className="evolv-prog-svg__tick-prot"
                >
                  {Math.round(protYMax * ratio)}g
                </text>
              </g>
            )
          })}

          <text
            x={PAD_LEFT - 10}
            y={PAD_TOP - 7}
            textAnchor="end"
            className="evolv-prog-svg__tick-cal"
          >
            kcal
          </text>
          <text
            x={VIEW_WIDTH - PAD_RIGHT + 10}
            y={PAD_TOP - 7}
            textAnchor="start"
            className="evolv-prog-svg__tick-prot"
          >
            protein
          </text>

          {plotted.map((p, idx) => {
            const showLabel = visibleLabels.has(idx)
            const anchor =
              idx === 0 && p.centerX < PAD_LEFT + 28
                ? 'start'
                : idx === plotted.length - 1 &&
                    p.centerX > VIEW_WIDTH - PAD_RIGHT - 28
                  ? 'end'
                  : 'middle'

            return (
              <g key={p.date} className="evolv-prog-svg__group">
                <title>
                  {`${p.dateLabel}: ${p.calories.toLocaleString()} kcal · P ${p.proteinGrams}g · C ${p.carbsGrams}g · F ${p.fatsGrams}g`}
                </title>
                {p.calH > 0 && (
                  <rect
                    x={p.barX}
                    y={p.calY}
                    width={barW}
                    height={p.calH}
                    rx={2}
                    className="evolv-prog-svg__bar-cal"
                  />
                )}
                {showLabel && (
                  <text
                    x={p.centerX}
                    y={BASELINE_Y + 22}
                    textAnchor={anchor}
                    className="evolv-prog-svg__tick"
                  >
                    {p.dateLabel}
                  </text>
                )}
              </g>
            )
          })}

          {plotted.length > 1 && (
            <polyline
              fill="none"
              points={protLine}
              className="evolv-prog-svg__line-prot"
            />
          )}

          {plotted.map((p) => (
            <circle
              key={`dot-${p.date}`}
              cx={p.centerX}
              cy={p.protY}
              r={4}
              className="evolv-prog-svg__dot-prot"
            >
              <title>
                {`${p.dateLabel}: ${p.calories.toLocaleString()} kcal · P ${p.proteinGrams}g`}
              </title>
            </circle>
          ))}
        </svg>
      </div>

      <div className="evolv-prog-section__legend">
        <span className="evolv-prog-section__legend-item">
          <span
            className="evolv-prog-section__swatch evolv-prog-section__swatch--cal"
            aria-hidden="true"
          />
          Calories (kcal, left)
        </span>
        <span className="evolv-prog-section__legend-item">
          <span
            className="evolv-prog-section__swatch evolv-prog-section__swatch--prot"
            aria-hidden="true"
          />
          Protein (g, right)
        </span>
      </div>
    </section>
  )
}
