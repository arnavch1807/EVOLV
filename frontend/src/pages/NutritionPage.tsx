import { useCallback, useEffect, useRef, useState } from 'react'
import { DailyNutritionOverview } from '../components/nutrition/DailyNutritionOverview'
import { FoodEntryDrawer } from '../components/nutrition/FoodEntryDrawer'
import { MealTimeline } from '../components/nutrition/MealTimeline'
import { TargetsEditor } from '../components/nutrition/TargetsEditor'
import { ApiStateBanner } from '../components/ui/ApiStateBanner'
import { useFeedback } from '../context/useFeedback'
import { isAbortError } from '../services/apiClient'
import {
  addMealEntry,
  createMeal,
  deleteMealEntry,
  fetchMealsByDate,
  fetchNutritionTargets,
  updateMealEntry,
  upsertNutritionTargets,
} from '../services/api/nutritionApi'
import { fetchXpSummary } from '../services/api/xpApi'
import {
  buildActionToast,
  buildLevelUpModal,
  buildMealLoggedToast,
} from '../services/feedbackMapper'
import {
  formatDisplayDate,
  getTodayLocalDate,
  shiftLocalDate,
} from '../services/nutritionEngine'
import { getRecentFoods } from '../services/nutritionStorage'
import type {
  FoodEntry,
  MacroTotals,
  MealCategory,
  MealRecord,
  NutritionTargets,
} from '../types/nutrition'
import type { LevelProgression, XpSyncResult } from '../types/xp'
import './NutritionPage.css'

interface DrawerState {
  category: MealCategory
  editingFood: FoodEntry | null
}

const EMPTY_TOTALS: MacroTotals = {
  calories: 0,
  proteinGrams: 0,
  carbsGrams: 0,
  fatsGrams: 0,
}

/**
 * Functional EVOLV Nutrition & Meal Logging page backed by the Nutrition & XP APIs.
 */
export function NutritionPage() {
  const [dayMeals, setDayMeals] = useState<MealRecord[]>([])
  const [dailyTotals, setDailyTotals] = useState<MacroTotals>(EMPTY_TOTALS)
  const [targets, setTargets] = useState<NutritionTargets>({})
  const [selectedDate, setSelectedDate] = useState<string>(() =>
    getTodayLocalDate()
  )
  const [drawer, setDrawer] = useState<DrawerState | null>(null)
  const [showTargets, setShowTargets] = useState(false)
  const [loading, setLoading] = useState(true)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)
  const [xpProgression, setXpProgression] = useState<LevelProgression | null>(
    null
  )
  const submittingRef = useRef(false)
  const { showToast, openModal } = useFeedback()

  const today = getTodayLocalDate()
  const recentFoods = getRecentFoods(dayMeals, 6)

  const loadDayMeals = useCallback(
    async (dateStr: string, signal?: AbortSignal) => {
      const result = await fetchMealsByDate(dateStr, signal)
      setDayMeals(result.meals)
      setDailyTotals(result.dailyTotals)
    },
    []
  )

  const loadInitialData = useCallback(
    async (dateStr: string, signal?: AbortSignal) => {
      setLoading(true)
      setErrorMessage(null)
      try {
        const [mealsResult, targetsResult, xpResult] = await Promise.all([
          fetchMealsByDate(dateStr, signal),
          fetchNutritionTargets(signal),
          fetchXpSummary(signal),
        ])
        setDayMeals(mealsResult.meals)
        setDailyTotals(mealsResult.dailyTotals)
        setTargets(targetsResult)
        setXpProgression(xpResult)
      } catch (err) {
        if (isAbortError(err)) {
          return
        }
        setErrorMessage(
          err instanceof Error ? err.message : 'Failed to load nutrition data.'
        )
      } finally {
        setLoading(false)
      }
    },
    []
  )

  useEffect(() => {
    const controller = new AbortController()
    void loadInitialData(selectedDate, controller.signal)
    return () => controller.abort()
  }, [selectedDate, loadInitialData])

  const handleSaveTargets = async (nextTargets: NutritionTargets) => {
    setErrorMessage(null)
    try {
      const saved = await upsertNutritionTargets(nextTargets)
      setTargets(saved)
      const hasAnyTarget = Object.values(saved).some((v) => v !== undefined)
      showToast(
        buildActionToast(
          hasAnyTarget ? 'Daily targets saved' : 'Daily targets cleared',
          'Synced with EVOLV backend'
        )
      )
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Unable to save targets.'
      )
    }
  }

  const handleSaveFood = async (entryData: Omit<FoodEntry, 'id'>) => {
    if (!drawer || submittingRef.current) {
      return
    }
    submittingRef.current = true
    setErrorMessage(null)
    const { category, editingFood } = drawer

    try {
      if (editingFood) {
        const targetMeal = dayMeals.find((meal) => meal.category === category)
        if (!targetMeal) {
          throw new Error('Meal record was not found for editing.')
        }
        await updateMealEntry(targetMeal.id, editingFood.id, entryData)
        await loadDayMeals(selectedDate)
        showToast(
          buildActionToast(
            `Updated ${entryData.name}`,
            `${category} · ${entryData.calories} kcal`
          )
        )
      } else {
        const existingMeal = dayMeals.find((m) => m.category === category)
        const xpAward = existingMeal
          ? (await addMealEntry(existingMeal.id, entryData)).xpAward
          : (
              await createMeal({
                category,
                mealDate: selectedDate,
                entries: [entryData],
              })
            ).xpAward

        await loadDayMeals(selectedDate)

        const previousLevel = xpProgression?.level ?? 1
        let nextProg = xpProgression
        if (xpAward.xpAwarded) {
          nextProg = await fetchXpSummary()
          setXpProgression(nextProg)
        }

        const safeProg: LevelProgression = nextProg ?? {
          level: previousLevel,
          totalXp: 0,
          currentLevelThresholdXp: 0,
          nextLevelThresholdXp: 100,
          currentLevelXp: 0,
          xpForNextLevel: 100,
          xpRemaining: 100,
          progressPercent: 0,
        }

        const xpSync: XpSyncResult = {
          ledger: [],
          newlyAwarded: [],
          totalXpAwardedNow: xpAward.xpAwarded ? xpAward.xpAmount : 0,
          previousLevel,
          newLevel: safeProg.level,
          leveledUp: xpAward.xpAwarded && safeProg.level > previousLevel,
          progression: safeProg,
        }

        showToast(buildMealLoggedToast(entryData, category, xpSync))
        const levelUpModal = buildLevelUpModal(xpSync)
        if (levelUpModal) {
          openModal(levelUpModal)
        }
      }

      setDrawer(null)
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Unable to save food entry.'
      )
    } finally {
      submittingRef.current = false
    }
  }

  const handleRemoveFood = async (mealId: string, foodId: string) => {
    setErrorMessage(null)
    try {
      await deleteMealEntry(mealId, foodId)
      await loadDayMeals(selectedDate)
      showToast(buildActionToast('Food entry removed'))
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Unable to remove food entry.'
      )
    }
  }

  return (
    <div className="evolv-nut-page">
      {errorMessage && (
        <ApiStateBanner
          message={errorMessage}
          onRetry={() => void loadInitialData(selectedDate)}
          onDismiss={() => setErrorMessage(null)}
        />
      )}

      <header className="evolv-nut-page__header">
        <div className="evolv-nut-page__identity">
          <p className="evolv-kicker">Fueling Console</p>
          <h1 className="evolv-nut-page__title">Nutrition</h1>
          <p className="evolv-nut-page__subtitle">
            Record meals, monitor energy and macros, and review historical
            intake.
          </p>
        </div>

        <div className="evolv-nut-page__controls">
          <div
            className="evolv-nut-page__date-nav"
            aria-label="Date navigation"
          >
            <button
              type="button"
              className="evolv-nut-page__nav-btn"
              aria-label="Previous day"
              onClick={() =>
                setSelectedDate((d) => shiftLocalDate(d, -1))
              }
            >
              ‹
            </button>
            <span className="evolv-nut-page__date-label evolv-tabular">
              {formatDisplayDate(selectedDate)}
            </span>
            <button
              type="button"
              className="evolv-nut-page__nav-btn"
              aria-label="Next day"
              onClick={() =>
                setSelectedDate((d) => shiftLocalDate(d, 1))
              }
            >
              ›
            </button>
          </div>

          <div className="evolv-nut-page__sub-actions">
            <input
              type="date"
              className="evolv-nut-page__date-input evolv-tabular"
              value={selectedDate}
              aria-label="Jump to date"
              onChange={(e) => {
                if (e.target.value) {
                  setSelectedDate(e.target.value)
                }
              }}
            />

            {selectedDate !== today && (
              <button
                type="button"
                className="evolv-nut-page__action-btn"
                onClick={() => setSelectedDate(today)}
              >
                Today
              </button>
            )}

            <button
              type="button"
              className={
                showTargets
                  ? 'evolv-nut-page__action-btn evolv-nut-page__action-btn--active'
                  : 'evolv-nut-page__action-btn'
              }
              aria-expanded={showTargets}
              onClick={() => setShowTargets((prev) => !prev)}
            >
              {showTargets ? 'Hide Targets' : 'Targets'}
            </button>
          </div>
        </div>
      </header>

      {loading && (
        <ApiStateBanner message="Loading daily nutrition logs…" tone="info" />
      )}

      <div className="evolv-nut-page__workspace">
        <aside className="evolv-nut-page__rail">
          <DailyNutritionOverview
            totals={dailyTotals}
            targets={targets}
            onOpenTargets={() => setShowTargets(true)}
          />

          {showTargets && (
            <TargetsEditor
              targets={targets}
              onSave={(next) => void handleSaveTargets(next)}
              onClose={() => setShowTargets(false)}
            />
          )}

          <p className="evolv-nut-page__storage-note">
            Synced with EVOLV backend.
          </p>
        </aside>

        <div key={selectedDate} className="evolv-nut-page__stage">
          {!loading && dayMeals.length === 0 && (
            <div className="evolv-nut-page__empty-day">
              <p className="evolv-nut-page__empty-title">
                No meals logged for {formatDisplayDate(selectedDate)}.
              </p>
              <p className="evolv-nut-page__empty-copy">
                Select any meal below to log food entries for this date.
              </p>
            </div>
          )}

          <MealTimeline
            meals={dayMeals}
            onAddFood={(category) =>
              setDrawer({ category, editingFood: null })
            }
            onEditFood={(category, food) =>
              setDrawer({ category, editingFood: food })
            }
            onRemoveFood={(mealId, foodId) => void handleRemoveFood(mealId, foodId)}
          />
        </div>
      </div>

      {drawer && (
        <FoodEntryDrawer
          category={drawer.category}
          initialFood={drawer.editingFood}
          recentFoods={recentFoods}
          onSave={(data) => void handleSaveFood(data)}
          onClose={() => setDrawer(null)}
        />
      )}
    </div>
  )
}
