import { useState, type FormEvent } from 'react'
import { validateTargetsInput } from '../../services/nutritionEngine'
import type { NutritionTargets } from '../../types/nutrition'
import './TargetsEditor.css'

export interface TargetsEditorProps {
  targets: NutritionTargets
  onSave: (targets: NutritionTargets) => void
  onClose: () => void
}

function toInputString(val?: number): string {
  return typeof val === 'number' && Number.isFinite(val) ? String(val) : ''
}

/**
 * Optional daily nutrition target editor with confirmation for clearing all targets.
 */
export function TargetsEditor({
  targets,
  onSave,
  onClose,
}: TargetsEditorProps) {
  const [calories, setCalories] = useState(() => toInputString(targets.calories))
  const [proteinGrams, setProteinGrams] = useState(() =>
    toInputString(targets.proteinGrams)
  )
  const [carbsGrams, setCarbsGrams] = useState(() =>
    toInputString(targets.carbsGrams)
  )
  const [fatsGrams, setFatsGrams] = useState(() =>
    toInputString(targets.fatsGrams)
  )
  const [error, setError] = useState<string | null>(null)
  const [savedNotice, setSavedNotice] = useState(false)
  const [confirmClear, setConfirmClear] = useState(false)

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault()
    const result = validateTargetsInput({
      calories,
      proteinGrams,
      carbsGrams,
      fatsGrams,
    })

    if (!result.valid) {
      setError(result.error)
      setSavedNotice(false)
      return
    }

    setError(null)
    setConfirmClear(false)
    onSave(result.value)
    setSavedNotice(true)
  }

  const handleConfirmClear = () => {
    setCalories('')
    setProteinGrams('')
    setCarbsGrams('')
    setFatsGrams('')
    setError(null)
    setConfirmClear(false)
    onSave({})
    setSavedNotice(true)
  }

  return (
    <section className="evolv-targets" aria-label="Daily nutrition targets">
      <div className="evolv-targets__header">
        <div>
          <p className="evolv-kicker">User-Configured</p>
          <h2 className="evolv-targets__title">Daily Targets</h2>
        </div>
        <button
          type="button"
          className="evolv-targets__close"
          onClick={onClose}
        >
          Done
        </button>
      </div>

      <p className="evolv-targets__hint">
        Optional personal targets stored locally on this device. Leave any
        field blank if you do not want a target for that metric.
      </p>

      <form className="evolv-targets__form" onSubmit={handleSubmit}>
        <div className="evolv-targets__grid">
          <label className="evolv-targets__field">
            <span className="evolv-kicker">Calories (kcal)</span>
            <input
              type="number"
              min={1}
              step="any"
              inputMode="numeric"
              className="evolv-targets__input evolv-tabular"
              value={calories}
              placeholder="Optional"
              onChange={(e) => {
                setCalories(e.target.value)
                setSavedNotice(false)
              }}
            />
          </label>

          <label className="evolv-targets__field">
            <span className="evolv-kicker">Protein (g)</span>
            <input
              type="number"
              min={1}
              step="any"
              inputMode="decimal"
              className="evolv-targets__input evolv-tabular"
              value={proteinGrams}
              placeholder="Optional"
              onChange={(e) => {
                setProteinGrams(e.target.value)
                setSavedNotice(false)
              }}
            />
          </label>

          <label className="evolv-targets__field">
            <span className="evolv-kicker">Carbs (g)</span>
            <input
              type="number"
              min={1}
              step="any"
              inputMode="decimal"
              className="evolv-targets__input evolv-tabular"
              value={carbsGrams}
              placeholder="Optional"
              onChange={(e) => {
                setCarbsGrams(e.target.value)
                setSavedNotice(false)
              }}
            />
          </label>

          <label className="evolv-targets__field">
            <span className="evolv-kicker">Fat (g)</span>
            <input
              type="number"
              min={1}
              step="any"
              inputMode="decimal"
              className="evolv-targets__input evolv-tabular"
              value={fatsGrams}
              placeholder="Optional"
              onChange={(e) => {
                setFatsGrams(e.target.value)
                setSavedNotice(false)
              }}
            />
          </label>
        </div>

        {error && (
          <p className="evolv-targets__error" role="alert">
            {error}
          </p>
        )}

        {savedNotice && !error && (
          <p className="evolv-targets__saved" role="status">
            Targets updated and saved locally.
          </p>
        )}

        <div className="evolv-targets__actions">
          <button type="submit" className="evolv-nut-btn evolv-nut-btn--primary">
            Save Targets
          </button>

          {confirmClear ? (
            <div className="evolv-targets__confirm">
              <button
                type="button"
                className="evolv-nut-btn evolv-nut-btn--danger"
                onClick={handleConfirmClear}
              >
                Confirm Clear
              </button>
              <button
                type="button"
                className="evolv-nut-btn evolv-nut-btn--ghost"
                onClick={() => setConfirmClear(false)}
              >
                Keep
              </button>
            </div>
          ) : (
            <button
              type="button"
              className="evolv-nut-btn evolv-nut-btn--ghost"
              onClick={() => setConfirmClear(true)}
            >
              Clear All
            </button>
          )}
        </div>
      </form>
    </section>
  )
}
