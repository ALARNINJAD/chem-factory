import { act, renderHook } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { useCountUp } from "./useCountUp"

let frame: FrameRequestCallback | null = null
let now = 0

beforeEach(() => {
  frame = null
  now = 0
  vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
    frame = cb
    return 1
  })
  vi.stubGlobal(
      "cancelAnimationFrame",
      vi.fn(() => {
        frame = null
      })
    )
  vi.spyOn(performance, "now").mockImplementation(() => now)
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const tick = (t: number) => {
  now = t
  act(() => {
    const cb = frame
    frame = null
    cb?.(t)
  })
}

describe("useCountUp", () => {
  it("returns the target on first render", () => {
    const { result } = renderHook(() => useCountUp(100))
    expect(result.current).toBe(100)
  })

  it("counts from the displayed value to the new target over durationMs", () => {
    const { result, rerender } = renderHook(({ v }) => useCountUp(v), {
      initialProps: { v: 100 },
    })
    rerender({ v: 300 })
    tick(0)
    tick(175)
    expect(result.current).toBe(275)
    tick(350)
    expect(result.current).toBe(300)
  })

  it("is instant when disabled", () => {
    const { result, rerender } = renderHook(
      ({ v }) => useCountUp(v, { enabled: false }),
      { initialProps: { v: 100 } }
    )
    rerender({ v: 300 })
    expect(result.current).toBe(300)
  })

  it("restarts from the displayed value when the target changes mid-tick", () => {
    const { result, rerender } = renderHook(({ v }) => useCountUp(v), {
      initialProps: { v: 100 },
    })
    rerender({ v: 300 })
    tick(0)
    tick(175)
    expect(result.current).toBe(275)
    rerender({ v: 400 })
    tick(175)
    tick(350)
    expect(result.current).toBeGreaterThan(275)
    expect(result.current).toBeLessThan(400)
    tick(525)
    expect(result.current).toBe(400)
  })

  it("cancels the frame on unmount", () => {
    const { rerender, unmount } = renderHook(({ v }) => useCountUp(v), {
      initialProps: { v: 100 },
    })
    rerender({ v: 300 })
    unmount()
    expect(cancelAnimationFrame).toHaveBeenCalled()
  })
})
