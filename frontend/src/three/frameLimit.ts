/**
 * FrameLimit — hard 60 fps cap for the real-3D scenes.
 *
 * R3F's `frameloop="always"` renders once per `requestAnimationFrame`, so on a
 * 120 Hz / 144 Hz / ProMotion display the scene runs at the display refresh
 * rate. Both `<Canvas>` hosts (`GameCanvas`, `HeroScene`) instead run with
 * `frameloop="never"` and mount `<FrameLimiter>` inside the R3F tree: the
 * limiter owns a single rAF loop and calls R3F's `advance(timestamp)` only for
 * frames that pass the gate, so the scene renders at most `MAX_FPS` (60)
 * frames per second on any display refresh rate.
 *
 * - Pure core: `createFrameGate(fps)` — allocation-free scheduler driven by
 *   rAF timestamps. First call renders immediately. After a render the next
 *   slot is `next += interval` (a fixed schedule, not `now + interval`) so
 *   refresh rates that are not multiples of 60 Hz (75, 90, 144, 240 Hz) still
 *   average `fps` frames per second, while displays slower than `fps`
 *   (30–50 Hz) render on every tick. A stall longer than three intervals
 *   (tab switch, breakpoint, long task) resyncs the schedule so there is no
 *   burst of catch-up frames. Non-finite timestamps are ignored, `reset()`
 *   makes the next call render immediately.
 * - `FrameLimiter` — tiny R3F component: while `active`, runs the rAF loop and
 *   calls `advance(now / 1000)` for allowed frames; when `active` is false the
 *   loop is cancelled and nothing renders; reactivating starts a fresh gate so
 *   the first tick repaints immediately. No `setInterval`.
 * - Timestamps are passed to `advance` in **seconds** (rAF milliseconds ÷ 1000):
 *   in `frameloop="never"` R3F sets `clock.elapsedTime = timestamp` and
 *   `delta = timestamp - previous`, and every `useFrame` handler in the scenes
 *   reads `elapsedTime` as seconds and `delta` as seconds (damping, pulses).
 *   Page-relative seconds are monotonic, so phases (and the robot's latched
 *   `run.start`) stay coherent across pause → resume.
 */
import { useEffect } from "react"
import { useThree } from "@react-three/fiber"

/** Hard upper bound: the 3D scenes never render more than 60 frames per second. */
export const MAX_FPS = 60
/** Ideal frame spacing at {@link MAX_FPS} (16.667 ms). */
export const FRAME_INTERVAL_MS = 1000 / MAX_FPS

/** Float safety margin for `now >= next` comparisons (ms). */
const EPSILON_MS = 0.25
/** A gap of more than this many intervals resyncs the schedule (no burst). */
const MAX_STALL_INTERVALS = 3
/** Sentinel for "no schedule yet" — the next finite call renders at once. */
const UNSCHEDULED = Number.NEGATIVE_INFINITY

/** Stateful rAF-timestamp scheduler returned by {@link createFrameGate}. */
export interface FrameGate {
  /** Effective rate limit (frames per second, capped at {@link MAX_FPS}). */
  readonly fps: number
  /** Frame spacing implied by {@link fps} (milliseconds). */
  readonly intervalMs: number
  /**
   * Call once per display refresh with the rAF timestamp (ms). Returns true
   * when this tick should render a frame. Allocation-free.
   */
  shouldRender(now: number): boolean
  /** Drop the schedule: the next finite call renders immediately. */
  reset(): void
}

/** Invalid / non-positive rates fall back to 60; higher rates are capped at 60. */
function sanitizeFps(fps: number): number {
  if (!Number.isFinite(fps) || fps <= 0) return MAX_FPS
  return Math.min(fps, MAX_FPS)
}

/**
 * Creates a frame gate that yields a long-term average of at most `fps`
 * renders per second for any display refresh rate, and renders every tick on
 * displays slower than `fps`.
 */
export function createFrameGate(fps: number = MAX_FPS): FrameGate {
  const resolvedFps = sanitizeFps(fps)
  const interval = 1000 / resolvedFps
  const stallThreshold = interval * MAX_STALL_INTERVALS
  let next = UNSCHEDULED

  return {
    fps: resolvedFps,
    intervalMs: interval,
    shouldRender(now: number): boolean {
      if (!Number.isFinite(now)) return false
      if (next === UNSCHEDULED) {
        next = now + interval
        return true
      }
      if (now + EPSILON_MS < next) return false
      if (now - next > stallThreshold) {
        // Long stall (hidden tab, breakpoint, long task): render this frame
        // and restart the schedule from now instead of catching up.
        next = now + interval
      } else {
        // Fixed schedule: keeps the long-term average at `fps` on refresh
        // rates that are not a multiple of `fps`.
        next += interval
      }
      return true
    },
    reset(): void {
      next = UNSCHEDULED
    },
  }
}

/** Props of {@link FrameLimiter}. */
export interface FrameLimiterProps {
  /** Target maximum frames per second (default and ceiling: {@link MAX_FPS}). */
  fps?: number
  /** When false the loop is cancelled and no frames are advanced. */
  active?: boolean
}

/**
 * R3F component that drives a `frameloop="never"` canvas at most `fps` times
 * per second. Mount it inside `<Canvas>`; renders nothing.
 */
export function FrameLimiter({
  fps = MAX_FPS,
  active = true,
}: FrameLimiterProps): null {
  const advance = useThree((state) => state.advance)

  useEffect(() => {
    if (!active) return
    // A fresh gate behaves like `reset()`: the first tick renders immediately.
    const gate = createFrameGate(fps)
    if (typeof requestAnimationFrame !== "function") {
      // Non-browser environment (SSR / bare test): paint a single frame.
      advance(performance.now() / 1000)
      return
    }
    let handle = 0
    let cancelled = false
    const tick = (now: number) => {
      if (cancelled) return
      handle = requestAnimationFrame(tick)
      if (gate.shouldRender(now)) advance(now / 1000)
    }
    handle = requestAnimationFrame(tick)
    return () => {
      cancelled = true
      if (typeof cancelAnimationFrame === "function") {
        cancelAnimationFrame(handle)
      }
    }
  }, [active, advance, fps])

  return null
}
