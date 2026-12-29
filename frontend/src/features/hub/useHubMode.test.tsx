import { act, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { MemoryRouter, useLocation, useNavigate } from "react-router-dom"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { resetGameStore, useGameStore } from "@/stores/game.store"
import {
  canTry3D,
  resolveHubMode,
  shouldNormalizeTo2DUrl,
  useHubMode,
  type HubModeInputs,
} from "./useHubMode"

const webgl = vi.hoisted(() => ({
  hasWebGL2: vi.fn<() => boolean>(() => true),
  prefersReducedData: vi.fn<() => boolean>(() => false),
}))

vi.mock("@/lib/webgl", () => ({
  hasWebGL2: () => webgl.hasWebGL2(),
  prefersReducedData: () => webgl.prefersReducedData(),
  supportsWebGL2: () => webgl.hasWebGL2(),
  isSaveData: () => webgl.prefersReducedData(),
}))

function Probe() {
  const hub = useHubMode()
  const location = useLocation()
  const navigate = useNavigate()
  return (
    <div>
      <output data-testid="mode">{hub.mode}</output>
      <output data-testid="booting">{String(hub.booting)}</output>
      <output data-testid="webgl2">{String(hub.webgl2)}</output>
      <output data-testid="forced2d">{String(hub.forced2D)}</output>
      <output data-testid="location">
        {location.pathname + location.search}
      </output>
      <button type="button" onClick={() => hub.try3D()}>
        try3d
      </button>
      <button type="button" onClick={() => hub.switchTo2D()}>
        switch2d
      </button>
      <button type="button" onClick={() => hub.fallbackTo2D("chunk")}>
        fallback
      </button>
      <button type="button" onClick={() => navigate("/play", { replace: true })}>
        nav3d
      </button>
    </div>
  )
}

function renderAt(entry: string) {
  return render(
    <MemoryRouter initialEntries={[entry]}>
      <Probe />
    </MemoryRouter>
  )
}

const read = (id: string) => screen.getByTestId(id).textContent ?? ""

beforeEach(() => {
  resetGameStore()
  webgl.hasWebGL2.mockReturnValue(true)
  webgl.prefersReducedData.mockReturnValue(false)
})

afterEach(() => {
  resetGameStore()
  vi.restoreAllMocks()
})

describe("resolveHubMode (pure)", () => {
  const input = (overrides: Partial<HubModeInputs> = {}): HubModeInputs => ({
    urlMode2d: false,
    webgl2: true,
    reducedData: false,
    ...overrides,
  })

  it("prefers 3D when WebGL2 is available and the URL does not ask for 2D", () => {
    expect(resolveHubMode(input())).toBe("3d")
  })

  it("selects 2D for ?mode=2d, missing WebGL2, Save-Data or a chunk fallback", () => {
    expect(resolveHubMode(input({ urlMode2d: true }))).toBe("2d")
    expect(resolveHubMode(input({ webgl2: false }))).toBe("2d")
    expect(resolveHubMode(input({ reducedData: true }))).toBe("2d")
    expect(resolveHubMode(input({ chunkFailed: true }))).toBe("2d")
  })

  it("lets an explicit Try 3D override Save-Data (but never missing WebGL2 or ?mode=2d)", () => {
    expect(resolveHubMode(input({ reducedData: true, prefer3D: true }))).toBe("3d")
    expect(
      resolveHubMode(input({ reducedData: true, prefer3D: true, webgl2: false }))
    ).toBe("2d")
    expect(
      resolveHubMode(input({ reducedData: true, prefer3D: true, urlMode2d: true }))
    ).toBe("2d")
  })

  it("normalises the URL only when 2D is chosen automatically", () => {
    expect(shouldNormalizeTo2DUrl(input({ webgl2: false }))).toBe(true)
    expect(shouldNormalizeTo2DUrl(input({ reducedData: true }))).toBe(true)
    expect(shouldNormalizeTo2DUrl(input({ urlMode2d: true }))).toBe(false)
    expect(shouldNormalizeTo2DUrl(input())).toBe(false)
    expect(shouldNormalizeTo2DUrl(input({ chunkFailed: true }))).toBe(false)
    expect(canTry3D(true)).toBe(true)
    expect(canTry3D(false)).toBe(false)
  })
})

describe("useHubMode (hook)", () => {
  it("boots into 3D when WebGL2 works and mirrors the mode into the store", async () => {
    renderAt("/play")
    await waitFor(() => expect(read("booting")).toBe("false"))
    expect(read("mode")).toBe("3d")
    expect(read("location")).toBe("/play")
    expect(read("webgl2")).toBe("true")
    expect(read("forced2d")).toBe("false")
    expect(useGameStore.getState().mode).toBe("3d")
  })

  it("auto-opens 2D and normalises the URL when WebGL2 is missing", async () => {
    webgl.hasWebGL2.mockReturnValue(false)
    renderAt("/play")
    expect(read("mode")).toBe("2d")
    await waitFor(() => expect(read("location")).toBe("/play?mode=2d"))
    await waitFor(() => expect(read("booting")).toBe("false"))
    expect(read("forced2d")).toBe("true")
    expect(useGameStore.getState().mode).toBe("2d")
  })

  it("auto-opens 2D under Save-Data, then Try 3D switches to 3D", async () => {
    webgl.prefersReducedData.mockReturnValue(true)
    const user = userEvent.setup()
    renderAt("/play")
    await waitFor(() => expect(read("location")).toBe("/play?mode=2d"))
    expect(read("mode")).toBe("2d")
    expect(useGameStore.getState().mode).toBe("2d")

    await user.click(screen.getByRole("button", { name: "try3d" }))
    await waitFor(() => expect(read("location")).toBe("/play"))
    await waitFor(() => expect(read("mode")).toBe("3d"))
    expect(useGameStore.getState().mode).toBe("3d")
  })

  it("honours ?mode=2d even with WebGL2, and Try 3D returns to /play", async () => {
    const user = userEvent.setup()
    renderAt("/play?mode=2d")
    await waitFor(() => expect(read("booting")).toBe("false"))
    expect(read("mode")).toBe("2d")
    expect(read("location")).toBe("/play?mode=2d")
    expect(useGameStore.getState().mode).toBe("2d")

    await user.click(screen.getByRole("button", { name: "try3d" }))
    await waitFor(() => expect(read("location")).toBe("/play"))
    await waitFor(() => expect(read("mode")).toBe("3d"))
    expect(useGameStore.getState().mode).toBe("3d")
  })

  it("refuses Try 3D without WebGL2", async () => {
    webgl.hasWebGL2.mockReturnValue(false)
    const user = userEvent.setup()
    renderAt("/play?mode=2d")
    await waitFor(() => expect(read("booting")).toBe("false"))
    await user.click(screen.getByRole("button", { name: "try3d" }))
    expect(read("location")).toBe("/play?mode=2d")
    expect(read("mode")).toBe("2d")
  })

  it("switchTo2D navigates to ?mode=2d and syncs the store", async () => {
    const user = userEvent.setup()
    renderAt("/play")
    await waitFor(() => expect(read("mode")).toBe("3d"))
    await user.click(screen.getByRole("button", { name: "switch2d" }))
    await waitFor(() => expect(read("location")).toBe("/play?mode=2d"))
    await waitFor(() => expect(read("mode")).toBe("2d"))
    expect(useGameStore.getState().mode).toBe("2d")
  })

  it("falls back to 2D on a chunk failure and retries 3D when the URL returns to /play", async () => {
    const user = userEvent.setup()
    renderAt("/play")
    await waitFor(() => expect(read("mode")).toBe("3d"))
    await user.click(screen.getByRole("button", { name: "fallback" }))
    await waitFor(() => expect(read("location")).toBe("/play?mode=2d"))
    await waitFor(() => expect(read("mode")).toBe("2d"))
    expect(useGameStore.getState().mode).toBe("2d")

    // Workbench2D "Try 3D" path: setMode('3d') + navigate('/play').
    act(() => {
      useGameStore.getState().setMode("3d")
    })
    await user.click(screen.getByRole("button", { name: "nav3d" }))
    await waitFor(() => expect(read("location")).toBe("/play"))
    await waitFor(() => expect(read("mode")).toBe("3d"))
    expect(useGameStore.getState().mode).toBe("3d")
  })
})
