import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { MemoryRouter, useLocation } from "react-router-dom"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import type {
  InventoryExport,
  MarketExport,
  Mix,
  MixersResponse,
  Profile,
  RobotEvent,
} from "@/api/types"
import { clearDiscoveries } from "@/lib/discoveries"
import { qk } from "@/queries/keys"
import { resetGameStore, useGameStore } from "@/stores/game.store"
import {
  makeInventoryExport,
  makeLockedMixerState,
  makeMarketExport,
  makeMix,
  makeMixersResponse,
  makeOwnedMixerState,
  makeProfile,
  makeRobotEventList,
  makeSlots,
  makeUnnamedMix,
} from "@/test/factories"
import { Workbench2D, chestHeapCount } from "./Workbench2D"

/* The 2D screen decides "Try 3D" from `hasWebGL2()`; jsdom has no WebGL2. */
const webgl = vi.hoisted(() => ({ supported: false }))
vi.mock("@/lib/webgl", () => ({
  hasWebGL2: () => webgl.supported,
  supportsWebGL2: () => webgl.supported,
  prefersReducedData: () => false,
  isSaveData: () => false,
}))

interface Seed {
  profile?: Profile
  inventory?: InventoryExport
  market?: MarketExport
  mixers?: MixersResponse
  mixes?: Mix[]
  robotEvents?: RobotEvent[]
}

function makeClient(seed: Seed = {}): QueryClient {
  const client = new QueryClient({
    defaultOptions: {
      queries: {
        retry: false,
        gcTime: Number.POSITIVE_INFINITY,
        staleTime: Infinity,
      },
      mutations: { retry: 0 },
    },
  })
  // Pre-seed every hub query: without a session the hooks stay disabled (no
  // fetch), and the cached server data drives the screen synchronously.
  client.setQueryData(
    qk.profile,
    seed.profile ??
      makeProfile({ username: "Wren", level: 3, xp: 40, balance: 1250 })
  )
  client.setQueryData(qk.inventory, seed.inventory ?? makeInventoryExport())
  client.setQueryData(qk.market, seed.market ?? makeMarketExport())
  client.setQueryData(qk.mixers, seed.mixers ?? makeMixersResponse())
  client.setQueryData(qk.mixes, { mixes: seed.mixes ?? [] })
  client.setQueryData(qk.robotEvents, { events: seed.robotEvents ?? [] })
  return client
}

function LocationProbe() {
  const location = useLocation()
  return (
    <output data-testid="location">
      {location.pathname + location.search}
    </output>
  )
}

function renderWorkbench(seed: Seed = {}) {
  const client = makeClient(seed)
  const view = render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={["/play?mode=2d"]}>
        <Workbench2D />
        <LocationProbe />
      </MemoryRouter>
    </QueryClientProvider>
  )
  return { ...view, client }
}

const LOCKED_2_3_4 = [
  makeLockedMixerState(2),
  makeLockedMixerState(3),
  makeLockedMixerState(4),
] as const

function readyMixers(
  active: NonNullable<ReturnType<typeof makeOwnedMixerState>["active_mix"]>
): MixersResponse {
  return makeMixersResponse({
    mixers: [makeOwnedMixerState(1, { active_mix: active }), ...LOCKED_2_3_4],
  })
}

beforeEach(() => {
  resetGameStore()
  clearDiscoveries()
  webgl.supported = false
})

afterEach(() => {
  clearDiscoveries()
  resetGameStore()
  webgl.supported = false
  vi.restoreAllMocks()
})

describe("Workbench2D — workbench grid", () => {
  it("renders the title, compact banner and every live station card with no canvas or balance at rest", async () => {
    const { container } = renderWorkbench()

    expect(
      screen.getByRole("heading", {
        level: 1,
        name: /Chem Factory — 2D Workshop/,
      })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: /Workshop banner — Wren, Level 3/ })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Player menu" })
    ).toBeInTheDocument()

    // Mixers 1–4: owned idle status + three locked prices from the server.
    expect(
      screen.getByRole("button", {
        name: "Mixer 1, idle. Woody, ×1.00 speed. Open mixer.",
      })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", {
        name: "Mixer 2, locked. 800 coins to unlock.",
      })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", {
        name: "Mixer 3, locked. 1,600 coins to unlock.",
      })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", {
        name: "Mixer 4, locked. 3,200 coins to unlock.",
      })
    ).toBeInTheDocument()

    // Shelves: inventory summary + Shelf 1 owned tiles, Shelf 2 locked,
    // Shelf 3 and Shelf 4 dimmed (4-shelf bank, S4 · 1,200).
    expect(
      screen.getByRole("button", {
        name: "Inventory, 2 of 10 slots used. Open shelves.",
      })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", {
        name: "Shelf 1, 2 of 10 slots used. Open shelves.",
      })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", {
        name: "Shelf 2, locked. 300 coins to unlock.",
      })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("group", {
        name: "Shelf 3, locked. 600 coins to unlock.",
      })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("group", {
        name: "Shelf 4, locked. 1,200 coins to unlock.",
      })
    ).toBeInTheDocument()

    // Market, chest, discoveries (recorded by useDiscoveriesRecorder), notices, help.
    expect(
      screen.getByRole("button", {
        name: "Market stall. 2 of 10 stall spaces used. Open market.",
      })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Chest. Open to count your coins." })
    ).toBeInTheDocument()
    expect(
      await screen.findByRole("button", {
        name: "Discovery board. 2 discoveries. Open discoveries.",
      })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Pickup notices. Open notices." })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Help. Open how to play." })
    ).toBeInTheDocument()

    // 2D chunk: no WebGL canvas, no robot lane without pending pickups, no
    // balance text anywhere at rest (C22 — the chest shows it only when open).
    expect(container.querySelector("canvas")).toBeNull()
    expect(
      container.querySelector('[data-slot="robot-lane-status"]')
    ).toBeNull()
    expect(document.body.textContent ?? "").not.toContain("1,250")
    expect(document.body.textContent ?? "").not.toContain("OpenGL")
    expect(useGameStore.getState().mode).toBe("2d")
  })

  it("shows live mixing timers on the card and wires MixJobStatus inside the mixer dialog", async () => {
    const user = userEvent.setup()
    const readyAt = new Date(Date.now() + 45_000).toISOString()
    const mixers = readyMixers({
      mix_id: 501,
      status: "mixing",
      ready_at: readyAt,
      remaining_seconds: 45,
    })
    renderWorkbench({
      mixers,
      mixes: [
        makeMix({
          id: 501,
          mixer_id: 1,
          remaining_seconds: 45,
          ready_at: readyAt,
        }),
      ],
    })

    const card = screen.getByRole("button", {
      name: /^Mixer 1, mixing\. Ready in \d+ seconds?\. Open timer\.$/,
    })
    expect(card).toHaveAttribute("data-state", "mixing")
    expect(
      card.querySelector('[data-slot="mixer-card-timer"]')?.textContent
    ).toMatch(/^00:(44|45)$/)

    await user.click(card)
    const dialog = await screen.findByRole("dialog", { name: "Mixer 1" })
    expect(dialog.querySelector('[data-slot="mix-job-status"]')).not.toBeNull()
    // Tier upgrades are offered only while idle.
    expect(within(dialog).queryByText("Upgrade to Rocky")).toBeNull()
  })

  it("shows Shelf 4 as the next purchasable shelf at 30 slots and owned at 40 slots", () => {
    const thirty = renderWorkbench({
      inventory: makeInventoryExport({
        slots: makeSlots(30, 2),
        slots_total: 30,
        next_shelf_cost: 1200,
      }),
    })
    expect(
      screen.getByRole("button", {
        name: "Shelf 3, 0 of 10 slots used. Open shelves.",
      })
    ).toBeInTheDocument()
    const unlock = screen.getByRole("button", {
      name: "Shelf 4, locked. 1,200 coins to unlock.",
    })
    expect(unlock).toHaveTextContent("Unlock Shelf 4 — 1,200 coins")
    thirty.unmount()

    renderWorkbench({
      inventory: makeInventoryExport({
        slots: makeSlots(40, 32),
        slots_total: 40,
        next_shelf_cost: null,
      }),
    })
    const owned = screen.getByRole("button", {
      name: "Shelf 4, 2 of 10 slots used. Open shelves.",
    })
    expect(owned).toHaveAttribute("data-state", "owned")
    // No locked shelf card remains once all 4 shelves are owned.
    expect(screen.queryByRole("button", { name: /^Shelf \d, locked/ })).toBeNull()
    expect(screen.queryByRole("group", { name: /^Shelf \d, locked/ })).toBeNull()
  })
})

describe("Workbench2D — mixer and upgrade flows", () => {
  it("opens the shared MixerCard with ingredient wells and a tier UpgradeRow that opens UpgradeDialog", async () => {
    const user = userEvent.setup()
    renderWorkbench()
    await user.click(
      screen.getByRole("button", {
        name: "Mixer 1, idle. Woody, ×1.00 speed. Open mixer.",
      })
    )
    const dialog = await screen.findByRole("dialog", { name: "Mixer 1" })
    expect(
      within(dialog).getByRole("heading", { name: /Mixer 1 · Woody/i })
    ).toBeInTheDocument()
    expect(
      within(dialog).getByRole("button", { name: /Add ingredient A/ })
    ).toBeInTheDocument()
    expect(
      within(dialog).getByRole("button", { name: /Add ingredient B/ })
    ).toBeInTheDocument()

    await user.click(
      within(dialog).getByRole("button", {
        name: "Upgrade to Rocky — 200 coins",
      })
    )
    const upgrade = await screen.findByRole("dialog", {
      name: /Upgrade to Rocky\?/i,
    })
    expect(
      within(upgrade).getByRole("button", { name: /Upgrade for 200/ })
    ).toBeInTheDocument()
    expect(
      within(upgrade).getByRole("button", { name: "Close" })
    ).toBeInTheDocument()
  })

  it("opens the unlock UpgradeDialog from a locked mixer card", async () => {
    const user = userEvent.setup()
    renderWorkbench()
    await user.click(
      screen.getByRole("button", {
        name: "Mixer 2, locked. 800 coins to unlock.",
      })
    )
    const dialog = await screen.findByRole("dialog", {
      name: /Unlock Mixer 2\?/i,
    })
    expect(dialog).toHaveTextContent("Robots haul in a fresh cauldron.")
    expect(
      within(dialog).getByRole("button", { name: /Unlock for 800/ })
    ).toBeInTheDocument()
    // Locked cards open a dialog directly; no game-store layer is set.
    expect(useGameStore.getState().layer).toEqual({ kind: "none" })
  })

  it("opens the shelf upgrade dialog from the next locked shelf card", async () => {
    const user = userEvent.setup()
    renderWorkbench()
    await user.click(
      screen.getByRole("button", {
        name: "Shelf 2, locked. 300 coins to unlock.",
      })
    )
    const dialog = await screen.findByRole("dialog", {
      name: /Unlock Shelf 2\?/i,
    })
    expect(
      within(dialog).getByRole("button", { name: /Unlock for 300/ })
    ).toBeInTheDocument()
  })

  it("opens NamingDialog (form + 10×10 logo grid) from an unnamed ready result", async () => {
    const user = userEvent.setup()
    const mix = makeUnnamedMix({ id: 501, mixer_id: 1 })
    renderWorkbench({
      mixers: readyMixers({
        mix_id: 501,
        status: "ready",
        ready_at: "2026-01-15T12:00:30.000Z",
        remaining_seconds: 0,
      }),
      mixes: [mix],
    })
    const card = screen.getByRole("button", {
      name: "Mixer 1, ready. Mystery brew. Open to collect.",
    })
    expect(card).toHaveAttribute("data-state", "ready")
    await user.click(card)

    const dialog = await screen.findByRole("dialog", { name: "Mixer 1" })
    expect(dialog.querySelector('[data-slot="ready-result"]')).toHaveAttribute(
      "data-state",
      "unnamed"
    )
    await user.click(
      within(dialog).getByRole("button", { name: "Name & pick up" })
    )

    const naming = await screen.findByRole("dialog", {
      name: "Name your discovery",
    })
    expect(
      within(naming).getByRole("textbox", { name: "Name" })
    ).toBeInTheDocument()
    expect(
      within(naming).getByRole("grid", { name: "Logo, 10 rows by 10 columns" })
    ).toBeInTheDocument()
  })
})

describe("Workbench2D — station dialogs", () => {
  it("opens InventoryCard from the shelf card, closes it and clears state", async () => {
    const user = userEvent.setup()
    renderWorkbench()
    await user.click(
      screen.getByRole("button", {
        name: "Shelf 1, 2 of 10 slots used. Open shelves.",
      })
    )
    const dialog = await screen.findByRole("dialog", { name: "Inventory" })
    expect(
      await within(dialog).findByRole("tab", {
        name: "Shelf 1, 2 of 10 slots used",
      })
    ).toBeInTheDocument()
    expect(
      within(dialog).getAllByRole("heading", { name: "Inventory" }).length
    ).toBeGreaterThanOrEqual(1)
    await user.click(
      within(dialog).getByRole("button", { name: "Close inventory" })
    )
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Inventory" })).toBeNull()
    )
  })

  it("opens MarketCard with Buy/Sell tabs, switches tabs and clears the store layer on close", async () => {
    const user = userEvent.setup()
    renderWorkbench()
    await user.click(
      screen.getByRole("button", {
        name: "Market stall. 2 of 10 stall spaces used. Open market.",
      })
    )
    const dialog = await screen.findByRole("dialog", { name: "Market" })
    expect(
      await within(dialog).findByRole("tab", { name: "Buy" })
    ).toBeInTheDocument()

    const sell = within(dialog).getByRole("tab", { name: "Sell" })
    await user.click(sell)
    await waitFor(() => expect(sell).toHaveAttribute("aria-selected", "true"))
    expect(useGameStore.getState().layer).toMatchObject({
      kind: "market",
      tab: "sell",
    })

    await user.click(
      within(dialog).getByRole("button", { name: "Close market" })
    )
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Market" })).toBeNull()
    )
    expect(useGameStore.getState().layer).toEqual({ kind: "none" })
  })

  it("opens DiscoveriesCard in a dialog with a Back to workshop action", async () => {
    const user = userEvent.setup()
    renderWorkbench()
    await user.click(
      await screen.findByRole("button", {
        name: "Discovery board. 2 discoveries. Open discoveries.",
      })
    )
    const dialog = await screen.findByRole("dialog", { name: "Discoveries" })
    expect(
      within(dialog).getByRole("list", { name: "Discovery notes" })
    ).toBeInTheDocument()
    await user.click(
      within(dialog).getByRole("button", { name: "Back to workshop" })
    )
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Discoveries" })).toBeNull()
    )
  })

  it("keeps the chest balance hidden at rest and shows the live balance + static DOM heap when open", async () => {
    const user = userEvent.setup()
    renderWorkbench({ profile: makeProfile({ balance: 1250 }) })
    expect(screen.queryByText(/1,250/)).toBeNull()

    await user.click(
      screen.getByRole("button", { name: "Chest. Open to count your coins." })
    )
    const dialog = await screen.findByRole("dialog", { name: "Chest" })
    expect(dialog.querySelector('[data-slot="chest-panel"]')).not.toBeNull()
    expect(within(dialog).getByText("1,250")).toBeInTheDocument()
    expect(within(dialog).getByText("coins")).toBeInTheDocument()
    expect(dialog.querySelector("canvas")).toBeNull()

    const heap = dialog.querySelector('[data-slot="chest-heap"]')
    expect(heap).toHaveAttribute("aria-hidden", "true")
    expect(heap).toHaveAttribute("data-coins", "28")
    expect(
      dialog.querySelectorAll('[data-slot="chest-heap-coin"]')
    ).toHaveLength(28)

    await user.click(
      within(dialog).getByRole("button", { name: "Close chest" })
    )
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Chest" })).toBeNull()
    )
    // Base UI restores focus to the station card that opened the dialog.
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Chest. Open to count your coins." })
      ).toHaveFocus()
    )
    expect(screen.queryByText(/1,250/)).toBeNull()
    expect(chestHeapCount(0)).toBe(0)
    expect(chestHeapCount(100)).toBe(4)
    expect(chestHeapCount(-50)).toBe(0)
  })

  it("opens the shared HelpSheet from the Help card", async () => {
    const user = userEvent.setup()
    renderWorkbench()
    await user.click(
      screen.getByRole("button", { name: "Help. Open how to play." })
    )
    const dialog = await screen.findByRole("dialog", { name: "How to play" })
    expect(
      within(dialog).getByRole("heading", { name: "Mix and discover" })
    ).toBeInTheDocument()
    expect(dialog).toHaveAttribute("data-mode", "2d")
    await user.keyboard("{Escape}")
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "How to play" })).toBeNull()
    )
  })
})

describe("Workbench2D — robot lane and notices", () => {
  it("shows the lane strip + badges for pending pickups and opens NoticePanel with Got it", async () => {
    const user = userEvent.setup()
    renderWorkbench({ robotEvents: makeRobotEventList(2) })

    const status = await screen.findByText("Robot pickup pending · 2")
    expect(status).toHaveAttribute("role", "status")
    expect(status).toHaveAttribute("aria-live", "polite")
    const strip = status.closest('[data-slot="robot-lane-status"]')
    expect(strip).toHaveAttribute("data-count", "2")

    // Header HUD button + Pickup notices station card share the stateful name.
    expect(
      screen.getAllByRole("button", { name: "Pickup notices, 2 unread." })
    ).toHaveLength(2)
    expect(
      screen.getByRole("button", {
        name: "Market stall. 2 of 10 stall spaces used. 2 pickup notices. Open market.",
      })
    ).toBeInTheDocument()

    await user.click(
      screen.getByRole("button", { name: /Open notices \(2 pickup notices\)/ })
    )
    const dialog = await screen.findByRole("dialog", { name: "Pickup notices" })
    expect(within(dialog).getAllByRole("listitem")).toHaveLength(2)
    // No robot travel in 2D: every notice can be acknowledged right away.
    expect(
      within(dialog).getAllByRole("button", { name: "Got it" })
    ).toHaveLength(2)

    await user.click(
      within(dialog).getAllByRole("button", { name: "Close" })[0]!
    )
    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: "Pickup notices" })
      ).toBeNull()
    )
  })
})

describe("Workbench2D — Try 3D and player menu", () => {
  it("hides Try 3D without WebGL2 and disables the player-menu item with a note", async () => {
    const user = userEvent.setup()
    const { container } = renderWorkbench()
    expect(container.querySelector('[data-slot="try-3d-button"]')).toBeNull()

    await user.click(screen.getByRole("button", { name: "Player menu" }))
    const menu = await screen.findByRole("menu")
    expect(
      await within(menu).findByRole("menuitem", { name: "Try 3D" })
    ).toHaveAttribute("aria-disabled", "true")
    expect(
      screen.getByText("3D isn't available in this browser.")
    ).toBeInTheDocument()
  })

  it("opens the player menu from the banner and switches to 3D when WebGL2 works", async () => {
    const user = userEvent.setup()
    webgl.supported = true
    renderWorkbench()

    // Banner plaque is a second trigger for the player menu in 2D.
    await user.click(
      screen.getByRole("button", { name: /Workshop banner — Wren/ })
    )
    const menu = await screen.findByRole("menu")
    const try3dItem = await within(menu).findByRole("menuitem", {
      name: "Try 3D",
    })
    expect(try3dItem).not.toHaveAttribute("aria-disabled", "true")
    await user.keyboard("{Escape}")
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull())

    await user.click(screen.getByRole("button", { name: "Try 3D" }))
    expect(screen.getByTestId("location")).toHaveTextContent(/^\/play$/)
    expect(useGameStore.getState().mode).toBe("3d")
  })
})

describe("2D fallback stays three-free", () => {
  const RAW_SOURCES = import.meta.glob("/src/**/*.{ts,tsx}", {
    query: "?raw",
    import: "default",
    eager: true,
  }) as Record<string, string>
  const BANNED =
    /^(three(\/.*)?|@react-three\/.*|@dimforge\/rapier.*|.*rapier.*)$/
  const SPECIFIER = /(?:from\s+|import\s*\(\s*|import\s+)["']([^"']+)["']/g
  const ENTRIES = [
    "/src/features/hub/fallback/Workbench2D.tsx",
    "/src/features/hub/fallback/StationCards.tsx",
    "/src/features/hub/fallback/RobotLaneStatus.tsx",
  ]

  function resolveModule(from: string, specifier: string): string | null {
    let base: string
    if (specifier.startsWith("@/")) base = `/src/${specifier.slice(2)}`
    else if (specifier.startsWith(".")) {
      const parts = from.split("/").slice(0, -1)
      for (const part of specifier.split("/")) {
        if (part === "..") parts.pop()
        else if (part !== ".") parts.push(part)
      }
      base = parts.join("/")
    } else return null
    for (const candidate of [
      base,
      `${base}.ts`,
      `${base}.tsx`,
      `${base}/index.ts`,
      `${base}/index.tsx`,
    ]) {
      if (candidate in RAW_SOURCES) return candidate
    }
    return null
  }

  it("transitively imports no three, @react-three/* or rapier module (no Canvas in the 2D chunk)", () => {
    const visited = new Set<string>()
    const external = new Set<string>()
    const queue = [...ENTRIES]
    while (queue.length > 0) {
      const file = queue.pop()!
      if (visited.has(file)) continue
      visited.add(file)
      const source = RAW_SOURCES[file] ?? ""
      for (const match of source.matchAll(SPECIFIER)) {
        const specifier = match[1]
        expect(specifier).not.toMatch(BANNED)
        if (specifier.startsWith(".") || specifier.startsWith("@/")) {
          const resolved = resolveModule(file, specifier)
          if (resolved !== null) queue.push(resolved)
        } else {
          external.add(specifier.split("/")[0] ?? specifier)
        }
      }
    }

    // Sanity: the crawl reaches the shared station components.
    expect(visited.size).toBeGreaterThan(25)
    expect(visited.has("/src/features/hub/stations/mixer/MixerCard.tsx")).toBe(
      true
    )
    expect(
      visited.has("/src/features/hub/stations/inventory/InventoryCard.tsx")
    ).toBe(true)
    expect(
      visited.has("/src/features/hub/stations/market/MarketCard.tsx")
    ).toBe(true)
    for (const file of visited) {
      expect(file.startsWith("/src/three/")).toBe(false)
      expect(file.includes("coin-physics")).toBe(false)
    }
    expect([...external]).not.toContain("three")
    expect([...external]).not.toContain("@react-three")
  })
})
