import { useEffect, useRef, useState } from "react"

import { COIN_TICK_MS, easeOutCubic, lerp } from "@/lib/motion"

export interface CountUpOptions {
  /** Animation length; defaults to `COIN_TICK_MS`. */
  durationMs?: number
  /** `false` snaps straight to `target` (reduced motion, static readouts). */
  enabled?: boolean
}

/**
 * Displays `target`, counting from the previously displayed value with an
 * ease-out curve whenever `target` changes while enabled. First render and
 * disabled state return `target` unchanged.
 */
export function useCountUp(
  target: number,
  { durationMs = COIN_TICK_MS, enabled = true }: CountUpOptions = {}
): number {
  const [displayed, setDisplayed] = useState(target)
  const displayedRef = useRef(target)
  const rafRef = useRef<number | null>(null)

  useEffect(() => {
    const cancel = () => {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current)
        rafRef.current = null
      }
    }

    if (!enabled || target === displayedRef.current) {
      cancel()
      if (displayedRef.current !== target) {
        displayedRef.current = target
        setDisplayed(target)
      }
      return cancel
    }

    const from = displayedRef.current
    let start: number | null = null
    const step = (timestamp: number) => {
      if (start === null) start = timestamp
      const progress = Math.min(1, (timestamp - start) / durationMs)
      const next =
        progress >= 1
          ? target
          : Math.round(lerp(from, target, easeOutCubic(progress)))
      displayedRef.current = next
      setDisplayed(next)
      if (progress < 1) {
        rafRef.current = requestAnimationFrame(step)
      } else {
        rafRef.current = null
      }
    }
    rafRef.current = requestAnimationFrame(step)
    return cancel
  }, [target, enabled, durationMs])

  return displayed
}
