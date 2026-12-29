import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { MemoryRouter } from "react-router-dom"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import type {
  InventoryExport,
  MarketExport,
  Mix,
  MixersResponse,
  Profile,
  RobotEvent,
} from "@/api/types"
import { resetClock } from "@/lib/clock"
import { qk } from "@/queries/keys"
import { useAuthStore, type AuthState } from "@/stores/auth.store"
import { resetGameStore, useGameStore } from "@/stores/game.store"
import {
  anEmptySlotItem,
  makeAckRobotEventResponse,
  makeActiveMix,
  makeInventoryExport,
  makeMarketExport,
  makeMix,
  makeMixersResponse,
  makeOwnedMixerState,
  makeProfile,
  makeRobotEvent,
  makeSlotItem,
  makeSlots,
  makeUnnamedMix,
} from "@/test/factories"
import { installFetchStub, reply } from "@/test/fetchStub"
import type { InstalledFetchStub } from "@/test/fetchStub"
import {
  computeViewportMode,
  finishingMapFor,
  HubShell,
} from "./HubShell"
import { mixerWellsFor } from "./world/mixerWells"

const canvasSpy = vi.hoisted(() => ({
  props: null as Record<string, unknown> | null,
}))

interface HoverSpy {
  options: {
    ids: readonly string[]
    enabled: boolean
    containerRef: unknown
  } | null
  hoveredId: string | null
  setHovered: (id: string | null) => void
  setPlateHovered: ReturnType<typeof vi.fn>
  clear: ReturnType<typeof vi.fn>
}

const { playSfxMock, hoverSpy } = vi.hoisted(() => ({
  playSfxMock: vi.fn(),
  hoverSpy: {
    options: null as HoverSpy["options"],
    hoveredId: null as string | null,
    setHovered: (() => {}) as (id: string | null) => void,
    setPlateHovered: vi.fn(),
    clear: vi.fn(),
  },
}))

// World close-up anchors: jsdom has no WebGL camera, so report every tracked
// world point as visible on screen (same fake the close-up component tests use).
vi.mock("@/three/useProjectedPoints", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/three/useProjectedPoints")>()
  const { fakeUseProjectedPoints } = await import("./world/testProjection")
  return { ...actual, useProjectedPoints: fakeUseProjectedPoints }
})

// Sound engine spy: jsdom has no AudioContext, and we assert the host cues
// (`chest-open`, `mix-ready`) without synthesising audio.
vi.mock("@/audio/sfx", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/audio/sfx")>()
  return { ...actual, playSfx: playSfxMock }
})

// Controllable hover-reveal hook: the real hit-testing is covered by
// `useHotspotHover.test.tsx`; here we assert the HubShell wiring (enabled
// switch, ids, reveal → plate visibility, plate self-hover callback).
vi.mock("./plates/useHotspotHover", async () => {
  const React = await import("react")
  return {
    useHotspotHover: (options: HoverSpy["options"]) => {
      hoverSpy.options = options
      const [hoveredId, setHoveredId] = React.useState<string | null>(null)
      hoverSpy.hoveredId = hoveredId
      hoverSpy.setHovered = (id) => setHoveredId(id)
      return {
        hoveredId,
        setPlateHovered: hoverSpy.setPlateHovered,
        clear: hoverSpy.clear,
      }
    },
  }
})

// No WebGL in jsdom: replace the R3F canvas host with a prop recorder.
vi.mock("@/three/GameCanvas", () => ({
  default: (props: Record<string, unknown>) => {
    canvasSpy.props = props
    const layer = props.layer as { kind: string }
    return (
      <div
        data-testid="game-canvas"
        data-layer={layer.kind}
        data-paused={String(props.paused)}
      />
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

interface ServerState {
  profile: Profile
  inventory: InventoryExport
  market: MarketExport
  mixers: MixersResponse
  mixes: Mix[]
  events: RobotEvent[]
}

let http: InstalledFetchStub
let client: QueryClient
let server: ServerState
let switchSpy: ReturnType<typeof vi.fn<() => void>>

function fixtureInventory(slotsTotal = 10): InventoryExport {
  const slots = [
    makeSlotItem({ slot_index: 1, material_id: 101, material_name: "Glowmoss", amount: 4 }),
    makeSlotItem({ slot_index: 2, material_id: 102, material_name: "Dewroot", amount: 2 }),
    ...Array.from({ length: 8 }, (_, i) => anEmptySlotItem({ slot_index: i + 3 })),
  ]
  for (let index = 11; index <= slotsTotal; index++) {
    slots.push(anEmptySlotItem({ slot_index: index }))
  }
  const nextCost =
    slotsTotal < 20 ? 300 : slotsTotal < 30 ? 600 : slotsTotal < 40 ? 1200 : null
  return makeInventoryExport({
    slots,
    slots_total: slotsTotal,
    next_shelf_cost: nextCost,
    balance: 500,
  })
}

function makeServer(overrides: Partial<ServerState> = {}): ServerState {
  return {
    profile: makeProfile({ username: "Wren", level: 7, xp: 350, balance: 500 }),
    inventory: fixtureInventory(10),
    market: makeMarketExport({
      market_slots_used: 4,
      market_slots_total: 10,
      market_expansion_cost: 500,
    }),
    mixers: makeMixersResponse(),
    mixes: [],
    events: [],
    ...overrides,
  }
}

function stubServer(state: ServerState) {
  http.stub.on("GET", "/user/profile", () => reply.json(state.profile))
  http.stub.on("GET", "/inventory/export", () => reply.json(state.inventory))
  http.stub.on("GET", "/market/export", () => reply.json(state.market))
  http.stub.on("GET", "/mixers", () => reply.json(state.mixers))
  http.stub.on("GET", "/mixer", () => reply.json({ mixes: state.mixes }))
  http.stub.on("GET", "/robot-events", () => reply.json({ events: state.events }))
  http.stub.on("PATCH", "/robot-events/:id/ack", (request) => {
    const id = Number(request.params.id)
    state.events = state.events.filter((event) => event.id !== id)
    return reply.json(makeAckRobotEventResponse({ id }))
  })
}

function renderShell() {
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={["/play"]}>
        <HubShell onSwitch2D={switchSpy} />
      </MemoryRouter>
    </QueryClientProvider>
  )
}

const canvasProps = () => canvasSpy.props ?? {}

/** Waits until the profile + hub data have rendered (banner shows the real name). */
async function waitForHub() {
  await screen.findByRole("button", {
    name: /^Workshop banner — Wren, Level 7/,
  })
}

const hotspot = (id: string) =>
  document.querySelector<HTMLButtonElement>(`[data-hotspot-id="${id}"]`)!

/** Reveal wrapper of a hotspot plate (`data-revealed="true" | "false"`). */
const revealWrapper = (id: string) =>
  document.querySelector<HTMLElement>(
    `[data-hotspot-anchor="${id}"] [data-slot="hotspot-reveal"]`
  )!

/** Active world close-up root (`data-layer`) or null. */
const closeUpRoot = () =>
  document.querySelector<HTMLElement>('[data-slot="world-closeups"]')

/** LayerStack modal card (name / notices only in 3D). */
const layerStackEl = () =>
  document.querySelector<HTMLElement>('[data-slot="layer-stack"]')

/** Direct 3D object-click callbacks recorded from the mocked GameCanvas. */
const worldCallbacks = () => ({
  onMixerHotspot: canvasProps().onMixerHotspot as (slot: number) => void,
  onMarketHotspot: canvasProps().onMarketHotspot as () => void,
  onDiscoveryHotspot: canvasProps().onDiscoveryHotspot as () => void,
  onBannerHotspot: canvasProps().onBannerHotspot as () => void,
  onBayHotspot: canvasProps().onBayHotspot as (section: number) => void,
  onChestOpen: canvasProps().onChestOpen as () => void,
})

/** Normalised text of the chest plaque balance line ("CHEST · 500 coins"). */
const liveRegion = () =>
  document.querySelector<HTMLElement>('[data-slot="hub-live-region"]')

/** Normalised text of the chest close-up balance (`CoinAmount` + "coins"). */
function chestBalanceText(root: HTMLElement): string {
  const node = root.querySelector('[data-part="chest-balance"]')
  return (node?.textContent ?? "").replace(/\s+/g, " ").trim()
}

beforeEach(() => {
  localStorage.clear()
  http = installFetchStub()
  resetGameStore()
  resetClock()
  server = makeServer()
  stubServer(server)
  useAuthStore.setState({ ...SIGNED_IN })
  client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: 0 } },
  })
  switchSpy = vi.fn<() => void>()
  canvasSpy.props = null
  playSfxMock.mockReset()
  hoverSpy.options = null
  hoverSpy.hoveredId = null
  hoverSpy.setHovered = () => {}
  hoverSpy.setPlateHovered.mockReset()
  hoverSpy.clear.mockReset()
})

afterEach(() => {
  http.restore()
  client.clear()
  resetGameStore()
  resetClock()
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

describe("HubShell — hotspot plates", () => {
  it("renders the 10 default plates with stateful accessible names and §8.4 order", async () => {
    renderShell()
    await waitForHub()

    const group = document.getElementById("workshop-stations")!
    const ids = Array.from(group.querySelectorAll("[data-hotspot-id]")).map(
      (el) => el.getAttribute("data-hotspot-id")
    )
    expect(ids).toEqual([
      "banner",
      "shelf-1",
      "shelf-2",
      "mixer-1",
      "mixer-2",
      "mixer-3",
      "mixer-4",
      "chest",
      "market",
      "discoveries",
    ])

    expect(
      screen.getByRole("button", { name: "Shelf 1, 2 of 10 slots used. Open shelves." })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Shelf 2, locked. 300 coins to unlock." })
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: /^Shelf 3/ })
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: /^Shelf 4/ })
    ).not.toBeInTheDocument()
    expect(
      screen.getByRole("button", {
        name: "Mixer 1, idle. Woody, ×1 speed. Open mixer.",
      })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Mixer 2, locked. 800 coins to unlock." })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Chest. Open to count your coins." })
    ).toHaveTextContent("CHEST")
    // No coin number at rest on the chest plate.
    expect(hotspot("chest").textContent).not.toContain("500")

    expect(
      screen.getByRole("button", {
        name: "Market stall. 4 of 10 stall spaces used. Open market.",
      })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", {
        name: /^Discovery board\. \d+ discover(y|ies)\. Open discoveries\.$/,
      })
    ).toBeInTheDocument()

    // Roving Tab stop: exactly one hotspot is in the Tab order.
    const tabbable = Array.from(group.querySelectorAll("[data-hotspot-id]")).filter(
      (el) => (el as HTMLElement).tabIndex === 0
    )
    expect(tabbable).toHaveLength(1)
    expect(tabbable[0].getAttribute("data-hotspot-id")).toBe("banner")

    // Hub-level wiring: FogVignette, skip link, live region, HUD.
    expect(document.querySelector("[data-fog-vignette]")).not.toBeNull()
    expect(
      screen.getByRole("link", { name: "Skip to workshop stations" })
    ).toHaveAttribute("href", "#workshop-stations")
    expect(liveRegion()).not.toBeNull()
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
  })

  it("adds the Shelf 3 hotspot once Shelf 2 is owned (11 hotspots, no shelf-4 yet)", async () => {
    server.inventory = fixtureInventory(20)
    renderShell()
    await waitForHub()
    expect(
      screen.getByRole("button", { name: "Shelf 3, locked. 600 coins to unlock." })
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: /^Shelf 4/ })
    ).not.toBeInTheDocument()
    expect(
      document.querySelectorAll("#workshop-stations [data-hotspot-id]")
    ).toHaveLength(11)
  })

  it("adds the Shelf 4 hotspot once Shelf 3 is owned (12 hotspots, shelf-4 after shelf-3)", async () => {
    server.inventory = fixtureInventory(30)
    renderShell()
    await waitForHub()
    expect(
      screen.getByRole("button", { name: "Shelf 3, 0 of 10 slots used. Open shelves." })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Shelf 4, locked. 1,200 coins to unlock." })
    ).toBeInTheDocument()
    const ids = Array.from(
      document.querySelectorAll("#workshop-stations [data-hotspot-id]")
    ).map((el) => el.getAttribute("data-hotspot-id"))
    expect(ids).toHaveLength(12)
    expect(ids.indexOf("shelf-4")).toBe(ids.indexOf("shelf-3") + 1)
    expect(ids.indexOf("mixer-1")).toBe(ids.indexOf("shelf-4") + 1)
    // Roving arrow order reaches shelf-4 straight after shelf-3.
    hotspot("shelf-3").focus()
    fireEvent.keyDown(hotspot("shelf-3"), { key: "ArrowRight" })
    expect(document.activeElement).toBe(hotspot("shelf-4"))
  })

  it("keeps arrows/Home/End in §8.4 order and opens a station with Enter", async () => {
    const user = userEvent.setup()
    renderShell()
    await waitForHub()

    hotspot("banner").focus()
    await user.keyboard("{ArrowRight}")
    expect(document.activeElement).toBe(hotspot("shelf-1"))
    await user.keyboard("{End}")
    expect(document.activeElement).toBe(hotspot("discoveries"))
    await user.keyboard("{Home}")
    expect(document.activeElement).toBe(hotspot("banner"))
    await user.keyboard("{ArrowRight}{Enter}")

    // Station layers open as world close-ups — never as LayerStack cards.
    await waitFor(() =>
      expect(closeUpRoot()).toHaveAttribute("data-layer", "inventory")
    )
    expect(
      document.querySelector('[data-slot="world-inventory-closeup"]')
    ).toHaveAttribute("data-section", "1")
    expect(layerStackEl()).toBeNull()
    expect(useGameStore.getState().layer).toEqual({
      kind: "inventory",
      section: 1,
      invoker: "shelf-1",
    })
  })
})

describe("HubShell — layers, focus and Esc", () => {
  it("opens the Mixer layer from its plate, pauses nothing on desktop, and Esc restores focus", async () => {
    const user = userEvent.setup()
    renderShell()
    await waitForHub()
    expect(canvasProps().paused).toBe(false)

    await user.click(
      screen.getByRole("button", {
        name: "Mixer 1, idle. Woody, ×1 speed. Open mixer.",
      })
    )
    // No-menu world close-up instead of a station card.
    await waitFor(() => expect(closeUpRoot()).toHaveAttribute("data-layer", "mixer"))
    const mixer = document.querySelector('[data-slot="world-mixer-closeup"]')!
    expect(mixer).toHaveAttribute("data-slot-number", "1")
    expect(mixer).toHaveAttribute("data-state", "idle")
    expect(layerStackEl()).toBeNull()
    expect(canvasProps().layer).toEqual({
      kind: "mixer",
      slot: 1,
      invoker: "mixer-1",
    })
    // Station close-ups need the live scene/camera: the canvas keeps running.
    expect(canvasProps().paused).toBe(false)
    // Hotspot group is inert while the layer is open; hover reveal is off.
    expect(document.getElementById("workshop-stations")).toHaveAttribute("inert")
    expect(hoverSpy.options?.enabled).toBe(false)
    expect(revealWrapper("mixer-1")).toHaveAttribute("data-revealed", "false")

    await user.keyboard("{Escape}")
    await waitFor(() => expect(closeUpRoot()).toBeNull())
    expect(useGameStore.getState().layer).toEqual({ kind: "none" })
    await waitFor(() => expect(document.activeElement).toBe(hotspot("mixer-1")))
    expect(useGameStore.getState().pendingFocus).toBeNull()
    expect(document.getElementById("workshop-stations")).not.toHaveAttribute("inert")
    // Plates stay hidden at rest again (hover-only labels; focus reveal is
    // covered in the hover-only labels suite).
    expect(revealWrapper("mixer-1")).toHaveAttribute("data-revealed", "false")
  })

  it("opens the Market close-up on the BUY shelf from the market plate and closes it with Esc", async () => {
    const user = userEvent.setup()
    renderShell()
    await waitForHub()
    await user.click(
      screen.getByRole("button", {
        name: "Market stall. 4 of 10 stall spaces used. Open market.",
      })
    )
    await waitFor(() => expect(closeUpRoot()).toHaveAttribute("data-layer", "market"))
    const market = document.querySelector('[data-slot="world-market-closeup"]')!
    expect(market).toHaveAttribute("data-focus", "buy")
    expect(layerStackEl()).toBeNull()
    expect(canvasProps().layer).toMatchObject({ kind: "market", tab: "buy" })
    expect(canvasProps().paused).toBe(false)

    await user.keyboard("{Escape}")
    await waitFor(() => expect(closeUpRoot()).toBeNull())
    await waitFor(() => expect(document.activeElement).toBe(hotspot("market")))
  })

  it("opens the Discoveries close-up (Back chip) and the Player close-up from the banner", async () => {
    const user = userEvent.setup()
    renderShell()
    await waitForHub()

    await user.click(
      screen.getByRole("button", { name: /^Discovery board\./ })
    )
    await waitFor(() =>
      expect(closeUpRoot()).toHaveAttribute("data-layer", "discoveries")
    )
    const discoveries = document.querySelector(
      '[data-slot="world-discoveries-closeup"]'
    )!
    expect(discoveries).toHaveAttribute("data-state", "empty")
    expect(layerStackEl()).toBeNull()
    await user.click(screen.getByRole("button", { name: "Back to workshop" }))
    await waitFor(() => expect(closeUpRoot()).toBeNull())
    await waitFor(() =>
      expect(document.activeElement).toBe(hotspot("discoveries"))
    )

    await user.click(
      screen.getByRole("button", { name: /^Workshop banner — Wren/ })
    )
    await waitFor(() => expect(closeUpRoot()).toHaveAttribute("data-layer", "player"))
    expect(layerStackEl()).toBeNull()
    const player = await screen.findByRole("dialog", { name: "Player: Wren" })
    expect(within(player).getByText("Wren")).toBeInTheDocument()
    expect(within(player).getByText("Level 7")).toBeInTheDocument()
    expect(within(player).getByRole("button", { name: "Help" })).toBeInTheDocument()
    expect(within(player).getByRole("button", { name: "2D view" })).toBeInTheDocument()
    expect(useGameStore.getState().layer).toEqual({
      kind: "player",
      invoker: "banner",
    })

    await user.keyboard("{Escape}")
    await waitFor(() => expect(closeUpRoot()).toBeNull())
    await waitFor(() => expect(document.activeElement).toBe(hotspot("banner")))
  })

  it("locked shelf plate opens the Unlock Shelf dialog above the hub", async () => {
    const user = userEvent.setup()
    renderShell()
    await waitForHub()
    await user.click(
      screen.getByRole("button", { name: "Shelf 2, locked. 300 coins to unlock." })
    )
    const dialog = await screen.findByRole("dialog", { name: "Unlock Shelf 2?" })
    expect(
      within(dialog).getByRole("button", { name: "Unlock for 300" })
    ).toBeInTheDocument()
    expect(within(dialog).getByRole("button", { name: "Not now" })).toBeInTheDocument()
    // Hub layer stays at the hub (upgrade dialog is hosted above the stage).
    expect(useGameStore.getState().layer.kind).toBe("none")
    // Dialogs pause the frameloop while they cover the stage.
    expect(canvasProps().paused).toBe(true)

    await user.keyboard("{Escape}")
    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: "Unlock Shelf 2?" })
      ).not.toBeInTheDocument()
    )
    expect(canvasProps().paused).toBe(false)
  })

  it("locked mixer dialog explains the shortfall and Open chest opens the chest layer", async () => {
    const user = userEvent.setup()
    renderShell()
    await waitForHub()
    await user.click(
      screen.getByRole("button", { name: "Mixer 2, locked. 800 coins to unlock." })
    )
    const dialog = await screen.findByRole("dialog", { name: "Unlock Mixer 2?" })
    expect(
      within(dialog).getByText(/you need 300 more/i)
    ).toBeInTheDocument()

    await user.click(within(dialog).getByRole("button", { name: "Open chest" }))
    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: "Unlock Mixer 2?" })
      ).not.toBeInTheDocument()
    )
    expect(useGameStore.getState().layer).toEqual({
      kind: "chest",
      invoker: "chest",
    })
    const chestDialog = await screen.findByRole("dialog", {
      name: "Chest: 500 coins",
    })
    expect(chestBalanceText(chestDialog)).toContain("500")
    expect(closeUpRoot()).toHaveAttribute("data-layer", "chest")
    expect(layerStackEl()).toBeNull()
  })

  it("opens the NamingDialog (LayerStack, not a close-up) for a name layer and pauses the canvas", async () => {
    server.mixes = [makeUnnamedMix({ id: 501, mixer_id: 1 })]
    renderShell()
    await waitForHub()

    act(() => {
      useGameStore
        .getState()
        .openLayer({ kind: "name", mixId: 501, mode: "nameOnly", invoker: "mixer-1" })
    })
    expect(
      await screen.findByRole("heading", { name: "Name your discovery" })
    ).toBeInTheDocument()
    expect(document.querySelector('[data-slot="naming-dialog"]')).not.toBeNull()
    // No close-up overlay for the modal naming layer.
    expect(closeUpRoot()).toBeNull()
    // Modal layers covering the stage still pause the canvas.
    expect(canvasProps().paused).toBe(true)
    expect(hoverSpy.options?.enabled).toBe(false)
  })
})

describe("HubShell — chest", () => {
  it("opens the chest close-up: balance, one announcement + sound, chestChildren, close + focus restore", async () => {
    const user = userEvent.setup()
    renderShell()
    await waitForHub()

    await user.click(
      screen.getByRole("button", { name: "Chest. Open to count your coins." })
    )
    const dialog = await screen.findByRole("dialog", {
      name: "Chest: 500 coins",
    })
    expect(useGameStore.getState().layer).toEqual({
      kind: "chest",
      invoker: "chest",
    })
    expect(chestBalanceText(dialog)).toContain("500")
    await waitFor(() => expect(closeUpRoot()).toHaveAttribute("data-layer", "chest"))
    expect(document.querySelector('[data-slot="world-chest-closeup"]')).not.toBeNull()
    // No station menu card — the close-up is the only chest overlay.
    expect(layerStackEl()).toBeNull()
    // The generic chest plate is replaced by the plaque while open.
    expect(
      screen.queryByRole("button", { name: "Chest. Open to count your coins." })
    ).not.toBeInTheDocument()
    // Chest layer → the scene receives the lazy coin island wrapper + coin hint.
    expect(canvasProps().chestChildren).toBeTruthy()
    expect(canvasProps().chestCoins).toBe(500)
    expect(canvasProps().layer).toEqual({ kind: "chest", invoker: "chest" })
    // The chest close-up keeps the scene live (camera flies to the chest).
    expect(canvasProps().paused).toBe(false)

    // One polite announcement on open + the chest-open sound cue.
    await waitFor(() =>
      expect(liveRegion()?.textContent ?? "").toContain("Chest open. 500 coins.")
    )
    expect(playSfxMock).toHaveBeenCalledWith("chest-open")

    await user.click(
      within(dialog).getByRole("button", { name: "Close chest" })
    )
    await waitFor(() => expect(closeUpRoot()).toBeNull())
    expect(useGameStore.getState().layer.kind).toBe("none")
    await waitFor(() => expect(document.activeElement).toBe(hotspot("chest")))
    expect(canvasProps().chestChildren).toBeUndefined()
  })

  it("closes the chest close-up from its Back to workshop chip", async () => {
    const user = userEvent.setup()
    renderShell()
    await waitForHub()
    await user.click(
      screen.getByRole("button", { name: "Chest. Open to count your coins." })
    )
    await screen.findByRole("dialog", { name: "Chest: 500 coins" })
    await user.click(screen.getByRole("button", { name: "Back to workshop" }))
    await waitFor(() => expect(closeUpRoot()).toBeNull())
    expect(useGameStore.getState().layer.kind).toBe("none")
    await waitFor(() => expect(document.activeElement).toBe(hotspot("chest")))
  })
})

describe("HubShell — robot notices", () => {
  it("shows the notices button, plays the seller event once and clears it on Got it", async () => {
    server.events = [
      makeRobotEvent({
        id: 701,
        material_name: "Glowmoss",
        amount: 3,
        price: 40,
      }),
    ]
    const user = userEvent.setup()
    renderShell()
    await waitForHub()

    const noticesButton = await screen.findByRole("button", {
      name: "Pickup notices, 1 unread.",
    })
    expect(noticesButton).toHaveTextContent("Pickup notices · 1")
    // Arrival announced once through the live region.
    await waitFor(() =>
      expect(liveRegion()?.textContent ?? "").toContain("Pickup notices, 1 unread.")
    )
    // The robot cue starts the walk in 3D (reduced motion is off in jsdom).
    await waitFor(() => expect(canvasProps().robotPlaying).toBe(true))
    expect(useGameStore.getState().robot.playingId).toBe(701)
    expect(canvasProps().robotKey).toBe(701)

    // Robot finishes the walk → playedIds records the id (no replay).
    act(() => {
      ;(canvasProps().onRobotEnd as () => void)()
    })
    expect(useGameStore.getState().robot.playingId).toBeNull()
    expect(useGameStore.getState().robot.playedIds).toContain(701)
    expect(canvasProps().robotPlaying).toBe(false)

    await user.click(noticesButton)
    const panel = await screen.findByRole("dialog", { name: "Pickup notices" })
    const gotIt = await within(panel).findByRole("button", { name: "Got it" })
    expect(gotIt).toBeEnabled()
    await user.click(gotIt)

    await waitFor(() =>
      expect(liveRegion()?.textContent ?? "").toContain(
        "Pickup notice cleared."
      )
    )
    await waitFor(() =>
      expect(
        screen.queryByRole("button", { name: "Pickup notices, 1 unread." })
      ).not.toBeInTheDocument()
    )
  })

  it("refreshes market, profile and inventory when a new robot event arrives (20 s buyout), not on initial load", async () => {
    // A first poll that already carries an old event must not invalidate.
    server.events = [
      makeRobotEvent({ id: 700, material_name: "Dewroot", amount: 1, price: 10 }),
    ]
    const invalidateSpy = vi.spyOn(client, "invalidateQueries")
    const invalidatedKeys = () =>
      invalidateSpy.mock.calls.map((call) =>
        JSON.stringify((call[0] as { queryKey?: unknown } | undefined)?.queryKey)
      )
    renderShell()
    await waitForHub()
    await screen.findByRole("button", { name: "Pickup notices, 1 unread." })
    expect(invalidatedKeys()).toEqual([])

    // The 20 s Workshop buyout settles: the market loses the listing, the
    // balance changes, and a new robot event arrives on the next poll.
    server.market = makeMarketExport({
      market_slots_used: 2,
      market_slots_total: 10,
      market_expansion_cost: 500,
    })
    server.profile = makeProfile({
      username: "Wren",
      level: 7,
      xp: 350,
      balance: 540,
    })
    server.events = [
      ...server.events,
      makeRobotEvent({ id: 702, material_name: "Glowmoss", amount: 3, price: 40 }),
    ]
    await act(async () => {
      await client.refetchQueries({ queryKey: qk.robotEvents })
    })

    await waitFor(() => {
      expect(invalidatedKeys()).toEqual(
        expect.arrayContaining([
          JSON.stringify(qk.market),
          JSON.stringify(qk.profile),
          JSON.stringify(qk.inventory),
        ])
      )
    })
    // Never invalidates robotEvents itself (no refetch loop).
    expect(invalidatedKeys()).not.toContain(JSON.stringify(qk.robotEvents))
    // The refetched market data reaches the open hub (plate shows 2 of 10).
    await screen.findByRole("button", {
      name: /^Market stall\. 2 of 10 stall spaces used\. Open market\./,
    })
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Pickup notices, 2 unread." })).toBeInTheDocument()
    )
    // Exactly one market / profile / inventory invalidation (no loop).
    expect(invalidatedKeys().filter((key) => key === JSON.stringify(qk.market))).toHaveLength(1)
    expect(invalidatedKeys().filter((key) => key === JSON.stringify(qk.profile))).toHaveLength(1)
    expect(invalidatedKeys().filter((key) => key === JSON.stringify(qk.inventory))).toHaveLength(1)

    // Polling the same event ids again triggers nothing new.
    await act(async () => {
      await client.refetchQueries({ queryKey: qk.robotEvents })
    })
    expect(invalidatedKeys()).toHaveLength(3)
  })
})

describe("HubShell — world callbacks, level-up, pure helpers", () => {
  it("world shelf-bay click opens the upgrade for a locked bay and inventory for an owned one", async () => {
    renderShell()
    await waitForHub()
    act(() => {
      ;(canvasProps().onBayHotspot as (section: number) => void)(2)
    })
    const upgrade = await screen.findByRole("dialog", { name: "Unlock Shelf 2?" })
    expect(upgrade).toBeInTheDocument()
    await act(async () => {
      fireEvent.keyDown(document, { key: "Escape" })
    })
    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: "Unlock Shelf 2?" })
      ).not.toBeInTheDocument()
    )

    act(() => {
      ;(canvasProps().onBayHotspot as (section: number) => void)(1)
    })
    await waitFor(() =>
      expect(closeUpRoot()).toHaveAttribute("data-layer", "inventory")
    )
    expect(
      document.querySelector('[data-slot="world-inventory-closeup"]')
    ).toHaveAttribute("data-section", "1")
    expect(layerStackEl()).toBeNull()
    expect(useGameStore.getState().layer).toEqual({
      kind: "inventory",
      section: 1,
      invoker: "shelf-1",
    })
  })

  it("world top-near bay (section 4) opens the Shelf 4 upgrade while locked", async () => {
    server.inventory = fixtureInventory(30)
    renderShell()
    await waitForHub()
    await screen.findByRole("button", {
      name: "Shelf 4, locked. 1,200 coins to unlock.",
    })
    act(() => {
      ;(canvasProps().onBayHotspot as (section: number) => void)(4)
    })
    const upgrade = await screen.findByRole("dialog", { name: "Unlock Shelf 4?" })
    expect(upgrade).toBeInTheDocument()
    // Balance 500 is short of the 1,200-coin Shelf 4 price (server next_shelf_cost).
    expect(
      within(upgrade).getByRole("button", { name: "Unlock for 1,200" })
    ).toBeInTheDocument()
  })

  it("world top-near bay (section 4) opens Inventory section 4 once Shelf 4 is owned", async () => {
    server.inventory = fixtureInventory(40)
    renderShell()
    await waitForHub()
    await screen.findByRole("button", {
      name: "Shelf 4, 0 of 10 slots used. Open shelves.",
    })
    act(() => {
      ;(canvasProps().onBayHotspot as (section: number) => void)(4)
    })
    await waitFor(() =>
      expect(closeUpRoot()).toHaveAttribute("data-layer", "inventory")
    )
    expect(
      document.querySelector('[data-slot="world-inventory-closeup"]')
    ).toHaveAttribute("data-section", "4")
    expect(layerStackEl()).toBeNull()
    expect(useGameStore.getState().layer).toEqual({
      kind: "inventory",
      section: 4,
      invoker: "shelf-4",
    })
  })

  it("announces a real profile level-up, shows the banner badge and clears it after 1500 ms", async () => {
    renderShell()
    await waitForHub()
    const banner = screen.getByRole("button", { name: /^Workshop banner — Wren/ })

    server.profile = makeProfile({
      username: "Wren",
      level: 8,
      xp: 120,
      balance: 500,
    })
    await act(async () => {
      await client.invalidateQueries({ queryKey: ["profile"] })
    })
    await waitFor(() =>
      expect(within(banner).getByText("Level 8!")).toBeInTheDocument()
    )
    expect(liveRegion()?.textContent ?? "").toContain("Level 8!")
    expect(banner).toHaveAccessibleName(/Level 8/)
    // The badge clears automatically after 1.5 s.
    await waitFor(
      () =>
        expect(within(banner).queryByText("Level 8!")).not.toBeInTheDocument(),
      { timeout: 3000 }
    )
  })

  it("world chest click opens the chest layer", async () => {
    renderShell()
    await waitForHub()
    act(() => {
      ;(canvasProps().onChestOpen as () => void)()
    })
    expect(
      await screen.findByRole("dialog", { name: "Chest: 500 coins" })
    ).toBeInTheDocument()
    expect(useGameStore.getState().layer).toEqual({
      kind: "chest",
      invoker: "chest",
    })
    // World clicks are ignored while any close-up layer is open.
    act(() => {
      ;(canvasProps().onBayHotspot as (section: number) => void)(1)
      worldCallbacks().onMixerHotspot(2)
      worldCallbacks().onMarketHotspot()
      worldCallbacks().onDiscoveryHotspot()
      worldCallbacks().onBannerHotspot()
    })
    expect(useGameStore.getState().layer.kind).toBe("chest")
  })
})

describe("HubShell — direct 3D object clicks", () => {
  async function closeUp() {
    await waitFor(() => expect(closeUpRoot()).toBeNull())
  }

  it("opens the matching close-up for mixer / market / discoveries / banner objects", async () => {
    renderShell()
    await waitForHub()

    act(() => worldCallbacks().onMixerHotspot(2))
    expect(useGameStore.getState().layer).toEqual({
      kind: "mixer",
      slot: 2,
      invoker: "mixer-2",
    })
    await waitFor(() => expect(closeUpRoot()).toHaveAttribute("data-layer", "mixer"))
    expect(
      document.querySelector('[data-slot="world-mixer-closeup"]')
    ).toHaveAttribute("data-slot-number", "2")
    expect(layerStackEl()).toBeNull()

    act(() => useGameStore.getState().closeLayer())
    await closeUp()

    act(() => worldCallbacks().onMarketHotspot())
    expect(useGameStore.getState().layer).toEqual({
      kind: "market",
      tab: "buy",
      invoker: "market",
    })
    await waitFor(() => expect(closeUpRoot()).toHaveAttribute("data-layer", "market"))
    expect(
      document.querySelector('[data-slot="world-market-closeup"]')
    ).toHaveAttribute("data-focus", "buy")

    act(() => useGameStore.getState().closeLayer())
    await closeUp()

    act(() => worldCallbacks().onDiscoveryHotspot())
    expect(useGameStore.getState().layer).toEqual({
      kind: "discoveries",
      invoker: "discoveries",
    })
    await waitFor(() =>
      expect(closeUpRoot()).toHaveAttribute("data-layer", "discoveries")
    )
    expect(
      document.querySelector('[data-slot="world-discoveries-closeup"]')
    ).not.toBeNull()

    act(() => useGameStore.getState().closeLayer())
    await closeUp()

    act(() => worldCallbacks().onBannerHotspot())
    expect(useGameStore.getState().layer).toEqual({
      kind: "player",
      invoker: "banner",
    })
    await waitFor(() => expect(closeUpRoot()).toHaveAttribute("data-layer", "player"))
    expect(
      document.querySelector('[data-slot="world-banner-closeup"]')
    ).not.toBeNull()
  })

  it("opens the mixer close-up (unlock tag) when a locked mixer object is clicked", async () => {
    renderShell()
    await waitForHub()

    act(() => worldCallbacks().onMixerHotspot(3))
    expect(useGameStore.getState().layer).toEqual({
      kind: "mixer",
      slot: 3,
      invoker: "mixer-3",
    })
    await waitFor(() => expect(closeUpRoot()).toHaveAttribute("data-layer", "mixer"))
    const mixer = document.querySelector('[data-slot="world-mixer-closeup"]')!
    expect(mixer).toHaveAttribute("data-slot-number", "3")
    expect(mixer).toHaveAttribute("data-state", "locked")
    // Locked close-up shows the unlock / locked tag instead of wells + lever.
    expect(
      mixer.querySelector('[data-part="unlock"], [data-part="locked"]')
    ).not.toBeNull()
    expect(mixer.querySelector('[data-part="well-tag"]')).toBeNull()
  })

  it("ignores world object clicks while a close-up layer is open", async () => {
    renderShell()
    await waitForHub()

    act(() => worldCallbacks().onMarketHotspot())
    await waitFor(() => expect(closeUpRoot()).toHaveAttribute("data-layer", "market"))
    act(() => {
      worldCallbacks().onMixerHotspot(2)
      worldCallbacks().onDiscoveryHotspot()
      worldCallbacks().onBannerHotspot()
      worldCallbacks().onChestOpen()
    })
    expect(useGameStore.getState().layer).toEqual({
      kind: "market",
      tab: "buy",
      invoker: "market",
    })
  })

  it("ignores world object clicks while a modal dialog is open", async () => {
    const user = userEvent.setup()
    renderShell()
    await waitForHub()
    await user.click(
      screen.getByRole("button", { name: "Shelf 2, locked. 300 coins to unlock." })
    )
    await screen.findByRole("dialog", { name: "Unlock Shelf 2?" })
    act(() => {
      worldCallbacks().onMixerHotspot(2)
      worldCallbacks().onMarketHotspot()
      worldCallbacks().onDiscoveryHotspot()
      worldCallbacks().onBannerHotspot()
      worldCallbacks().onChestOpen()
    })
    expect(useGameStore.getState().layer).toEqual({ kind: "none" })
  })
})

describe("HubShell — hover-only hotspot labels", () => {
  const ALL_HOTSPOTS = [
    "banner",
    "shelf-1",
    "shelf-2",
    "mixer-1",
    "mixer-2",
    "mixer-3",
    "mixer-4",
    "chest",
    "market",
    "discoveries",
  ]

  it("hides every plate at rest and reveals only the hovered plate", async () => {
    renderShell()
    await waitForHub()

    const group = document.getElementById("workshop-stations")!
    expect(group).toHaveAttribute("data-reveal-mode", "true")
    const wrappers = Array.from(
      group.querySelectorAll<HTMLElement>('[data-slot="hotspot-reveal"]')
    )
    expect(wrappers).toHaveLength(10)
    for (const wrapper of wrappers) {
      expect(wrapper).toHaveAttribute("data-revealed", "false")
      expect(wrapper.className).toContain("opacity-0")
      expect(wrapper.className).toContain("pointer-events-none")
    }

    // Cursor over the 3D shelf → only that shelf's label appears.
    act(() => hoverSpy.setHovered("shelf-1"))
    expect(revealWrapper("shelf-1")).toHaveAttribute("data-revealed", "true")
    expect(revealWrapper("shelf-1").className).toContain("opacity-100")
    for (const id of ALL_HOTSPOTS.filter((value) => value !== "shelf-1")) {
      expect(revealWrapper(id)).toHaveAttribute("data-revealed", "false")
    }

    // Hovering the popped label keeps it revealed through the plate-hover hook.
    fireEvent.pointerEnter(revealWrapper("shelf-1"), { pointerType: "mouse" })
    expect(hoverSpy.setPlateHovered).toHaveBeenCalledWith("shelf-1")
    fireEvent.pointerLeave(revealWrapper("shelf-1"), { pointerType: "mouse" })
    expect(hoverSpy.setPlateHovered).toHaveBeenLastCalledWith(null)

    // Cursor leaves the object → everything hides again.
    act(() => hoverSpy.setHovered(null))
    for (const wrapper of wrappers) {
      expect(wrapper).toHaveAttribute("data-revealed", "false")
    }
  })

  it("wires the hover hook to the hub stage with the visible hotspot ids and reveals on keyboard focus", async () => {
    renderShell()
    await waitForHub()

    expect(hoverSpy.options?.enabled).toBe(true)
    expect(hoverSpy.options?.ids).toEqual(ALL_HOTSPOTS)
    const containerRef = hoverSpy.options?.containerRef as {
      current: unknown
    }
    expect(containerRef.current).toBe(
      document.querySelector('[data-slot="hub-shell"]')
    )

    act(() => hotspot("market").focus())
    expect(revealWrapper("market")).toHaveAttribute("data-revealed", "true")
    expect(revealWrapper("banner")).toHaveAttribute("data-revealed", "false")
    act(() => hotspot("market").blur())
    expect(revealWrapper("market")).toHaveAttribute("data-revealed", "false")
  })

  it("keeps the invoking plate hidden after a pointer close, and reveals it after a keyboard close", async () => {
    const user = userEvent.setup()
    renderShell()
    await waitForHub()

    // Hover the cauldron → its plate appears → click it to open the close-up.
    act(() => hoverSpy.setHovered("mixer-1"))
    expect(revealWrapper("mixer-1")).toHaveAttribute("data-revealed", "true")
    await user.click(hotspot("mixer-1"))
    await waitFor(() =>
      expect(closeUpRoot()).toHaveAttribute("data-layer", "mixer")
    )

    // Back chip (pointer) closes the close-up: focus is restored to the
    // invoking plate, but it must NOT stay revealed (QA D1).
    act(() => hoverSpy.setHovered(null))
    await user.click(screen.getByRole("button", { name: "Back to workshop" }))
    await waitFor(() => expect(closeUpRoot()).toBeNull())
    await waitFor(() => expect(document.activeElement).toBe(hotspot("mixer-1")))
    expect(revealWrapper("mixer-1")).toHaveAttribute("data-revealed", "false")

    // Hovering another object reveals only that one (never two plates at once).
    act(() => hoverSpy.setHovered("shelf-1"))
    expect(revealWrapper("shelf-1")).toHaveAttribute("data-revealed", "true")
    expect(revealWrapper("mixer-1")).toHaveAttribute("data-revealed", "false")
    act(() => hoverSpy.setHovered(null))

    // Keyboard open + Esc close: the keydown puts the hub in keyboard mode, so
    // the restored focus reveals the invoking plate for keyboard users.
    act(() => hotspot("mixer-1").focus())
    await user.keyboard("{Enter}")
    await waitFor(() =>
      expect(closeUpRoot()).toHaveAttribute("data-layer", "mixer")
    )
    act(() => {
      screen.getByRole("button", { name: "Back to workshop" }).focus()
    })
    await user.keyboard("{Escape}")
    await waitFor(() => expect(closeUpRoot()).toBeNull())
    await waitFor(() => expect(document.activeElement).toBe(hotspot("mixer-1")))
    expect(revealWrapper("mixer-1")).toHaveAttribute("data-revealed", "true")
    expect(revealWrapper("shelf-1")).toHaveAttribute("data-revealed", "false")
  })

  it("includes shelf-3 / shelf-4 in the hover ids and disables hover while a layer or dialog is open", async () => {
    server.inventory = fixtureInventory(30)
    const user = userEvent.setup()
    renderShell()
    await waitForHub()

    expect(hoverSpy.options?.ids).toEqual([
      "banner",
      "shelf-1",
      "shelf-2",
      "shelf-3",
      "shelf-4",
      "mixer-1",
      "mixer-2",
      "mixer-3",
      "mixer-4",
      "chest",
      "market",
      "discoveries",
    ])

    await user.click(screen.getByRole("button", { name: /^Discovery board\./ }))
    await waitFor(() => expect(closeUpRoot()).not.toBeNull())
    expect(hoverSpy.options?.enabled).toBe(false)
    expect(revealWrapper("discoveries")).toHaveAttribute("data-revealed", "false")

    await user.keyboard("{Escape}")
    await waitFor(() => expect(closeUpRoot()).toBeNull())
    expect(hoverSpy.options?.enabled).toBe(true)

    // Modal dialogs also switch hover off.
    await user.click(
      screen.getByRole("button", { name: "Shelf 4, locked. 1,200 coins to unlock." })
    )
    await screen.findByRole("dialog", { name: "Unlock Shelf 4?" })
    expect(hoverSpy.options?.enabled).toBe(false)
  })
})

describe("HubShell — pure helpers", () => {
  it("computeViewportMode buckets desktop / compact / mobile / landscape", () => {
    expect(computeViewportMode(1344, 768)).toBe("desktop")
    expect(computeViewportMode(1024, 640)).toBe("desktop")
    expect(computeViewportMode(900, 700)).toBe("compact")
    expect(computeViewportMode(1280, 600)).toBe("compact")
    expect(computeViewportMode(390, 844)).toBe("mobile")
    expect(computeViewportMode(844, 390)).toBe("landscape")
    expect(computeViewportMode(0, 0)).toBe("desktop")
  })

  it("finishingMapFor maps finishing mix ids to their owned mixer slot", () => {
    const mixers = makeMixersResponse()
    mixers.mixers[0] = {
      ...mixers.mixers[0],
      active_mix: {
        mix_id: 501,
        status: "mixing",
        ready_at: "2026-01-15T12:00:30Z",
        remaining_seconds: 0,
      },
    }
    expect(finishingMapFor(mixers, [501])).toEqual({ 1: true })
    expect(finishingMapFor(mixers, [999])).toEqual({})
    expect(finishingMapFor(null, [501])).toEqual({})
  })
})

describe("HubShell — close-up navigation callbacks", () => {
  it("inventory 'Sell at market' opens the market close-up on the SELL table with the material", async () => {
    const user = userEvent.setup()
    renderShell()
    await waitForHub()

    await user.click(hotspot("shelf-1"))
    await waitFor(() =>
      expect(closeUpRoot()).toHaveAttribute("data-layer", "inventory")
    )
    await user.click(
      document.querySelector<HTMLButtonElement>(
        '[data-part="slot-tag"][data-slot-index="1"]'
      )!
    )
    await user.click(document.querySelector<HTMLButtonElement>('[data-part="sell"]')!)

    expect(useGameStore.getState().layer).toEqual({
      kind: "market",
      tab: "sell",
      materialId: 101,
      invoker: "market",
    })
    await waitFor(() => expect(closeUpRoot()).toHaveAttribute("data-layer", "market"))
    expect(
      document.querySelector('[data-slot="world-market-closeup"]')
    ).toHaveAttribute("data-focus", "sell")
  })

  it("discoveries 'Go to a cauldron' opens the mixer 1 close-up", async () => {
    const user = userEvent.setup()
    renderShell()
    await waitForHub()

    await user.click(hotspot("discoveries"))
    await waitFor(() =>
      expect(closeUpRoot()).toHaveAttribute("data-layer", "discoveries")
    )
    await user.click(screen.getByRole("button", { name: "Go to a cauldron" }))

    expect(useGameStore.getState().layer).toEqual({
      kind: "mixer",
      slot: 1,
      invoker: "mixer-1",
    })
    await waitFor(() => expect(closeUpRoot()).toHaveAttribute("data-layer", "mixer"))
    expect(
      document.querySelector('[data-slot="world-mixer-closeup"]')
    ).toHaveAttribute("data-slot-number", "1")
  })

  it("market 'Open shelves' opens the inventory close-up on shelf 1", async () => {
    server.inventory = makeInventoryExport({ slots: makeSlots(10, 0) })
    const user = userEvent.setup()
    renderShell()
    await waitForHub()

    await user.click(hotspot("market"))
    await waitFor(() => expect(closeUpRoot()).toHaveAttribute("data-layer", "market"))
    await user.click(screen.getByRole("button", { name: "Open shelves" }))

    expect(useGameStore.getState().layer).toEqual({
      kind: "inventory",
      section: 1,
      invoker: "shelf-1",
    })
    await waitFor(() =>
      expect(closeUpRoot()).toHaveAttribute("data-layer", "inventory")
    )
    expect(
      document.querySelector('[data-slot="world-inventory-closeup"]')
    ).toHaveAttribute("data-section", "1")
  })
})

describe("HubShell — mixerWells feed", () => {
  it("passes mixer wells derived from the store drafts + inventory to GameCanvas", async () => {
    renderShell()
    await waitForHub()

    expect(canvasProps().mixerWells).toEqual({})

    act(() => {
      useGameStore.getState().setDraft(1, { a: 101, b: 102 })
    })
    await waitFor(() =>
      expect(canvasProps().mixerWells).toEqual({
        1: {
          a: expect.objectContaining({
            materialId: 101,
            materialName: "Glowmoss",
          }),
          b: expect.objectContaining({
            materialId: 102,
            materialName: "Dewroot",
          }),
        },
      })
    )

    act(() => {
      useGameStore.getState().clearDraft(1)
    })
    await waitFor(() => expect(canvasProps().mixerWells).toEqual({}))
  })
})

describe("HubShell — mix-ready sound cue", () => {
  const MIXING_READY_AT = "2099-01-01T00:00:00Z"
  const READY_AT = "2026-01-15T12:00:30Z"

  function mixersWithSlot1(status: "mixing" | "ready") {
    const base = makeMixersResponse()
    const active =
      status === "mixing"
        ? makeActiveMix({
            mix_id: 501,
            status: "mixing",
            ready_at: MIXING_READY_AT,
            remaining_seconds: 600,
          })
        : makeActiveMix({
            mix_id: 501,
            status: "ready",
            ready_at: READY_AT,
            remaining_seconds: 0,
          })
    return {
      mixers: [
        makeOwnedMixerState(1, { mixer_id: 11, active_mix: active }),
        base.mixers[1],
        base.mixers[2],
        base.mixers[3],
      ],
    }
  }

  it("announces and plays mix-ready exactly once when a brew becomes ready", async () => {
    server.mixers = mixersWithSlot1("mixing")
    server.mixes = [
      makeMix({
        id: 501,
        mixer_id: 11,
        material_name: "Sunlit Tonic",
        remaining_seconds: 600,
        ready_at: MIXING_READY_AT,
      }),
    ]
    renderShell()
    await waitForHub()
    expect(playSfxMock).not.toHaveBeenCalledWith("mix-ready")

    await act(async () => {
      client.setQueryData(qk.mixers, mixersWithSlot1("ready"))
    })

    await waitFor(() =>
      expect(liveRegion()?.textContent ?? "").toContain(
        "Mixer 1 is ready: Sunlit Tonic."
      )
    )
    expect(playSfxMock).toHaveBeenCalledWith("mix-ready")

    // Further cache updates with the same ready mix never replay the cue.
    await act(async () => {
      client.setQueryData(qk.mixers, mixersWithSlot1("ready"))
    })
    expect(
      playSfxMock.mock.calls.filter(([name]) => name === "mix-ready")
    ).toHaveLength(1)
  })
})

describe("mixerWellsFor (pure mapping)", () => {
  const logoA = [["#112233"]]
  const logoB = [["#445566"]]

  function wellInventory(): InventoryExport {
    return makeInventoryExport({
      slots: [
        makeSlotItem({
          slot_index: 1,
          material_id: 101,
          material_name: "Glowmoss",
          material_type: "liquid",
          material_logo: logoA,
          amount: 4,
        }),
        makeSlotItem({
          slot_index: 2,
          material_id: 102,
          material_name: "Dewroot",
          material_type: "solid",
          material_logo: logoB,
          amount: 3,
        }),
        makeSlotItem({
          slot_index: 3,
          material_id: 101,
          material_name: "Glowmoss",
          material_type: "liquid",
          material_logo: logoB,
          amount: 9,
        }),
      ],
    })
  }

  it("maps draft A / B material ids to the first matching inventory slot per mixer", () => {
    const wells = mixerWellsFor(
      {
        1: { a: 101, b: 102, amount: 2 },
        3: { a: 101, b: 101, amount: 1 },
      },
      wellInventory()
    )
    expect(wells).toEqual({
      1: {
        a: {
          materialId: 101,
          materialName: "Glowmoss",
          type: "liquid",
          logo: logoA,
        },
        b: {
          materialId: 102,
          materialName: "Dewroot",
          type: "solid",
          logo: logoB,
        },
      },
      3: {
        a: {
          materialId: 101,
          materialName: "Glowmoss",
          type: "liquid",
          logo: logoA,
        },
        b: {
          materialId: 101,
          materialName: "Glowmoss",
          type: "liquid",
          logo: logoA,
        },
      },
    })
  })

  it("skips slots with no resolvable ingredient, out-of-range slots and missing drafts/inventory", () => {
    const inventory = wellInventory()
    expect(
      mixerWellsFor(
        {
          2: { a: 999, b: null, amount: 1 },
          4: { a: null, b: 101, amount: 1 },
          0: { a: 101, b: 102, amount: 1 },
          5: { a: 101, b: 102, amount: 1 },
        },
        inventory
      )
    ).toEqual({
      4: {
        b: {
          materialId: 101,
          materialName: "Glowmoss",
          type: "liquid",
          logo: logoA,
        },
      },
    })
    expect(mixerWellsFor({}, inventory)).toEqual({})
    expect(mixerWellsFor({ 1: { a: 101, b: 102, amount: 2 } }, null)).toEqual({})
    expect(
      mixerWellsFor({ 1: { a: 101, b: 102, amount: 2 } }, undefined)
    ).toEqual({})
  })
})
