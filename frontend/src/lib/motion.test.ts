import { afterEach, describe, expect, it, vi } from "vitest"
import {
  COIN_TICK_MS,
  DELTA_CHIP_MS,
  GHOST_RETURN_MS,
  GHOST_SNAP_MS,
  MOTION_BASE_MS,
  MOTION_FAST_MS,
  MOTION_SLOW_MS,
  REDUCED_MOTION_QUERY,
  RESULT_ARC_MS,
  easeInOutCubic,
  easeOutCubic,
  lerp,
  prefersReducedMotion,
  quadraticBezier,
  subscribeReducedMotion,
} from "./motion"

type ChangeHandler = (event: MediaQueryListEvent) => void

interface FakeQuery {
  matches: boolean
  listeners: Set<ChangeHandler>
  addEventListener: ReturnType<typeof vi.fn>
  removeEventListener: ReturnType<typeof vi.fn>
  dispatch: (matches: boolean) => void
}

function stubMatchMedia(matches: boolean): {
  query: FakeQuery
  matchMedia: ReturnType<typeof vi.fn>
} {
  const listeners = new Set<ChangeHandler>()
  const query: FakeQuery = {
    matches,
    listeners,
    addEventListener: vi.fn((type: string, handler: ChangeHandler) => {
      if (type === "change") listeners.add(handler)
    }),
    removeEventListener: vi.fn((type: string, handler: ChangeHandler) => {
      if (type === "change") listeners.delete(handler)
    }),
    dispatch(next: boolean) {
      for (const handler of [...listeners]) {
        handler({ matches: next } as MediaQueryListEvent)
      }
    },
  }
  const matchMedia = vi.fn(() => query as unknown as MediaQueryList)
  vi.stubGlobal("matchMedia", matchMedia)
  return { query, matchMedia }
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe("prefersReducedMotion", () => {
  it("is false when matchMedia is missing (jsdom)", () => {
    vi.stubGlobal("matchMedia", undefined)
    expect(prefersReducedMotion()).toBe(false)
  })

  it("queries the reduced-motion media query and returns its matches flag", () => {
    const { matchMedia } = stubMatchMedia(true)
    expect(prefersReducedMotion()).toBe(true)
    expect(matchMedia).toHaveBeenCalledWith(REDUCED_MOTION_QUERY)
    expect(REDUCED_MOTION_QUERY).toBe("(prefers-reduced-motion: reduce)")

    stubMatchMedia(false)
    expect(prefersReducedMotion()).toBe(false)
  })

  it("is false when matchMedia throws", () => {
    vi.stubGlobal(
      "matchMedia",
      vi.fn(() => {
        throw new Error("unsupported")
      })
    )
    expect(prefersReducedMotion()).toBe(false)
  })
})

describe("subscribeReducedMotion", () => {
  it("notifies listeners on change and unsubscribes cleanly", () => {
    const { query } = stubMatchMedia(false)
    const listener = vi.fn()

    const unsubscribe = subscribeReducedMotion(listener)
    expect(query.listeners.size).toBe(1)

    query.dispatch(true)
    query.dispatch(false)
    expect(listener.mock.calls).toEqual([[true], [false]])

    unsubscribe()
    expect(query.listeners.size).toBe(0)
    expect(query.removeEventListener).toHaveBeenCalledTimes(1)

    query.dispatch(true)
    expect(listener).toHaveBeenCalledTimes(2)
  })

  it("falls back to the legacy addListener/removeListener API", () => {
    const listeners = new Set<ChangeHandler>()
    const legacyQuery = {
      matches: false,
      addEventListener: undefined,
      removeEventListener: undefined,
      addListener: vi.fn((handler: ChangeHandler) => listeners.add(handler)),
      removeListener: vi.fn((handler: ChangeHandler) =>
        listeners.delete(handler)
      ),
    }
    vi.stubGlobal(
      "matchMedia",
      vi.fn(() => legacyQuery)
    )
    const listener = vi.fn()

    const unsubscribe = subscribeReducedMotion(listener)
    expect(legacyQuery.addListener).toHaveBeenCalledTimes(1)

    for (const handler of listeners) {
      handler({ matches: true } as MediaQueryListEvent)
    }
    expect(listener).toHaveBeenCalledWith(true)

    unsubscribe()
    expect(legacyQuery.removeListener).toHaveBeenCalledTimes(1)
    expect(listeners.size).toBe(0)
  })

  it("returns a no-op unsubscribe when matchMedia is missing or throws", () => {
    vi.stubGlobal("matchMedia", undefined)
    const unsubscribeMissing = subscribeReducedMotion(vi.fn())
    expect(() => unsubscribeMissing()).not.toThrow()

    vi.stubGlobal(
      "matchMedia",
      vi.fn(() => {
        throw new Error("unsupported")
      })
    )
    const unsubscribeThrowing = subscribeReducedMotion(vi.fn())
    expect(() => unsubscribeThrowing()).not.toThrow()
  })
})

describe("motion constants and easing", () => {
  it("pins the durations", () => {
    expect([
      MOTION_FAST_MS,
      MOTION_BASE_MS,
      MOTION_SLOW_MS,
      RESULT_ARC_MS,
      GHOST_RETURN_MS,
      GHOST_SNAP_MS,
      COIN_TICK_MS,
      DELTA_CHIP_MS,
    ]).toEqual([120, 200, 420, 450, 120, 150, 350, 700])
  })
  it("easeOutCubic clamps and hits its endpoints", () => {
    expect(easeOutCubic(0)).toBe(0)
    expect(easeOutCubic(1)).toBe(1)
    expect(easeOutCubic(-1)).toBe(0)
    expect(easeOutCubic(2)).toBe(1)
    expect(easeOutCubic(0.5)).toBeCloseTo(0.875)
  })
  it("easeInOutCubic is a symmetric S-curve", () => {
    expect(easeInOutCubic(0)).toBe(0)
    expect(easeInOutCubic(0.25)).toBeCloseTo(0.0625)
    expect(easeInOutCubic(0.5)).toBeCloseTo(0.5)
    expect(easeInOutCubic(0.75)).toBeCloseTo(0.9375)
    expect(easeInOutCubic(1)).toBe(1)
  })
  it("lerp interpolates and clamps t", () => {
    expect(lerp(100, 200, 0)).toBe(100)
    expect(lerp(100, 200, 0.5)).toBe(150)
    expect(lerp(100, 200, 2)).toBe(200)
  })
  it("quadraticBezier hits endpoints and the lifted midpoint", () => {
    const p0 = { x: 0, y: 0 }
    const p1 = { x: 50, y: -40 }
    const p2 = { x: 100, y: 0 }
    expect(quadraticBezier(p0, p1, p2, 0)).toEqual({ x: 0, y: 0 })
    expect(quadraticBezier(p0, p1, p2, 1)).toEqual({ x: 100, y: 0 })
    expect(quadraticBezier(p0, p1, p2, 2)).toEqual({ x: 100, y: 0 })
    expect(quadraticBezier(p0, p1, p2, 0.5)).toEqual({ x: 50, y: -20 })
  })
})
