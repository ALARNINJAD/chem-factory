import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import type { NormalizedMarketExport } from "@/api/endpoints"
import type {
  InventoryExport,
  MarketExport,
  MarketListing,
  SlotItem,
} from "@/api/types"
import {
  resetAnnounceForTests,
  subscribeAnnounce,
} from "@/features/hub/a11y/announce"
import { qk } from "@/queries/keys"
import { resetGameStore, useGameStore } from "@/stores/game.store"
import { MARKET_STALL, type Vec3 } from "@/three/anchors"
import {
  MARKET_BUY_MAX,
  MARKET_SELL_MAX,
  MARKET_SELL_TABLE,
  aggregateSellTray,
  marketBuyItemWorldPositions,
  marketSellItemWorldPositions,
} from "@/three/real/realAnchors"
import {
  makeAdminMarketListing,
  makeBuyResponse,
  makeInventoryExport,
  makeMarketExport,
  makeMarketListing,
  makeProfile,
  makeSetForSellResponse,
  makeSlotItem,
  makeSlots,
} from "@/test/factories"
import { installFetchStub, reply } from "@/test/fetchStub"
import type { InstalledFetchStub } from "@/test/fetchStub"
import {
  MARKET_POINTS,
  SELL_TABLE_NOTICE_Y,
  buyPopoverPointId,
  buyTagPointId,
  liftY,
  marketSellTableCenter,
  marketShelfCenter,
  sellPopoverPointId,
  sellTagPointId,
} from "./marketCloseUpModel"
import {
  WorldMarketCloseUp,
  type WorldMarketCloseUpProps,
} from "./WorldMarketCloseUp"

/** Captures every `points` map handed to the (faked) projection hook. */
const projection = vi.hoisted(() => ({
  points: [] as Array<Record<string, Vec3>>,
}))

vi.mock("@/three/useProjectedPoints", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/three/useProjectedPoints")>()
  const { fakeUseProjectedPoints } = await import("./testProjection")
  return {
    ...actual,
    useProjectedPoints: (options: {
      points: Readonly<Record<string, Vec3>>
      enabled?: boolean
    }) => {
      projection.points.push({ ...options.points })
      return fakeUseProjectedPoints(options)
    },
  }
})

const toastSpy = vi.hoisted(() => vi.fn())
vi.mock("@/components/ui/use-toast", () => ({
  useToast: () => ({ toast: toastSpy, dismiss: vi.fn() }),
}))

const ME = 7
/** Seller listing: 601 · cozy_seller · Fizzy Tonic · 3 @ 25. */
const TONIC: MarketListing = makeMarketListing()
/** Admin listing: 602 · Workshop stall · Glowing Dust · 10 @ 40. */
const DUST: MarketListing = makeAdminMarketListing()

let http: InstalledFetchStub
let client: QueryClient
let announcements: string[] = []
let unsubscribeAnnounce: (() => void) | null = null

beforeEach(() => {
  toastSpy.mockReset()
  projection.points = []
  http = installFetchStub()
  client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: Number.POSITIVE_INFINITY },
      mutations: { retry: 0 },
    },
  })
  resetGameStore()
  announcements = []
  resetAnnounceForTests()
  unsubscribeAnnounce = subscribeAnnounce((message) =>
    announcements.push(message)
  )
})

afterEach(() => {
  unsubscribeAnnounce?.()
  resetAnnounceForTests()
  vi.restoreAllMocks()
  http.restore()
  client.clear()
  resetGameStore()
})

/* -------------------------------------------------------------------------- */
/* Helpers                                                                    */
/* -------------------------------------------------------------------------- */

function defaultMarket(overrides: Partial<MarketExport> = {}): MarketExport {
  return makeMarketExport({
    market_list: [TONIC, DUST],
    market_slots_used: 4,
    market_slots_total: 10,
    market_expansion_cost: 500,
    ...overrides,
  })
}

function defaultInventory(
  overrides: Partial<InventoryExport> = {}
): InventoryExport {
  return makeInventoryExport({ slots: makeSlots(10, 2), ...overrides })
}

function baseProps(
  overrides: Partial<WorldMarketCloseUpProps> = {}
): WorldMarketCloseUpProps {
  return {
    tab: "buy",
    market: defaultMarket(),
    inventory: defaultInventory(),
    profile: makeProfile({ id: ME, balance: 500 }),
    onClose: vi.fn(),
    onOpenUpgrade: vi.fn(),
    onOpenChest: vi.fn(),
    onOpenInventory: vi.fn(),
    ...overrides,
  }
}

function ui(props: WorldMarketCloseUpProps) {
  return (
    <QueryClientProvider client={client}>
      <WorldMarketCloseUp {...props} />
    </QueryClientProvider>
  )
}

function renderCloseUp(overrides: Partial<WorldMarketCloseUpProps> = {}) {
  const props = baseProps(overrides)
  const view = render(ui(props))
  return { ...view, props }
}

function latestPoints(): Record<string, Vec3> {
  return projection.points[projection.points.length - 1] ?? {}
}

function root(): HTMLElement {
  return document.querySelector<HTMLElement>(
    '[data-slot="world-market-closeup"]'
  )!
}

function buyGroup(): HTMLElement {
  return screen.getByRole("group", { name: "Buy shelf" })
}

function sellGroup(): HTMLElement {
  return screen.getByRole("group", { name: "Sell table" })
}

function buyTags(): HTMLElement[] {
  return within(buyGroup()).queryAllByRole("button")
}

function sellTags(): HTMLElement[] {
  return within(sellGroup()).queryAllByRole("button")
}

function sellTag(materialId: number): HTMLElement {
  const tag = sellTags().find(
    (item) => item.getAttribute("data-material-id") === String(materialId)
  )
  if (!tag) throw new Error(`missing SELL tag for material ${materialId}`)
  return tag
}

function buyTag(listingId: number): HTMLElement {
  const tag = buyTags().find(
    (item) => item.getAttribute("data-listing-id") === String(listingId)
  )
  if (!tag) throw new Error(`missing BUY tag for listing ${listingId}`)
  return tag
}

function buyDialog(name: string): HTMLElement {
  return screen.getByRole("dialog", { name: `Buy ${name}` })
}

function sellDialog(name: string): HTMLElement {
  return screen.getByRole("dialog", { name: `Sell ${name}` })
}

function buyButton(dialog: HTMLElement): HTMLElement {
  return within(dialog).getByRole("button", { name: /^Buy · [\d,]+ coins$/ })
}

function listButton(dialog: HTMLElement): HTMLElement {
  return within(dialog).getByRole("button", { name: "List for sale" })
}

function buyAmountInput(dialog: HTMLElement): HTMLElement {
  return within(
    within(dialog).getByRole("group", { name: "Buy amount" })
  ).getByRole("textbox", { name: "Buy amount" })
}

function sellAmountInput(dialog: HTMLElement): HTMLElement {
  return within(
    within(dialog).getByRole("group", { name: "Sell amount" })
  ).getByRole("textbox", { name: "Sell amount" })
}

function seedMarket(market: Partial<MarketExport>) {
  client.setQueryData<NormalizedMarketExport>(
    qk.market,
    makeMarketExport({
      market_list: market.market_list ?? [],
      ...market,
    }) as NormalizedMarketExport
  )
}

/* -------------------------------------------------------------------------- */
/* Anchors & tags                                                             */
/* -------------------------------------------------------------------------- */

describe("WorldMarketCloseUp — anchors & tags", () => {
  it("pins one BUY tag per rendered vessel in scene order with matching world anchors (max 10)", () => {
    const listings = Array.from({ length: 12 }, (_, i) =>
      makeMarketListing({
        id: 900 + i,
        material_id: 200 + i,
        material_name: `Brew ${i}`,
        username: `seller${i}`,
        amount: 2 + i,
        price: 10 + i,
      })
    )
    const slots = makeSlots(10, 2)
    renderCloseUp({
      market: defaultMarket({
        market_list: listings,
        market_slots_used: 12,
        market_slots_total: 20,
        market_expansion_cost: null,
      }),
      inventory: defaultInventory({ slots }),
    })

    // Scene order: market_list.slice(0, 10), never re-sorted.
    const group = buyGroup()
    const tags = within(group).getAllByRole("button")
    expect(tags).toHaveLength(MARKET_BUY_MAX)
    expect(tags.map((tag) => tag.getAttribute("data-listing-id"))).toEqual([
      "900",
      "901",
      "902",
      "903",
      "904",
      "905",
      "906",
      "907",
      "908",
      "909",
    ])
    expect(tags.map((tag) => tag.getAttribute("data-index"))).toEqual([
      "0",
      "1",
      "2",
      "3",
      "4",
      "5",
      "6",
      "7",
      "8",
      "9",
    ])
    expect(tags[0]).toHaveAttribute("data-slot", "world-tag")
    expect(tags[0]).toHaveAttribute("type", "button")
    expect(tags[0]).toHaveAttribute("data-size", "sm")
    expect(tags[0]).toHaveAttribute("data-tone", "default")
    expect(tags[0]).toHaveAttribute("aria-pressed", "false")
    expect(tags[0].className).toContain("focus-visible:outline-cf-brass")
    expect(tags[0]).toHaveAccessibleName(
      "Brew 0 by seller0: 10 coins each, 2 available"
    )
    expect(tags[0]).toHaveTextContent("10")
    expect(tags[0]).toHaveTextContent("×2")
    expect(tags[9]).toHaveAccessibleName(
      "Brew 9 by seller9: 19 coins each, 11 available"
    )
    // The 11th / 12th listings are not rendered (no vessel on the shelf).
    expect(document.querySelector('[data-listing-id="910"]')).toBeNull()
    expect(document.querySelector('[data-listing-id="911"]')).toBeNull()

    // Projected world points = shared scene anchors lifted above each vessel.
    const buyPositions = marketBuyItemWorldPositions(10)
    const tray = aggregateSellTray(slots, MARKET_SELL_MAX)
    const sellPositions = marketSellItemWorldPositions(tray.length)
    const points = latestPoints()
    for (let i = 0; i < 10; i++) {
      expect(points[buyTagPointId(i)]).toEqual(liftY(buyPositions[i], 0.22))
      expect(points[buyPopoverPointId(i)]).toEqual(liftY(buyPositions[i], 0.1))
      expect(
        document.querySelector(`[data-world-spot="${buyTagPointId(i)}"]`)
      ).not.toBeNull()
    }
    expect(points[buyTagPointId(10)]).toBeUndefined()
    expect(points["market-buy-tag:0"]).toEqual([3.3, 1.79, -1.6])
    expect(points["market-buy-tag:5"]).toEqual([
      buyPositions[5][0],
      1.53,
      buyPositions[5][2],
    ])
    for (let i = 0; i < tray.length; i++) {
      expect(points[sellTagPointId(i)]).toEqual(liftY(sellPositions[i], 0.2))
      expect(points[sellPopoverPointId(i)]).toEqual(
        liftY(sellPositions[i], 0.08)
      )
    }
    expect(points[MARKET_POINTS.stall]).toEqual(MARKET_STALL.anchor)
    expect(points[MARKET_POINTS.plank]).toEqual(MARKET_STALL.extensionPlank)
    expect(points[MARKET_POINTS.shelf]).toEqual(marketShelfCenter())
    expect(points[MARKET_POINTS.sellTable]).toEqual(marketSellTableCenter())
    // Every projected point is a finite [x, y, z] triple.
    for (const point of Object.values(points)) {
      expect(point).toHaveLength(3)
      for (const value of point) expect(Number.isFinite(value)).toBe(true)
    }
  })

  it("aggregates SELL tags in aggregateSellTray(slots, 8) order with qty, material_price and Listed E/10", () => {
    const slots: SlotItem[] = [
      makeSlotItem({
        slot_index: 1,
        material_id: 101,
        material_name: "Glowing Dust",
        amount: 4,
        material_price: 40,
        favorite: false,
      }),
      makeSlotItem({
        slot_index: 2,
        material_id: 102,
        material_name: "Fizzy Tonic",
        amount: 7,
        material_price: 25,
        favorite: false,
      }),
      makeSlotItem({
        slot_index: 3,
        material_id: 101,
        material_name: "Glowing Dust",
        amount: 3,
        material_price: 40,
        favorite: false,
      }),
      makeSlotItem({
        slot_index: 4,
        material_id: 103,
        material_name: "Bitter Root",
        amount: 2,
        material_price: 15,
        favorite: true,
      }),
      makeSlotItem({
        slot_index: 5,
        material_id: 104,
        material_name: "Amber Sap",
        amount: 1,
        material_price: 11,
      }),
      makeSlotItem({
        slot_index: 6,
        material_id: 105,
        material_name: "Blue Moss",
        amount: 6,
        material_price: 12,
      }),
      makeSlotItem({
        slot_index: 7,
        material_id: 106,
        material_name: "Cinder Bloom",
        amount: 5,
        material_price: 13,
      }),
      makeSlotItem({
        slot_index: 8,
        material_id: 107,
        material_name: "Dusk Petal",
        amount: 4,
        material_price: 14,
      }),
      makeSlotItem({
        slot_index: 9,
        material_id: 108,
        material_name: "Elder Bloom",
        amount: 3,
        material_price: 16,
      }),
    ]
    const mine = makeMarketListing({
      id: 700,
      user_id: ME,
      username: "wren",
      material_id: 101,
      material_name: "Glowing Dust",
      amount: 3,
      price: 40,
    })
    renderCloseUp({
      market: defaultMarket({
        market_list: [TONIC, DUST, mine],
        market_slots_used: 5,
      }),
      inventory: defaultInventory({ slots }),
    })

    const expected = aggregateSellTray(slots, MARKET_SELL_MAX)
    expect(expected).toHaveLength(8)
    // Favorites first (Bitter Root), then name A→Z (Elder Bloom, Fizzy Tonic,
    // Glowing Dust) — the exact order the 3D side table renders.
    expect(expected.map((row) => row.materialId)).toEqual([
      103, 104, 105, 106, 107, 108, 102, 101,
    ])
    expect(expected.find((row) => row.materialId === 101)?.amount).toBe(7)

    const tags = sellTags()
    expect(tags).toHaveLength(expected.length)
    expect(
      tags.map((tag) => Number(tag.getAttribute("data-material-id")))
    ).toEqual(expected.map((row) => row.materialId))
    expect(tags.map((tag) => tag.getAttribute("data-index"))).toEqual([
      "0",
      "1",
      "2",
      "3",
      "4",
      "5",
      "6",
      "7",
    ])

    // Aggregated 101 (4 + 3 slots = 7 owned), material_price 40, listed 3.
    const dust = sellTag(101)
    expect(dust).toHaveAttribute("data-slot", "world-tag")
    expect(dust).toHaveAttribute("data-size", "sm")
    expect(dust).toHaveAttribute("data-listed", "3")
    expect(dust).toHaveTextContent("Glowing Dust")
    expect(dust).toHaveTextContent("×7")
    expect(dust).toHaveTextContent("40 coins")
    expect(dust).toHaveTextContent("Listed 3/10")
    expect(dust).toHaveAccessibleName(
      "Glowing Dust, owned 7, unit price 40 coins, listed 3 of 10"
    )
    // Favorite row, not listed.
    const root103 = sellTag(103)
    expect(root103).toHaveTextContent("Bitter Root")
    expect(root103).toHaveTextContent("×2")
    expect(root103).toHaveTextContent("15 coins")
    expect(root103).not.toHaveTextContent("Listed")
    expect(root103).toHaveAccessibleName(
      "Bitter Root, owned 2, unit price 15 coins"
    )
    // SELL tag anchors follow marketSellItemWorldPositions in the same order.
    const positions = marketSellItemWorldPositions(8)
    const points = latestPoints()
    for (let i = 0; i < 8; i++) {
      expect(points[sellTagPointId(i)]).toEqual(liftY(positions[i], 0.2))
      expect(points[sellPopoverPointId(i)]).toEqual(liftY(positions[i], 0.08))
      expect(
        document.querySelector(`[data-world-spot="${sellTagPointId(i)}"]`)
      ).not.toBeNull()
    }
    expect(points["market-sell-tag:0"]).toEqual([1.994, 1.08, -0.401])
  })

  it("caps SELL tags at 8 when the shelves hold more distinct materials", () => {
    const slots = Array.from({ length: 10 }, (_, i) =>
      makeSlotItem({
        slot_index: i + 1,
        material_id: 300 + i,
        material_name: `Brew ${i}`,
        amount: 1,
        material_price: 10 + i,
      })
    )
    renderCloseUp({ inventory: defaultInventory({ slots }) })
    const expected = aggregateSellTray(slots, 8)
    expect(expected).toHaveLength(8)
    expect(
      sellTags().map((tag) => tag.getAttribute("data-material-id"))
    ).toEqual(expected.map((row) => String(row.materialId)))
    expect(latestPoints()[sellTagPointId(8)]).toBeUndefined()
  })

  it("layers the aria groups, back chip and mount announcement", () => {
    renderCloseUp()
    expect(root()).toHaveAttribute("data-slot", "world-market-closeup")
    expect(root()).toHaveAttribute("data-focus", "buy")
    expect(root()).toHaveAttribute("data-state", "open")
    expect(root().className).toContain("pointer-events-none")
    expect(root().className).toContain("overflow-hidden")
    expect(buyGroup()).toHaveAccessibleName("Buy shelf")
    expect(sellGroup()).toHaveAccessibleName("Sell table")
    expect(announcements).toEqual(["Market stall closeup."])
  })
})

/* -------------------------------------------------------------------------- */
/* BUY popover                                                                */
/* -------------------------------------------------------------------------- */

describe("WorldMarketCloseUp — BUY popover", () => {
  it("opens a focused anchored popover on tag click, shows price/qty/purse, toggles and keeps one popover at a time", async () => {
    const user = userEvent.setup()
    const { props } = renderCloseUp()
    expect(screen.queryByRole("dialog")).toBeNull()

    await user.click(buyTag(601))
    let dialog = buyDialog("Fizzy Tonic")
    expect(dialog).toHaveAttribute("data-slot", "world-popover")
    expect(dialog).not.toHaveAttribute("aria-modal")
    expect(dialog).toHaveFocus()
    expect(dialog).toHaveTextContent("Sold by cozy_seller · 3 / 10 left")
    expect(within(dialog).getByText("Unit price")).toBeInTheDocument()
    expect(within(dialog).getByText("Total")).toBeInTheDocument()
    const total = dialog.querySelector('[data-slot="buy-total"]')!
    expect(total).toHaveTextContent("25")
    const purse = dialog.querySelector('[data-slot="buy-purse"]')!
    expect(purse).toHaveTextContent("In your chest:")
    expect(purse).toHaveTextContent("500")
    expect(purse).toHaveTextContent("475")
    expect(purse).toHaveTextContent("after purchase.")
    expect(buyButton(dialog)).toHaveTextContent("Buy · 25 coins")
    expect(buyButton(dialog)).toBeEnabled()
    expect(buyAmountInput(dialog)).toHaveValue("1")
    expect(buyTag(601)).toHaveAttribute("aria-pressed", "true")
    expect(buyTag(601)).toHaveAttribute("data-tone", "selected")
    // Popover spot sits on the listing's popover anchor (beside the vessel).
    expect(
      document.querySelector(`[data-world-spot="${buyPopoverPointId(0)}"]`)
    ).not.toBeNull()
    expect(latestPoints()[buyPopoverPointId(0)]).toEqual([3.3, 1.67, -1.6])

    // Stepper updates total + purse preview.
    await user.click(
      within(dialog).getByRole("button", { name: "Increase buy amount" })
    )
    expect(buyButton(dialog)).toHaveTextContent("Buy · 50 coins")
    expect(purse).toHaveTextContent("450")
    expect(buyAmountInput(dialog)).toHaveValue("2")

    // Clicking inside the popover never closes it.
    await user.click(within(dialog).getByText("Unit price"))
    expect(buyDialog("Fizzy Tonic")).toBeInTheDocument()

    // Clicking the same tag toggles the popover closed.
    await user.click(buyTag(601))
    expect(screen.queryByRole("dialog")).toBeNull()
    expect(buyTag(601)).toHaveAttribute("aria-pressed", "false")

    // Opening another tag keeps exactly one popover.
    await user.click(buyTag(601))
    await user.click(buyTag(602))
    expect(screen.getAllByRole("dialog")).toHaveLength(1)
    dialog = buyDialog("Glowing Dust")
    expect(dialog).toHaveTextContent("Sold by Workshop stall · 10 / 10 left")
    expect(buyButton(dialog)).toHaveTextContent("Buy · 40 coins")
    expect(buyTag(601)).toHaveAttribute("aria-pressed", "false")
    expect(buyTag(602)).toHaveAttribute("aria-pressed", "true")
    expect(
      document.querySelector(`[data-world-spot="${buyPopoverPointId(1)}"]`)
    ).not.toBeNull()

    // The close button closes only the popover.
    await user.click(
      within(dialog).getByRole("button", { name: "Close Glowing Dust" })
    )
    expect(screen.queryByRole("dialog")).toBeNull()
    expect(props.onClose).not.toHaveBeenCalled()
  })

  it("buys successfully: POSTs {market_id, amount}, toasts, invalidates and closes the popover", async () => {
    const user = userEvent.setup()
    http.stub.on(
      "POST",
      "/market/buy",
      reply.json(makeBuyResponse({ material_id: 102, amount: 2 }))
    )
    const invalidateSpy = vi.spyOn(client, "invalidateQueries")
    const cueSpy = vi.spyOn(useGameStore.getState(), "startBuyerRobotCue")
    const { props } = renderCloseUp()
    await user.click(buyTag(601))
    const dialog = buyDialog("Fizzy Tonic")
    await user.click(
      within(dialog).getByRole("button", { name: "Increase buy amount" })
    )
    expect(buyButton(dialog)).toHaveTextContent("Buy · 50 coins")
    await user.click(buyButton(dialog))

    await waitFor(() => expect(toastSpy).toHaveBeenCalledTimes(1))
    const calls = http.stub.calls("POST", "/market/buy")
    expect(calls).toHaveLength(1)
    expect(calls[0].json).toEqual({ market_id: 601, amount: 2 })
    expect(toastSpy).toHaveBeenCalledWith({
      title: "Bought 2 × Fizzy Tonic for 50 coins.",
      type: "success",
    })
    expect(cueSpy).not.toHaveBeenCalled()
    const keys = invalidateSpy.mock.calls.map(([filters]) =>
      JSON.stringify(filters)
    )
    expect(keys).toContain(JSON.stringify({ queryKey: qk.market }))
    expect(keys).toContain(JSON.stringify({ queryKey: qk.inventory }))
    expect(keys).toContain(JSON.stringify({ queryKey: qk.profile }))
    // Popover closes after a confirmed purchase; the close-up stays open.
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    expect(props.onClose).not.toHaveBeenCalled()
  })

  it("empties the listing: triggers the buyer robot cue and sold-out toast (C9)", async () => {
    const user = userEvent.setup()
    const crate = makeMarketListing({
      id: 603,
      user_id: 5,
      material_id: 105,
      material_name: "Fizzy Tonic",
      amount: 3,
      price: 25,
    })
    http.stub.on(
      "POST",
      "/market/buy",
      reply.json(makeBuyResponse({ material_id: 105, amount: 3 }))
    )
    const cueSpy = vi.spyOn(useGameStore.getState(), "startBuyerRobotCue")
    renderCloseUp({ market: defaultMarket({ market_list: [crate] }) })
    await user.click(buyTag(603))
    const dialog = buyDialog("Fizzy Tonic")
    const inc = within(dialog).getByRole("button", {
      name: "Increase buy amount",
    })
    await user.click(inc)
    await user.click(inc)
    expect(buyButton(dialog)).toHaveTextContent("Buy · 75 coins")
    await user.click(buyButton(dialog))

    await waitFor(() => expect(toastSpy).toHaveBeenCalledTimes(1))
    expect(cueSpy).toHaveBeenCalledTimes(1)
    expect(toastSpy).toHaveBeenCalledWith({
      title: "Sold out! The robot is hauling the empty crate away.",
      type: "info",
    })
    expect(useGameStore.getState().buyerCue.pending).toBe(1)
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
  })

  it("marks own listings (ghost tag + Yours) and disables buying them back with copy only", async () => {
    const user = userEvent.setup()
    const mine = makeMarketListing({
      id: 700,
      user_id: ME,
      username: "wren",
      material_id: 102,
      material_name: "Fizzy Tonic",
      amount: 4,
      price: 25,
    })
    renderCloseUp({
      market: defaultMarket({
        market_list: [TONIC, mine],
        market_slots_used: 2,
      }),
    })

    const ownTag = buyTag(700)
    expect(ownTag).toHaveAttribute("data-own", "true")
    expect(ownTag).toHaveAttribute("data-tone", "ghost")
    expect(ownTag).toHaveTextContent("Yours")
    expect(ownTag).toHaveAccessibleName(
      "Fizzy Tonic by You: 25 coins each, 4 available, your listing"
    )
    // Someone else's row carries no own marker.
    expect(buyTag(601)).not.toHaveAttribute("data-own")
    expect(buyTag(601)).not.toHaveTextContent("Yours")

    await user.click(ownTag)
    const dialog = buyDialog("Fizzy Tonic")
    expect(dialog).toHaveTextContent("Sold by You · 4 / 10 left")
    expect(dialog.querySelector('[data-part="own-marker"]')).toHaveTextContent(
      "Yours"
    )
    expect(
      within(dialog).getByText("That's your own crate. You can't buy it back.")
    ).toBeInTheDocument()
    expect(buyButton(dialog)).toBeDisabled()
    expect(buyAmountInput(dialog)).toBeDisabled()
    expect(
      within(dialog).queryByRole("button", { name: "Open chest" })
    ).toBeNull()
    expect(
      within(dialog).queryByRole("button", { name: "Open inventory" })
    ).toBeNull()
    expect(ownTag).toHaveAttribute("data-tone", "selected")
  })

  it("blocks on insufficient coins with the shortfall and Open chest recovery", async () => {
    const user = userEvent.setup()
    const { props } = renderCloseUp({
      profile: makeProfile({ id: ME, balance: 20 }),
    })
    await user.click(buyTag(601))
    const dialog = buyDialog("Fizzy Tonic")
    expect(
      within(dialog).getByText("Not enough coins in your chest.")
    ).toBeInTheDocument()
    expect(
      within(dialog).getByText("You need 5 more coins.")
    ).toBeInTheDocument()
    expect(buyButton(dialog)).toBeDisabled()
    expect(buyAmountInput(dialog)).toBeDisabled()
    expect(
      within(dialog).getByRole("button", { name: "Increase buy amount" })
    ).toBeDisabled()
    await user.click(within(dialog).getByRole("button", { name: "Open chest" }))
    expect(props.onOpenChest).toHaveBeenCalledTimes(1)
  })

  it("blocks when the shelves are full and offers Open inventory", async () => {
    const user = userEvent.setup()
    const fullShelves = Array.from({ length: 8 }, (_, i) =>
      makeSlotItem({
        slot_index: i + 1,
        material_id: 199,
        material_name: "Stone",
        amount: 10,
        capacity: 10,
      })
    )
    const { props } = renderCloseUp({
      inventory: defaultInventory({ slots: fullShelves }),
    })
    await user.click(buyTag(601))
    const dialog = buyDialog("Fizzy Tonic")
    expect(
      within(dialog).getByText(
        "Not enough room in your shelves — free a slot or upgrade one."
      )
    ).toBeInTheDocument()
    expect(buyButton(dialog)).toBeDisabled()
    await user.click(
      within(dialog).getByRole("button", { name: "Open inventory" })
    )
    expect(props.onOpenInventory).toHaveBeenCalledTimes(1)
  })

  it("caps the stepper to the purse and to the partial-slot shelf fit with an explanatory hint", async () => {
    const user = userEvent.setup()
    const { unmount } = renderCloseUp({
      profile: makeProfile({ id: ME, balance: 60 }),
    })
    await user.click(buyTag(601))
    let dialog = buyDialog("Fizzy Tonic")
    expect(
      within(dialog).getByText("Your coins cover up to 2 right now.")
    ).toBeInTheDocument()
    const inc = within(dialog).getByRole("button", {
      name: "Increase buy amount",
    })
    await user.click(inc)
    expect(buyButton(dialog)).toHaveTextContent("Buy · 50 coins")
    expect(inc).toBeDisabled()
    expect(buyButton(dialog)).toBeEnabled()
    unmount()

    // Only 2 units fit into the partial slot; no empty slots → shelf cap 2.
    renderCloseUp({
      inventory: defaultInventory({
        slots: [
          makeSlotItem({
            slot_index: 1,
            material_id: 102,
            material_name: "Fizzy Tonic",
            amount: 8,
            capacity: 10,
          }),
        ],
      }),
    })
    await user.click(buyTag(601))
    dialog = buyDialog("Fizzy Tonic")
    expect(
      within(dialog).getByText("Only 2 fit in your shelves right now.")
    ).toBeInTheDocument()
    expect(buyAmountInput(dialog)).toHaveValue("1")
    await user.click(
      within(dialog).getByRole("button", { name: "Increase buy amount" })
    )
    await user.click(
      within(dialog).getByRole("button", { name: "Increase buy amount" })
    )
    expect(buyAmountInput(dialog)).toHaveValue("2")
    expect(buyButton(dialog)).toBeEnabled()
  })

  it("shows Buying… while pending and sends only one request on double click", async () => {
    const user = userEvent.setup()
    http.stub.on(
      "POST",
      "/market/buy",
      reply.withDelay(reply.json(makeBuyResponse()), 25)
    )
    renderCloseUp()
    await user.click(buyTag(601))
    const dialog = buyDialog("Fizzy Tonic")
    const button = buyButton(dialog)
    await user.click(button)
    expect(button).toBeDisabled()
    expect(button).toHaveAttribute("aria-busy", "true")
    expect(button).toHaveTextContent("Buying…")
    fireEvent.click(button)
    fireEvent.click(button)
    await waitFor(() => expect(toastSpy).toHaveBeenCalledTimes(1))
    expect(http.stub.calls("POST", "/market/buy")).toHaveLength(1)
  })

  it("409 insufficient items with fewer left clamps the amount and explains", async () => {
    const user = userEvent.setup()
    http.stub.on("POST", "/market/buy", reply.error(409, "insufficient items"))
    // Fresh market data after the refetch: only 2 units remain on the crate.
    seedMarket({ market_list: [{ ...TONIC, amount: 2 }, DUST] })
    const cueSpy = vi.spyOn(useGameStore.getState(), "startBuyerRobotCue")
    renderCloseUp()
    await user.click(buyTag(601))
    const dialog = buyDialog("Fizzy Tonic")
    const inc = within(dialog).getByRole("button", {
      name: "Increase buy amount",
    })
    await user.click(inc)
    await user.click(inc)
    await user.click(buyButton(dialog))

    expect(
      await within(dialog).findByText("Only 2 left — amount adjusted.")
    ).toBeInTheDocument()
    expect(
      within(dialog).getByText(
        "We lowered the amount to what's still on the stall."
      )
    ).toBeInTheDocument()
    expect(buyButton(dialog)).toHaveTextContent("Buy · 50 coins")
    expect(buyButton(dialog)).toBeEnabled()
    expect(buyAmountInput(dialog)).toHaveValue("2")
    expect(cueSpy).not.toHaveBeenCalled()
    expect(toastSpy).not.toHaveBeenCalled()
    expect(http.stub.calls("POST", "/market/buy")).toHaveLength(1)
  })

  it("409 insufficient items with the crate gone shows sold out and cues the robot", async () => {
    const user = userEvent.setup()
    http.stub.on("POST", "/market/buy", reply.error(409, "insufficient items"))
    seedMarket({ market_list: [] })
    const cueSpy = vi.spyOn(useGameStore.getState(), "startBuyerRobotCue")
    renderCloseUp()
    await user.click(buyTag(601))
    const dialog = buyDialog("Fizzy Tonic")
    await user.click(buyButton(dialog))

    expect(
      await within(dialog).findByText("That crate just sold out.")
    ).toBeInTheDocument()
    expect(
      within(dialog).getByText("Someone grabbed those before you.")
    ).toBeInTheDocument()
    expect(cueSpy).toHaveBeenCalledTimes(1)
    expect(buyButton(dialog)).toBeDisabled()
    expect(buyAmountInput(dialog)).toBeDisabled()
    expect(toastSpy).not.toHaveBeenCalled()
    expect(http.stub.calls("POST", "/market/buy")).toHaveLength(1)
  })

  it("maps 409 inventory full and 409 insufficient balance to human alerts with recovery", async () => {
    const user = userEvent.setup()
    http.stub.on("POST", "/market/buy", [
      reply.error(409, "inventory full"),
      reply.error(409, "insufficient balance"),
    ])
    const { props } = renderCloseUp()
    await user.click(buyTag(601))
    const dialog = buyDialog("Fizzy Tonic")

    await user.click(buyButton(dialog))
    expect(
      await within(dialog).findByText(
        "Your shelves are full — make room and try again."
      )
    ).toBeInTheDocument()
    expect(
      within(dialog).getByText("Sell something or unlock a shelf.")
    ).toBeInTheDocument()
    expect(buyButton(dialog)).toBeEnabled()
    await user.click(
      within(dialog).getByRole("button", { name: "Open inventory" })
    )
    expect(props.onOpenInventory).toHaveBeenCalledTimes(1)

    await user.click(buyButton(dialog))
    expect(
      await within(dialog).findByText("Not enough coins in your chest.")
    ).toBeInTheDocument()
    expect(buyButton(dialog)).toBeEnabled()
    await user.click(within(dialog).getByRole("button", { name: "Open chest" }))
    expect(props.onOpenChest).toHaveBeenCalledTimes(1)
    expect(http.stub.calls("POST", "/market/buy")).toHaveLength(2)
  })

  it("resolves an unknown (offline) outcome that emptied the crate from fresh state + cues the robot", async () => {
    const user = userEvent.setup()
    http.stub.on("POST", "/market/buy", reply.networkError())
    seedMarket({ market_list: [DUST] })
    const cueSpy = vi.spyOn(useGameStore.getState(), "startBuyerRobotCue")
    renderCloseUp()
    await user.click(buyTag(601))
    await user.click(buyButton(buyDialog("Fizzy Tonic")))

    await waitFor(() => expect(toastSpy).toHaveBeenCalledTimes(1))
    expect(cueSpy).toHaveBeenCalledTimes(1)
    expect(toastSpy).toHaveBeenCalledWith({
      title: "Sold out! The robot is hauling the empty crate away.",
      type: "info",
    })
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    // Never blind-retried.
    expect(http.stub.calls("POST", "/market/buy")).toHaveLength(1)
  })

  it("resolves an unknown (offline) outcome that went through with a partial quantity", async () => {
    const user = userEvent.setup()
    http.stub.on("POST", "/market/buy", reply.networkError())
    // Fresh market: Glowing Dust dropped 10 → 9 (exactly the 1 unit bought).
    seedMarket({ market_list: [{ ...DUST, amount: 9 }] })
    const cueSpy = vi.spyOn(useGameStore.getState(), "startBuyerRobotCue")
    renderCloseUp({ market: defaultMarket({ market_list: [DUST] }) })
    await user.click(buyTag(602))
    await user.click(buyButton(buyDialog("Glowing Dust")))

    await waitFor(() => expect(toastSpy).toHaveBeenCalledTimes(1))
    expect(toastSpy).toHaveBeenCalledWith({
      title: "Bought 1 × Glowing Dust for 40 coins.",
      type: "success",
    })
    expect(cueSpy).not.toHaveBeenCalled()
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    expect(http.stub.calls("POST", "/market/buy")).toHaveLength(1)
  })

  it("keeps the popover with offline copy when an unknown outcome did not buy", async () => {
    const user = userEvent.setup()
    http.stub.on("POST", "/market/buy", reply.networkError())
    // Fresh market still shows the untouched crate (3 left).
    seedMarket({ market_list: [TONIC, DUST] })
    renderCloseUp()
    await user.click(buyTag(601))
    const dialog = buyDialog("Fizzy Tonic")
    await user.click(buyButton(dialog))

    expect(
      await within(dialog).findByText(
        "The workshop is offline. We'll reconnect when we can."
      )
    ).toBeInTheDocument()
    expect(
      within(dialog).getByText(
        "Your purchase didn't go through. Check your chest and try again."
      )
    ).toBeInTheDocument()
    expect(buyButton(dialog)).toBeEnabled()
    expect(http.stub.calls("POST", "/market/buy")).toHaveLength(1)
    expect(
      screen.getByRole("dialog", { name: "Buy Fizzy Tonic" })
    ).toBeInTheDocument()
  })
})

/* -------------------------------------------------------------------------- */
/* SELL popover                                                               */
/* -------------------------------------------------------------------------- */

describe("WorldMarketCloseUp — SELL popover", () => {
  it("mirrors SellTab: price, Workshop note, helper, stepper, Max, POST + toast, stays open with amount reset", async () => {
    const user = userEvent.setup()
    http.stub.on(
      "POST",
      "/market/set-for-sell",
      reply.json(makeSetForSellResponse())
    )
    const invalidateSpy = vi.spyOn(client, "invalidateQueries")
    renderCloseUp()
    // Default tray order: Fizzy Tonic (102) then Glowing Dust (101).
    await user.click(sellTag(101))
    const dialog = sellDialog("Glowing Dust")
    expect(dialog).toHaveAttribute("data-slot", "world-popover")
    expect(dialog).toHaveFocus()
    expect(within(dialog).getByText("Owned: 4")).toBeInTheDocument()
    expect(within(dialog).queryByText(/Your listing:/)).toBeNull()
    expect(
      within(dialog).getByText(
        "Unit price: 40 coins · You'll receive 40 coins when sold."
      )
    ).toBeInTheDocument()
    expect(
      within(dialog).getByText(
        "The Workshop buyer collects unsold listings after about 20 seconds."
      )
    ).toBeInTheDocument()
    expect(
      within(dialog).getByText("Uses 1 of 6 free stall spaces.")
    ).toBeInTheDocument()
    expect(
      within(dialog).getByText("You can list up to 4 right now.")
    ).toBeInTheDocument()
    expect(listButton(dialog)).toBeEnabled()
    expect(sellAmountInput(dialog)).toHaveValue("1")

    const inc = within(dialog).getByRole("button", {
      name: "Increase sell amount",
    })
    await user.click(inc)
    await user.click(inc)
    await user.click(inc)
    expect(sellAmountInput(dialog)).toHaveValue("4")
    expect(inc).toBeDisabled()
    expect(
      within(dialog).getByText(
        "Unit price: 40 coins · You'll receive 160 coins when sold."
      )
    ).toBeInTheDocument()
    // Already at the cap → Max is disabled.
    expect(within(dialog).getByRole("button", { name: "Max" })).toBeDisabled()

    await user.click(listButton(dialog))
    await waitFor(() => expect(toastSpy).toHaveBeenCalledTimes(1))
    const calls = http.stub.calls("POST", "/market/set-for-sell")
    expect(calls).toHaveLength(1)
    expect(calls[0].json).toEqual({ material_id: 101, amount: 4 })
    expect(toastSpy).toHaveBeenCalledWith({
      title: "Listed for sale!",
      description: "Listed 4 × Glowing Dust at 40 coins each.",
      type: "success",
    })
    // Popover stays open, draft amount resets to 1.
    expect(sellDialog("Glowing Dust")).toBeInTheDocument()
    expect(sellAmountInput(dialog)).toHaveValue("1")
    const keys = invalidateSpy.mock.calls.map(([filters]) =>
      JSON.stringify(filters)
    )
    expect(keys).toContain(JSON.stringify({ queryKey: qk.market }))
    expect(keys).toContain(JSON.stringify({ queryKey: qk.inventory }))
    // SELL popover anchor sits beside the material's vessel (index 1).
    expect(
      document.querySelector(`[data-world-spot="${sellPopoverPointId(1)}"]`)
    ).not.toBeNull()
    expect(latestPoints()[sellPopoverPointId(1)]).toEqual(
      liftY(marketSellItemWorldPositions(2)[1], 0.08)
    )
  })

  it("Max jumps to the sell cap and merges into an existing listing without using a new space", async () => {
    const user = userEvent.setup()
    const mine = makeMarketListing({
      id: 700,
      user_id: ME,
      username: "wren",
      material_id: 102,
      material_name: "Fizzy Tonic",
      amount: 4,
      price: 25,
    })
    renderCloseUp({
      market: defaultMarket({
        market_list: [TONIC, DUST, mine],
        market_slots_used: 5,
      }),
    })
    expect(sellTag(102)).toHaveTextContent("Listed 4/10")
    expect(sellTag(102)).toHaveAttribute("data-listed", "4")
    expect(sellTag(102)).toHaveAccessibleName(
      "Fizzy Tonic, owned 7, unit price 25 coins, listed 4 of 10"
    )

    await user.click(sellTag(102))
    const dialog = sellDialog("Fizzy Tonic")
    expect(within(dialog).getByText("Owned: 7")).toBeInTheDocument()
    expect(within(dialog).getByText("Your listing: 4 / 10")).toBeInTheDocument()
    expect(
      within(dialog).getByText("Adds to your listing (4/10).")
    ).toBeInTheDocument()
    expect(within(dialog).queryByText(/Uses 1 of/)).toBeNull()
    expect(
      within(dialog).getByText("You can list up to 6 right now.")
    ).toBeInTheDocument()

    await user.click(within(dialog).getByRole("button", { name: "Max" }))
    expect(sellAmountInput(dialog)).toHaveValue("6")
    expect(within(dialog).getByRole("button", { name: "Max" })).toBeDisabled()
    expect(
      within(dialog).getByText(
        "Unit price: 25 coins · You'll receive 150 coins when sold."
      )
    ).toBeInTheDocument()
  })

  it("uses material_price over a legacy market_list going price, on the tag and in the popover", async () => {
    const user = userEvent.setup()
    const slots = [
      makeSlotItem({
        slot_index: 1,
        material_id: 101,
        material_name: "Glowing Dust",
        amount: 4,
        material_price: 77,
      }),
    ]
    // Legacy stall row for the same material at a very different price: the
    // material's own material_price (77) must win.
    const market = defaultMarket({
      market_list: [
        makeAdminMarketListing({
          id: 650,
          material_id: 101,
          material_name: "Glowing Dust",
          price: 999,
          material_price: 999,
          amount: 2,
        }),
      ],
      market_slots_used: 1,
    })
    renderCloseUp({
      market,
      inventory: defaultInventory({ slots }),
    })
    expect(sellTag(101)).toHaveTextContent("×4")
    expect(sellTag(101)).toHaveTextContent("77 coins")
    expect(sellTag(101)).not.toHaveTextContent("999")

    await user.click(sellTag(101))
    const dialog = sellDialog("Glowing Dust")
    expect(
      within(dialog).getByText(
        "Unit price: 77 coins · You'll receive 77 coins when sold."
      )
    ).toBeInTheDocument()
    expect(dialog).not.toHaveTextContent("999")
    await user.click(
      within(dialog).getByRole("button", { name: "Increase sell amount" })
    )
    expect(
      within(dialog).getByText(
        "Unit price: 77 coins · You'll receive 154 coins when sold."
      )
    ).toBeInTheDocument()
  })

  it("never invents a price: legacy slots fall back to a market row or show the going-price copy", async () => {
    const user = userEvent.setup()
    const slots = [
      makeSlotItem({
        slot_index: 1,
        material_id: 101,
        material_name: "Glowing Dust",
        amount: 4,
        material_price: 0,
      }),
      makeSlotItem({
        slot_index: 2,
        material_id: 102,
        material_name: "Fizzy Tonic",
        amount: 7,
        material_price: 0,
      }),
    ]
    const market = defaultMarket({
      market_list: [
        makeMarketListing({
          id: 660,
          user_id: 5,
          material_id: 102,
          material_name: "Fizzy Tonic",
          price: 25,
        }),
      ],
      market_slots_used: 1,
    })
    renderCloseUp({ market, inventory: defaultInventory({ slots }) })
    // Tag price is only shown when material_price > 0.
    expect(sellTag(101)).toHaveTextContent("×4")
    expect(sellTag(101)).not.toHaveTextContent("coins")
    expect(sellTag(102)).not.toHaveTextContent("coins")

    await user.click(sellTag(101))
    let dialog = sellDialog("Glowing Dust")
    expect(
      within(dialog).getByText(
        "Sells at the stall's going price when a buyer purchases."
      )
    ).toBeInTheDocument()
    expect(within(dialog).queryByText(/Unit price:/)).toBeNull()
    expect(
      within(dialog).getByText(
        "The Workshop buyer collects unsold listings after about 20 seconds."
      )
    ).toBeInTheDocument()

    // 102 has a legacy market row → that row's price is the fallback.
    await user.click(sellTag(102))
    dialog = sellDialog("Fizzy Tonic")
    expect(
      within(dialog).getByText(
        "Unit price: 25 coins · You'll receive 25 coins when sold."
      )
    ).toBeInTheDocument()
    expect(http.stub.calls("POST", "/market/set-for-sell")).toHaveLength(0)
  })

  it("blocks a new listing on a full stall and offers Expand stall → onOpenUpgrade({kind:'market'})", async () => {
    const user = userEvent.setup()
    const others = Array.from({ length: 10 }, (_, i) =>
      makeMarketListing({
        id: 800 + i,
        user_id: 5,
        material_id: 102,
        material_name: "Fizzy Tonic",
      })
    )
    const { props } = renderCloseUp({
      market: defaultMarket({
        market_list: others,
        market_slots_used: 10,
        market_slots_total: 10,
        market_expansion_cost: 500,
      }),
    })
    await user.click(sellTag(101))
    const dialog = sellDialog("Glowing Dust")
    expect(
      within(dialog).getByText("Your stall is full (10 of 10).")
    ).toBeInTheDocument()
    expect(
      within(dialog).getByText(
        "Sell out a listing to free a space, or expand your stall."
      )
    ).toBeInTheDocument()
    expect(listButton(dialog)).toBeDisabled()
    expect(within(dialog).queryByText(/free stall spaces/)).toBeNull()
    const expand = within(dialog).getByRole("button", {
      name: "Expand stall +10 spaces — 500 coins",
    })
    expect(expand.className).toContain("min-h-11")
    await user.click(expand)
    expect(props.onOpenUpgrade).toHaveBeenCalledTimes(1)
    expect(props.onOpenUpgrade).toHaveBeenCalledWith({ kind: "market" })
  })

  it("hides Expand when fully expanded (20/20) and still lets the player add to an existing listing", async () => {
    const user = userEvent.setup()
    const mine = makeMarketListing({
      id: 700,
      user_id: ME,
      material_id: 102,
      material_name: "Fizzy Tonic",
      amount: 4,
    })
    const others = Array.from({ length: 5 }, (_, i) =>
      makeMarketListing({
        id: 800 + i,
        user_id: 5,
        material_id: 103,
        material_name: "Brew",
      })
    )
    renderCloseUp({
      market: defaultMarket({
        market_list: [...others, mine],
        market_slots_used: 20,
        market_slots_total: 20,
        market_expansion_cost: null,
      }),
    })
    // Maxed stall → no in-world Expansion tag at all.
    expect(document.querySelector('[data-part="market-expand-tag"]')).toBeNull()

    await user.click(sellTag(101))
    let dialog = sellDialog("Glowing Dust")
    expect(
      within(dialog).getByText("Your stall is full (20 of 20).")
    ).toBeInTheDocument()
    expect(
      within(dialog).getByText(
        "Stall fully expanded — sell out a listing to free a space, or add to an existing listing."
      )
    ).toBeInTheDocument()
    expect(
      within(dialog).queryByRole("button", { name: /Expand stall/ })
    ).toBeNull()
    expect(listButton(dialog)).toBeDisabled()

    await user.click(sellTag(102))
    dialog = sellDialog("Fizzy Tonic")
    expect(within(dialog).queryByText(/Your stall is full/)).toBeNull()
    expect(
      within(dialog).getByText("Adds to your listing (4/10).")
    ).toBeInTheDocument()
    expect(listButton(dialog)).toBeEnabled()
  })

  it("blocks when the existing listing already holds 10 units (listing full)", async () => {
    const user = userEvent.setup()
    const mine = makeMarketListing({
      id: 700,
      user_id: ME,
      material_id: 102,
      material_name: "Fizzy Tonic",
      amount: 10,
    })
    renderCloseUp({
      market: defaultMarket({ market_list: [mine], market_slots_used: 1 }),
    })
    await user.click(sellTag(102))
    const dialog = sellDialog("Fizzy Tonic")
    expect(
      within(dialog).getByText("Your listing for Fizzy Tonic is full (10/10).")
    ).toBeInTheDocument()
    expect(
      within(dialog).getByText("Your listing: 10 / 10")
    ).toBeInTheDocument()
    expect(
      within(dialog).getByText("Unit price: 25 coins.")
    ).toBeInTheDocument()
    expect(listButton(dialog)).toBeDisabled()
    expect(sellAmountInput(dialog)).toBeDisabled()
    expect(within(dialog).getByRole("button", { name: "Max" })).toBeDisabled()
    expect(within(dialog).queryByText(/Adds to your listing/)).toBeNull()
    expect(within(dialog).queryByText(/free stall spaces/)).toBeNull()
  })

  it("maps server errors to human copy and re-enables the button", async () => {
    const user = userEvent.setup()
    http.stub.on("POST", "/market/set-for-sell", [
      reply.error(409, "listing limit reached"),
      reply.error(409, "insufficient items"),
      reply.error(409, "insufficient balance"),
    ])
    renderCloseUp({ tab: "sell", materialId: 101 })
    const dialog = sellDialog("Glowing Dust")

    await user.click(listButton(dialog))
    expect(
      await within(dialog).findByText(
        "This listing is full — it holds up to 10."
      )
    ).toBeInTheDocument()
    expect(
      within(dialog).getByText("Each listing holds up to 10 units.")
    ).toBeInTheDocument()
    expect(listButton(dialog)).toBeEnabled()

    await user.click(listButton(dialog))
    expect(
      await within(dialog).findByText(
        "Your shelves changed — you don't have that many to sell."
      )
    ).toBeInTheDocument()
    expect(listButton(dialog)).toBeEnabled()

    await user.click(listButton(dialog))
    expect(
      await within(dialog).findByText("Not enough coins in your chest.")
    ).toBeInTheDocument()
    expect(listButton(dialog)).toBeEnabled()
    expect(http.stub.calls("POST", "/market/set-for-sell")).toHaveLength(3)
  })

  it("409 no free market spaces maps to the refreshed stall-full alert with Expand", async () => {
    const user = userEvent.setup()
    http.stub.on(
      "POST",
      "/market/set-for-sell",
      reply.error(409, "no free market spaces")
    )
    // Local data was stale (4 of 10); the refetched market shows the stall full.
    seedMarket({
      market_list: Array.from({ length: 10 }, (_, i) =>
        makeMarketListing({
          id: 800 + i,
          material_id: 102,
          material_name: "Fizzy Tonic",
        })
      ),
      market_slots_used: 10,
      market_slots_total: 10,
      market_expansion_cost: 500,
    })
    const { props } = renderCloseUp({ tab: "sell", materialId: 101 })
    const dialog = sellDialog("Glowing Dust")
    await user.click(listButton(dialog))

    expect(
      await within(dialog).findByText("Your stall is full (10 of 10).")
    ).toBeInTheDocument()
    expect(
      within(dialog).getByText(
        "Sell out a listing to free a space, or expand your stall."
      )
    ).toBeInTheDocument()
    await user.click(
      within(dialog).getByRole("button", {
        name: "Expand stall +10 spaces — 500 coins",
      })
    )
    expect(props.onOpenUpgrade).toHaveBeenCalledTimes(1)
    expect(props.onOpenUpgrade).toHaveBeenCalledWith({ kind: "market" })
    expect(http.stub.calls("POST", "/market/set-for-sell")).toHaveLength(1)
  })

  it("resolves an unknown (offline) listing outcome from fresh market state without blind-retrying", async () => {
    const user = userEvent.setup()
    http.stub.on("POST", "/market/set-for-sell", reply.networkError())
    // The listing actually went through: fresh market shows own listing +4.
    seedMarket({
      market_list: [
        TONIC,
        DUST,
        makeMarketListing({
          id: 700,
          user_id: ME,
          material_id: 101,
          material_name: "Glowing Dust",
          amount: 4,
        }),
      ],
      market_slots_used: 5,
    })
    renderCloseUp({ tab: "sell", materialId: 101 })
    const dialog = sellDialog("Glowing Dust")
    await user.click(within(dialog).getByRole("button", { name: "Max" }))
    expect(sellAmountInput(dialog)).toHaveValue("4")
    await user.click(listButton(dialog))

    await waitFor(() => expect(toastSpy).toHaveBeenCalledTimes(1))
    expect(toastSpy).toHaveBeenCalledWith({
      title: "Listed for sale!",
      description: "Listed 4 × Glowing Dust at 40 coins each.",
      type: "success",
    })
    expect(http.stub.calls("POST", "/market/set-for-sell")).toHaveLength(1)
    expect(sellAmountInput(dialog)).toHaveValue("1")
    expect(sellDialog("Glowing Dust")).toBeInTheDocument()
    expect(dialog.querySelector('[data-slot="sell-error"]')).toBeNull()
  })

  it("keeps the offline copy when an unknown listing outcome did not go through", async () => {
    const user = userEvent.setup()
    http.stub.on("POST", "/market/set-for-sell", reply.networkError())
    // Fresh market unchanged: no own listing appeared.
    seedMarket({ market_list: [TONIC, DUST] })
    renderCloseUp({ tab: "sell", materialId: 101 })
    const dialog = sellDialog("Glowing Dust")
    await user.click(listButton(dialog))

    expect(
      await within(dialog).findByText(
        "The workshop is offline. We'll reconnect when we can."
      )
    ).toBeInTheDocument()
    expect(
      within(dialog).getByText("Checking what happened to your listing…")
    ).toBeInTheDocument()
    expect(listButton(dialog)).toBeEnabled()
    expect(http.stub.calls("POST", "/market/set-for-sell")).toHaveLength(1)
    expect(toastSpy).not.toHaveBeenCalled()
  })

  it("shows Listing… while pending and sends only one request on double click", async () => {
    const user = userEvent.setup()
    http.stub.on(
      "POST",
      "/market/set-for-sell",
      reply.withDelay(reply.json(makeSetForSellResponse()), 25)
    )
    renderCloseUp({ tab: "sell", materialId: 101 })
    const dialog = sellDialog("Glowing Dust")
    const button = listButton(dialog)
    await user.click(button)
    expect(button).toBeDisabled()
    expect(button).toHaveAttribute("aria-busy", "true")
    expect(button).toHaveTextContent("Listing…")
    fireEvent.click(button)
    fireEvent.click(button)
    await waitFor(() => expect(toastSpy).toHaveBeenCalledTimes(1))
    expect(http.stub.calls("POST", "/market/set-for-sell")).toHaveLength(1)
  })
})

/* -------------------------------------------------------------------------- */
/* Focus, prefill & notices                                                   */
/* -------------------------------------------------------------------------- */

describe("WorldMarketCloseUp — focus, prefill & notices", () => {
  it("dims the non-focused group, keeps its tags clickable and switches focus on click", async () => {
    const user = userEvent.setup()
    renderCloseUp({ tab: "buy" })
    // tab="buy": SELL tags are dimmed but still real, enabled buttons.
    for (const tag of sellTags()) {
      expect(tag).toHaveAttribute("data-dimmed", "true")
      expect(tag.className).toContain("opacity-50")
      expect(tag).toBeEnabled()
    }
    for (const tag of buyTags()) {
      expect(tag).not.toHaveAttribute("data-dimmed")
      expect(tag.className).not.toContain("opacity-50")
    }

    // Clicking a SELL tag switches focus to SELL and opens its popover.
    await user.click(sellTag(101))
    expect(sellDialog("Glowing Dust")).toBeInTheDocument()
    expect(root()).toHaveAttribute("data-focus", "sell")
    expect(sellTag(101)).toHaveAttribute("data-tone", "selected")
    expect(sellTag(101)).not.toHaveAttribute("data-dimmed")
    for (const tag of buyTags()) {
      expect(tag).toHaveAttribute("data-dimmed", "true")
    }
    expect(sellTag(102)).not.toHaveAttribute("data-dimmed")

    // Clicking a BUY tag (even dimmed) switches focus back to BUY.
    await user.click(buyTag(601))
    expect(buyDialog("Fizzy Tonic")).toBeInTheDocument()
    expect(screen.getAllByRole("dialog")).toHaveLength(1)
    expect(root()).toHaveAttribute("data-focus", "buy")
    expect(buyTag(601)).not.toHaveAttribute("data-dimmed")
    for (const tag of sellTags()) {
      expect(tag).toHaveAttribute("data-dimmed", "true")
    }
  })

  it('honours tab="sell" as the initial focus without a materialId', () => {
    renderCloseUp({ tab: "sell" })
    for (const tag of buyTags()) {
      expect(tag).toHaveAttribute("data-dimmed", "true")
      expect(tag).toBeEnabled()
    }
    for (const tag of sellTags()) {
      expect(tag).not.toHaveAttribute("data-dimmed")
    }
    expect(screen.queryByRole("dialog")).toBeNull()
  })

  it("auto-opens the prefill material's SELL popover and follows materialId changes", async () => {
    const user = userEvent.setup()
    const { props, rerender } = renderCloseUp({
      tab: "buy",
      materialId: 101,
    })
    const dialog = sellDialog("Glowing Dust")
    expect(dialog).toHaveFocus()
    expect(root()).toHaveAttribute("data-focus", "sell")
    expect(sellTag(101)).toHaveAttribute("aria-pressed", "true")
    expect(sellTag(101)).toHaveAttribute("data-tone", "selected")
    // Prefill focuses SELL → BUY tags are dimmed.
    for (const tag of buyTags()) {
      expect(tag).toHaveAttribute("data-dimmed", "true")
    }

    // A new materialId switches the open popover.
    rerender(ui({ ...props, materialId: 102 }))
    expect(sellDialog("Fizzy Tonic")).toBeInTheDocument()
    expect(screen.getAllByRole("dialog")).toHaveLength(1)
    expect(sellTag(102)).toHaveAttribute("aria-pressed", "true")
    expect(sellTag(101)).toHaveAttribute("aria-pressed", "false")

    // Closing the popover and re-rendering with the same prefill never re-opens it.
    await user.click(
      within(sellDialog("Fizzy Tonic")).getByRole("button", {
        name: "Close Fizzy Tonic",
      })
    )
    expect(screen.queryByRole("dialog")).toBeNull()
    rerender(
      ui({
        ...props,
        materialId: 102,
        profile: makeProfile({ id: ME, balance: 500 }),
      })
    )
    expect(screen.queryByRole("dialog")).toBeNull()
    expect(sellTag(102)).toHaveAttribute("aria-pressed", "false")
    // Clicking a tag after the prefill was closed keeps working.
    await user.click(sellTag(102))
    expect(sellDialog("Fizzy Tonic")).toBeInTheDocument()
  })

  it("shows a no-stock notice at the SELL table centre when the prefill material is not owned, keeping own listings visible", async () => {
    const user = userEvent.setup()
    const mine = makeMarketListing({
      id: 700,
      user_id: ME,
      username: "wren",
      material_id: 101,
      material_name: "Glowing Dust",
      amount: 3,
      price: 40,
    })
    const { props } = renderCloseUp({
      tab: "sell",
      materialId: 101,
      market: defaultMarket({
        market_list: [DUST, mine],
        market_slots_used: 2,
      }),
      inventory: defaultInventory({ slots: makeSlots(10, 0) }),
    })

    // No popover, no crash: a compact anchored notice near the side table.
    expect(screen.queryByRole("dialog")).toBeNull()
    const notice = document.querySelector<HTMLElement>(
      '[data-part="market-no-stock"]'
    )!
    expect(notice).toHaveTextContent("You have no Glowing Dust to sell.")
    expect(within(notice).getByRole("status")).toHaveTextContent(
      "You have no Glowing Dust to sell."
    )
    expect(
      notice.closest('[data-world-spot="market-sell-table"]')
    ).not.toBeNull()
    expect(latestPoints()[MARKET_POINTS.sellTable]).toEqual([
      MARKET_SELL_TABLE.center[0],
      SELL_TABLE_NOTICE_Y,
      MARKET_SELL_TABLE.center[2],
    ])
    // The specific notice replaces the generic empty-tray copy.
    expect(
      screen.queryByText("Nothing to sell yet — brew or buy something first.")
    ).toBeNull()

    await user.click(
      within(notice).getByRole("button", { name: "Open shelves" })
    )
    expect(props.onOpenInventory).toHaveBeenCalledTimes(1)

    // Own active listings stay visible on the BUY shelf with the "Yours" marker.
    const ownTag = buyTag(700)
    expect(ownTag).toHaveAttribute("data-own", "true")
    expect(ownTag).toHaveTextContent("Yours")
    expect(ownTag).toHaveAccessibleName(
      "Glowing Dust by You: 40 coins each, 3 available, your listing"
    )
    expect(sellTags()).toHaveLength(0)
  })

  it("falls back to a neutral no-stock notice for an unknown material id", () => {
    renderCloseUp({
      tab: "sell",
      materialId: 999,
      inventory: defaultInventory({ slots: makeSlots(10, 0) }),
    })
    const notice = document.querySelector<HTMLElement>(
      '[data-part="market-no-stock"]'
    )!
    expect(notice).toHaveTextContent(
      "You have no stock of that material to sell."
    )
    expect(screen.queryByRole("dialog")).toBeNull()
  })

  it("keeps the open SELL popover while the material stays in the tray, then closes it cleanly when the last stock is listed", async () => {
    const user = userEvent.setup()
    const mineFor = (amount: number) =>
      makeMarketListing({
        id: 700,
        user_id: ME,
        username: "wren",
        material_id: 101,
        material_name: "Glowing Dust",
        amount,
        price: 40,
      })
    const { props, rerender } = renderCloseUp({
      tab: "sell",
      materialId: 101,
    })
    const dialog = sellDialog("Glowing Dust")
    expect(within(dialog).getByText("Owned: 4")).toBeInTheDocument()
    // Draft bumped to 2 by the player before the shelves refresh.
    await user.click(
      within(dialog).getByRole("button", { name: "Increase sell amount" })
    )
    expect(sellAmountInput(dialog)).toHaveValue("2")

    // After listing 2 units the material is still in the tray (2 left): the
    // same popover stays open, keeps its draft and reflects the fresh state.
    const slotsAfterPartial = makeSlots(10, 1).map((slot) =>
      slot.material_id === 101 ? { ...slot, amount: 2 } : slot
    )
    rerender(
      ui({
        ...props,
        market: defaultMarket({
          market_list: [TONIC, DUST, mineFor(2)],
          market_slots_used: 5,
        }),
        inventory: defaultInventory({ slots: slotsAfterPartial }),
      })
    )
    const stillOpen = sellDialog("Glowing Dust")
    expect(stillOpen).toBeInTheDocument()
    expect(sellAmountInput(stillOpen)).toHaveValue("2")
    expect(within(stillOpen).getByText("Owned: 2")).toBeInTheDocument()
    expect(
      within(stillOpen).getByText("Your listing: 2 / 10")
    ).toBeInTheDocument()
    expect(
      within(stillOpen).getByText("Adds to your listing (2/10).")
    ).toBeInTheDocument()
    expect(sellTag(101)).toHaveTextContent("×2")
    expect(sellTag(101)).toHaveTextContent("Listed 2/10")

    // After listing the last stack the tray loses the item: the popover
    // closes in place, the generic empty-tray pill appears and the own
    // listing stays visible on the BUY shelf with "Yours".
    rerender(
      ui({
        ...props,
        market: defaultMarket({
          market_list: [DUST, mineFor(4)],
          market_slots_used: 2,
        }),
        inventory: defaultInventory({ slots: makeSlots(10, 0) }),
      })
    )
    expect(screen.queryByRole("dialog")).toBeNull()
    expect(sellTags()).toHaveLength(0)
    expect(
      document.querySelector('[data-part="market-sell-empty"]')
    ).toHaveTextContent("Nothing to sell yet — brew or buy something first.")
    expect(buyTag(700)).toHaveAttribute("data-own", "true")
    expect(buyTag(700)).toHaveTextContent("Yours")
  })

  it("defers the prefill until the shelves are loaded and never applies it to a null inventory", () => {
    const props = baseProps({ tab: "sell", materialId: 101, inventory: null })
    const { rerender } = renderCloseUp({ ...props })
    expect(screen.queryByRole("dialog")).toBeNull()
    expect(screen.getByText("Opening your shelves…")).toBeInTheDocument()
    expect(root()).toHaveAttribute("data-state", "loading")
    expect(document.querySelector('[data-part="market-no-stock"]')).toBeNull()

    rerender(ui({ ...props, inventory: defaultInventory() }))
    const dialog = sellDialog("Glowing Dust")
    expect(dialog).toHaveFocus()
    expect(root()).toHaveAttribute("data-state", "open")
    expect(screen.queryByText("Opening your shelves…")).toBeNull()
  })
})

/* -------------------------------------------------------------------------- */
/* Empty / loading states                                                     */
/* -------------------------------------------------------------------------- */

describe("WorldMarketCloseUp — empty / loading states", () => {
  it("treats a null market_list as empty and anchors the empty-stall pill at the shelf centre", () => {
    renderCloseUp({
      market: makeMarketExport({
        market_list: null,
        market_slots_used: 0,
        market_slots_total: 10,
        market_expansion_cost: 500,
      }),
    })
    expect(screen.queryByRole("dialog")).toBeNull()
    const pill = document.querySelector<HTMLElement>(
      '[data-part="market-buy-empty"]'
    )!
    expect(pill).toHaveTextContent(
      "The stall is empty — be the first to list a brew."
    )
    expect(pill.closest('[data-world-spot="market-shelf"]')).not.toBeNull()
    expect(latestPoints()[MARKET_POINTS.shelf]).toEqual(marketShelfCenter())
    expect(buyTags()).toHaveLength(0)
    expect(root()).toHaveAttribute("data-state", "open")
    // SELL side still works normally.
    expect(sellTags()).toHaveLength(2)
  })

  it("shows the loading pill while market is null/undefined instead of an empty stall", () => {
    const { rerender, props } = renderCloseUp({ market: null })
    expect(
      document.querySelector('[data-part="market-buy-loading"]')
    ).toHaveTextContent("Opening the market…")
    expect(document.querySelector('[data-part="market-buy-empty"]')).toBeNull()
    expect(root()).toHaveAttribute("data-state", "loading")
    // No expand tag while the market is not loaded.
    expect(document.querySelector('[data-part="market-expand-tag"]')).toBeNull()

    rerender(ui({ ...props, market: undefined }))
    expect(
      document.querySelector('[data-part="market-buy-loading"]')
    ).toHaveTextContent("Opening the market…")
  })

  it("shows the empty SELL tray pill at the table centre with Open shelves recovery", async () => {
    const user = userEvent.setup()
    const { props } = renderCloseUp({
      inventory: defaultInventory({ slots: makeSlots(10, 0) }),
    })
    const cluster = document.querySelector<HTMLElement>(
      '[data-part="market-sell-empty"]'
    )!
    expect(cluster).toHaveTextContent(
      "Nothing to sell yet — brew or buy something first."
    )
    expect(
      cluster.closest('[data-world-spot="market-sell-table"]')
    ).not.toBeNull()
    expect(sellTags()).toHaveLength(0)
    await user.click(
      within(cluster).getByRole("button", { name: "Open shelves" })
    )
    expect(props.onOpenInventory).toHaveBeenCalledTimes(1)
    // BUY shelf unaffected.
    expect(buyTags()).toHaveLength(2)
  })

  it("omits Open shelves when no onOpenInventory handler is wired", () => {
    renderCloseUp({
      inventory: defaultInventory({ slots: makeSlots(10, 0) }),
      onOpenInventory: undefined,
    })
    const cluster = document.querySelector<HTMLElement>(
      '[data-part="market-sell-empty"]'
    )!
    expect(cluster).toHaveTextContent("Nothing to sell yet")
    expect(
      within(cluster).queryByRole("button", { name: "Open shelves" })
    ).toBeNull()
  })

  it("keeps own listings visible on the BUY shelf when the SELL tray is empty", async () => {
    const user = userEvent.setup()
    const mine = makeMarketListing({
      id: 700,
      user_id: ME,
      username: "wren",
      material_id: 101,
      material_name: "Glowing Dust",
      amount: 4,
      price: 40,
    })
    renderCloseUp({
      market: defaultMarket({
        market_list: [DUST, mine],
        market_slots_used: 2,
      }),
      inventory: defaultInventory({ slots: makeSlots(10, 0) }),
    })
    expect(
      document.querySelector('[data-part="market-sell-empty"]')
    ).toHaveTextContent("Nothing to sell yet — brew or buy something first.")
    expect(sellTags()).toHaveLength(0)
    expect(buyTags().map((tag) => tag.getAttribute("data-listing-id"))).toEqual(
      ["602", "700"]
    )
    expect(buyTag(700)).toHaveTextContent("Yours")

    await user.click(buyTag(700))
    const dialog = buyDialog("Glowing Dust")
    expect(
      within(dialog).getByText("That's your own crate. You can't buy it back.")
    ).toBeInTheDocument()
    expect(buyButton(dialog)).toBeDisabled()
  })
})

/* -------------------------------------------------------------------------- */
/* Expansion tag, Escape, back chip                                           */
/* -------------------------------------------------------------------------- */

describe("WorldMarketCloseUp — expansion tag, Escape & navigation", () => {
  it("renders the expand-stall ghost tag on the extension plank → onOpenUpgrade({kind:'market'})", async () => {
    const user = userEvent.setup()
    const { props } = renderCloseUp()
    const group = screen.getByRole("group", { name: "Stall expansion" })
    const expand = within(group).getByRole("button", {
      name: "Expand stall +10 spaces — 500 coins",
    })
    expect(expand).toHaveAttribute("data-part", "market-expand-tag")
    expect(expand).toHaveAttribute("data-slot", "world-tag")
    expect(expand).toHaveAttribute("data-tone", "ghost")
    expect(expand).toHaveAttribute("data-size", "sm")
    expect(expand).toHaveTextContent("Expand stall · 500")
    expect(expand.closest('[data-world-spot="market-plank"]')).not.toBeNull()
    expect(latestPoints()[MARKET_POINTS.plank]).toEqual(
      MARKET_STALL.extensionPlank
    )
    await user.click(expand)
    expect(props.onOpenUpgrade).toHaveBeenCalledTimes(1)
    expect(props.onOpenUpgrade).toHaveBeenCalledWith({ kind: "market" })
  })

  it("hides the expand tag when the stall is maxed (market_expansion_cost == null)", () => {
    renderCloseUp({
      market: defaultMarket({
        market_slots_used: 20,
        market_slots_total: 20,
        market_expansion_cost: null,
      }),
    })
    expect(document.querySelector('[data-part="market-expand-tag"]')).toBeNull()
    expect(screen.queryByRole("group", { name: "Stall expansion" })).toBeNull()
  })

  it("orders DOM controls: BUY tags in listing order, SELL tags in tray order, then the expand tag", () => {
    const listings = Array.from({ length: 11 }, (_, i) =>
      makeMarketListing({ id: 900 + i, material_name: `Brew ${i}` })
    )
    renderCloseUp({
      market: defaultMarket({
        market_list: listings,
        market_slots_used: 11,
        market_slots_total: 20,
        market_expansion_cost: 500,
      }),
    })
    const ordered = Array.from(
      document.querySelectorAll<HTMLElement>(
        '[data-part="market-buy-tag"], [data-part="market-sell-tag"], [data-part="market-expand-tag"]'
      )
    ).map((el) => el.getAttribute("data-part"))
    expect(ordered).toEqual([
      ...Array.from({ length: 10 }, () => "market-buy-tag"),
      "market-sell-tag",
      "market-sell-tag",
      "market-expand-tag",
    ])
  })

  it("closes the popover first on Escape inside it, then closes the close-up on the next Escape", async () => {
    const user = userEvent.setup()
    const { props } = renderCloseUp()
    await user.click(buyTag(601))
    const dialog = buyDialog("Fizzy Tonic")
    expect(dialog).toHaveFocus()

    await user.keyboard("{Escape}")
    expect(screen.queryByRole("dialog")).toBeNull()
    expect(props.onClose).not.toHaveBeenCalled()
    // Focus falls back to the body → the next Escape closes the close-up.
    expect(buyTag(601)).toHaveAttribute("aria-pressed", "false")

    await user.keyboard("{Escape}")
    expect(props.onClose).toHaveBeenCalledTimes(1)
  })

  it("closes a SELL popover on Escape without closing the close-up", async () => {
    const user = userEvent.setup()
    const { props } = renderCloseUp({ tab: "sell" })
    await user.click(sellTag(101))
    expect(sellDialog("Glowing Dust")).toHaveFocus()

    await user.keyboard("{Escape}")
    expect(screen.queryByRole("dialog")).toBeNull()
    expect(props.onClose).not.toHaveBeenCalled()
    expect(root()).toBeInTheDocument()
  })

  it("lets an Escape that cancels a Stepper edit revert the edit without closing the popover", async () => {
    const user = userEvent.setup()
    const { props } = renderCloseUp()
    await user.click(buyTag(601))
    const dialog = buyDialog("Fizzy Tonic")
    const input = buyAmountInput(dialog)
    await user.click(input)
    await user.type(input, "5")
    // Out-of-range text waits for commit; Escape reverts it inside the Stepper.
    expect(input).toHaveValue("15")
    await user.keyboard("{Escape}")
    expect(input).toHaveValue("1")
    expect(
      screen.getByRole("dialog", { name: "Buy Fizzy Tonic" })
    ).toBeInTheDocument()
    expect(props.onClose).not.toHaveBeenCalled()
    expect(buyButton(dialog)).toHaveTextContent("Buy · 25 coins")

    // A second Escape (no edit in progress) closes the popover.
    await user.keyboard("{Escape}")
    expect(screen.queryByRole("dialog")).toBeNull()
    expect(props.onClose).not.toHaveBeenCalled()
  })

  it("closes on window Escape with no popover, but not from inside an open modal dialog", async () => {
    const { props } = renderCloseUp()
    const modal = document.createElement("div")
    modal.setAttribute("role", "dialog")
    modal.setAttribute("aria-modal", "true")
    const modalButton = document.createElement("button")
    modalButton.type = "button"
    modalButton.textContent = "inside modal"
    modal.appendChild(modalButton)
    document.body.appendChild(modal)

    fireEvent.keyDown(modalButton, { key: "Escape" })
    expect(props.onClose).not.toHaveBeenCalled()

    fireEvent.keyDown(window, { key: "Escape" })
    expect(props.onClose).toHaveBeenCalledTimes(1)
    modal.remove()
  })

  it("closes the close-up from the back chip (Market stall)", async () => {
    const user = userEvent.setup()
    const { props } = renderCloseUp()
    const chip = screen.getByRole("button", { name: "Back to workshop" })
    expect(chip).toHaveAttribute("data-slot", "world-back-chip")
    expect(chip).toHaveTextContent("Market stall")
    await user.click(chip)
    expect(props.onClose).toHaveBeenCalledTimes(1)
  })
})
