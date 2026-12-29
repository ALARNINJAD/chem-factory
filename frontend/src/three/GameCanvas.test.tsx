import type { ReactNode } from "react"
import { fireEvent, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const { advanceMock, invalidateMock, sceneSpy } = vi.hoisted(() => ({
  advanceMock: vi.fn(),
  invalidateMock: vi.fn(),
  sceneSpy: { props: null as Record<string, unknown> | null },
}))

// jsdom has no WebGL: swap the R3F host for a plain element that records
// `frameloop` and renders its children, so the real <FrameLimiter> runs
// against a stubbed requestAnimationFrame.
vi.mock("@react-three/fiber", () => ({
  Canvas: ({
    frameloop,
    children,
  }: {
    frameloop?: string
    children?: ReactNode
  }) => (
    <div data-testid="r3f-canvas" data-frameloop={frameloop}>
      {children}
    </div>
  ),
  useFrame: () => null,
  useThree: (selector: (state: Record<string, unknown>) => unknown) =>
    selector({
      advance: advanceMock,
      invalidate: invalidateMock,
      gl: { info: {} },
    }),
}))

// The real hub scene pulls three.js + GLB assets; not needed for canvas wiring.
vi.mock("./real/RealHubScene", () => ({
  RealHubScene: ({
    children,
    ...props
  }: Record<string, unknown> & { children?: ReactNode }) => {
    sceneSpy.props = props
    return <div data-testid="real-hub-scene">{children}</div>
  },
}))

import {
  ContextLostOverlay,
  DPR_DESKTOP_TARGET_PX,
  DPR_MAX,
  DPR_MIN,
  DPR_MOBILE_TARGET_PX,
  HUB_2D_HREF,
  MOBILE_STAGE_MAX_PX,
  REAL_DPR_RANGE,
  REAL_TONE_MAPPING_EXPOSURE,
  GameCanvas,
  computeDpr,
  configureRealRenderer,
} from "./GameCanvas"

describe("computeDpr (pixel pipeline, design 04 F5 / §7.1)", () => {
  it("pins the pipeline constants", () => {
    expect(DPR_DESKTOP_TARGET_PX).toBe(480)
    expect(DPR_MOBILE_TARGET_PX).toBe(640)
    expect(DPR_MIN).toBe(0.35)
    expect(DPR_MAX).toBe(1)
    expect(MOBILE_STAGE_MAX_PX).toBe(640)
  })

  it("targets a ~480 px backing store on a desktop stage (1344 px → 0.357)", () => {
    const dpr = computeDpr(1344, false)
    expect(dpr).toBeCloseTo(480 / 1344, 12)
    expect(1344 * dpr).toBeCloseTo(480, 9)
    expect(dpr).toBeLessThanOrEqual(DPR_MAX)
    expect(dpr).toBeGreaterThanOrEqual(DPR_MIN)
  })

  it("targets a ~640 px backing store on a mobile stage", () => {
    expect(computeDpr(1280, true)).toBe(0.5)
    expect(computeDpr(1024, true)).toBe(0.625)
    expect(computeDpr(1024, false)).toBeCloseTo(480 / 1024, 12)
  })

  it("clamps a narrow phone stage to dpr 1 (390 px → 1, not 1.64)", () => {
    expect(computeDpr(390, true)).toBe(1)
    expect(computeDpr(390, false)).toBe(1)
    expect(390 * computeDpr(390, true)).toBe(390)
  })

  it("clamps to exactly 1 at the target widths and clamps oversized stages to 0.35", () => {
    expect(computeDpr(480, false)).toBe(1)
    expect(computeDpr(479, false)).toBe(1)
    expect(computeDpr(640, true)).toBe(1)
    expect(computeDpr(2000, false)).toBe(DPR_MIN) // 0.24 → 0.35
    expect(computeDpr(4000, true)).toBe(DPR_MIN) // 0.16 → 0.35
  })

  it("returns 1 when the container has no width yet or the width is invalid", () => {
    expect(computeDpr(0, false)).toBe(1)
    expect(computeDpr(0, true)).toBe(1)
    expect(computeDpr(-320, false)).toBe(1)
    expect(computeDpr(Number.NaN, false)).toBe(1)
    expect(computeDpr(Number.POSITIVE_INFINITY, false)).toBe(1)
    expect(computeDpr(Number.NEGATIVE_INFINITY, true)).toBe(1)
  })

  it("never leaves the [0.35, 1] band for any finite positive width", () => {
    for (const width of [1, 100, 320, 480, 640, 768, 1024, 1344, 1920, 3840]) {
      for (const isMobile of [false, true]) {
        const dpr = computeDpr(width, isMobile)
        expect(dpr).toBeGreaterThanOrEqual(DPR_MIN)
        expect(dpr).toBeLessThanOrEqual(DPR_MAX)
      }
    }
  })
})

describe("ContextLostOverlay (context-loss fallback, design 04 §7.1 / §13.3)", () => {
  it("announces the cozy fallback copy and wires Try again + Switch to 2D", () => {
    const onRetry = vi.fn()
    const onSwitch2D = vi.fn()
    const { container } = render(
      <ContextLostOverlay onRetry={onRetry} onSwitch2D={onSwitch2D} />
    )

    const alert = screen.getByRole("alert")
    expect(alert).toHaveAttribute("data-slot", "game-canvas-fallback")
    expect(alert).toHaveAccessibleName("The lanterns flickered out…")
    expect(alert).toHaveTextContent("3D took a nap")

    const retry = screen.getByRole("button", { name: "Try again" })
    const switch2d = screen.getByRole("button", { name: "Switch to 2D" })
    expect(retry).toHaveClass("min-h-11")
    expect(switch2d).toHaveClass("min-h-11")
    expect(retry).toHaveAttribute("type", "button")
    expect(switch2d).toHaveAttribute("type", "button")

    fireEvent.click(retry)
    expect(onRetry).toHaveBeenCalledTimes(1)
    expect(onSwitch2D).not.toHaveBeenCalled()

    fireEvent.click(switch2d)
    expect(onSwitch2D).toHaveBeenCalledTimes(1)
    expect(HUB_2D_HREF).toBe("/play?mode=2d")
    // No technical error wording leaks into the cozy fallback.
    expect(container.textContent).not.toMatch(/webgl|context|error|gpu/i)
    // Cozy-real restyle: soft rounded panel/buttons, no pixel-era utilities.
    expect(retry.className).toContain("rounded-xl")
    expect(switch2d.className).toContain("rounded-xl")
    expect(retry.className).not.toMatch(/rounded-none|font-pixel|uppercase/)
    expect(alert.firstElementChild?.className).toContain("rounded-2xl")
  })
})

describe("object-interaction prop forwarding", () => {
  it("forwards close-up interaction props unchanged to RealHubScene", () => {
    const onMixerHotspot = vi.fn()
    const onMarketHotspot = vi.fn()
    const onDiscoveryHotspot = vi.fn()
    const onBannerHotspot = vi.fn()
    const onBayHotspot = vi.fn()
    const onChestOpen = vi.fn()
    const mixerWells = {
      1: { a: { materialId: 101, materialName: "Glowmoss", type: "liquid" } },
    }
    const cameraOverrides = {
      "mixer-1": { pos: [1, 2, 3] as [number, number, number] },
    }
    sceneSpy.props = null
    render(
      <GameCanvas
        layer={{ kind: "mixer", slot: 1, invoker: "mixer-1" }}
        reducedMotion={false}
        paused={false}
        mixerWells={mixerWells}
        onMixerHotspot={onMixerHotspot}
        onMarketHotspot={onMarketHotspot}
        onDiscoveryHotspot={onDiscoveryHotspot}
        onBannerHotspot={onBannerHotspot}
        onBayHotspot={onBayHotspot}
        onChestOpen={onChestOpen}
        cameraOverrides={cameraOverrides}
        cameraLambda={8}
      />
    )

    const forwarded = sceneSpy.props!
    expect(forwarded.layer).toEqual({
      kind: "mixer",
      slot: 1,
      invoker: "mixer-1",
    })
    expect(forwarded.paused).toBe(false)
    expect(forwarded.mixerWells).toBe(mixerWells)
    expect(forwarded.onMixerHotspot).toBe(onMixerHotspot)
    expect(forwarded.onMarketHotspot).toBe(onMarketHotspot)
    expect(forwarded.onDiscoveryHotspot).toBe(onDiscoveryHotspot)
    expect(forwarded.onBannerHotspot).toBe(onBannerHotspot)
    expect(forwarded.onBayHotspot).toBe(onBayHotspot)
    expect(forwarded.onChestOpen).toBe(onChestOpen)
    expect(forwarded.cameraOverrides).toBe(cameraOverrides)
    expect(forwarded.cameraLambda).toBe(8)
  })

  it("omits interaction props when not supplied", () => {
    sceneSpy.props = null
    render(<GameCanvas layer={{ kind: "none" }} reducedMotion />)
    const forwarded = sceneSpy.props!
    expect(forwarded.mixerWells).toBeUndefined()
    expect(forwarded.onMixerHotspot).toBeUndefined()
    expect(forwarded.onMarketHotspot).toBeUndefined()
    expect(forwarded.onDiscoveryHotspot).toBeUndefined()
    expect(forwarded.onBannerHotspot).toBeUndefined()
    expect(forwarded.cameraOverrides).toBeUndefined()
    expect(forwarded.cameraLambda).toBeUndefined()
  })
})

describe("real-3D renderer pipeline constants", () => {
  it("uses high-DPR range [1, 2] with ACES Filmic exposure near 1.0", () => {
    expect(REAL_DPR_RANGE).toEqual([1, 2])
    expect(REAL_TONE_MAPPING_EXPOSURE).toBeGreaterThanOrEqual(0.95)
    expect(REAL_TONE_MAPPING_EXPOSURE).toBeLessThanOrEqual(1.15)
    expect(typeof configureRealRenderer).toBe("function")
  })
})

describe("60 fps frame cap wiring", () => {
  type RafCallback = (time: number) => void
  let rafQueue: Map<number, RafCallback>
  let nextRafId: number

  function fireRaf(now: number): void {
    const pending = [...rafQueue.values()]
    rafQueue.clear()
    for (const callback of pending) callback(now)
  }

  beforeEach(() => {
    advanceMock.mockReset()
    invalidateMock.mockReset()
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
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it("keeps frameloop='never' and advances at most 60 fps on a 120 Hz display", () => {
    const { unmount } = render(
      <GameCanvas layer={{ kind: "none" }} reducedMotion />
    )
    const canvas = screen.getByTestId("r3f-canvas")
    expect(canvas).toHaveAttribute("data-frameloop", "never")
    expect(screen.getByTestId("real-hub-scene")).toBeInTheDocument()
    expect(rafQueue.size).toBe(1)

    const step = 1000 / 120
    for (let k = 0; k < 120; k++) fireRaf(1000 + k * step)
    expect(advanceMock).toHaveBeenCalledTimes(60)

    unmount()
    expect(rafQueue.size).toBe(0)
    fireRaf(5000)
    expect(advanceMock).toHaveBeenCalledTimes(60)
  })

  it("stops advancing while paused and repaints immediately on resume", () => {
    const { rerender, unmount } = render(
      <GameCanvas layer={{ kind: "none" }} reducedMotion paused />
    )
    expect(screen.getByTestId("r3f-canvas")).toHaveAttribute(
      "data-frameloop",
      "never"
    )
    expect(rafQueue.size).toBe(0)
    fireRaf(1000)
    expect(advanceMock).not.toHaveBeenCalled()

    rerender(
      <GameCanvas layer={{ kind: "none" }} reducedMotion paused={false} />
    )
    expect(rafQueue.size).toBe(1)
    fireRaf(2000)
    expect(advanceMock).toHaveBeenCalledTimes(1)
    expect(advanceMock.mock.calls[0][0]).toBeCloseTo(2, 9)
    expect(invalidateMock).toHaveBeenCalled()

    rerender(<GameCanvas layer={{ kind: "none" }} reducedMotion paused />)
    expect(rafQueue.size).toBe(0)
    fireRaf(3000)
    expect(advanceMock).toHaveBeenCalledTimes(1)
    unmount()
  })
})
