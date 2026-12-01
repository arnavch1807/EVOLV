import { useFeedback } from '../../context/useFeedback'
import './FeedbackToastRegion.css'

/**
 * Accessible live-region toast queue positioned safely away from mobile nav.
 */
export function FeedbackToastRegion() {
  const { toasts, dismissToast } = useFeedback()

  if (toasts.length === 0) {
    return null
  }

  return (
    <div
      className="evolv-toasts"
      role="region"
      aria-label="Notifications"
      aria-live="polite"
    >
      {toasts.map((toast) => (
        <div
          key={toast.id}
          role="status"
          className={
            toast.exiting
              ? 'evolv-toast evolv-toast--exiting'
              : 'evolv-toast'
          }
        >
          <div className="evolv-toast__body">
            <div className="evolv-toast__title-row">
              <strong className="evolv-toast__title">{toast.title}</strong>
              {typeof toast.xpEarned === 'number' && toast.xpEarned > 0 && (
                <span className="evolv-toast__xp evolv-tabular">
                  +{toast.xpEarned} XP
                </span>
              )}
            </div>
            {toast.subtitle && (
              <p className="evolv-toast__subtitle evolv-tabular">
                {toast.subtitle}
              </p>
            )}
          </div>

          <button
            type="button"
            className="evolv-toast__close"
            aria-label="Dismiss notification"
            onClick={() => dismissToast(toast.id)}
          >
            ×
          </button>
        </div>
      ))}
    </div>
  )
}
