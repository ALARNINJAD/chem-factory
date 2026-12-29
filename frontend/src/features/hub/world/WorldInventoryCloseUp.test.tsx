import type { ComponentProps } from "react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { fireEvent, render, screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import type { InventoryExport } from "@/api/types"
import {
  resetAnnounceForTests,
  subscribeAnnounce,
} from "@/features/hub/a11y/announce"
import { FAVORITE_ERROR_MESSAGE } from "@/features/hub/stations/inventory/SlotTile"
import { qk } from "@/queries/keys"
import { resetGameStore, useGameStore } from "@/stores/game.store"
import {
  anEmptySlotItem,
  makeInventoryExport,
  makeMarketExport,
  makeMixersResponse,
  makeProfile,
  makeSlotItem,
  makeSlots,
} from "@/test/factories"
import { WorldCloseUps } from "./WorldCloseUps"
import { INVENTORY_OVERFULL_NOTE, WorldInventoryCloseUp } from "./WorldInventoryCloseUp"

const { mutateFavoriteMock } = vi.hoisted(() => ({
  mutateFavoriteMock: vi.fn(),
}))

vi.mock("@/three/useProjectedPoints", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/three/useProjectedPoints")>()
  const { fakeUseProjectedPoints } = await import("./testProjection")
  return { ...actual, useProjectedPoints: fakeUseProjectedPoints }
})

vi.mock("@/queries/mutations/social", () => ({
  useToggleFavorite: () => ({ mutateAsync: mutateFavoriteMock }),
}))

let client: QueryClient
let announcements: string[] = []
let unsubscribeAnnounce: (() => void) | null = null

beforeEach(() => {
  client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: Number.POSITIVE_INFINITY },
      mutations: { retry: 0 },
    },
  })
  mutateFavoriteMock.mockReset()
  resetGameStore()
  announcements = []
  resetAnnounceForTests()
  unsubscribeAnnounce = subscribeAnnounce((message) => announcements.push(message))
})

afterEach(() => {
  unsubscribeAnnounce?.()
  resetAnnounceForTests()
  client.clear()
  resetGameStore()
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

type Props = ComponentProps<typeof WorldInventoryCloseUp>

function renderCloseUp(
  overrides: Partial<Props> = {},
  options: { balance?: number } = {}
) {
  const inventory =
    overrides.inventory !== undefined
      ? overrides.inventory
      : makeInventoryExport({ slots: makeSlots(10, 2) })
  const props: Props = {
    inventory,
    section: 1,
    onClose: vi.fn(),
    onOpenUpgrade: vi.fn(),
    onOpenMarket: vi.fn(),
    onOpenChest: vi.fn(),
    ...overrides,
  }
  if (inventory) seedSnapshot(inventory, options.balance ?? 500)
  const view = render(
    <QueryClientProvider client={client}>
      <WorldInventoryCloseUp {...props} />
    </QueryClientProvider>
  )
  return { ...view, props }
}

function slotTags(): HTMLElement[] {
  return Array.from(
    document.querySelectorAll<HTMLElement>('[data-part="slot-tag"]')
  )
}

describe("WorldInventoryCloseUp — owned shelf", () => {
  it("renders 10 slot tags in ascending slot order with name, ×qty, ★ and empty + tags", () => {
    const slots = makeSlots(10, 2).map((slot) =>
      slot.slot_index === 1 ? { ...slot, favorite: true } : slot
    )
    renderCloseUp({ inventory: makeInventoryExport({ slots }) })

    const root = document.querySelector('[data-slot="world-inventory-closeup"]')
    expect(root).toHaveAttribute("data-state", "open")
    expect(root).toHaveAttribute("data-section", "1")

    const group = screen.getByRole("group", { name: "Shelf 1 slots" })
    const tags = within(group).getAllByRole("button")
    expect(tags).toHaveLength(10)
    expect(tags.map((tag) => tag.getAttribute("data-slot-index"))).toEqual([
      "1", "2", "3", "4", "5", "6", "7", "8", "9", "10",
    ])
    for (const tag of tags) {
      expect(tag).toHaveAttribute("data-slot", "world-tag")
      expect(tag).toHaveAttribute("type", "button")
      expect(tag.className).toContain("focus-visible:outline-cf-brass")
    }

    // Filled slot 1: Glowing Dust, ×4, favorite star, priced aria-label.
    expect(tags[0]).toHaveAccessibleName(
      "Slot 1, Glowing Dust, 4 stored, price 40 coins, favorite"
    )
    expect(tags[0]).toHaveTextContent("Glowing Dust")
    expect(tags[0]).toHaveTextContent("×4")
    expect(tags[0].querySelector('[data-part="favorite-mark"]')).not.toBeNull()
    expect(tags[0]).toHaveAttribute("aria-pressed", "false")

    // Filled slot 2: Fizzy Tonic, ×7, no star.
    expect(tags[1]).toHaveAccessibleName(
      "Slot 2, Fizzy Tonic, 7 stored, price 25 coins"
    )
    expect(tags[1]).toHaveTextContent("Fizzy Tonic")
    expect(tags[1]).toHaveTextContent("×7")
    expect(tags[1].querySelector('[data-part="favorite-mark"]')).toBeNull()

    // Empty slots: ghost "+" tags with `Slot N: empty` names.
    for (let i = 2; i < 10; i++) {
      expect(tags[i]).toHaveTextContent("+")
      expect(tags[i]).toHaveAttribute("data-tone", "ghost")
      expect(tags[i]).toHaveAccessibleName(`Slot ${i + 1}: empty`)
    }

    // Back chip carries the station label + accessible name; announcement fired.
    const chip = screen.getByRole("button", { name: "Back to workshop" })
    expect(chip).toHaveAttribute("data-slot", "world-back-chip")
    expect(chip).toHaveTextContent("Shelf 1 closeup")
    expect(announcements).toEqual(["Shelf 1 closeup."])
  })

  it("opens a focused anchored popover on tag click, mirrors selection to the store and toggles on re-click", async () => {
    const user = userEvent.setup()
    renderCloseUp()
    const first = slotTags()[0]

    expect(screen.queryByRole("dialog")).toBeNull()
    await user.click(first)

    const dialog = screen.getByRole("dialog", { name: "Slot 1 details" })
    expect(dialog).toHaveAttribute("data-slot", "world-popover")
    expect(dialog).toHaveClass("animate-cf-rise")
    expect(dialog).not.toHaveAttribute("aria-modal")
    expect(dialog).toHaveFocus()
    expect(dialog).toHaveTextContent("Glowing Dust")
    expect(dialog).toHaveTextContent("Solid")
    expect(dialog).toHaveTextContent("4 / 10")
    expect(within(dialog).getByText("Unit price")).toBeInTheDocument()
    const priceRow = dialog.querySelector('[data-part="price"]')!
    expect(priceRow).toHaveTextContent("40")
    expect(priceRow).toHaveTextContent("coins")
    expect(
      within(dialog).getByRole("button", { name: "Add Glowing Dust to favorites" })
    ).toBeInTheDocument()

    // Popover spot is anchored at the slot's popover point, beside the tag spot.
    expect(document.querySelector('[data-world-spot="tag:1"]')).not.toBeNull()
    expect(document.querySelector('[data-world-spot="pop:1"]')).not.toBeNull()

    // Selected tag state + game store selection mirror.
    expect(slotTags()[0]).toHaveAttribute("aria-pressed", "true")
    expect(slotTags()[0]).toHaveAttribute("data-tone", "selected")
    expect(useGameStore.getState().selection).toEqual({
      slotIndex: 1,
      materialId: 101,
    })

    // Clicking inside the popover never closes it.
    await user.click(within(dialog).getByText("Unit price"))
    expect(screen.getByRole("dialog", { name: "Slot 1 details" })).toBeInTheDocument()

    // Clicking the same tag toggles the popover closed and clears selection.
    await user.click(slotTags()[0])
    expect(screen.queryByRole("dialog")).toBeNull()
    expect(slotTags()[0]).toHaveAttribute("aria-pressed", "false")
    expect(useGameStore.getState().selection).toBeNull()

    // Opening another slot keeps only one popover; closing via X clears selection.
    await user.click(slotTags()[1])
    expect(screen.getByRole("dialog", { name: "Slot 2 details" })).toBeInTheDocument()
    expect(useGameStore.getState().selection).toEqual({
      slotIndex: 2,
      materialId: 102,
    })
    await user.click(slotTags()[0])
    expect(screen.getAllByRole("dialog")).toHaveLength(1)
    expect(screen.getByRole("dialog", { name: "Slot 1 details" })).toBeInTheDocument()
    expect(useGameStore.getState().selection).toEqual({
      slotIndex: 1,
      materialId: 101,
    })
    await user.click(screen.getByRole("button", { name: "Close slot 1 details" }))
    expect(screen.queryByRole("dialog")).toBeNull()
    expect(useGameStore.getState().selection).toBeNull()
  })

  it("opens the empty-slot popover with 'Nothing stored here yet.', no sell action and no selection", async () => {
    const user = userEvent.setup()
    renderCloseUp()
    await user.click(slotTags()[4])

    const dialog = screen.getByRole("dialog", { name: "Slot 5 details" })
    expect(dialog).toHaveTextContent("Empty slot")
    expect(dialog).toHaveTextContent("Nothing stored here yet.")
    expect(dialog.querySelector('[data-part="sell"]')).toBeNull()
    expect(dialog.querySelector('[data-part="price"]')).toBeNull()
    expect(dialog.querySelector('[data-part="favorite"]')).toBeNull()
    // Empty slots can be upgraded too.
    expect(dialog.querySelector('[data-part="upgrade"]')).toHaveTextContent(
      "Upgrade slot · 150 coins"
    )
    expect(useGameStore.getState().selection).toBeNull()
  })

  it("toggles the favorite through the mutation and shows an inline error on failure", async () => {
    const user = userEvent.setup()
    mutateFavoriteMock.mockResolvedValueOnce({ material_id: 101, favorite: true })
    renderCloseUp()
    await user.click(slotTags()[0])
    await user.click(
      screen.getByRole("button", { name: "Add Glowing Dust to favorites" })
    )
    expect(mutateFavoriteMock).toHaveBeenCalledWith({
      material_id: 101,
      favorite: true,
    })

    // Failure → rollback is the hook's job; the popover shows the inline alert.
    mutateFavoriteMock.mockRejectedValueOnce(new Error("nope"))
    await user.click(
      screen.getByRole("button", { name: "Add Glowing Dust to favorites" })
    )
    expect(
      await screen.findByRole("alert")
    ).toHaveTextContent(FAVORITE_ERROR_MESSAGE)
    expect(screen.getByRole("alert")).toHaveAttribute(
      "data-part",
      "favorite-error"
    )
    expect(mutateFavoriteMock).toHaveBeenCalledTimes(2)
  })

  it("calls onOpenMarket(material_id) from 'Sell at market'", async () => {
    const user = userEvent.setup()
    const { props } = renderCloseUp()
    await user.click(slotTags()[1])
    const sell = document.querySelector<HTMLButtonElement>('[data-part="sell"]')!
    expect(sell).toHaveTextContent("Sell at market")
    expect(sell).toHaveAttribute("data-tone", "primary")
    await user.click(sell)
    expect(props.onOpenMarket).toHaveBeenCalledWith(102)
  })

  it("hides 'Sell at market' when no market handler is wired", async () => {
    const user = userEvent.setup()
    renderCloseUp({ onOpenMarket: undefined })
    await user.click(slotTags()[0])
    expect(document.querySelector('[data-part="sell"]')).toBeNull()
    expect(document.querySelector('[data-part="upgrade"]')).toBeInTheDocument()
  })

  it("shows the live upgrade cost and calls onOpenUpgrade({kind:'slot', slotIndex})", async () => {
    const user = userEvent.setup()
    const { props } = renderCloseUp()
    await user.click(slotTags()[0])
    const upgrade = document.querySelector<HTMLButtonElement>(
      '[data-part="upgrade"]'
    )!
    expect(upgrade).toHaveTextContent("Upgrade slot · 150 coins")
    expect(upgrade).toBeEnabled()
    await user.click(upgrade)
    expect(props.onOpenUpgrade).toHaveBeenCalledWith({
      kind: "slot",
      slotIndex: 1,
    })
  })

  it("disables the upgrade when coins are short, shows the reason and an Open chest link", async () => {
    const user = userEvent.setup()
    // Purse 50 < 150 → 100 coins short.
    const { props } = renderCloseUp({}, { balance: 50 })
    await user.click(slotTags()[0])
    const upgrade = document.querySelector<HTMLButtonElement>(
      '[data-part="upgrade"]'
    )!
    expect(upgrade).toBeDisabled()
    expect(
      document.querySelector('[data-part="upgrade-blocked"]')
    ).toHaveTextContent(
      "Not enough coins in your chest — you need 100 more."
    )
    const openChest = document.querySelector<HTMLButtonElement>(
      '[data-part="open-chest"]'
    )!
    expect(openChest).toHaveTextContent("Open chest")
    expect(openChest).toHaveClass("min-h-11")
    await user.click(openChest)
    expect(props.onOpenChest).toHaveBeenCalledTimes(1)
  })

  it("shows 'Holds 20 · upgraded' and no upgrade button for an upgraded slot", async () => {
    const user = userEvent.setup()
    const slots = makeSlots(10, 2).map((slot) =>
      slot.slot_index === 1 ? { ...slot, capacity: 20 } : slot
    )
    renderCloseUp({ inventory: makeInventoryExport({ slots }) })
    await user.click(slotTags()[0])
    const dialog = screen.getByRole("dialog", { name: "Slot 1 details" })
    expect(dialog).toHaveTextContent("4 / 20")
    expect(dialog.querySelector('[data-part="upgrade"]')).toBeNull()
    expect(dialog.querySelector('[data-part="upgrade-maxed"]')).toHaveTextContent(
      "Holds 20 · upgraded"
    )
  })

  it("explains legacy overfull slots", async () => {
    const user = userEvent.setup()
    const slots = makeSlots(10, 2).map((slot) =>
      slot.slot_index === 1 ? { ...slot, amount: 25, capacity: 10 } : slot
    )
    renderCloseUp({ inventory: makeInventoryExport({ slots }) })
    expect(slotTags()[0]).toHaveAccessibleName(/overfull/)
    await user.click(slotTags()[0])
    const dialog = screen.getByRole("dialog", { name: "Slot 1 details" })
    expect(dialog).toHaveTextContent("Overfull")
    expect(dialog.querySelector('[data-part="overfull-note"]')).toHaveTextContent(
      INVENTORY_OVERFULL_NOTE
    )
    // Overfull slots can still be upgraded.
    expect(document.querySelector('[data-part="upgrade"]')).toBeEnabled()
  })

  it("omits the price row when material_price is zero", async () => {
    const user = userEvent.setup()
    const slots = makeSlots(10, 2).map((slot) =>
      slot.slot_index === 1 ? { ...slot, material_price: 0 } : slot
    )
    renderCloseUp({ inventory: makeInventoryExport({ slots }) })
    expect(slotTags()[0]).toHaveAccessibleName(
      "Slot 1, Glowing Dust, 4 stored"
    )
    await user.click(slotTags()[0])
    expect(document.querySelector('[data-part="price"]')).toBeNull()
  })

  it("reads physical slots from inventory.slots for other sections and handles sparse rows", async () => {
    const inventory = makeInventoryExport({
      slots: [
        ...makeSlots(10, 2),
        makeSlotItem({ slot_index: 14, material_name: "Moon Salt", amount: 3 }),
        anEmptySlotItem({ slot_index: 11 }),
      ],
      slots_total: 20,
    })
    renderCloseUp({ inventory, section: 2 })
    const tags = slotTags()
    expect(tags).toHaveLength(10)
    expect(tags[0]).toHaveAccessibleName("Slot 11: empty")
    expect(tags[3]).toHaveAccessibleName(
      "Slot 14, Moon Salt, 3 stored, price 40 coins"
    )
    expect(screen.getByRole("button", { name: "Back to workshop" })).toHaveTextContent(
      "Shelf 2 closeup"
    )
  })

  it("renders slots 31–40 for owned Shelf 4 at the Shelf 4 bay", async () => {
    const user = userEvent.setup()
    const inventory = makeInventoryExport({
      slots: makeSlots(40, 33),
      slots_total: 40,
      next_shelf_cost: null,
    })
    renderCloseUp({ inventory, section: 4 })
    const root = document.querySelector('[data-slot="world-inventory-closeup"]')
    expect(root).toHaveAttribute("data-state", "open")
    expect(root).toHaveAttribute("data-section", "4")

    const group = screen.getByRole("group", { name: "Shelf 4 slots" })
    const tags = within(group).getAllByRole("button")
    expect(tags).toHaveLength(10)
    expect(tags.map((tag) => tag.getAttribute("data-slot-index"))).toEqual(
      Array.from({ length: 10 }, (_, i) => String(31 + i))
    )
    // Filled slots 31–33 (slot 31: "Brew 29", ×1, price 41) come first.
    expect(tags[0]).toHaveAccessibleName(
      "Slot 31, Brew 29, 1 stored, price 41 coins"
    )
    expect(tags[0]).toHaveTextContent("Brew 29")
    expect(tags[2]).toHaveAccessibleName(/^Slot 33, /)
    // Slots 34–40 are empty ghost "+" tags.
    expect(tags[3]).toHaveAccessibleName("Slot 34: empty")
    expect(tags[9]).toHaveAccessibleName("Slot 40: empty")
    expect(tags[9]).toHaveTextContent("+")

    expect(
      screen.getByRole("button", { name: "Back to workshop" })
    ).toHaveTextContent("Shelf 4 closeup")
    expect(announcements).toEqual(["Shelf 4 closeup."])

    // Selecting a Shelf 4 slot mirrors slot 31 into the store and projects its
    // tag/popover points (derived from slotWorldPosition).
    await user.click(tags[0])
    expect(useGameStore.getState().selection).toEqual({
      slotIndex: 31,
      materialId: 131,
    })
    expect(document.querySelector('[data-world-spot="tag:31"]')).not.toBeNull()
    expect(document.querySelector('[data-world-spot="pop:31"]')).not.toBeNull()
  })

  it("clears the shared world selection on unmount", async () => {
    const user = userEvent.setup()
    const { unmount } = renderCloseUp()
    await user.click(slotTags()[0])
    expect(useGameStore.getState().selection).not.toBeNull()
    unmount()
    expect(useGameStore.getState().selection).toBeNull()
  })

  it("closes an open slot popover first on Escape, then closes the close-up on the next Escape, and ignores modal dialogs", async () => {
    const user = userEvent.setup()
    const inventory = makeInventoryExport({ slots: makeSlots(10, 2) })
    seedSnapshot(inventory)
    const onClose = vi.fn()
    const onOpenUpgrade = vi.fn()
    render(
      <QueryClientProvider client={client}>
        <WorldCloseUps
          layer={{ kind: "inventory", section: 1, invoker: "shelf-1" }}
          profile={makeProfile()}
          inventory={inventory}
          discoveryEntries={[]}
          onClose={onClose}
          onOpenUpgrade={onOpenUpgrade}
        />
      </QueryClientProvider>
    )

    // 1. Escape inside the focused popover closes ONLY the popover.
    await user.click(slotTags()[0])
    expect(
      screen.getByRole("dialog", { name: "Slot 1 details" })
    ).toHaveFocus()
    await user.keyboard("{Escape}")
    expect(screen.queryByRole("dialog")).toBeNull()
    expect(onClose).not.toHaveBeenCalled()
    expect(useGameStore.getState().selection).toBeNull()
    expect(slotTags()[0]).toHaveAttribute("aria-pressed", "false")

    // 2. Escape with focus on the opening tag also closes only the popover.
    await user.click(slotTags()[0])
    expect(
      screen.getByRole("dialog", { name: "Slot 1 details" })
    ).toBeInTheDocument()
    fireEvent.keyDown(slotTags()[0], { key: "Escape" })
    expect(screen.queryByRole("dialog")).toBeNull()
    expect(onClose).not.toHaveBeenCalled()

    // 3. Escape typed inside a modal dialog (Upgrade / Naming / Help) never
    //    closes the popover or the close-up.
    await user.click(slotTags()[0])
    const modal = render(
      <div role="dialog" aria-modal="true">
        <button type="button">Upgrade confirm</button>
      </div>
    )
    fireEvent.keyDown(screen.getByRole("button", { name: "Upgrade confirm" }), {
      key: "Escape",
    })
    expect(
      screen.getByRole("dialog", { name: "Slot 1 details" })
    ).toBeInTheDocument()
    expect(onClose).not.toHaveBeenCalled()
    modal.unmount()

    // 4. With the popover closed, Escape falls through to the WorldCloseUps
    //    root window listener and closes the close-up.
    await user.click(
      screen.getByRole("button", { name: "Close slot 1 details" })
    )
    expect(screen.queryByRole("dialog")).toBeNull()
    fireEvent.keyDown(document.body, { key: "Escape" })
    expect(onClose).toHaveBeenCalledTimes(1)

    await user.click(screen.getByRole("button", { name: "Back to workshop" }))
    expect(onClose).toHaveBeenCalledTimes(2)
  })
})

describe("WorldInventoryCloseUp — locked and loading shelves", () => {
  it("shows a primary Unlock tag for the next purchasable shelf and opens the shelf upgrade", async () => {
    const user = userEvent.setup()
    const { props } = renderCloseUp(
      { inventory: makeSlots10Inventory(), section: 2 },
      { balance: 120 }
    )

    const root = document.querySelector('[data-slot="world-inventory-closeup"]')
    expect(root).toHaveAttribute("data-state", "locked")
    expect(slotTags()).toHaveLength(0)

    const unlock = document.querySelector<HTMLButtonElement>(
      '[data-part="unlock"]'
    )!
    expect(unlock).toHaveAttribute("data-tone", "primary")
    expect(unlock).toHaveTextContent("Unlock · 300 coins")
    expect(unlock).toHaveTextContent("Shelf 2 is locked")
    expect(unlock).toHaveAccessibleName("Unlock Shelf 2 for 300 coins")
    await user.click(unlock)
    expect(props.onOpenUpgrade).toHaveBeenCalledWith({ kind: "shelf" })
  })

  it("shows a disabled 'Locked · 600 coins' tag for Shelf 3 while Shelf 2 is not owned", async () => {
    const user = userEvent.setup()
    const { props } = renderCloseUp({ section: 3 })
    const locked = document.querySelector<HTMLButtonElement>(
      '[data-part="locked"]'
    )!
    expect(locked).toBeDisabled()
    expect(locked).toHaveTextContent("Locked · 600 coins")
    expect(locked).toHaveAccessibleName("Shelf 3 locked, 600 coins")
    expect(locked).toHaveAttribute("data-tone", "ghost")
    await user.click(locked)
    expect(props.onOpenUpgrade).not.toHaveBeenCalled()
  })

  it("shows a disabled 'Locked · 1,200 coins' tag for Shelf 4 while Shelf 3 is not owned", async () => {
    const user = userEvent.setup()
    const { props } = renderCloseUp({ section: 4 })
    const root = document.querySelector('[data-slot="world-inventory-closeup"]')
    expect(root).toHaveAttribute("data-state", "locked")
    expect(root).toHaveAttribute("data-section", "4")
    expect(slotTags()).toHaveLength(0)

    const locked = document.querySelector<HTMLButtonElement>(
      '[data-part="locked"]'
    )!
    expect(locked).toBeDisabled()
    expect(locked).toHaveTextContent("Locked · 1,200 coins")
    expect(locked).toHaveTextContent("Shelf 4 is locked")
    expect(locked).toHaveAccessibleName("Shelf 4 locked, 1,200 coins")
    expect(locked).toHaveAttribute("data-tone", "ghost")
    expect(document.querySelector('[data-part="unlock"]')).toBeNull()
    await user.click(locked)
    expect(props.onOpenUpgrade).not.toHaveBeenCalled()
  })

  it("shows a primary 'Unlock · 1,200 coins' tag for Shelf 4 once Shelf 3 is owned", async () => {
    const user = userEvent.setup()
    const inventory = makeInventoryExport({
      slots: makeSlots(30, 2),
      slots_total: 30,
      next_shelf_cost: 1200,
    })
    const { props } = renderCloseUp(
      { inventory, section: 4 },
      { balance: 1500 }
    )
    const root = document.querySelector('[data-slot="world-inventory-closeup"]')
    expect(root).toHaveAttribute("data-state", "locked")
    expect(root).toHaveAttribute("data-section", "4")
    expect(slotTags()).toHaveLength(0)
    expect(document.querySelector('[data-part="locked"]')).toBeNull()

    const unlock = document.querySelector<HTMLButtonElement>(
      '[data-part="unlock"]'
    )!
    expect(unlock).toBeEnabled()
    expect(unlock).toHaveAttribute("data-tone", "primary")
    expect(unlock).toHaveTextContent("Unlock · 1,200 coins")
    expect(unlock).toHaveTextContent("Shelf 4 is locked")
    expect(unlock).toHaveAccessibleName("Unlock Shelf 4 for 1,200 coins")
    await user.click(unlock)
    expect(props.onOpenUpgrade).toHaveBeenCalledWith({ kind: "shelf" })
  })

  it("offers Shelf 4 unlock from the server cost when the purse is short", async () => {
    const user = userEvent.setup()
    const inventory = makeInventoryExport({
      slots: makeSlots(30, 2),
      slots_total: 30,
      next_shelf_cost: 1200,
    })
    const { props } = renderCloseUp(
      { inventory, section: 4 },
      { balance: 200 }
    )
    const unlock = document.querySelector<HTMLButtonElement>(
      '[data-part="unlock"]'
    )!
    expect(unlock).toBeEnabled()
    expect(unlock).toHaveTextContent("Unlock · 1,200 coins")
    await user.click(unlock)
    expect(props.onOpenUpgrade).toHaveBeenCalledWith({ kind: "shelf" })
  })

  it("still allows opening the offer dialog when coins are short of the shelf price", async () => {
    const user = userEvent.setup()
    const inventory = makeInventoryExport({ slots: makeSlots(10, 2) })
    seedSnapshot(inventory, 120)
    const onOpenUpgrade = vi.fn()
    render(
      <QueryClientProvider client={client}>
        <WorldInventoryCloseUp
          inventory={inventory}
          section={2}
          onClose={vi.fn()}
          onOpenUpgrade={onOpenUpgrade}
        />
      </QueryClientProvider>
    )
    const unlock = document.querySelector<HTMLButtonElement>(
      '[data-part="unlock"]'
    )!
    expect(unlock).toBeEnabled()
    expect(unlock).toHaveTextContent("Unlock · 300 coins")
    await user.click(unlock)
    expect(onOpenUpgrade).toHaveBeenCalledWith({ kind: "shelf" })
  })

  it("renders a pulsing 'Opening your shelves…' pill when inventory is null/undefined", () => {
    for (const inventory of [null, undefined]) {
      const { unmount } = renderCloseUp({ inventory })
      const root = document.querySelector('[data-slot="world-inventory-closeup"]')
      expect(root).toHaveAttribute("data-state", "loading")
      const loading = document.querySelector('[data-part="loading"]')!
      expect(loading).toHaveTextContent("Opening your shelves…")
      expect(loading.className).toContain("animate-pulse")
      expect(slotTags()).toHaveLength(0)
      unmount()
    }
  })
})

function makeSlots10Inventory(): InventoryExport {
  return makeInventoryExport({ slots: makeSlots(10, 2), slots_total: 10 })
}
