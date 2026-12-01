import { useEffect, useRef, useState } from 'react'
import type { TrainingActivitySummary } from '../../services/progressAnalytics'
import { pickReadableLabelIndices } from './chartLabels'
import './ProgressCharts.css'

export interface TrainingActivityChartProps {
  summary: TrainingActivitySummary
}

const VIEW_WIDTH = 620
const VIEW_HEIGHT = 236
const PAD_TOP = 22
const PAD_RIGHT = 18
const PAD_BOTTOM = 38
const PAD_LEFT = 52
const PLOT_W = VIEW_WIDTH - PAD_LEFT - PAD_RIGHT
const PLOT_H = VIEW_HEIGHT - PAD_TOP - PAD_BOTTOM
const BASELINE_Y = PAD_TOP + PLOT_H

function formatTick(kg: number): string {
  if (kg >= 1000) {
    const k = kg / 1000
    return `${Number.isInteger(k) ? k : k.toFixed(1)}k`
  }
  return `${Math.round(kg)}`
}

/**
 * Displays workout distribution & volume over the selected date range
 * with width-aware collision-free axis labels.
 */
export function TrainingActivityChart({ summary }: TrainingActivityChartProps) {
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

  const { buckets, activeDays, totalDays, isWeeklyBuckets } = summary
  const hasAnyWorkout = buckets.some((b) => b.isActive)

  if (buckets.length === 0 || !hasAnyWorkout) {
    return (
      <section
        className="evolv-prog-section"
        aria-label="Training activity chart"
      >
        <div className="evolv-prog-section__head">
          <div>
            <p className="evolv-kicker">Training Activity</p>
            <h2 className="evolv-prog-section__title">
              Volume &amp; Frequency
            </h2>
          </div>
        </div>
        <div className="evolv-prog-empty-panel">
          <span className="evolv-kicker">No Sessions Recorded</span>
          <strong className="evolv-prog-empty-panel__title">
            No completed workouts in this period
          </strong>
          <p className="evolv-prog-empty-panel__copy">
            Log and finish a workout session to track training frequency,
            active days, and volume distribution here.
          </p>
        </div>
      </section>
    )
  }

  const maxVolume = Math.max(...buckets.map((b) => b.totalVolumeKg))
  const totalVolume = buckets.reduce((sum, b) => sum + b.totalVolumeKg, 0)
  const yMax = maxVolume > 0 ? maxVolume : 1000
  const slotW = PLOT_W / buckets.length
  const barW = Math.max(4, Math.min(34, slotW * 0.6))
  const yTicks = [0, 0.5, 1]

  const xPositions = buckets.map(
    (_, index) => PAD_LEFT + slotW * index + slotW / 2
  )
  const visibleLabels = pickReadableLabelIndices(
    buckets.length,
    xPositions,
    containerWidth,
    VIEW_WIDTH,
    60
  )

  return (
    <section
      className="evolv-prog-section"
      aria-label="Training activity chart"
    >
      <div className="evolv-prog-section__head">
        <div>
          <p className="evolv-kicker">
            Training Activity · {isWeeklyBuckets ? 'Weekly Buckets' : 'Daily'}
          </p>
          <h2 className="evolv-prog-section__title">Volume &amp; Frequency</h2>
        </div>

        <div className="evolv-prog-section__kpis evolv-tabular">
          <div className="evolv-prog-section__kpi">
            <span className="evolv-kicker">Active Days</span>
            <strong className="evolv-prog-section__accent">
              {activeDays} / {totalDays}
            </strong>
          </div>
          <div className="evolv-prog-section__kpi">
            <span className="evolv-kicker">Peak</span>
            <strong>{maxVolume.toLocaleString()} kg</strong>
          </div>
          <div className="evolv-prog-section__kpi">
            <span className="evolv-kicker">Total</span>
            <strong>{Math.round(totalVolume).toLocaleString()} kg</strong>
          </div>
        </div>
      </div>

      <div ref={containerRef} className="evolv-prog-svg-wrap">
        <svg
          className="evolv-prog-svg"
          viewBox={`0 0 ${VIEW_WIDTH} ${VIEW_HEIGHT}`}
          role="img"
          aria-label={`Training volume across ${totalDays} days with ${activeDays} active days`}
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
                  className="evolv-prog-svg__tick"
                >
                  {formatTick(yMax * ratio)}
                </text>
              </g>
            )
          })}

          <text
            x={PAD_LEFT - 10}
            y={PAD_TOP - 7}
            textAnchor="end"
            className="evolv-prog-svg__unit"
          >
            kg
          </text>

          {buckets.map((bucket, index) => {
            const centerX = xPositions[index]
            const barX = centerX - barW / 2
            const barH = bucket.isActive
              ? Math.max(4, (bucket.totalVolumeKg / yMax) * PLOT_H)
              : 0
            const barY = BASELINE_Y - barH
            const isPeak = maxVolume > 0 && bucket.totalVolumeKg === maxVolume
            const showLabel = visibleLabels.has(index)
            const anchor =
              index === 0 && centerX < PAD_LEFT + 28
                ? 'start'
                : index === buckets.length - 1 &&
                    centerX > VIEW_WIDTH - PAD_RIGHT - 28
                  ? 'end'
                  : 'middle'

            const titleText = bucket.isActive
              ? `${bucket.label}: ${bucket.workoutsCount} ${
                  bucket.workoutsCount === 1 ? 'workout' : 'workouts'
                } · ${bucket.totalVolumeKg.toLocaleString()} kg`
              : `${bucket.label}: Inactive / Rest`

            return (
              <g key={bucket.key} className="evolv-prog-svg__group">
                <title>{titleText}</title>
                {bucket.isActive ? (
                  <rect
                    x={barX}
                    y={barY}
                    width={barW}
                    height={barH}
                    rx={2}
                    className={
                      isPeak
                        ? 'evolv-prog-svg__bar-lime evolv-prog-svg__bar-lime--peak'
                        : 'evolv-prog-svg__bar-lime'
                    }
                  />
                ) : (
                  <line
                    x1={Math.max(PAD_LEFT, centerX - Math.min(7, barW / 2))}
                    y1={BASELINE_Y - 2}
                    x2={Math.min(
                      VIEW_WIDTH - PAD_RIGHT,
                      centerX + Math.min(7, barW / 2)
                    )}
                    y2={BASELINE_Y - 2}
                    className="evolv-prog-svg__rest"
                  />
                )}

                {showLabel && (
                  <text
                    x={centerX}
                    y={BASELINE_Y + 22}
                    textAnchor={anchor}
                    className="evolv-prog-svg__tick"
                  >
                    {bucket.label}
                  </text>
                )}
              </g>
            )
          })}
        </svg>
      </div>

      <div className="evolv-prog-section__legend">
        <span className="evolv-prog-section__legend-item">
          <span
            className="evolv-prog-section__swatch evolv-prog-section__swatch--lime"
            aria-hidden="true"
          />
          Active training volume (kg)
        </span>
        <span className="evolv-prog-section__legend-item">
          <span
            className="evolv-prog-section__swatch evolv-prog-section__swatch--rest"
            aria-hidden="true"
          />
          Inactive / rest day
        </span>
      </div>
    </section>
  )
}
