import type { AppRoute } from '../../types/navigation'

interface NavIconProps {
  route: AppRoute
}

/**
 * Minimal geometric SVG icons for EVOLV primary navigation.
 */
export function NavIcon({ route }: NavIconProps) {
  switch (route) {
    case 'dashboard':
      return (
        <svg viewBox="0 0 20 20" fill="none" aria-hidden="true">
          <rect
            x="2.5"
            y="2.5"
            width="6"
            height="6"
            rx="1"
            stroke="currentColor"
            strokeWidth="1.6"
          />
          <rect
            x="11.5"
            y="2.5"
            width="6"
            height="6"
            rx="1"
            stroke="currentColor"
            strokeWidth="1.6"
          />
          <rect
            x="2.5"
            y="11.5"
            width="6"
            height="6"
            rx="1"
            stroke="currentColor"
            strokeWidth="1.6"
          />
          <rect
            x="11.5"
            y="11.5"
            width="6"
            height="6"
            rx="1"
            stroke="currentColor"
            strokeWidth="1.6"
          />
        </svg>
      )
    case 'workouts':
      return (
        <svg viewBox="0 0 20 20" fill="none" aria-hidden="true">
          <path
            d="M3 7.5v5M5.5 5.5v9M14.5 5.5v9M17 7.5v5M5.5 10h9"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinecap="round"
          />
        </svg>
      )
    case 'nutrition':
      return (
        <svg viewBox="0 0 20 20" fill="none" aria-hidden="true">
          <circle
            cx="10"
            cy="10"
            r="6.5"
            stroke="currentColor"
            strokeWidth="1.6"
          />
          <path
            d="M10 3.5V10l4.5 2.5"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      )
    case 'progress':
      return (
        <svg viewBox="0 0 20 20" fill="none" aria-hidden="true">
          <path
            d="M3 15.5h14M5 12.5l3.5-3.5 3 2.5L16 6"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      )
    case 'profile':
      return (
        <svg viewBox="0 0 20 20" fill="none" aria-hidden="true">
          <circle
            cx="10"
            cy="6.75"
            r="3.25"
            stroke="currentColor"
            strokeWidth="1.6"
          />
          <path
            d="M4 16.5c.75-2.75 3.1-4.25 6-4.25s5.25 1.5 6 4.25"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinecap="round"
          />
        </svg>
      )
  }
}
