import { createContext } from 'react'
import type {
  FeedbackModalData,
  ToastInput,
  ToastItem,
} from '../types/feedback'

export interface FeedbackContextValue {
  toasts: ToastItem[]
  modal: FeedbackModalData | null
  showToast: (input: ToastInput) => void
  dismissToast: (id: string) => void
  openModal: (data: FeedbackModalData) => void
  dismissModal: () => void
}

export const FeedbackContext = createContext<FeedbackContextValue | null>(null)
