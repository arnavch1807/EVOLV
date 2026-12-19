import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react'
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
  const [headerHidden, setHeaderHidden] = useState(false)
  const [headerScrolled, setHeaderScrolled] = useState(false)
  const mainRef = useRef<HTMLElement | null>(null)
  const lastScrollY = useRef(0)

  const activeItem =
    NAV_ITEMS.find((item) => item.id === activeRoute) ?? NAV_ITEMS[0]

  useEffect(() => {
    const handleScroll = () => {
      const currentY = window.scrollY
      setHeaderScrolled(currentY > 20)
      if (currentY > 96 && currentY > lastScrollY.current + 6) {
        setHeaderHidden(true)
      } else if (currentY < lastScrollY.current - 6 || currentY <= 48) {
        setHeaderHidden(false)
      }
      lastScrollY.current = currentY
    }

    window.addEventListener('scroll', handleScroll, { passive: true })
    return () => window.removeEventListener('scroll', handleScroll)
  }, [])

  useEffect(() => {
    const container = mainRef.current
    if (!container) {
      return
    }

    const targets = new Set<Element>()
    const collectTargets = () => {
      const nodes = container.querySelectorAll(
        'section, article, .evolv-card, .evolv-hero, .evolv-activity, .evolv-workout-chart, .evolv-nutrition-chart, .evolv-daily, .evolv-nutrition, .evolv-profile__xp'
      )
      nodes.forEach((node) => {
        if (!targets.has(node)) {
          targets.add(node)
          node.classList.add('evolv-scroll-item')
        }
      })
    }

    collectTargets()

    if (typeof IntersectionObserver === 'undefined') {
      targets.forEach((el) => el.classList.add('evolv-scroll-item--visible'))
      return
    }

    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            entry.target.classList.add('evolv-scroll-item--visible')
            observer.unobserve(entry.target)
          }
        })
      },
      { threshold: 0.06, rootMargin: '0px 0px -20px 0px' }
    )

    targets.forEach((el) => observer.observe(el))

    const mutationObserver = new MutationObserver(() => {
      collectTargets()
      targets.forEach((el) => {
        if (!el.classList.contains('evolv-scroll-item--visible')) {
          observer.observe(el)
        }
      })
    })
    mutationObserver.observe(container, { childList: true, subtree: true })

    return () => {
      observer.disconnect()
      mutationObserver.disconnect()
    }
  }, [activeRoute])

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
      <header
        className={[
          'evolv-shell__header',
          headerScrolled ? 'evolv-shell__header--scrolled' : '',
          headerHidden ? 'evolv-shell__header--hidden' : '',
        ]
          .filter(Boolean)
          .join(' ')}
      >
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

      <main ref={mainRef} key={activeRoute} className="evolv-shell__main">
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
