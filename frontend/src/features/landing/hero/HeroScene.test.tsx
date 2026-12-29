import type { ReactNode } from "react"
import { act, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const { advanceMock, invalidateMock } = vi.hoisted(() => ({
  advanceMock: vi.fn(),
  invalidateMock: vi.fn(),
}))

// jsdom has no WebGL: replace the R3F host with a plain element that records
// `frameloop` and renders its children, so the real <FrameLimiter> drives a
// stubbed requestAnimationFrame.
vi.mock("@react-three/fiber", () => ({
  Canvas: ({
    frameloop,
    children,
  }: {
    frameloop?: string
    children?: ReactNode
  }) => (
    <div data-testid="hero-r3f-canvas" data-frameloop={frameloop}>
      {children}
    </div>
  ),
  useFrame: () => null,
  useThree: (selector: (state: Record<string, unknown>) => unknown) =>
    selector({ advance: advanceMock, invalidate: invalidateMock }),
}))

// The diorama pieces pull three.js + GLB assets; not needed for canvas wiring.
vi.mock("@/three/real/RealChest", () => ({ RealChest: () => null }))
vi.mock("@/three/real/RealDiscoveryBoard", () => ({
  RealDiscoveryBoard: () => null,
}))
vi.mock("@/three/real/RealMarketStall", () => ({ RealMarketStall: () => null }))
vi.mock("@/three/real/RealMixerStation", () => ({
  RealMixerStation: () => null,
}))
vi.mock("@/three/real/RealRoom", () => ({ RealRoom: () => null }))
vi.mock("@/three/real/RealShelfBank", () => ({ RealShelfBank: () => null }))
vi.mock("@/three/real/RealWallBanner", () => ({ RealWallBanner: () => null }))
vi.mock("@/three/real/renderer", () => ({
  REAL_DPR_RANGE: [1, 2],
  REAL_GL_PROPS: {},
  configureRealRenderer: vi.fn(),
}))
vi.mock("./useHeroAnimation", () => ({ useHeroAnimation: () => ({}) }))

import HeroScene from "./HeroScene"

describe("HeroScene 60 fps frame cap wiring", () => {
  type RafCallback = (time: number) => void
  let rafQueue: Map<number, RafCallback>
  let nextRafId: number
  let documentHidden: boolean
  let originalHidden: PropertyDescriptor | undefined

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
    documentHidden = false
    originalHidden = Object.getOwnPropertyDescriptor(document, "hidden")
    Object.defineProperty(document, "hidden", {
      configurable: true,
      get: () => documentHidden,
    })
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    if (originalHidden) {
      Object.defineProperty(document, "hidden", originalHidden)
    }
  })

  it("keeps frameloop='never' and advances at most 60 fps on a 144 Hz display", () => {
    const { unmount } = render(<HeroScene />)
    const canvas = screen.getByTestId("hero-r3f-canvas")
    expect(canvas).toHaveAttribute("data-frameloop", "never")
    expect(rafQueue.size).toBe(1)

    const step = 1000 / 144
    for (let k = 0; k < 288; k++) fireRaf(1000 + k * step)
    expect(advanceMock.mock.calls.length).toBeGreaterThanOrEqual(118)
    expect(advanceMock.mock.calls.length).toBeLessThanOrEqual(122)

    unmount()
    expect(rafQueue.size).toBe(0)
  })

  it("pauses while the tab is hidden and repaints on return", () => {
    const { unmount } = render(<HeroScene />)
    fireRaf(1000)
    expect(advanceMock).toHaveBeenCalledTimes(1)

    documentHidden = true
    act(() => {
      fireEvent(document, new Event("visibilitychange"))
    })
    expect(rafQueue.size).toBe(0)
    fireRaf(2000)
    expect(advanceMock).toHaveBeenCalledTimes(1)

    documentHidden = false
    act(() => {
      fireEvent(document, new Event("visibilitychange"))
    })
    expect(rafQueue.size).toBe(1)
    fireRaf(3000)
    expect(advanceMock).toHaveBeenCalledTimes(2)
    unmount()
  })
})
