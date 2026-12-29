import type { ComponentProps } from "react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import type { SlotItem } from "@/api/types"
import { qk } from "@/queries/keys"
import {
  anEmptySlotItem,
  makeFavoriteResponse,
  makeInventoryExport,
  makeMarketExport,
  makeMixersResponse,
  makeProfile,
  makeSlotItem,
} from "@/test/factories"
import { installFetchStub } from "@/test/fetchStub"
import type { InstalledFetchStub } from "@/test/fetchStub"
import { OVERFULL_LEGACY_NOTE, SlotInspector } from "./SlotInspector"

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
})

afterEach(() => {
  http.restore()
  client.clear()
  vi.restoreAllMocks()
})

/** Seeds the four upgrade-snapshot queries (queries stay disabled without a session). */
function seed(slots: SlotItem[], balance = 500) {
  const inventory = makeInventoryExport({ slots })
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

function ui(props: ComponentProps<typeof SlotInspector>) {
  return (
    <QueryClientProvider client={client}>
      <SlotInspector {...props} />
    </QueryClientProvider>
  )
}

function renderInspector(props: ComponentProps<typeof SlotInspector>) {
  return render(ui(props))
}

describe("SlotInspector details", () => {
  it("shows filled slot details, favorite, and opens the capacity upgrade dialog target", async () => {
    const user = userEvent.setup()
    const slot = makeSlotItem({
      slot_index: 3,
      material_name: "Glowing Dust",
      amount: 4,
      capacity: 10,
      material_type: "solid",
      favorite: false,
    })
    seed(
      [
        slot,
        makeSlotItem({
          slot_index: 8,
          material_id: 101,
          material_name: "Glowing Dust",
          amount: 5,
        }),
      ],
      500
    )
    const onUpgrade = vi.fn()
    const onClose = vi.fn()
    const onOpenChest = vi.fn()
    renderInspector({
      slot,
      available: 9,
      onUpgrade,
      onClose,
      onOpenChest,
    })

    const region = screen.getByRole("region", { name: "Slot 3 details" })
    expect(region).toHaveAttribute("data-slot-index", "3")
    expect(
      screen.getByRole("heading", { level: 3, name: "Slot 3 · capacity 10" })
    ).toBeInTheDocument()
    expect(screen.getByText("Glowing Dust")).toBeInTheDocument()
    expect(screen.getByText("Solid")).toBeInTheDocument()
    expect(screen.getByText("4 / 10")).toBeInTheDocument()
    expect(screen.getByText("9 on your shelves")).toBeInTheDocument()
    expect(
      region.querySelector('[data-slot="container-preview"]')
    ).toHaveAttribute("data-container", "solid")
    const star = screen.getByRole("button", {
      name: "Add Glowing Dust to favorites",
    })
    expect(star).toHaveAttribute("aria-pressed", "false")

    const upgrade = screen.getByRole("button", {
      name: "Bigger slot (capacity 20) — 150 coins",
    })
    expect(upgrade).toBeEnabled()
    expect(screen.getByText(/In your chest:/)).toHaveTextContent(
      "In your chest: 500→ to 350 coins after purchase."
    )
    expect(screen.queryByText(/Not enough coins/)).toBeNull()

    await user.click(upgrade)
    expect(onUpgrade).toHaveBeenCalledWith({ kind: "slot", slotIndex: 3 })
    await user.click(screen.getByRole("button", { name: "Close slot details" }))
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it("lets an empty slot be upgraded too", async () => {
    const user = userEvent.setup()
    const slot = anEmptySlotItem({ slot_index: 7, capacity: 10 })
    seed([slot], 500)
    const onUpgrade = vi.fn()
    renderInspector({ slot, onUpgrade })

    expect(
      screen.getByRole("heading", { level: 3, name: "Slot 7 · capacity 10" })
    ).toBeInTheDocument()
    expect(screen.getByText("Empty slot")).toBeInTheDocument()
    expect(screen.getByText("Nothing stored here yet.")).toBeInTheDocument()
    expect(
      document.querySelector('[data-slot="container-preview"]')
    ).toHaveAttribute("data-empty", "true")
    expect(screen.queryByRole("button", { name: /favorites/ })).toBeNull()

    const upgrade = screen.getByRole("button", {
      name: "Bigger slot (capacity 20) — 150 coins",
    })
    expect(upgrade).toBeEnabled()
    await user.click(upgrade)
    expect(onUpgrade).toHaveBeenCalledWith({ kind: "slot", slotIndex: 7 })
  })

  it("explains a legacy overfull slot but still allows the upgrade (C2)", async () => {
    const user = userEvent.setup()
    const slot = makeSlotItem({
      slot_index: 12,
      amount: 14,
      capacity: 10,
      is_legacy_overfull: true,
    })
    seed([slot], 500)
    const onUpgrade = vi.fn()
    renderInspector({ slot, onUpgrade })

    expect(screen.getByText(OVERFULL_LEGACY_NOTE)).toBeInTheDocument()
    expect(screen.getByText("14 / 10")).toBeInTheDocument()
    const upgrade = screen.getByRole("button", {
      name: "Bigger slot (capacity 20) — 150 coins",
    })
    expect(upgrade).toBeEnabled()
    await user.click(upgrade)
    expect(onUpgrade).toHaveBeenCalledWith({ kind: "slot", slotIndex: 12 })
  })

  it("shows the upgraded badge and no purchase button at capacity 20", () => {
    const slot = makeSlotItem({ slot_index: 2, amount: 12, capacity: 20 })
    seed([slot], 500)
    const onUpgrade = vi.fn()
    const { container } = renderInspector({ slot, onUpgrade })

    expect(
      screen.getByRole("heading", { level: 3, name: "Slot 2 · capacity 20" })
    ).toBeInTheDocument()
    expect(screen.getByText("Holds 20 · upgraded")).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: /Bigger slot/ })).toBeNull()
    expect(
      container.querySelector('[data-slot="slot-upgrade"]')
    ).toHaveAttribute("data-state", "maxed")
    expect(screen.queryByText(OVERFULL_LEGACY_NOTE)).toBeNull()
  })
})

describe("SlotInspector upgrade states", () => {
  it("disables the upgrade with shortfall copy and an Open chest recovery when coins are short", async () => {
    const user = userEvent.setup()
    const slot = makeSlotItem({ slot_index: 3, amount: 4, capacity: 10 })
    seed([slot], 20)
    const onUpgrade = vi.fn()
    const onOpenChest = vi.fn()
    renderInspector({ slot, onUpgrade, onOpenChest })

    const upgrade = screen.getByRole("button", {
      name: "Bigger slot (capacity 20) — 150 coins",
    })
    expect(upgrade).toBeDisabled()
    expect(
      screen.getByText("Not enough coins in your chest — you need 130 more.")
    ).toBeInTheDocument()
    await user.click(upgrade)
    expect(onUpgrade).not.toHaveBeenCalled()

    await user.click(screen.getByRole("button", { name: "Open chest" }))
    expect(onOpenChest).toHaveBeenCalledTimes(1)
  })

  it("falls back to a price-less row without a snapshot and disables it without a handler", async () => {
    const user = userEvent.setup()
    const slot = makeSlotItem({ slot_index: 3, amount: 4, capacity: 10 })
    const onUpgrade = vi.fn()
    const { rerender } = renderInspector({ slot })

    const fallback = screen.getByRole("button", {
      name: "Bigger slot (capacity 20)",
    })
    expect(fallback).toBeDisabled()
    expect(
      screen.getByText("Upgrades aren't available here.")
    ).toBeInTheDocument()

    rerender(ui({ slot, onUpgrade }))
    const wired = screen.getByRole("button", {
      name: "Bigger slot (capacity 20)",
    })
    expect(wired).toBeEnabled()
    await user.click(wired)
    expect(onUpgrade).toHaveBeenCalledWith({ kind: "slot", slotIndex: 3 })
  })
})

describe("SlotInspector favorite", () => {
  it("shares parent-owned pending/error state via props", async () => {
    const user = userEvent.setup()
    const slot = makeSlotItem({ slot_index: 1, favorite: false })
    seed([slot], 500)
    const onToggleFavorite = vi.fn()
    const { rerender } = renderInspector({
      slot,
      onToggleFavorite,
      favoritePending: true,
      favoriteError: "Couldn't update that favorite. Try again.",
    })

    const star = screen.getByRole("button", {
      name: "Add Glowing Dust to favorites",
    })
    expect(star).toBeDisabled()
    expect(star).toHaveAttribute("aria-busy", "true")
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Couldn't update that favorite. Try again."
    )

    rerender(
      ui({
        slot,
        onToggleFavorite,
        favoritePending: false,
        favoriteError: null,
      })
    )
    await user.click(
      screen.getByRole("button", { name: "Add Glowing Dust to favorites" })
    )
    expect(onToggleFavorite).toHaveBeenCalledWith(slot, true)
  })

  it("runs its own favorite mutation when no parent handler is given", async () => {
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
    const slot = makeSlotItem({ slot_index: 1, favorite: false })
    seed([slot], 500)
    renderInspector({ slot })

    const star = screen.getByRole("button", {
      name: "Add Glowing Dust to favorites",
    })
    await user.click(star)
    await waitFor(() => expect(star).toBeDisabled())
    expect(star).toHaveAttribute("aria-busy", "true")
    expect(http.stub.calls("PUT", "/materials/101/favorite")).toHaveLength(1)

    release()
    await waitFor(() => expect(star).toBeEnabled())
  })
})
