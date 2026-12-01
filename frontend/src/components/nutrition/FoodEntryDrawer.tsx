import { useEffect, useState, type FormEvent } from 'react'
import { FOOD_UNITS, SAMPLE_FOODS } from '../../data/sampleFoods'
import { validateFoodInput } from '../../services/nutritionEngine'
import type {
  FoodEntry,
  FoodUnit,
  MealCategory,
  SampleFoodDefinition,
} from '../../types/nutrition'
import './FoodEntryDrawer.css'

export interface FoodEntryDrawerProps {
  category: MealCategory
  initialFood: FoodEntry | null
  recentFoods: FoodEntry[]
  onSave: (entryData: Omit<FoodEntry, 'id'>) => void
  onClose: () => void
}

/**
 * V2 Food-logging workspace with searchable recent/sample quick-add,
 * explicit total-for-serving semantics, and comfortable mobile inputs.
 */
export function FoodEntryDrawer({
  category,
  initialFood,
  recentFoods,
  onSave,
  onClose,
}: FoodEntryDrawerProps) {
  const isEditing = initialFood !== null
  const [quickTab, setQuickTab] = useState<'recent' | 'sample'>(
    recentFoods.length > 0 ? 'recent' : 'sample'
  )
  const [searchQuery, setSearchQuery] = useState('')
  const [selectedQuickId, setSelectedQuickId] = useState<string | null>(null)

  const [name, setName] = useState(initialFood?.name ?? '')
  const [quantity, setQuantity] = useState(
    initialFood ? String(initialFood.quantity) : ''
  )
  const [unit, setUnit] = useState<FoodUnit>(initialFood?.unit ?? 'g')
  const [calories, setCalories] = useState(
    initialFood ? String(initialFood.calories) : ''
  )
  const [proteinGrams, setProteinGrams] = useState(
    initialFood ? String(initialFood.proteinGrams) : ''
  )
  const [carbsGrams, setCarbsGrams] = useState(
    initialFood ? String(initialFood.carbsGrams) : ''
  )
  const [fatsGrams, setFatsGrams] = useState(
    initialFood ? String(initialFood.fatsGrams) : ''
  )
  const [notes, setNotes] = useState(initialFood?.notes ?? '')
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose()
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [onClose])

  const normalizedSearch = searchQuery.trim().toLowerCase()
  const filteredRecent = recentFoods.filter((f) =>
    normalizedSearch === ''
      ? true
      : f.name.toLowerCase().includes(normalizedSearch)
  )
  const filteredSample = SAMPLE_FOODS.filter((s) =>
    normalizedSearch === ''
      ? true
      : s.name.toLowerCase().includes(normalizedSearch)
  )

  const applyPrefill = (
    id: string,
    item: {
      name: string
      quantity: number
      unit: FoodUnit
      calories: number
      proteinGrams: number
      carbsGrams: number
      fatsGrams: number
    }
  ) => {
    setSelectedQuickId(id)
    setName(item.name)
    setQuantity(String(item.quantity))
    setUnit(item.unit)
    setCalories(String(item.calories))
    setProteinGrams(String(item.proteinGrams))
    setCarbsGrams(String(item.carbsGrams))
    setFatsGrams(String(item.fatsGrams))
    setError(null)
  }

  const handleSelectSample = (sample: SampleFoodDefinition) => {
    applyPrefill(sample.id, {
      name: sample.name,
      quantity: sample.defaultQuantity,
      unit: sample.unit,
      calories: sample.calories,
      proteinGrams: sample.proteinGrams,
      carbsGrams: sample.carbsGrams,
      fatsGrams: sample.fatsGrams,
    })
  }

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault()
    const result = validateFoodInput({
      name,
      quantity,
      unit,
      calories,
      proteinGrams,
      carbsGrams,
      fatsGrams,
      notes,
    })

    if (!result.valid) {
      setError(result.error)
      return
    }

    onSave(result.value)
  }

  return (
    <div
      className="evolv-food-drawer__backdrop"
      role="presentation"
      onClick={onClose}
    >
      <div
        className="evolv-food-drawer__dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="food-drawer-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="evolv-food-drawer__header">
          <div className="evolv-food-drawer__header-id">
            <span className="evolv-food-drawer__meal-tag">{category}</span>
            <h2 id="food-drawer-title" className="evolv-food-drawer__title">
              {isEditing ? 'Edit Food Entry' : 'Log Food'}
            </h2>
          </div>
          <button
            type="button"
            className="evolv-food-drawer__close"
            onClick={onClose}
          >
            Cancel
          </button>
        </div>

        <div className="evolv-food-drawer__body">
          {!isEditing && (
            <div className="evolv-food-drawer__quick">
              <div className="evolv-food-drawer__quick-top">
                <div className="evolv-food-drawer__tabs" role="tablist">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={quickTab === 'recent'}
                    className={
                      quickTab === 'recent'
                        ? 'evolv-food-drawer__tab evolv-food-drawer__tab--active'
                        : 'evolv-food-drawer__tab'
                    }
                    onClick={() => setQuickTab('recent')}
                  >
                    Recent ({recentFoods.length})
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={quickTab === 'sample'}
                    className={
                      quickTab === 'sample'
                        ? 'evolv-food-drawer__tab evolv-food-drawer__tab--active'
                        : 'evolv-food-drawer__tab'
                    }
                    onClick={() => setQuickTab('sample')}
                  >
                    Sample Foods
                  </button>
                </div>

                {quickTab === 'sample' && (
                  <span className="evolv-food-drawer__disclosure">
                    Sample data (illustrative)
                  </span>
                )}
              </div>

              <input
                type="search"
                className="evolv-food-drawer__search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={
                  quickTab === 'recent'
                    ? 'Search your recent foods...'
                    : 'Search sample foods...'
                }
                aria-label="Search quick-add foods"
              />

              {quickTab === 'recent' ? (
                filteredRecent.length === 0 ? (
                  <p className="evolv-food-drawer__quick-empty">
                    {recentFoods.length === 0
                      ? 'No recently logged foods yet. Enter details below or switch to Sample Foods.'
                      : `No recent foods match "${searchQuery.trim()}".`}
                  </p>
                ) : (
                  <ul className="evolv-food-drawer__list">
                    {filteredRecent.map((food) => {
                      const isSelected = selectedQuickId === food.id
                      return (
                        <li key={food.id}>
                          <button
                            type="button"
                            className={
                              isSelected
                                ? 'evolv-food-drawer__option evolv-food-drawer__option--selected'
                                : 'evolv-food-drawer__option'
                            }
                            onClick={() => applyPrefill(food.id, food)}
                          >
                            <span className="evolv-food-drawer__option-main">
                              <strong className="evolv-food-drawer__option-name">
                                {food.name}
                              </strong>
                              <span className="evolv-food-drawer__option-serving evolv-tabular">
                                {food.quantity} {food.unit} · P{' '}
                                {food.proteinGrams}g · C {food.carbsGrams}g · F{' '}
                                {food.fatsGrams}g
                              </span>
                            </span>
                            <span className="evolv-food-drawer__option-right evolv-tabular">
                              <span className="evolv-food-drawer__option-cal">
                                {food.calories} kcal
                              </span>
                              {isSelected && (
                                <span className="evolv-food-drawer__selected-tag">
                                  Selected
                                </span>
                              )}
                            </span>
                          </button>
                        </li>
                      )
                    })}
                  </ul>
                )
              ) : filteredSample.length === 0 ? (
                <p className="evolv-food-drawer__quick-empty">
                  No sample foods match &ldquo;{searchQuery.trim()}&rdquo;.
                  Enter custom details below.
                </p>
              ) : (
                <ul className="evolv-food-drawer__list">
                  {filteredSample.map((sample) => {
                    const isSelected = selectedQuickId === sample.id
                    return (
                      <li key={sample.id}>
                        <button
                          type="button"
                          className={
                            isSelected
                              ? 'evolv-food-drawer__option evolv-food-drawer__option--selected'
                              : 'evolv-food-drawer__option'
                          }
                          onClick={() => handleSelectSample(sample)}
                        >
                          <span className="evolv-food-drawer__option-main">
                            <strong className="evolv-food-drawer__option-name">
                              {sample.name}
                            </strong>
                            <span className="evolv-food-drawer__option-serving evolv-tabular">
                              {sample.defaultQuantity} {sample.unit} · P{' '}
                              {sample.proteinGrams}g · C {sample.carbsGrams}g ·
                              F {sample.fatsGrams}g
                            </span>
                          </span>
                          <span className="evolv-food-drawer__option-right evolv-tabular">
                            <span className="evolv-food-drawer__option-cal">
                              {sample.calories} kcal
                            </span>
                            {isSelected && (
                              <span className="evolv-food-drawer__selected-tag">
                                Selected
                              </span>
                            )}
                          </span>
                        </button>
                      </li>
                    )
                  })}
                </ul>
              )}
            </div>
          )}

          <form className="evolv-food-drawer__form" onSubmit={handleSubmit}>
            <label className="evolv-food-drawer__field">
              <span className="evolv-kicker">Food Name</span>
              <input
                type="text"
                className="evolv-food-drawer__input"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Grilled Chicken Breast"
                maxLength={80}
                autoFocus
              />
            </label>

            <div className="evolv-food-drawer__row-2">
              <label className="evolv-food-drawer__field">
                <span className="evolv-kicker">Quantity</span>
                <input
                  type="number"
                  min="any"
                  step="any"
                  inputMode="decimal"
                  className="evolv-food-drawer__input evolv-tabular"
                  value={quantity}
                  onChange={(e) => setQuantity(e.target.value)}
                  placeholder="e.g. 150"
                />
              </label>

              <label className="evolv-food-drawer__field">
                <span className="evolv-kicker">Unit</span>
                <select
                  className="evolv-food-drawer__input"
                  value={unit}
                  onChange={(e) => setUnit(e.target.value as FoodUnit)}
                >
                  {FOOD_UNITS.map((u) => (
                    <option key={u.value} value={u.value}>
                      {u.label}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <p className="evolv-food-drawer__integrity-note">
              Enter total calories and macros for the quantity above (stored as
              exact totals for this serving).
            </p>

            <div className="evolv-food-drawer__row-2">
              <label className="evolv-food-drawer__field">
                <span className="evolv-kicker">Calories (kcal)</span>
                <input
                  type="number"
                  min={0}
                  step="any"
                  inputMode="decimal"
                  className="evolv-food-drawer__input evolv-tabular"
                  value={calories}
                  onChange={(e) => setCalories(e.target.value)}
                  placeholder="0"
                />
              </label>

              <label className="evolv-food-drawer__field">
                <span className="evolv-kicker">Protein (g)</span>
                <input
                  type="number"
                  min={0}
                  step="any"
                  inputMode="decimal"
                  className="evolv-food-drawer__input evolv-tabular"
                  value={proteinGrams}
                  onChange={(e) => setProteinGrams(e.target.value)}
                  placeholder="0"
                />
              </label>

              <label className="evolv-food-drawer__field">
                <span className="evolv-kicker">Carbohydrates (g)</span>
                <input
                  type="number"
                  min={0}
                  step="any"
                  inputMode="decimal"
                  className="evolv-food-drawer__input evolv-tabular"
                  value={carbsGrams}
                  onChange={(e) => setCarbsGrams(e.target.value)}
                  placeholder="0"
                />
              </label>

              <label className="evolv-food-drawer__field">
                <span className="evolv-kicker">Fat (g)</span>
                <input
                  type="number"
                  min={0}
                  step="any"
                  inputMode="decimal"
                  className="evolv-food-drawer__input evolv-tabular"
                  value={fatsGrams}
                  onChange={(e) => setFatsGrams(e.target.value)}
                  placeholder="0"
                />
              </label>
            </div>

            <label className="evolv-food-drawer__field">
              <span className="evolv-kicker">Notes (Optional)</span>
              <input
                type="text"
                className="evolv-food-drawer__input"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Preparation or timing notes"
                maxLength={120}
              />
            </label>

            {error && (
              <p className="evolv-food-drawer__error" role="alert">
                {error}
              </p>
            )}

            <button
              type="submit"
              className="evolv-nut-btn evolv-nut-btn--primary evolv-nut-btn--full"
            >
              {isEditing ? 'Save Changes' : `Add to ${category}`}
            </button>
          </form>
        </div>
      </div>
    </div>
  )
}
