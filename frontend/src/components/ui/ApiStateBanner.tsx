import './ApiStateBanner.css'

export interface ApiStateBannerProps {
  message: string
  onRetry?: () => void
  onDismiss?: () => void
  tone?: 'error' | 'info'
}

export function ApiStateBanner({
  message,
  onRetry,
  onDismiss,
  tone = 'error',
}: ApiStateBannerProps) {
  return (
    <div
      className={`evolv-api-banner evolv-api-banner--${tone}`}
      role={tone === 'error' ? 'alert' : 'status'}
    >
      <p className="evolv-api-banner__message">{message}</p>
      <div className="evolv-api-banner__actions">
        {onRetry && (
          <button
            type="button"
            className="evolv-api-banner__btn evolv-api-banner__btn--primary"
            onClick={onRetry}
          >
            Retry
          </button>
        )}
        {onDismiss && (
          <button
            type="button"
            className="evolv-api-banner__btn"
            onClick={onDismiss}
          >
            Dismiss
          </button>
        )}
      </div>
    </div>
  )
}
