import { useEffect, useState } from "react"

import { prefersReducedMotion, subscribeReducedMotion } from "./motion"

/**
 * Live `prefers-reduced-motion: reduce` preference. An explicit `override`
 * (host-computed or test value) wins when provided.
 */
export function useReducedMotion(override?: boolean): boolean {
  const [reduced, setReduced] = useState(prefersReducedMotion)

  useEffect(() => {
    if (override !== undefined) return undefined
    return subscribeReducedMotion(setReduced)
  }, [override])

  return override ?? reduced
}
