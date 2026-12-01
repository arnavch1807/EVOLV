import { useEffect, useRef, useState } from 'react'
import {
  computeExerciseTrend,
  type ExerciseTrendSummary,
  type TrackedExerciseOption,
} from '../../services/progressAnalytics'
import type { CompletedWorkout } from '../../types/workout'
import { pickReadableLabelIndices } from './chartLabels'
import './ProgressCharts.css'

export interface StrengthAnalyticsSectionProps {
  workouts: CompletedWorkout[]
  exercises: TrackedExerciseOption[]
  selectedExerciseId: string
  onSelectExercise: (exerciseId: string) => void
  backendTrend?: ExerciseTrendSummary | null
}

const VIEW_WIDTH = 580
const VIEW_HEIGHT = 232
const PAD_TOP = 22
const PAD_RIGHT = 20
const PAD_BOTTOM = 38
const PAD_LEFT = 48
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

/**
 * Exercise-specific progression analytics separating weighted lifts from bodyweight movements.
 */
export function StrengthAnalyticsSection({
  workouts,
  exercises,
  selectedExerciseId,
  onSelectExercise,
  backendTrend,
}: StrengthAnalyticsSectionProps) {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const [containerWidth, setContainerWidth] = useState(520)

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

  if (exercises.length === 0) {
    return (
      <section
        className="evolv-prog-section"
        aria-label="Strength and volume analytics"
      >
        <div className="evolv-prog-section__head">
          <div>
            <p className="evolv-kicker">Exercise Progression</p>
            <h2 className="evolv-prog-section__title">Strength &amp; Load</h2>
          </div>
        </div>
        <div className="evolv-prog-empty-panel">
          <span className="evolv-kicker">Insufficient History</span>
          <strong className="evolv-prog-empty-panel__title">
            No completed exercise sets in this range
          </strong>
          <p className="evolv-prog-empty-panel__copy">
            Complete workouts with logged sets to inspect exercise-by-exercise
            load and repetition trends.
          </p>
        </div>
      </section>
    )
  }

  const activeOption =
    exercises.find((e) => e.exerciseId === selectedExerciseId) ?? exercises[0]
  const trend = backendTrend ?? computeExerciseTrend(workouts, activeOption)
  const { points, peakWeightKg, peakReps } = trend
  const isBodyweight = activeOption.isBodyweight

  const values = points.map((p) => (isBodyweight ? p.maxReps : p.maxWeightKg))
  const rawMax = values.length > 0 ? Math.max(...values) : 0
  const yMax = rawMax > 0 ? rawMax : isBodyweight ? 15 : 50
  const yTicks = [0, 0.5, 1]

  const plotted = points.map((point, index) => {
    const x =
      points.length === 1
        ? PAD_LEFT + PLOT_W / 2
        : PAD_LEFT + (PLOT_W / (points.length - 1)) * index
    const val = isBodyweight ? point.maxReps : point.maxWeightKg
    const y = BASELINE_Y - (val / yMax) * PLOT_H
    return {
      ...point,
      x,
      y,
      val,
      dateLabel: formatShortDate(point.date),
    }
  })

  const visibleLabels = pickReadableLabelIndices(
    plotted.length,
    plotted.map((p) => p.x),
    containerWidth,
    VIEW_WIDTH,
    60
  )
  const polylinePoints = plotted.map((p) => `${p.x},${p.y}`).join(' ')

  return (
    <section
      className="evolv-prog-section"
      aria-label="Strength and volume analytics"
    >
      <div className="evolv-prog-section__head">
        <div>
          <p className="evolv-kicker">
            Exercise Progression ·{' '}
            {isBodyweight ? 'Bodyweight Reps' : 'Weighted Load'}
          </p>
          <h2 className="evolv-prog-section__title">{activeOption.name}</h2>
        </div>

        <label className="evolv-prog-section__select-wrap">
          <span className="evolv-kicker">Exercise</span>
          <select
            className="evolv-prog-section__select"
            value={activeOption.exerciseId}
            aria-label="Select exercise for progression analytics"
            onChange={(e) => onSelectExercise(e.target.value)}
          >
            {exercises.map((ex) => (
              <option key={ex.exerciseId} value={ex.exerciseId}>
                {ex.name} ({ex.sessionCount})
              </option>
            ))}
          </select>
        </label>
      </div>

      <div className="evolv-prog-section__kpis evolv-tabular">
        <div className="evolv-prog-section__kpi">
          <span className="evolv-kicker">Sessions</span>
          <strong>{points.length}</strong>
        </div>
        {isBodyweight ? (
          <div className="evolv-prog-section__kpi">
            <span className="evolv-kicker">Best Set Reps</span>
            <strong className="evolv-prog-section__accent">
              {peakReps} reps
            </strong>
          </div>
        ) : (
          <div className="evolv-prog-section__kpi">
            <span className="evolv-kicker">Heaviest Set</span>
            <strong className="evolv-prog-section__accent">
              {peakWeightKg} kg
            </strong>
          </div>
        )}
        {!isBodyweight && (
          <div className="evolv-prog-section__kpi">
            <span className="evolv-kicker">Peak Set Reps</span>
            <strong>{peakReps} reps</strong>
          </div>
        )}
      </div>

      {points.length === 1 ? (
        <div className="evolv-prog-baseline">
          <div className="evolv-prog-baseline__head">
            <span className="evolv-kicker">Baseline Recorded</span>
            <span className="evolv-prog-baseline__date evolv-tabular">
              {formatShortDate(points[0].date)} · {points[0].workoutTitle}
            </span>
          </div>
          <div className="evolv-prog-baseline__stats evolv-tabular">
            <div>
              <span className="evolv-kicker">Completed Sets</span>
              <strong>{points[0].completedSets}</strong>
            </div>
            <div>
              <span className="evolv-kicker">
                {isBodyweight ? 'Max Reps' : 'Max Load'}
              </span>
              <strong className="evolv-prog-section__accent">
                {isBodyweight
                  ? `${points[0].maxReps} reps`
                  : `${points[0].maxWeightKg} kg`}
              </strong>
            </div>
            {!isBodyweight && (
              <div>
                <span className="evolv-kicker">Session Volume</span>
                <strong>{points[0].sessionVolumeKg.toLocaleString()} kg</strong>
              </div>
            )}
          </div>
          <p className="evolv-prog-baseline__note">
            A single session establishes your baseline. Log at least one more
            session of {activeOption.name} in this range to plot progression
            over time.
          </p>
        </div>
      ) : (
        <div ref={containerRef} className="evolv-prog-svg-wrap">
          <svg
            className="evolv-prog-svg"
            viewBox={`0 0 ${VIEW_WIDTH} ${VIEW_HEIGHT}`}
            role="img"
            aria-label={`${activeOption.name} progression across ${points.length} sessions`}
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
                    {Math.round(yMax * ratio)}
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
              {isBodyweight ? 'reps' : 'kg'}
            </text>

            <polyline
              fill="none"
              points={polylinePoints}
              className="evolv-prog-svg__line-lime"
            />

            {plotted.map((p, idx) => {
              const showDate = visibleLabels.has(idx)
              const anchor =
                idx === 0 && p.x < PAD_LEFT + 28
                  ? 'start'
                  : idx === plotted.length - 1 &&
                      p.x > VIEW_WIDTH - PAD_RIGHT - 28
                    ? 'end'
                    : 'middle'

              return (
                <g key={p.workoutId}>
                  <circle
                    cx={p.x}
                    cy={p.y}
                    r={4.5}
                    className="evolv-prog-svg__dot-lime"
                  >
                    <title>
                      {`${p.dateLabel} (${p.workoutTitle}): ${
                        isBodyweight
                          ? `${p.maxReps} max reps, ${p.totalReps} total reps`
                          : `${p.maxWeightKg} kg max, ${p.sessionVolumeKg.toLocaleString()} kg volume`
                      }`}
                    </title>
                  </circle>

                  {showDate && (
                    <text
                      x={p.x}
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
          </svg>
        </div>
      )}
    </section>
  )
}
