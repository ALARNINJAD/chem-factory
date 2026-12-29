/**
 * Reduced-motion preference helpers. Safe when `matchMedia` is missing
 * (jsdom, SSR) or throws.
 */

export const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)"

/** One-shot check of the user's reduced-motion preference. Never throws. */
export function prefersReducedMotion(): boolean {
  try {
    if (typeof window === "undefined") return false
    if (typeof window.matchMedia !== "function") return false
    return window.matchMedia(REDUCED_MOTION_QUERY).matches === true
  } catch {
    return false
  }
}

/**
 * Subscribes to live reduced-motion changes and returns an unsubscribe
 * function. Falls back to the legacy `addListener` API; returns a no-op
 * unsubscribe when `matchMedia` is unavailable.
 */
export function subscribeReducedMotion(
  listener: (reduced: boolean) => void
): () => void {
  try {
    if (typeof window === "undefined") return () => {}
    if (typeof window.matchMedia !== "function") return () => {}
    const query = window.matchMedia(REDUCED_MOTION_QUERY)
    const handler = (event: MediaQueryListEvent) => listener(event.matches)

    if (typeof query.addEventListener === "function") {
      query.addEventListener("change", handler)
      return () => query.removeEventListener("change", handler)
    }
    if (typeof query.addListener === "function") {
      query.addListener(handler)
      return () => query.removeListener(handler)
    }
    return () => {}
  } catch {
    return () => {}
  }
}

/** Motion durations shared with the CSS `--cf-dur-*` tokens (ms). */
export const MOTION_FAST_MS = 120
export const MOTION_BASE_MS = 200
export const MOTION_SLOW_MS = 420

/** Pickup result arc + drag ghost feedback timings (ms). */
export const RESULT_ARC_MS = 450
export const GHOST_RETURN_MS = 120
export const GHOST_SNAP_MS = 150

/** Coin counter timings (ms). */
export const COIN_TICK_MS = 350
export const DELTA_CHIP_MS = 700

/** 2D point in CSS pixels. */
export interface Point2D {
  readonly x: number
  readonly y: number
}

function clamp01(t: number): number {
  if (!Number.isFinite(t)) return t > 0 ? 1 : 0
  return t < 0 ? 0 : t > 1 ? 1 : t
}

/** Ease-out cubic: fast start, soft settle. Clamps `t` to `[0, 1]`. */
export function easeOutCubic(t: number): number {
  const c = 1 - clamp01(t)
  return 1 - c * c * c
}

/** Symmetric ease-in-out cubic. Clamps `t` to `[0, 1]`. */
export function easeInOutCubic(t: number): number {
  const x = clamp01(t)
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2
}

/** Linear interpolation with clamped `t`. */
export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * clamp01(t)
}

/** Point on a quadratic Bézier at `t` (clamped to `[0, 1]`). */
export function quadraticBezier(
  p0: Point2D,
  p1: Point2D,
  p2: Point2D,
  t: number
): Point2D {
  const x = clamp01(t)
  const u = 1 - x
  return {
    x: u * u * p0.x + 2 * u * x * p1.x + x * x * p2.x,
    y: u * u * p0.y + 2 * u * x * p1.y + x * x * p2.y,
  }
}
