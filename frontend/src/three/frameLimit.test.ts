import { createElement } from "react"
import { render } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const { advanceMock } = vi.hoisted(() => ({ advanceMock: vi.fn() }))

// FrameLimiter only needs `useThree(selector)` → `advance`; stubbing R3F keeps
// this suite free of three.js / WebGL.
vi.mock("@react-three/fiber", () => ({
  useThree: (selector: (state: { advance: typeof advanceMock }) => unknown) =>
    selector({ advance: advanceMock }),
}))

import {
  FRAME_INTERVAL_MS,
  FrameLimiter,
  MAX_FPS,
  createFrameGate,
  type FrameGate,
} from "./frameLimit"

/** Feeds rAF timestamps for a display refresh rate over `durationMs` (half-open). */
function simulateAtHz(
  gate: FrameGate,
  hz: number,
  durationMs: number
): number[] {
  const renders: number[] = []
  const step = 1000 / hz
  for (let k = 0; k * step < durationMs - 1e-9; k++) {
    const now = k * step
    if (gate.shouldRender(now)) renders.push(now)
  }
  return renders
}

/** Most renders inside any half-open 1 s window (candidate starts: renders + 1 ms grid). */
function maxRendersInRollingWindow(
  renders: readonly number[],
  windowMs = 1000
): number {
  if (renders.length === 0) return 0
  const starts = new Set<number>(renders)
  for (let t = Math.floor(renders[0]); t <= renders[renders.length - 1]; t++) {
    starts.add(t)
  }
  let max = 0
  for (const start of starts) {
    let count = 0
    for (const t of renders) {
      if (t >= start && t < start + windowMs - 1e-9) count++
    }
    if (count > max) max = count
  }
  return max
}

describe("frameLimit constants", () => {
  it("caps at 60 fps (16.667 ms frame interval)", () => {
    expect(MAX_FPS).toBe(60)
    expect(FRAME_INTERVAL_MS).toBeCloseTo(1000 / 60, 12)
  })
})

describe("createFrameGate — refresh-rate simulations", () => {
  const cases: Array<{
    hz: number
    durationMs: number
    expected: number
    tolerance: number
  }> = [
    // Displays at or above 60 Hz: capped at ~60 renders/s.
    { hz: 60, durationMs: 2000, expected: 120, tolerance: 0 },
    { hz: 75, durationMs: 2000, expected: 120, tolerance: 2 },
    { hz: 90, durationMs: 2000, expected: 120, tolerance: 2 },
    { hz: 120, durationMs: 2000, expected: 120, tolerance: 0 },
    { hz: 144, durationMs: 2000, expected: 120, tolerance: 2 },
    { hz: 165, durationMs: 2000, expected: 120, tolerance: 2 },
    { hz: 240, durationMs: 1000, expected: 60, tolerance: 1 },
    // Displays slower than 60 Hz: every tick renders (the maximum possible).
    { hz: 30, durationMs: 1000, expected: 30, tolerance: 0 },
    { hz: 45, durationMs: 1000, expected: 45, tolerance: 0 },
    { hz: 50, durationMs: 1000, expected: 50, tolerance: 0 },
  ]

  it.each(cases)(
    "$hz Hz over $durationMs ms → $expected renders (±$tolerance)",
    ({ hz, durationMs, expected, tolerance }) => {
      const renders = simulateAtHz(createFrameGate(), hz, durationMs)
      expect(renders.length).toBeGreaterThanOrEqual(expected - tolerance)
      expect(renders.length).toBeLessThanOrEqual(expected + tolerance)
      // Long-term average never exceeds the 60 fps ceiling.
      expect(renders.length / (durationMs / 1000)).toBeLessThanOrEqual(
        MAX_FPS + 1e-9
      )
    }
  )

  it("120 Hz → exactly every other tick (60 renders/s)", () => {
    const renders = simulateAtHz(createFrameGate(), 120, 2000)
    expect(renders).toHaveLength(120)
    const tick = 1000 / 120
    renders.forEach((t, i) => expect(t).toBeCloseTo(i * 2 * tick, 6))
  })

  it("60 Hz → every tick, never more", () => {
    const gate = createFrameGate()
    const tick = 1000 / 60
    for (let k = 0; k < 120; k++) {
      expect(gate.shouldRender(k * tick)).toBe(true)
    }
  })

  it("never renders more than 60 frames in any rolling 1 s window", () => {
    for (const [hz, durationMs] of [
      [60, 2000],
      [75, 2000],
      [90, 2000],
      [120, 2000],
      [144, 2000],
      [240, 1000],
      [165, 2000],
    ] as const) {
      const renders = simulateAtHz(createFrameGate(), hz, durationMs)
      expect(maxRendersInRollingWindow(renders, 1000)).toBeLessThanOrEqual(
        MAX_FPS
      )
    }
  })

  it("custom lower fps: 30 fps gate at 120 Hz → 30 renders/s", () => {
    const gate = createFrameGate(30)
    expect(gate.fps).toBe(30)
    expect(gate.intervalMs).toBeCloseTo(1000 / 30, 9)
    const renders = simulateAtHz(gate, 120, 2000)
    expect(renders.length).toBeGreaterThanOrEqual(59)
    expect(renders.length).toBeLessThanOrEqual(60)
    expect(maxRendersInRollingWindow(renders, 1000)).toBeLessThanOrEqual(30)
  })
})

describe("createFrameGate — fps sanitising", () => {
  it("defaults to 60 fps when fps is missing, non-finite or non-positive", () => {
    for (const fps of [
      undefined,
      0,
      -1,
      -60,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
    ]) {
      const gate = createFrameGate(fps)
      expect(gate.fps).toBe(MAX_FPS)
      expect(gate.intervalMs).toBeCloseTo(FRAME_INTERVAL_MS, 12)
    }
  })

  it("never exceeds the 60 fps ceiling, even when asked for more", () => {
    for (const fps of [61, 90, 120, 144, 240]) {
      expect(createFrameGate(fps).fps).toBe(MAX_FPS)
    }
  })
})

describe("createFrameGate — edge cases", () => {
  it("renders immediately on the first call, then waits one interval", () => {
    const gate = createFrameGate()
    expect(gate.shouldRender(1000)).toBe(true)
    expect(gate.shouldRender(1000)).toBe(false)
    expect(gate.shouldRender(1000 + FRAME_INTERVAL_MS - 1)).toBe(false)
    expect(gate.shouldRender(1000 + FRAME_INTERVAL_MS)).toBe(true)
    expect(gate.shouldRender(1000 + FRAME_INTERVAL_MS + 1)).toBe(false)
  })

  it("ignores non-finite timestamps without touching the schedule", () => {
    const gate = createFrameGate()
    expect(gate.shouldRender(Number.NaN)).toBe(false)
    expect(gate.shouldRender(Number.POSITIVE_INFINITY)).toBe(false)
    expect(gate.shouldRender(Number.NEGATIVE_INFINITY)).toBe(false)
    // Still unscheduled → the first finite call renders immediately.
    expect(gate.shouldRender(0)).toBe(true)

    // Mid-sequence: NaNs neither render nor shift the fixed schedule.
    expect(gate.shouldRender(Number.NaN)).toBe(false)
    expect(gate.shouldRender(Number.POSITIVE_INFINITY)).toBe(false)
    expect(gate.shouldRender(8)).toBe(false)
    expect(gate.shouldRender(16)).toBe(false)
    expect(gate.shouldRender(FRAME_INTERVAL_MS)).toBe(true)
  })

  it("long stall (tab switch / breakpoint) → one frame, then resumes ~60/s with no burst", () => {
    const gate = createFrameGate()
    const tick60 = 1000 / 60
    let last = 0
    for (let k = 0; k < 30; k++) {
      last = k * tick60
      expect(gate.shouldRender(last)).toBe(true)
    }
    expect(gate.shouldRender(last + tick60 / 2)).toBe(false)

    // +5 s gap: the very next tick renders exactly once, not a catch-up burst.
    const stallAt = last + 5000
    expect(gate.shouldRender(stallAt)).toBe(true)
    expect(gate.shouldRender(stallAt + 1)).toBe(false)
    expect(gate.shouldRender(stallAt + 2)).toBe(false)

    // Resumes on a fresh fixed schedule at ~60/s on a 120 Hz display.
    const followUps: number[] = []
    const tick120 = 1000 / 120
    for (let k = 1; k * tick120 < 1000; k++) {
      const now = stallAt + k * tick120
      if (gate.shouldRender(now)) followUps.push(now)
    }
    const all = [stallAt, ...followUps]
    expect(all.length).toBeGreaterThanOrEqual(59)
    expect(all.length).toBeLessThanOrEqual(60)
    // No two frames closer than one interval (minus float epsilon).
    for (let i = 1; i < all.length; i++) {
      expect(all[i] - all[i - 1]).toBeGreaterThanOrEqual(
        FRAME_INTERVAL_MS - 0.3
      )
    }
    expect(maxRendersInRollingWindow(all, 1000)).toBeLessThanOrEqual(MAX_FPS)
  })

  it("reset() makes the next call render immediately and restarts the schedule", () => {
    const gate = createFrameGate()
    expect(gate.shouldRender(0)).toBe(true)
    expect(gate.shouldRender(5)).toBe(false)
    gate.reset()
    expect(gate.shouldRender(6)).toBe(true)
    expect(gate.shouldRender(6 + 8)).toBe(false)
    expect(gate.shouldRender(6 + FRAME_INTERVAL_MS)).toBe(true)
    gate.reset()
    expect(gate.shouldRender(Number.NaN)).toBe(false)
    expect(gate.shouldRender(100)).toBe(true)
  })
})

// ── FrameLimiter component (rAF loop → R3F advance) ──────────────────────────

type RafCallback = (time: number) => void

let rafQueue: Map<number, RafCallback>
let nextRafId: number

function installRafStub(): void {
  rafQueue = new Map()
  nextRafId = 1
  vi.stubGlobal("requestAnimationFrame", (callback: RafCallback) => {
    const id = nextRafId++
    rafQueue.set(id, callback)
    return id
  })
  vi.stubGlobal("cancelAnimationFrame", (id: number) => {
    rafQueue.delete(id)
  })
}

/** Fires every currently scheduled rAF callback with `now` (ms). */
function fireRaf(now: number): void {
  const pending = [...rafQueue.values()]
  rafQueue.clear()
  for (const callback of pending) callback(now)
}

describe("FrameLimiter", () => {
  beforeEach(() => {
    advanceMock.mockReset()
    installRafStub()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it("advances R3F at most 60 times per second on a 120 Hz display (timestamps in seconds)", () => {
    const { unmount } = render(createElement(FrameLimiter, { fps: MAX_FPS }))
    expect(rafQueue.size).toBe(1)

    const step = 1000 / 120
    for (let k = 0; k < 120; k++) fireRaf(1000 + k * step)

    expect(advanceMock).toHaveBeenCalledTimes(60)
    expect(advanceMock.mock.calls[0][0]).toBeCloseTo(1, 9)
    expect(advanceMock.mock.calls[1][0]).toBeCloseTo(1 + (2 * step) / 1000, 9)

    // Unmount cancels the pending rAF: no further frames.
    unmount()
    expect(rafQueue.size).toBe(0)
    fireRaf(10_000)
    expect(advanceMock).toHaveBeenCalledTimes(60)
  })

  it("keeps the loop chained across ticks (one pending rAF at a time)", () => {
    const { unmount } = render(createElement(FrameLimiter))
    for (let k = 0; k < 10; k++) {
      expect(rafQueue.size).toBe(1)
      fireRaf(k * (1000 / 240))
    }
    expect(rafQueue.size).toBe(1)
    unmount()
    expect(rafQueue.size).toBe(0)
  })

  it("does nothing while inactive and repaints immediately when reactivated", () => {
    const { rerender, unmount } = render(
      createElement(FrameLimiter, { active: false })
    )
    expect(rafQueue.size).toBe(0)
    fireRaf(500)
    expect(advanceMock).not.toHaveBeenCalled()

    rerender(createElement(FrameLimiter, { active: true }))
    expect(rafQueue.size).toBe(1)
    fireRaf(1000)
    expect(advanceMock).toHaveBeenCalledTimes(1)
    expect(advanceMock.mock.calls[0][0]).toBeCloseTo(1, 9)
    fireRaf(1000 + 1000 / 120)
    expect(advanceMock).toHaveBeenCalledTimes(1)

    // Pausing cancels the pending rAF and stops advancing.
    rerender(createElement(FrameLimiter, { active: false }))
    expect(rafQueue.size).toBe(0)
    fireRaf(2000)
    expect(advanceMock).toHaveBeenCalledTimes(1)

    // Resuming paints on the very first tick again (fresh gate = reset).
    rerender(createElement(FrameLimiter, { active: true }))
    fireRaf(3000)
    expect(advanceMock).toHaveBeenCalledTimes(2)
    expect(advanceMock.mock.calls[1][0]).toBeCloseTo(3, 9)
    unmount()
  })

  it("respects a lower fps prop (30 fps on 120 Hz → 30 advances/s)", () => {
    const { unmount } = render(createElement(FrameLimiter, { fps: 30 }))
    for (let k = 0; k < 240; k++) fireRaf(k * (1000 / 120))
    expect(advanceMock).toHaveBeenCalledTimes(60)
    unmount()
  })

  it("renders one frame when requestAnimationFrame is unavailable", () => {
    vi.stubGlobal("requestAnimationFrame", undefined)
    vi.stubGlobal("cancelAnimationFrame", undefined)
    const before = performance.now() / 1000
    const { unmount } = render(createElement(FrameLimiter))
    const after = performance.now() / 1000
    expect(advanceMock).toHaveBeenCalledTimes(1)
    const stamp = advanceMock.mock.calls[0][0] as number
    expect(stamp).toBeGreaterThanOrEqual(before - 1e-6)
    expect(stamp).toBeLessThanOrEqual(after + 1e-6)
    unmount()
  })
})
