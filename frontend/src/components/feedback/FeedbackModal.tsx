import { useEffect, useRef } from 'react'
import { useFeedback } from '../../context/useFeedback'
import { formatDuration } from '../../services/workoutStorage'
import { ProgressBar } from '../ui/ProgressBar'
import { AnimatedXpCounter } from './AnimatedXpCounter'
import './FeedbackModal.css'

/**
 * Centralized accessible modal for Workout Completion and Level-Up celebrations.
 */
export function FeedbackModal() {
  const { modal, dismissModal } = useFeedback()
  const primaryBtnRef = useRef<HTMLButtonElement | null>(null)
  const previousFocusRef = useRef<HTMLElement | null>(null)

  useEffect(() => {
    if (!modal) {
      return
    }
    previousFocusRef.current =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null

    primaryBtnRef.current?.focus()

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        dismissModal()
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => {
      window.removeEventListener('keydown', handleKeyDown)
      previousFocusRef.current?.focus()
    }
  }, [modal, dismissModal])

  if (!modal) {
    return null
  }

  if (modal.kind === 'workout_complete') {
    return (
      <div
        className="evolv-fmodal__backdrop"
        role="presentation"
        onClick={dismissModal}
      >
        <div
          className="evolv-fmodal__dialog"
          role="dialog"
          aria-modal="true"
          aria-labelledby="feedback-modal-title"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="evolv-fmodal__top-bar" aria-hidden="true" />

          <div className="evolv-fmodal__content">
            <div className="evolv-fmodal__head">
              <span className="evolv-fmodal__badge">
                <span className="evolv-fmodal__dot" aria-hidden="true" />
                Workout Complete
              </span>
              <h2 id="feedback-modal-title" className="evolv-fmodal__title">
                {modal.title}
              </h2>
            </div>

            {modal.xpEarned > 0 && (
              <div className="evolv-fmodal__xp-callout">
                <span className="evolv-kicker">XP Earned</span>
                <strong className="evolv-fmodal__xp-num">
                  <AnimatedXpCounter target={modal.xpEarned} />
                </strong>
              </div>
            )}

            <div className="evolv-fmodal__metrics evolv-tabular">
              <div>
                <span className="evolv-kicker">Duration</span>
                <strong>{formatDuration(modal.durationSeconds)}</strong>
              </div>
              <div>
                <span className="evolv-kicker">Exercises</span>
                <strong>{modal.exercisesCompleted}</strong>
              </div>
              <div>
                <span className="evolv-kicker">Sets Completed</span>
                <strong>{modal.setsCompleted}</strong>
              </div>
              <div>
                <span className="evolv-kicker">Total Volume</span>
                <strong className="evolv-fmodal__accent">
                  {modal.totalVolumeKg.toLocaleString()} kg
                </strong>
              </div>
            </div>

            {modal.levelUp && (
              <div className="evolv-fmodal__levelup">
                <div className="evolv-fmodal__levelup-head">
                  <span className="evolv-fmodal__levelup-tag">Level Up</span>
                  <strong className="evolv-fmodal__levelup-nums evolv-tabular">
                    LVL {String(modal.levelUp.previousLevel).padStart(2, '0')} →{' '}
                    LVL {String(modal.levelUp.newLevel).padStart(2, '0')}
                  </strong>
                </div>

                <ProgressBar
                  value={modal.levelUp.progression.currentLevelXp}
                  max={modal.levelUp.progression.xpForNextLevel}
                  label={`Level ${modal.levelUp.newLevel} progression`}
                  tone="xp"
                />

                <div className="evolv-fmodal__levelup-foot evolv-tabular">
                  <span>
                    {modal.levelUp.progression.totalXp.toLocaleString()} Total
                    XP
                  </span>
                  <span>
                    {modal.levelUp.progression.xpRemaining.toLocaleString()} XP
                    to next level
                  </span>
                </div>
              </div>
            )}

            <button
              ref={primaryBtnRef}
              type="button"
              className="evolv-fmodal__cta"
              onClick={dismissModal}
            >
              Continue
            </button>
          </div>
        </div>
      </div>
    )
  }

  // Standalone Level Up celebration (e.g. triggered by a meal reward)
  return (
    <div
      className="evolv-fmodal__backdrop"
      role="presentation"
      onClick={dismissModal}
    >
      <div
        className="evolv-fmodal__dialog evolv-fmodal__dialog--levelup"
        role="dialog"
        aria-modal="true"
        aria-labelledby="feedback-modal-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="evolv-fmodal__top-bar" aria-hidden="true" />

        <div className="evolv-fmodal__content">
          <div className="evolv-fmodal__head">
            <span className="evolv-fmodal__badge">
              <span className="evolv-fmodal__dot" aria-hidden="true" />
              Level Up
            </span>
            <h2 id="feedback-modal-title" className="evolv-fmodal__title evolv-tabular">
              LVL {String(modal.previousLevel).padStart(2, '0')} → LVL{' '}
              {String(modal.newLevel).padStart(2, '0')}
            </h2>
          </div>

          <div className="evolv-fmodal__xp-callout">
            <span className="evolv-kicker">Total Experience</span>
            <strong className="evolv-fmodal__xp-num evolv-tabular">
              {modal.progression.totalXp.toLocaleString()} XP
            </strong>
          </div>

          <div className="evolv-fmodal__levelup">
            <ProgressBar
              value={modal.progression.currentLevelXp}
              max={modal.progression.xpForNextLevel}
              label={`Level ${modal.newLevel} progression`}
              tone="xp"
            />
            <div className="evolv-fmodal__levelup-foot evolv-tabular">
              <span>
                {modal.progression.currentLevelXp.toLocaleString()} /{' '}
                {modal.progression.xpForNextLevel.toLocaleString()} XP
              </span>
              <span>
                {modal.progression.xpRemaining.toLocaleString()} XP to next
                level
              </span>
            </div>
          </div>

          <button
            ref={primaryBtnRef}
            type="button"
            className="evolv-fmodal__cta"
            onClick={dismissModal}
          >
            Continue
          </button>
        </div>
      </div>
    </div>
  )
}
