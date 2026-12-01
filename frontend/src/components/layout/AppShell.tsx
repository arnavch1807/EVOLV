import type { MouseEvent, ReactNode } from 'react'
import { NAV_ITEMS, type AppRoute } from '../../types/navigation'
import { NavIcon } from './NavIcons'
import './AppShell.css'

export interface AppShellProps {
  activeRoute: AppRoute
  onNavigate: (route: AppRoute) => void
  children: ReactNode
}

/**
 * Shared EVOLV application shell providing the persistent header,
 * responsive desktop/mobile navigation, and main content stage.
 */
export function AppShell({ activeRoute, onNavigate, children }: AppShellProps) {
  const activeItem =
    NAV_ITEMS.find((item) => item.id === activeRoute) ?? NAV_ITEMS[0]

  const handleLinkClick = (
    event: MouseEvent<HTMLAnchorElement>,
    route: AppRoute
  ) => {
    if (
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey ||
      event.button !== 0
    ) {
      return
    }
    event.preventDefault()
    onNavigate(route)
  }

  return (
    <div className="evolv-shell">
      <header className="evolv-shell__header">
        <div className="evolv-shell__header-inner">
          <a
            href="/"
            className="evolv-shell__brand"
            onClick={(e) => handleLinkClick(e, 'dashboard')}
          >
            <span className="evolv-shell__brand-mark" aria-hidden="true" />
            <span className="evolv-shell__wordmark">EVOLV</span>
            <span className="evolv-shell__tagline">
              Evolve beyond your limits.
            </span>
          </a>

          <nav
            className="evolv-shell__desktop-nav"
            aria-label="Primary navigation"
          >
            {NAV_ITEMS.map((item) => {
              const isActive = item.id === activeRoute
              return (
                <a
                  key={item.id}
                  href={item.path}
                  className={
                    isActive
                      ? 'evolv-shell__nav-link evolv-shell__nav-link--active'
                      : 'evolv-shell__nav-link'
                  }
                  aria-current={isActive ? 'page' : undefined}
                  onClick={(e) => handleLinkClick(e, item.id)}
                >
                  <span className="evolv-shell__nav-icon">
                    <NavIcon route={item.id} />
                  </span>
                  <span>{item.label}</span>
                </a>
              )
            })}
          </nav>

          <span className="evolv-shell__mobile-context evolv-kicker">
            {activeItem.label}
          </span>
        </div>
      </header>

      <main key={activeRoute} className="evolv-shell__main">
        {children}
      </main>

      <nav
        className="evolv-shell__mobile-nav"
        aria-label="Mobile primary navigation"
      >
        {NAV_ITEMS.map((item) => {
          const isActive = item.id === activeRoute
          return (
            <a
              key={item.id}
              href={item.path}
              className={
                isActive
                  ? 'evolv-shell__mobile-link evolv-shell__mobile-link--active'
                  : 'evolv-shell__mobile-link'
              }
              aria-current={isActive ? 'page' : undefined}
              onClick={(e) => handleLinkClick(e, item.id)}
            >
              <span className="evolv-shell__mobile-icon">
                <NavIcon route={item.id} />
              </span>
              <span className="evolv-shell__mobile-label">{item.label}</span>
            </a>
          )
        })}
      </nav>
    </div>
  )
}
