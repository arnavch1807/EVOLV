import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { createId } from '../services/workoutStorage'
import type {
  FeedbackModalData,
  ToastInput,
  ToastItem,
} from '../types/feedback'
import { FeedbackContext } from './feedbackContextValue'

const MAX_VISIBLE_TOASTS = 3
const DEFAULT_TOAST_DURATION = 3000
const EXIT_ANIMATION_MS = 170

export function FeedbackProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([])
  const [modal, setModal] = useState<FeedbackModalData | null>(null)

  const timersRef = useRef<Map<string, number>>(new Map())

  const clearToastTimer = useCallback((id: string) => {
    const timer = timersRef.current.get(id)
    if (timer !== undefined) {
      window.clearTimeout(timer)
      timersRef.current.delete(id)
    }
  }, [])

  const dismissToast = useCallback(
    (id: string) => {
      clearToastTimer(id)
      setToasts((prev) =>
        prev.map((t) => (t.id === id ? { ...t, exiting: true } : t))
      )
      const removeTimer = window.setTimeout(() => {
        timersRef.current.delete(`remove:${id}`)
        setToasts((prev) => prev.filter((t) => t.id !== id))
      }, EXIT_ANIMATION_MS)
      timersRef.current.set(`remove:${id}`, removeTimer)
    },
    [clearToastTimer]
  )

  const showToast = useCallback(
    (input: ToastInput) => {
      const id = createId('toast')
      const duration = input.durationMs ?? DEFAULT_TOAST_DURATION

      setToasts((prev) => {
        const next = [...prev, { ...input, id }]
        if (next.length > MAX_VISIBLE_TOASTS) {
          const overflow = next.slice(0, next.length - MAX_VISIBLE_TOASTS)
          for (const old of overflow) {
            clearToastTimer(old.id)
          }
          return next.slice(-MAX_VISIBLE_TOASTS)
        }
        return next
      })

      const timer = window.setTimeout(() => {
        dismissToast(id)
      }, duration)
      timersRef.current.set(id, timer)
    },
    [clearToastTimer, dismissToast]
  )

  const openModal = useCallback((data: FeedbackModalData) => {
    setModal(data)
  }, [])

  const dismissModal = useCallback(() => {
    setModal(null)
  }, [])

  useEffect(() => {
    const timers = timersRef.current
    return () => {
      for (const timer of timers.values()) {
        window.clearTimeout(timer)
      }
      timers.clear()
    }
  }, [])

  return (
    <FeedbackContext.Provider
      value={{
        toasts,
        modal,
        showToast,
        dismissToast,
        openModal,
        dismissModal,
      }}
    >
      {children}
    </FeedbackContext.Provider>
  )
}
