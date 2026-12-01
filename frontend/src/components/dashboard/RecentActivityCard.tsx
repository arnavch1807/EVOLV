import type { RecentActivity } from '../../types/evolv'
import './RecentActivityCard.css'

export interface RecentActivityCardProps {
  activities: RecentActivity[]
}

function formatActivityDate(isoDate: string): string {
  const parts = isoDate.split('-').map(Number)
  if (parts.length === 3 && parts.every(Number.isFinite)) {
    const [year, month, day] = parts
    const date = new Date(year, month - 1, day)
    return date.toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    })
  }
  return isoDate
}

function formatXp(xpEarned: number): string {
  if (!Number.isFinite(xpEarned)) {
    return '0 XP'
  }
  const rounded = Math.round(xpEarned)
  return rounded > 0 ? `+${rounded} XP` : `${rounded} XP`
}

/**
 * Open editorial activity ledger displaying recent logged workouts and meals.
 */
export function RecentActivityCard({ activities }: RecentActivityCardProps) {
  return (
    <section className="evolv-activity" aria-label="Recent activity ledger">
      <div className="evolv-activity__header">
        <div>
          <p className="evolv-kicker">Training Log</p>
          <h2 className="evolv-activity__heading">Recent Activity</h2>
        </div>
        {activities.length > 0 && (
          <span className="evolv-activity__count evolv-tabular">
            {activities.length}{' '}
            {activities.length === 1 ? 'entry' : 'entries'}
          </span>
        )}
      </div>

      {activities.length === 0 ? (
        <p className="evolv-activity__empty">No recent activity yet.</p>
      ) : (
        <ul
          className="evolv-activity__list"
          aria-label="Recent workouts and meals"
        >
          {activities.map((activity) => {
            const isWorkout = activity.type === 'workout'
            const typeLabel = isWorkout ? 'Workout' : 'Meal'
            const xpPositive =
              Number.isFinite(activity.xpEarned) && activity.xpEarned > 0

            return (
              <li key={activity.id} className="evolv-activity__row">
                <div className="evolv-activity__main">
                  <span
                    className={`evolv-activity__type ${
                      isWorkout
                        ? 'evolv-activity__type--workout'
                        : 'evolv-activity__type--meal'
                    }`}
                  >
                    <span className="evolv-activity__marker" aria-hidden="true" />
                    {typeLabel}
                  </span>

                  <div className="evolv-activity__details">
                    <span className="evolv-activity__title">
                      {activity.title}
                    </span>
                    <time
                      className="evolv-activity__date evolv-tabular"
                      dateTime={activity.date}
                    >
                      {formatActivityDate(activity.date)}
                    </time>
                  </div>
                </div>

                <span
                  className={`evolv-activity__xp evolv-tabular ${
                    xpPositive ? 'evolv-activity__xp--earned' : ''
                  }`}
                >
                  {formatXp(activity.xpEarned)}
                </span>
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}
