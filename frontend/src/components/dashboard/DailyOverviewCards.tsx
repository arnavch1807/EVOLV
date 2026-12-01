import type { DailyOverview } from '../../types/evolv'
import { ProgressBar } from '../ui/ProgressBar'
import './DailyOverviewCards.css'

export interface DailyOverviewCardsProps {
  overview: DailyOverview
}

/**
 * Open daily training telemetry panel showing session completion and planned volume.
 */
export function DailyOverviewCards({ overview }: DailyOverviewCardsProps) {
  const planned = Number.isFinite(overview.workoutsPlanned)
    ? Math.max(0, overview.workoutsPlanned)
    : 0
  const completed = overview.workoutCompleted ? Math.min(1, planned || 1) : 0
  const remaining = Math.max(0, planned - completed)
  const statusLabel = overview.workoutCompleted ? 'Completed' : 'Pending'

  return (
    <section className="evolv-daily" aria-label="Daily training telemetry">
      <div className="evolv-daily__header">
        <div>
          <p className="evolv-kicker">Daily Training</p>
          <h2 className="evolv-daily__heading">Session Status</h2>
        </div>
        <div
          className={`evolv-daily__status ${
            overview.workoutCompleted
              ? 'evolv-daily__status--done'
              : 'evolv-daily__status--pending'
          }`}
        >
          <span className="evolv-daily__dot" aria-hidden="true" />
          <span>{statusLabel}</span>
        </div>
      </div>

      <div className="evolv-daily__metric-row">
        <div className="evolv-daily__figure evolv-tabular">
          <strong className="evolv-daily__count">{completed}</strong>
          <span className="evolv-daily__planned">/ {planned}</span>
        </div>
        <span className="evolv-daily__unit">
          {planned === 1 ? 'Session Planned' : 'Sessions Planned'}
        </span>
      </div>

      <ProgressBar
        value={completed}
        max={planned}
        label="Daily workout completion"
        tone="xp"
      />

      <div className="evolv-daily__breakdown evolv-tabular">
        <div className="evolv-daily__stat">
          <span className="evolv-kicker">Completed</span>
          <strong className="evolv-daily__stat-value evolv-daily__stat-value--done">
            {completed}
          </strong>
        </div>
        <div className="evolv-daily__stat">
          <span className="evolv-kicker">Remaining</span>
          <strong className="evolv-daily__stat-value evolv-daily__stat-value--remaining">
            {remaining}
          </strong>
        </div>
      </div>
    </section>
  )
}
