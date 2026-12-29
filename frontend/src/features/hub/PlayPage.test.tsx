import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { MemoryRouter, useLocation } from "react-router-dom"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { resetGameStore, useGameStore } from "@/stores/game.store"
import { useAuthStore, type AuthState } from "@/stores/auth.store"
import {
  makeInventoryExport,
  makeMarketExport,
  makeMixersResponse,
  makeProfile,
} from "@/test/factories"
import { installFetchStub, reply } from "@/test/fetchStub"
import type { InstalledFetchStub } from "@/test/fetchStub"
import {
  HubBootPoster,
  PLAY_BOOT_LABEL,
  PlayPage,
  ThreeDErrorBoundary,
} from "./PlayPage"

const webgl = vi.hoisted(() => ({
  hasWebGL2: vi.fn<() => boolean>(() => true),
  prefersReducedData: vi.fn<() => boolean>(() => false),
}))
const hubBehaviour = vi.hoisted(() => ({ mounted: 0, crash: false }))

vi.mock("@/lib/webgl", () => ({
  hasWebGL2: () => webgl.hasWebGL2(),
  prefersReducedData: () => webgl.prefersReducedData(),
  supportsWebGL2: () => webgl.hasWebGL2(),
  isSaveData: () => webgl.prefersReducedData(),
}))

vi.mock("@/features/hub/fallback/Workbench2D", () => {
  const Workbench = () => <div data-testid="workbench-2d">2D Workbench</div>
  return { Workbench2D: Workbench, default: Workbench }
})

// The lazy 3D hub chunk is replaced with a stub so no three/WebGL is loaded.
vi.mock("./HubShell", () => ({
  default: ({ onSwitch2D }: { onSwitch2D: () => void }) => {
    hubBehaviour.mounted += 1
    if (hubBehaviour.crash) throw new Error("3D hub exploded")
    return (
      <div data-testid="hub-shell-3d">
        <button type="button" onClick={onSwitch2D}>
          switch-2d
        </button>
      </div>
    )
  },
}))

const SIGNED_IN: Pick<
  AuthState,
  "token" | "userId" | "username" | "expMs" | "hydrated" | "expired"
> = {
  token: "test-token",
  userId: 7,
  username: "Wren",
  expMs: Date.now() + 3_600_000,
  hydrated: true,
  expired: false,
}

let http: InstalledFetchStub
let client: QueryClient

function LocationProbe() {
  const location = useLocation()
  return (
    <output data-testid="location">{location.pathname + location.search}</output>
  )
}

function stubCoreRoutes() {
  http.stub.on("GET", "/user/profile", () =>
    reply.json(makeProfile({ username: "Wren", level: 7, xp: 350, balance: 500 }))
  )
  http.stub.on("GET", "/inventory/export", () =>
    reply.json(makeInventoryExport({ slots_total: 10 }))
  )
  http.stub.on("GET", "/market/export", () => reply.json(makeMarketExport()))
  http.stub.on("GET", "/mixers", () => reply.json(makeMixersResponse()))
  http.stub.on("GET", "/mixer", () => reply.json({ mixes: [] }))
  http.stub.on("GET", "/robot-events", () => reply.json({ events: [] }))
}

function renderPlay(entry: string) {
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[entry]}>
        <LocationProbe />
        <PlayPage />
      </MemoryRouter>
    </QueryClientProvider>
  )
}

const read = (id: string) => screen.getByTestId(id).textContent ?? ""

beforeEach(() => {
  http = installFetchStub()
  stubCoreRoutes()
  resetGameStore()
  useAuthStore.setState({ ...SIGNED_IN })
  client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: 0 } },
  })
  webgl.hasWebGL2.mockReturnValue(true)
  webgl.prefersReducedData.mockReturnValue(false)
  hubBehaviour.mounted = 0
  hubBehaviour.crash = false
})

afterEach(() => {
  http.restore()
  client.clear()
  resetGameStore()
  useAuthStore.setState({
    token: null,
    userId: null,
    username: null,
    expMs: null,
    hydrated: true,
    expired: false,
  })
  vi.restoreAllMocks()
})

describe("PlayPage — 2D mode", () => {
  it("shows the boot poster first, then the 2D workbench for ?mode=2d without loading the 3D chunk", async () => {
    renderPlay("/play?mode=2d")
    // Boot gate: poster with "Opening your workshop…", no hub controls yet.
    expect(screen.getByText(PLAY_BOOT_LABEL)).toBeInTheDocument()
    expect(screen.queryByTestId("workbench-2d")).not.toBeInTheDocument()
    expect(screen.queryByTestId("hub-shell-3d")).not.toBeInTheDocument()

    expect(await screen.findByTestId("workbench-2d")).toBeInTheDocument()
    expect(read("location")).toBe("/play?mode=2d")
    expect(hubBehaviour.mounted).toBe(0)
    expect(useGameStore.getState().mode).toBe("2d")
  })

  it("auto-opens 2D and rewrites the URL when WebGL2 is unavailable", async () => {
    webgl.hasWebGL2.mockReturnValue(false)
    renderPlay("/play")
    expect(await screen.findByTestId("workbench-2d")).toBeInTheDocument()
    await waitFor(() => expect(read("location")).toBe("/play?mode=2d"))
    expect(hubBehaviour.mounted).toBe(0)
    expect(useGameStore.getState().mode).toBe("2d")
  })

  it("auto-opens 2D under Save-Data even when WebGL2 exists", async () => {
    webgl.prefersReducedData.mockReturnValue(true)
    renderPlay("/play")
    expect(await screen.findByTestId("workbench-2d")).toBeInTheDocument()
    await waitFor(() => expect(read("location")).toBe("/play?mode=2d"))
    expect(hubBehaviour.mounted).toBe(0)
  })

  it("still renders the workbench when a core query fails (settled = error)", async () => {
    http.stub.on("GET", "/user/profile", () =>
      reply.error(500, "server error", "boom")
    )
    renderPlay("/play?mode=2d")
    expect(await screen.findByTestId("workbench-2d")).toBeInTheDocument()
  })
})

describe("PlayPage — 3D mode", () => {
  it("loads the 3D hub after the boot gate and lets the hub switch to 2D", async () => {
    const user = userEvent.setup()
    renderPlay("/play")
    expect(screen.getByText(PLAY_BOOT_LABEL)).toBeInTheDocument()

    expect(await screen.findByTestId("hub-shell-3d")).toBeInTheDocument()
    expect(read("location")).toBe("/play")
    expect(hubBehaviour.mounted).toBeGreaterThan(0)
    expect(useGameStore.getState().mode).toBe("3d")

    await user.click(screen.getByRole("button", { name: "switch-2d" }))
    expect(await screen.findByTestId("workbench-2d")).toBeInTheDocument()
    await waitFor(() => expect(read("location")).toBe("/play?mode=2d"))
    expect(useGameStore.getState().mode).toBe("2d")
  })

  it("falls back to the 2D workbench when the 3D hub throws during render", async () => {
    hubBehaviour.crash = true
    renderPlay("/play")
    expect(await screen.findByTestId("workbench-2d")).toBeInTheDocument()
    await waitFor(() => expect(read("location")).toBe("/play?mode=2d"))
    expect(useGameStore.getState().mode).toBe("2d")
  })
})

describe("HubBootPoster and ThreeDErrorBoundary", () => {
  it("renders an accessible loading status poster", () => {
    render(<HubBootPoster label="Lighting the lanterns…" />)
    const status = screen.getByRole("status")
    expect(status).toHaveAttribute("aria-busy", "true")
    expect(status).toHaveTextContent("Lighting the lanterns…")
  })

  it("boundary reports render errors once and shows the poster", () => {
    const onError = vi.fn()
    const spy = vi.spyOn(console, "error").mockImplementation(() => {})
    function Boom(): never {
      throw new Error("boom")
    }
    render(
      <ThreeDErrorBoundary onError={onError}>
        <Boom />
      </ThreeDErrorBoundary>
    )
    expect(onError).toHaveBeenCalledTimes(1)
    expect(screen.getByRole("status")).toBeInTheDocument()
    spy.mockRestore()
  })
})
