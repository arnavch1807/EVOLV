import './ProgressBar.css'

export type ProgressTone = 'xp' | 'calories' | 'protein' | 'carbs' | 'fats'

export interface ProgressBarProps {
  value: number
  max: number
  label?: string
  tone?: ProgressTone
}

/**
 * Accessible horizontal progress bar with clamped 0-100% fill and semantic tones.
 */
export function ProgressBar({
  value,
  max,
  label,
  tone = 'xp',
}: ProgressBarProps) {
  const safeMax = Number.isFinite(max) && max > 0 ? max : 0
  const safeValue = Number.isFinite(value) ? Math.max(0, value) : 0
  const clampedValue = safeMax > 0 ? Math.min(safeMax, safeValue) : 0
  const percentage = safeMax > 0 ? (clampedValue / safeMax) * 100 : 0

  return (
    <div className="evolv-progress">
      {label && <span className="evolv-progress__label">{label}</span>}
      <div
        className="evolv-progress__track"
        role="progressbar"
        aria-label={label ?? 'Progress'}
        aria-valuemin={0}
        aria-valuemax={safeMax}
        aria-valuenow={clampedValue}
      >
        <div
          className={`evolv-progress__fill evolv-progress__fill--${tone}`}
          style={{ width: `${percentage}%` }}
        />
      </div>
    </div>
  )
}
