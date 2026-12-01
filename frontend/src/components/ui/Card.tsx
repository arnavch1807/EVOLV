import type { ReactNode } from 'react'
import './Card.css'

export interface CardProps {
  title?: string
  subtitle?: string
  className?: string
  children: ReactNode
}

/**
 * Reusable dark-surface container used across EVOLV pages.
 */
export function Card({ title, subtitle, className, children }: CardProps) {
  const classes = className ? `evolv-card ${className}` : 'evolv-card'

  return (
    <section className={classes}>
      {(title || subtitle) && (
        <header className="evolv-card__header">
          {title && <h2 className="evolv-card__title">{title}</h2>}
          {subtitle && <p className="evolv-card__subtitle">{subtitle}</p>}
        </header>
      )}
      <div className="evolv-card__body">{children}</div>
    </section>
  )
}
