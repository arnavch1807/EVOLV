export type AppRoute =
  | 'dashboard'
  | 'workouts'
  | 'nutrition'
  | 'progress'
  | 'profile'

export interface NavItem {
  id: AppRoute
  label: string
  path: string
}

export const NAV_ITEMS: readonly NavItem[] = [
  { id: 'dashboard', label: 'Dashboard', path: '/' },
  { id: 'workouts', label: 'Workouts', path: '/workouts' },
  { id: 'nutrition', label: 'Nutrition', path: '/nutrition' },
  { id: 'progress', label: 'Progress', path: '/progress' },
  { id: 'profile', label: 'Profile', path: '/profile' },
] as const
