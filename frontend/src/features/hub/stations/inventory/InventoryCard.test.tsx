import type { ComponentProps } from "react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import type { InventoryExport } from "@/api/types"
import { qk } from "@/queries/keys"
import { useAuthStore } from "@/stores/auth.store"
import { resetGameStore, useGameStore } from "@/stores/game.store"
import {
  makeFavoriteResponse,
  makeInventoryExport,
  makeMarketExport,
  makeMixersResponse,
  makeProfile,
  makeSlotItem,
  makeSlots,
} from "@/test/factories"
import { installFetchStub, reply } from "@/test/fetchStub"
import type { InstalledFetchStub } from "@/test/fetchStub"
import { InventoryCard } from "./InventoryCard"

let client: QueryClient
let http: InstalledFetchStub

beforeEach(() => {
  http = installFetchStub()
  client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: Number.POSITIVE_INFINITY },
      mutations: { retry: 0 },
    },
  })
  resetGameStore()
})

afterEach(() => {
  http.restore()
  client.clear()
  resetGameStore()
  useAuthStore.getState().logout()
  vi.restoreAllMocks()
})

/** Seeds profile + inventory + market + mixers in the cache (queries stay disabled without a session). */
function seedSnapshot(inventory: InventoryExport, balance = 500) {
  client.setQueryData(qk.profile, makeProfile({ balance }))
  client.setQueryData(qk.inventory, {
    ...inventory,
    inventory_list: inventory.inventory_list ?? [],
  })
  client.setQueryData(qk.market, {
    ...makeMarketExport({ market_list: [] }),
    market_list: [],
  })
  client.setQueryData(qk.mixers, makeMixersResponse())
}

function renderCard(props: ComponentProps<typeof InventoryCard> = {}) {
  return render(
    <QueryClientProvider client={client}>
      <InventoryCard {...props} />
    </QueryClientProvider>
  )
}

function tile(index: number): HTMLElement {
  const node = document.querySelector<HTMLElement>(
    `[data-slot="slot-tile"][data-slot-index="${index}"]`
  )
  if (node === null) throw new Error(`tile ${index} not rendered`)
  return node
}

function tileIndexesInList(listName: string): (string | null)[] {
  const list = screen.getByRole("list", { name: listName })
  return within(list)
    .getAllByRole("listitem")
    .map(
      (item) =>
        item
          .querySelector('[data-slot="slot-tile"]')
          ?.getAttribute("data-slot-index") ?? null
    )
}

const range = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, i) => String(from + i))

describe("InventoryCard loading and error states", () => {
  it("shows skeleton tabs and 10 skeleton tiles while loading, then the shelves", async () => {
    useAuthStore.setState({ token: "test-token", userId: 7 })
    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const inventory = makeInventoryExport({ slots: makeSlots(10, 2) })
    http.stub.on("GET", "/inventory/export", async () => {
      await gate
      return reply.json(inventory)
    })
    http.stub.on("GET", "/profile", {
      json: makeProfile({ balance: 500 }),
    })
    const { container } = renderCard()

    expect(screen.getByText("Opening your shelves…")).toBeInTheDocument()
    expect(
      container.querySelectorAll('[data-slot="slot-skeleton"]')
    ).toHaveLength(10)
    expect(screen.queryByRole("tablist")).toBeNull()

    release()
    expect(
      await screen.findByRole("tab", { name: "Shelf 1, 2 of 10 slots used" })
    ).toBeInTheDocument()
    expect(screen.queryByText("Opening your shelves…")).toBeNull()
  })

  it("shows an inline error with Retry and recovers on retry", async () => {
    const user = userEvent.setup()
    useAuthStore.setState({ token: "test-token", userId: 7 })
    const inventory = makeInventoryExport({ slots: makeSlots(10, 2) })
    // 403 is not retried by `shouldRetryQuery`; the retry then gets the payload.
    http.stub.on("GET", "/inventory/export", [
      reply.error(403, "forbidden"),
      reply.json(inventory),
    ])
    renderCard()

    expect(
      await screen.findByText(
        "Your shelves couldn't be loaded. Your other stations still work."
      )
    ).toBeInTheDocument()
    expect(
      screen.getByText(
        "The workshop lamp flickered. Nothing was lost — try again."
      )
    ).toBeInTheDocument()
    expect(screen.queryByRole("tablist")).toBeNull()

    await user.click(screen.getByRole("button", { name: "Retry" }))
    expect(
      await screen.findByRole("tab", { name: "Shelf 1, 2 of 10 slots used" })
    ).toBeInTheDocument()
    expect(http.stub.calls("GET", "/inventory/export")).toHaveLength(2)
  })
})

describe("InventoryCard shelf sections", () => {
  it("renders the summary, four shelf tabs and 10 physical tiles in slot_index order", async () => {
    const user = userEvent.setup()
    const slots = makeSlots(10, 0)
    // Put materials out of "natural" order to prove tiles follow slot_index (C20).
    slots[6] = makeSlotItem({
      slot_index: 7,
      material_id: 103,
      material_name: "Moon Dew",
      amount: 3,
      capacity: 10,
      material_type: "gas",
      favorite: true,
    })
    slots[1] = makeSlotItem({
      slot_index: 2,
      material_id: 102,
      material_name: "Fizzy Tonic",
      amount: 7,
      capacity: 10,
      material_type: "liquid",
    })
    seedSnapshot(makeInventoryExport({ slots }), 500)
    const onClose = vi.fn()
    renderCard({ onClose })

    expect(
      screen.getByRole("heading", { level: 2, name: "Inventory" })
    ).toBeInTheDocument()
    expect(screen.getByText("2 of 10 slots used · 8 free")).toBeInTheDocument()
    expect(screen.getByText("1 shelf")).toBeInTheDocument()
    // The chest owns the purse: no balance or coin text on the resting card.
    expect(screen.queryByText(/In your chest|coins/)).toBeNull()

    const tabs = within(
      screen.getByRole("tablist", { name: "Shelf sections" })
    ).getAllByRole("tab")
    expect(tabs.map((tab) => tab.getAttribute("aria-label"))).toEqual([
      "Shelf 1, 2 of 10 slots used",
      "Shelf 2, locked, 300 coins to unlock",
      "Shelf 3, locked, 600 coins to unlock",
      "Shelf 4, locked, 1,200 coins to unlock",
    ])
    expect(tabs[0]).toHaveAttribute("aria-selected", "true")
    expect(tabs[0]).toHaveTextContent("Shelf 1")
    expect(tabs[0]).toHaveTextContent("2 of 10 used")
    expect(tabs[1]).toHaveTextContent("Locked · 300")
    expect(tabs[2]).toHaveTextContent("Locked · 600")
    expect(tabs[3]).toHaveTextContent("Locked · 1,200")
    expect(
      screen.getByRole("tabpanel", { name: "Shelf 1, 2 of 10 slots used" })
    ).toBeInTheDocument()

    expect(tileIndexesInList("Shelf 1 slots")).toEqual(range(1, 10))
    const slot1 = tile(1)
    const slot2 = tile(2)
    const slot7 = tile(7)
    expect(
      within(slot1).getByRole("button", { name: "Slot 1, empty, capacity 10" })
    ).toBeInTheDocument()
    expect(within(slot2).getByText("Fizzy Tonic")).toBeInTheDocument()
    expect(within(slot2).getByText("×7")).toBeInTheDocument()
    expect(
      slot2.querySelector('[data-slot="container-preview"]')
    ).toHaveAttribute("data-container", "liquid")
    expect(within(slot7).getByText("Moon Dew")).toBeInTheDocument()
    expect(
      within(slot7).getByRole("button", {
        name: "Remove Moon Dew from favorites",
      })
    ).toHaveAttribute("aria-pressed", "true")
    expect(
      screen.getByText(/Select a slot to see its details/)
    ).toBeInTheDocument()

    await user.click(screen.getByRole("button", { name: "Close inventory" }))
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it("counts owned shelf sections (not purchased shelves) in the header badge", () => {
    // Server `shelves_owned` counts only shelves bought beyond the starter
    // (40 slots → 3). The badge must still read "4 shelves" beside 4 tabs.
    seedSnapshot(
      makeInventoryExport({
        slots: makeSlots(40, 1),
        slots_total: 40,
        shelves_owned: 3,
        next_shelf_cost: null,
      }),
      500
    )
    const { unmount } = renderCard()
    expect(screen.getByText("4 shelves")).toBeInTheDocument()
    expect(screen.queryByText("3 shelves")).toBeNull()
    expect(
      screen.getAllByRole("tab").every((tab) => tab.textContent?.includes("Shelf"))
    ).toBe(true)
    unmount()

    seedSnapshot(
      makeInventoryExport({
        slots: makeSlots(20, 1),
        slots_total: 20,
        shelves_owned: 1,
        next_shelf_cost: 600,
      }),
      500
    )
    renderCard()
    expect(screen.getByText("2 shelves")).toBeInTheDocument()
    expect(screen.queryByText("1 shelf")).toBeNull()
  })

  it("lays out all 5 slot columns without a fixed min-width so mobile dialogs fit", () => {
    seedSnapshot(makeInventoryExport({ slots: makeSlots(10, 2) }), 500)
    renderCard()
    const list = screen.getByRole("list", { name: "Shelf 1 slots" })
    expect(list).toHaveClass("grid", "w-full", "min-w-0", "grid-cols-5")
    expect(list.className).not.toContain("min-w-[33rem]")
    expect(within(list).getAllByRole("listitem")).toHaveLength(10)
    for (const item of within(list).getAllByRole("listitem")) {
      expect(item).toHaveClass("min-w-0")
      const button = within(item).getByRole("button", { name: /^Slot / })
      expect(button).toHaveClass("w-full", "min-w-0", "min-h-[8.5rem]")
    }
  })

  it("opens the inspector on select, syncs game-store selection, upgrades and restores focus", async () => {
    const user = userEvent.setup()
    seedSnapshot(makeInventoryExport({ slots: makeSlots(10, 2) }), 500)
    const onOpenUpgrade = vi.fn()
    renderCard({ onOpenUpgrade })

    const tile2 = screen.getByRole("button", { name: /^Slot 2, Fizzy Tonic/ })
    await user.click(tile2)
    expect(useGameStore.getState().selection).toEqual({
      slotIndex: 2,
      materialId: 102,
    })
    expect(tile2).toHaveAttribute("aria-pressed", "true")
    const inspector = screen.getByRole("region", { name: "Slot 2 details" })
    expect(inspector).toHaveFocus()
    expect(
      within(inspector).getByRole("heading", {
        level: 3,
        name: "Slot 2 · capacity 10",
      })
    ).toBeInTheDocument()
    expect(within(inspector).getByText("7 / 10")).toBeInTheDocument()
    expect(within(inspector).getByText("7 on your shelves")).toBeInTheDocument()

    await user.click(
      within(inspector).getByRole("button", {
        name: "Bigger slot (capacity 20) — 150 coins",
      })
    )
    expect(onOpenUpgrade).toHaveBeenCalledWith({ kind: "slot", slotIndex: 2 })

    await user.click(
      within(inspector).getByRole("button", { name: "Close slot details" })
    )
    expect(screen.queryByRole("region", { name: "Slot 2 details" })).toBeNull()
    expect(useGameStore.getState().selection).toBeNull()
    expect(tile2).toHaveAttribute("aria-pressed", "false")
    expect(tile2).toHaveFocus()

    // Empty slots are selectable too (Enter / Space) and clear the material selection.
    const tile9 = screen.getByRole("button", {
      name: "Slot 9, empty, capacity 10",
    })
    tile9.focus()
    await user.keyboard("{Enter}")
    expect(useGameStore.getState().selection).toBeNull()
    const emptyInspector = screen.getByRole("region", {
      name: "Slot 9 details",
    })
    expect(within(emptyInspector).getByText("Empty slot")).toBeInTheDocument()
    expect(
      within(emptyInspector).getByRole("button", {
        name: "Bigger slot (capacity 20) — 150 coins",
      })
    ).toBeEnabled()

    const tile3 = screen.getByRole("button", { name: /^Slot 3, empty/ })
    tile3.focus()
    await user.keyboard(" ")
    expect(
      screen.getByRole("region", { name: "Slot 3 details" })
    ).toBeInTheDocument()
  })

  it("shows the locked panel for the next shelf and dims later shelves without a buy CTA", async () => {
    const user = userEvent.setup()
    seedSnapshot(makeInventoryExport({ slots: makeSlots(10, 2) }), 500)
    const onOpenUpgrade = vi.fn()
    renderCard({ onOpenUpgrade })

    await user.click(
      screen.getByRole("tab", { name: "Shelf 2, locked, 300 coins to unlock" })
    )
    const locked = document.querySelector<HTMLElement>(
      '[data-slot="shelf-locked"][data-locked-shelf="2"]'
    )
    if (locked === null) throw new Error("locked shelf 2 panel missing")
    expect(locked).toHaveAttribute("data-interactive", "true")
    expect(
      within(locked).getByRole("heading", { name: "Shelf 2 is locked" })
    ).toBeInTheDocument()
    expect(
      within(locked).getByText("Adds 10 empty slots to Shelf 2.")
    ).toBeInTheDocument()
    expect(screen.queryByRole("list", { name: "Shelf 1 slots" })).toBeNull()
    const unlock = within(locked).getByRole("button", {
      name: "Unlock Shelf 2 — 300 coins",
    })
    expect(unlock).toBeEnabled()
    await user.click(unlock)
    expect(onOpenUpgrade).toHaveBeenCalledWith({ kind: "shelf" })

    await user.click(
      screen.getByRole("tab", { name: "Shelf 3, locked, 600 coins to unlock" })
    )
    const dimmed = document.querySelector<HTMLElement>(
      '[data-slot="shelf-locked"][data-locked-shelf="3"]'
    )
    if (dimmed === null) throw new Error("locked shelf 3 panel missing")
    expect(dimmed).toHaveAttribute("data-interactive", "false")
    expect(
      within(dimmed).getByText("Unlock Shelf 2 first to open this shelf.")
    ).toBeInTheDocument()
    expect(dimmed).toHaveTextContent(/600\s*coins/)
    expect(within(dimmed).queryByRole("button")).toBeNull()
    expect(screen.queryByRole("list", { name: "Shelf 3 slots" })).toBeNull()
  })

  it("with Shelf 2 owned renders slots 11–20 and sells Shelf 3 next", async () => {
    const user = userEvent.setup()
    // 700 coins covers the 600-coin Shelf 3 price.
    seedSnapshot(makeInventoryExport({ slots: makeSlots(20, 2) }), 700)
    const onOpenUpgrade = vi.fn()
    renderCard({ onOpenUpgrade })

    expect(screen.getByText("2 of 20 slots used · 18 free")).toBeInTheDocument()
    expect(screen.getByText("2 shelves")).toBeInTheDocument()
    const tabs = screen.getAllByRole("tab")
    expect(tabs.map((tab) => tab.getAttribute("aria-label"))).toEqual([
      "Shelf 1, 2 of 10 slots used",
      "Shelf 2, 0 of 10 slots used",
      "Shelf 3, locked, 600 coins to unlock",
      "Shelf 4, locked, 1,200 coins to unlock",
    ])

    await user.click(
      screen.getByRole("tab", { name: "Shelf 2, 0 of 10 slots used" })
    )
    expect(tileIndexesInList("Shelf 2 slots")).toEqual(range(11, 20))
    expect(
      screen.getByRole("button", { name: "Slot 11, empty, capacity 10" })
    ).toBeInTheDocument()

    await user.click(
      screen.getByRole("tab", { name: "Shelf 3, locked, 600 coins to unlock" })
    )
    const unlock = screen.getByRole("button", {
      name: "Unlock Shelf 3 — 600 coins",
    })
    expect(unlock).toBeEnabled()
    await user.click(unlock)
    expect(onOpenUpgrade).toHaveBeenCalledWith({ kind: "shelf" })
  })

  it("disables the shelf unlock with shortfall copy and an Open chest action when coins are short", async () => {
    const user = userEvent.setup()
    seedSnapshot(makeInventoryExport({ slots: makeSlots(10, 2) }), 100)
    const onOpenUpgrade = vi.fn()
    const onOpenChest = vi.fn()
    renderCard({ onOpenUpgrade, onOpenChest })

    await user.click(
      screen.getByRole("tab", { name: "Shelf 2, locked, 300 coins to unlock" })
    )
    const unlock = screen.getByRole("button", {
      name: "Unlock Shelf 2 — 300 coins",
    })
    expect(unlock).toBeDisabled()
    expect(
      screen.getByText("Not enough coins in your chest — you need 200 more.")
    ).toBeInTheDocument()
    await user.click(unlock)
    expect(onOpenUpgrade).not.toHaveBeenCalled()
    await user.click(screen.getByRole("button", { name: "Open chest" }))
    expect(onOpenChest).toHaveBeenCalledTimes(1)
  })

  it("renders legacy sections 4+ with no unlock CTA and supports arrow-key tabs", async () => {
    const user = userEvent.setup()
    const inventory = makeInventoryExport({ slots: makeSlots(40, 1) })
    expect(inventory.next_shelf_cost).toBeNull()
    seedSnapshot(inventory, 500)
    const onOpenUpgrade = vi.fn()
    renderCard({ onOpenUpgrade })

    expect(screen.getByText("4 shelves")).toBeInTheDocument()
    const tabs = screen.getAllByRole("tab")
    expect(tabs.map((tab) => tab.getAttribute("aria-label"))).toEqual([
      "Shelf 1, 1 of 10 slots used",
      "Shelf 2, 0 of 10 slots used",
      "Shelf 3, 0 of 10 slots used",
      "Shelf 4, 0 of 10 slots used",
    ])
    expect(
      tabs.every((tab) => tab.getAttribute("data-locked") === "false")
    ).toBe(true)

    tabs[0].focus()
    await user.keyboard("{ArrowRight}")
    expect(tabs[1]).toHaveAttribute("aria-selected", "true")
    expect(tabs[1]).toHaveFocus()
    await user.keyboard("{End}")
    expect(tabs[3]).toHaveAttribute("aria-selected", "true")
    expect(tileIndexesInList("Shelf 4 slots")).toEqual(range(31, 40))
    expect(screen.queryByRole("button", { name: /Unlock Shelf/ })).toBeNull()
    expect(onOpenUpgrade).not.toHaveBeenCalled()
  })
})

describe("InventoryCard empty and low-space states", () => {
  it("keeps empty tiles upgradable and shows the Visit the market CTA when nothing is stored", async () => {
    const user = userEvent.setup()
    seedSnapshot(makeInventoryExport({ slots: makeSlots(10, 0) }), 500)
    const onOpenMarket = vi.fn()
    renderCard({ onOpenMarket })

    expect(screen.getByText("Your shelves are bare.")).toBeInTheDocument()
    expect(
      screen.getByText("Buy a few ingredients from the market to start mixing.")
    ).toBeInTheDocument()
    expect(
      screen.getAllByRole("button", { name: /empty, capacity 10/ })
    ).toHaveLength(10)
    await user.click(screen.getByRole("button", { name: "Visit the market" }))
    expect(onOpenMarket).toHaveBeenCalledTimes(1)
  })

  it("shows the full empty state with Visit the market and Back when there are no slots", async () => {
    const user = userEvent.setup()
    seedSnapshot(makeInventoryExport({ slots: [] }), 500)
    const onOpenMarket = vi.fn()
    const onClose = vi.fn()
    renderCard({ onOpenMarket, onClose })

    expect(screen.getByText("Your shelves are bare.")).toBeInTheDocument()
    expect(
      screen.getByText("Buy a few ingredients from the market to start mixing.")
    ).toBeInTheDocument()
    expect(screen.queryByRole("tablist")).toBeNull()
    expect(screen.queryByRole("list")).toBeNull()
    await user.click(screen.getByRole("button", { name: "Visit the market" }))
    expect(onOpenMarket).toHaveBeenCalledTimes(1)
    await user.click(screen.getByRole("button", { name: "Back" }))
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it("warns when free slots run low with Open market and Unlock shelf actions", async () => {
    const user = userEvent.setup()
    seedSnapshot(makeInventoryExport({ slots: makeSlots(10, 9) }), 500)
    const onOpenMarket = vi.fn()
    const onOpenUpgrade = vi.fn()
    renderCard({ onOpenMarket, onOpenUpgrade })

    expect(screen.getByText("9 of 10 slots used · 1 free")).toBeInTheDocument()
    expect(
      screen.getByText("Only 1 free slot left on your shelves.")
    ).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Open market" }))
    expect(onOpenMarket).toHaveBeenCalledTimes(1)
    await user.click(screen.getByRole("button", { name: "Unlock shelf" }))
    expect(onOpenUpgrade).toHaveBeenCalledWith({ kind: "shelf" })
  })

  it("shows the full-shelf warning without an Unlock shelf action when all shelves are owned", () => {
    seedSnapshot(makeInventoryExport({ slots: makeSlots(30, 30) }), 500)
    const onOpenMarket = vi.fn()
    const onOpenUpgrade = vi.fn()
    renderCard({ onOpenMarket, onOpenUpgrade })

    expect(
      screen.getByText(
        "Your shelves are full — sell something at the market to make room."
      )
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Open market" })
    ).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Unlock shelf" })).toBeNull()
  })
})

describe("InventoryCard favorites", () => {
  it("shares one optimistic favorite toggle between tile and inspector, then DELETEs", async () => {
    const user = userEvent.setup()
    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    http.stub.on("PUT", "/materials/101/favorite", async () => {
      await gate
      return {
        json: makeFavoriteResponse({ material_id: 101, favorite: true }),
      }
    })
    http.stub.on("DELETE", "/materials/101/favorite", {
      json: makeFavoriteResponse({ material_id: 101, favorite: false }),
    })
    seedSnapshot(makeInventoryExport({ slots: makeSlots(10, 2) }), 500)
    renderCard()

    const slot1 = tile(1)
    await user.click(
      within(slot1).getByRole("button", {
        name: "Add Glowing Dust to favorites",
      })
    )
    await waitFor(() =>
      expect(
        within(slot1).getByRole("button", {
          name: "Remove Glowing Dust from favorites",
        })
      ).toHaveAttribute("aria-pressed", "true")
    )
    const tileStar = within(slot1).getByRole("button", {
      name: "Remove Glowing Dust from favorites",
    })
    expect(tileStar).toBeDisabled()
    expect(tileStar).toHaveAttribute("aria-busy", "true")

    await user.click(
      screen.getByRole("button", { name: /^Slot 1, Glowing Dust/ })
    )
    const inspector = screen.getByRole("region", { name: "Slot 1 details" })
    const inspectorStar = within(inspector).getByRole("button", {
      name: "Remove Glowing Dust from favorites",
    })
    expect(inspectorStar).toHaveAttribute("aria-pressed", "true")
    expect(inspectorStar).toBeDisabled()
    expect(inspectorStar).toHaveAttribute("aria-busy", "true")
    expect(http.stub.calls("PUT", "/materials/101/favorite")).toHaveLength(1)

    release()
    await waitFor(() =>
      expect(
        within(inspector).getByRole("button", {
          name: "Remove Glowing Dust from favorites",
        })
      ).toBeEnabled()
    )
    await user.click(
      within(inspector).getByRole("button", {
        name: "Remove Glowing Dust from favorites",
      })
    )
    await waitFor(() =>
      expect(
        within(inspector).getByRole("button", {
          name: "Add Glowing Dust to favorites",
        })
      ).toHaveAttribute("aria-pressed", "false")
    )
    expect(http.stub.calls("DELETE", "/materials/101/favorite")).toHaveLength(1)
    expect(
      within(slot1).getByRole("button", {
        name: "Add Glowing Dust to favorites",
      })
    ).toHaveAttribute("aria-pressed", "false")
  })

  it("rolls back a failed favorite and announces it inline", async () => {
    const user = userEvent.setup()
    http.stub.on(
      "PUT",
      "/materials/101/favorite",
      reply.error(409, "favorite conflict")
    )
    seedSnapshot(makeInventoryExport({ slots: makeSlots(10, 2) }), 500)
    renderCard()

    const slot1 = tile(1)
    await user.click(
      within(slot1).getByRole("button", {
        name: "Add Glowing Dust to favorites",
      })
    )
    expect(
      await screen.findByText("Couldn't update that favorite. Try again.")
    ).toBeInTheDocument()
    const star = await within(slot1).findByRole("button", {
      name: "Add Glowing Dust to favorites",
    })
    expect(star).toHaveAttribute("aria-pressed", "false")
    await waitFor(() => expect(star).toBeEnabled())
  })
})
