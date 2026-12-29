import { act, render } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import type { MixerSlot } from "@/api/types"
import { RESULT_ARC_MS } from "@/lib/motion"
import { emitPickArc } from "./pickArcBus"
import { PickArc, pickArcPoint } from "./PickArc"

const hoisted = vi.hoisted(() => {
  const points: Record<
    string,
    { x: number; y: number; visible: boolean; onScreen: boolean }
  > = {}
  const handle = {
    get positions() {
      return {}
    },
    get(id: string) {
      return points[id] ?? null
    },
    subscribe: () => () => {},
    refresh: () => ({}),
  }
  return { points, handle }
})

vi.mock("./useWorldAnchors", () => ({
  useWorldAnchors: () => hoisted.handle,
}))

const emitInput = {
  slot: 1 as MixerSlot,
  mixId: 501,
  name: "Sunlit Tonic",
  type: "liquid",
  logo: null,
  materialId: 12,
}

describe("pickArcPoint", () => {
  it("hits both endpoints", () => {
    const start = { x: 0, y: 100 }
    const end = { x: 100, y: 100 }
    expect(pickArcPoint(start, end, 0)).toEqual({ x: 0, y: 100 })
    expect(pickArcPoint(start, end, 1)).toEqual({ x: 100, y: 100 })
  })

  it("arcs above the straight line in the middle", () => {
    const p = pickArcPoint({ x: 0, y: 100 }, { x: 100, y: 100 }, 0.5)
    expect(p.x).toBeGreaterThan(0)
    expect(p.x).toBeLessThan(100)
    expect(p.y).toBeLessThan(100)
  })
})

describe("PickArc", () => {
  let frame: FrameRequestCallback | null = null

  const tick = (t: number) => {
    act(() => {
      const cb = frame
      frame = null
      cb?.(t)
    })
  }

  const emit = (input: Partial<typeof emitInput> = {}) => {
    act(() => {
      emitPickArc({ ...emitInput, ...input })
    })
  }

  beforeEach(() => {
    frame = null
    vi.useFakeTimers()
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
    hoisted.points.start = { x: 100, y: 100, visible: true, onScreen: true }
    hoisted.points.end = { x: 300, y: 200, visible: true, onScreen: true }
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it("renders a decorative arc from the mixer result and unmounts after landing", () => {
    const { container } = render(<PickArc />)
    emit()

    const layer = container.querySelector('[data-slot="pick-arc-layer"]')
    const arc = container.querySelector('[data-slot="pick-arc"]')
    expect(layer).toHaveAttribute("aria-hidden", "true")
    expect(arc).toHaveAttribute("data-mix-id", "501")

    tick(0)
    expect(arc).toHaveStyle({ transform: "translate3d(76px, 76px, 0)" })
    tick(RESULT_ARC_MS / 2)
    tick(RESULT_ARC_MS)
    expect(arc?.getAttribute("style")).toContain("scaleY(0.96)")

    act(() => {
      vi.advanceTimersByTime(100)
    })
    expect(container.querySelector('[data-slot="pick-arc"]')).toBeNull()
  })

  it("renders nothing under reduced motion", () => {
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: query.includes("prefers-reduced-motion"),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }))
    const { container } = render(<PickArc />)
    emit()
    expect(container.querySelector('[data-slot="pick-arc-layer"]')).toBeNull()
  })

  it("keeps one overlay for back-to-back picks and shows the newest", () => {
    const { container } = render(<PickArc />)
    emit({ mixId: 501 })
    emit({ mixId: 777, slot: 3 })
    const arcs = container.querySelectorAll('[data-slot="pick-arc"]')
    expect(arcs).toHaveLength(1)
    expect(arcs[0]).toHaveAttribute("data-mix-id", "777")
  })

  it("cancels the frame when unmounted mid-arc", () => {
    const { unmount } = render(<PickArc />)
    emit()
    tick(0)
    unmount()
    expect(cancelAnimationFrame).toHaveBeenCalled()
  })

  it("fades toward the viewport edge when the target bay is off-screen", () => {
    hoisted.points.end = { x: 1500, y: 200, visible: true, onScreen: false }
    const { container } = render(<PickArc />)
    emit()
    const arc = container.querySelector('[data-slot="pick-arc"]') as HTMLElement
    tick(0)
    tick(RESULT_ARC_MS * 0.85)
    expect(Number(arc.style.opacity)).toBeLessThan(1)
  })

  it("skips the arc when the start anchor is behind the camera", () => {
    hoisted.points.start = { x: 0, y: 0, visible: false, onScreen: false }
    const { container } = render(<PickArc />)
    emit()
    act(() => {
      vi.advanceTimersByTime(1)
    })
    expect(container.querySelector('[data-slot="pick-arc"]')).toBeNull()
  })
})
