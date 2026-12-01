import { useEffect, useRef, useState } from 'react'

export interface AnimatedXpCounterProps {
  target: number
  durationMs?: number
}

function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false
  }
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

/**
 * Smoothly counts from 0 to target XP on mount, snapping immediately
 * when prefers-reduced-motion is enabled.
 */
export function AnimatedXpCounter({
  target,
  durationMs = 750,
}: AnimatedXpCounterProps) {
  const safeTarget = Number.isFinite(target) ? Math.max(0, Math.round(target)) : 0
  const skipAnimation = prefersReducedMotion() || safeTarget === 0
  const [animatedValue, setAnimatedValue] = useState(0)
  const rafRef = useRef(0)

  useEffect(() => {
    if (skipAnimation) {
      return
    }

    const startTime = performance.now()

    const tick = (now: number) => {
      const elapsed = now - startTime
      const progress = Math.min(1, elapsed / durationMs)
      const eased = 1 - Math.pow(1 - progress, 3)
      setAnimatedValue(Math.round(eased * safeTarget))
      if (progress < 1) {
        rafRef.current = window.requestAnimationFrame(tick)
      }
    }

    rafRef.current = window.requestAnimationFrame(tick)
    return () => window.cancelAnimationFrame(rafRef.current)
  }, [safeTarget, durationMs, skipAnimation])

  const displayValue = skipAnimation ? safeTarget : animatedValue

  return <span className="evolv-tabular">+{displayValue.toLocaleString()} XP</span>
}
