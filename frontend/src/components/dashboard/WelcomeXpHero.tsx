import type { UserProgress } from '../../types/evolv'
import { ProgressBar } from '../ui/ProgressBar'
import './WelcomeXpHero.css'

export interface WelcomeXpHeroProps {
  user: UserProgress
}

const TOTAL_SEGMENTS = 10

/**
 * Signature athlete progression hero displaying identity, level standing,
 * total XP, and next-level progression gauge.
 */
export function WelcomeXpHero({ user }: WelcomeXpHeroProps) {
  const safeCurrent = Number.isFinite(user.currentLevelXp)
    ? Math.max(0, user.currentLevelXp)
    : 0
  const safeNext = Number.isFinite(user.nextLevelXp)
    ? Math.max(0, user.nextLevelXp)
    : 0
  const rawPercent = safeNext > 0 ? (safeCurrent / safeNext) * 100 : 0
  const progressPercent = Math.round(Math.min(100, Math.max(0, rawPercent)))
  const xpRemaining = Math.max(0, safeNext - safeCurrent)
  const filledSegments = Math.round((progressPercent / 100) * TOTAL_SEGMENTS)

  const formattedLevel = String(user.level).padStart(2, '0')
  const nextLevel = String(user.level + 1).padStart(2, '0')

  return (
    <section className="evolv-hero" aria-label="Athlete progression">
      <div className="evolv-hero__identity">
        <p className="evolv-kicker">Athlete Progression</p>
        <h1 className="evolv-hero__greeting">Welcome back, {user.username}</h1>

        <div className="evolv-hero__standing">
          <div className="evolv-hero__level-block evolv-tabular">
            <span className="evolv-hero__level-num">{formattedLevel}</span>
            <span className="evolv-hero__level-label">Level</span>
          </div>
          {user.rank.trim().length > 0 && (
            <>
              <span className="evolv-hero__divider" aria-hidden="true" />
              <div className="evolv-hero__rank-block">
                <span className="evolv-kicker">Current Rank</span>
                <strong className="evolv-hero__rank">{user.rank}</strong>
              </div>
            </>
          )}
        </div>
      </div>

      <div className="evolv-hero__telemetry">
        <div className="evolv-hero__xp-header">
          <div>
            <span className="evolv-kicker">Total Experience</span>
            <strong className="evolv-hero__total-value evolv-tabular">
              {user.totalXp.toLocaleString()}
              <span className="evolv-hero__total-unit"> XP</span>
            </strong>
          </div>

          <div className="evolv-hero__next-badge evolv-tabular">
            <span className="evolv-hero__next-pct">{progressPercent}%</span>
            <span className="evolv-hero__next-label">TO LVL {nextLevel}</span>
          </div>
        </div>

        <div
          className="evolv-hero__segments"
          aria-hidden="true"
        >
          {Array.from({ length: TOTAL_SEGMENTS }, (_, index) => (
            <span
              key={index}
              className={
                index < filledSegments
                  ? 'evolv-hero__segment evolv-hero__segment--filled'
                  : 'evolv-hero__segment'
              }
            />
          ))}
        </div>

        <ProgressBar
          value={safeCurrent}
          max={safeNext}
          label="Level XP progression"
          tone="xp"
        />

        <div className="evolv-hero__xp-footer evolv-tabular">
          <span>
            {safeCurrent.toLocaleString()} / {safeNext.toLocaleString()} XP
          </span>
          <span className="evolv-hero__xp-remaining">
            {xpRemaining.toLocaleString()} XP to Level {nextLevel}
          </span>
        </div>
      </div>
    </section>
  )
}
