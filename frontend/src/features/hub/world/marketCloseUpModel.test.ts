import { describe, expect, it } from "vitest"

import type { MarketExport } from "@/api/types"
import { MARKET_STALL } from "@/three/anchors"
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
  makeMarketExport,
  makeMarketListing,
  makeSlotItem,
  makeSlots,
} from "@/test/factories"
import {
  BUY_POPOVER_LIFT_Y,
  BUY_TAG_LIFT_Y,
  MARKET_ANNOUNCE,
  MARKET_EMPTY_BUY_COPY,
  MARKET_EMPTY_SELL_COPY,
  MARKET_LOADING_BUY_COPY,
  MARKET_LOADING_SELL_COPY,
  MARKET_OPEN_SHELVES_LABEL,
  MARKET_POINTS,
  MARKET_WORKSHOP_NOTE,
  OWN_LISTING_MARKER,
  SELL_POPOVER_LIFT_Y,
  SELL_TAG_LIFT_Y,
  SELL_TABLE_NOTICE_Y,
  buildMarketPoints,
  buyPopoverPointId,
  buySellerLine,
  buyTagAriaLabel,
  buyTagCaption,
  buyTagPointId,
  expandTagAriaLabel,
  expandTagLabel,
  liftY,
  listingAmount,
  listingName,
  listingUnitPrice,
  marketBuyListings,
  marketSellTableCenter,
  marketSellTray,
  marketShelfCenter,
  materialNameFor,
  noStockNoticeCopy,
  ownListingAmount,
  positiveId,
  resolveExpansionCost,
  sellPopoverPointId,
  sellTagAriaLabel,
  sellTagCaption,
  sellTagPointId,
  sellTrayView,
  shouldCloseMarketPopoverOnEscape,
} from "./marketCloseUpModel"

const ME = 7

describe("marketCloseUpModel — scene-identical ordering", () => {
  it("slices BUY listings to 10 in array order and tolerates null market / list", () => {
    const rows = Array.from({ length: 13 }, (_, i) =>
      makeMarketListing({ id: 900 + i, material_name: `Brew ${i}` })
    )
    const market = makeMarketExport({ market_list: rows })
    const sliced = marketBuyListings(market)
    expect(sliced).toHaveLength(MARKET_BUY_MAX)
    expect(sliced.map((row) => row.id)).toEqual([
      900, 901, 902, 903, 904, 905, 906, 907, 908, 909,
    ])
    // Same order as the source array (never sorted client-side).
    expect(sliced.map((row) => row.material_name)).toEqual(
      rows.slice(0, 10).map((row) => row.material_name)
    )
    expect(marketBuyListings(null)).toEqual([])
    expect(marketBuyListings(undefined)).toEqual([])
    expect(marketBuyListings({ ...market, market_list: null })).toEqual([])
  })

  it("aggregates the SELL tray with aggregateSellTray(slots, 8) and tolerates null inventory", () => {
    const slots = makeSlots(10, 4)
    const expected = aggregateSellTray(slots, MARKET_SELL_MAX)
    expect(marketSellTray({ ...makeSlotsInventory(slots) })).toEqual(expected)
    expect(
      marketSellTray({ ...makeSlotsInventory(slots) }).length
    ).toBeLessThanOrEqual(MARKET_SELL_MAX)
    expect(marketSellTray(null)).toEqual([])
    expect(marketSellTray(undefined)).toEqual([])
  })
})

function makeSlotsInventory(slots: ReturnType<typeof makeSlots>) {
  return {
    slots,
    slots_total: 10,
    slots_used: 4,
    shelves_owned: 1,
    next_shelf_cost: 600,
    slot_upgrade_cost: 150,
    balance: 0,
    inventory_list: null,
  }
}

describe("marketCloseUpModel — world points", () => {
  it("builds fixed stall / shelf / sell-table / plank points from the scene constants", () => {
    expect(marketShelfCenter()).toEqual([4.2, 1.75, -1.51])
    expect(marketSellTableCenter()).toEqual([
      MARKET_SELL_TABLE.center[0],
      SELL_TABLE_NOTICE_Y,
      MARKET_SELL_TABLE.center[2],
    ])
    expect(marketSellTableCenter()).toEqual([2.42, 1.25, -0.68])

    const points = buildMarketPoints(0, 0)
    expect(points[MARKET_POINTS.stall]).toEqual(MARKET_STALL.anchor)
    expect(points[MARKET_POINTS.plank]).toEqual(MARKET_STALL.extensionPlank)
    expect(points[MARKET_POINTS.shelf]).toEqual([4.2, 1.75, -1.51])
    expect(points[MARKET_POINTS.sellTable]).toEqual([2.42, 1.25, -0.68])
    expect(Object.keys(points).sort()).toEqual(
      [
        MARKET_POINTS.plank,
        MARKET_POINTS.sellTable,
        MARKET_POINTS.shelf,
        MARKET_POINTS.stall,
      ].sort()
    )
  })

  it("pins each BUY / SELL tag + popover point to its vessel anchor lifted above it", () => {
    const points = buildMarketPoints(3, 2)
    const buy = marketBuyItemWorldPositions(3)
    const sell = marketSellItemWorldPositions(2)

    expect(buy).toHaveLength(3)
    expect(sell).toHaveLength(2)
    for (let i = 0; i < 3; i++) {
      const tag = points[buyTagPointId(i)]
      const pop = points[buyPopoverPointId(i)]
      expect(tag).toEqual(liftY(buy[i], BUY_TAG_LIFT_Y))
      expect(pop).toEqual(liftY(buy[i], BUY_POPOVER_LIFT_Y))
      expect(tag?.[0]).toBe(buy[i][0])
      expect(tag?.[2]).toBe(buy[i][2])
      expect(tag?.[1]).toBeCloseTo(buy[i][1] + BUY_TAG_LIFT_Y, 6)
      expect(pop?.[1]).toBeCloseTo(buy[i][1] + BUY_POPOVER_LIFT_Y, 6)
    }
    for (let i = 0; i < 2; i++) {
      const tag = points[sellTagPointId(i)]
      const pop = points[sellPopoverPointId(i)]
      expect(tag).toEqual(liftY(sell[i], SELL_TAG_LIFT_Y))
      expect(pop).toEqual(liftY(sell[i], SELL_POPOVER_LIFT_Y))
      expect(tag?.[0]).toBe(sell[i][0])
      expect(tag?.[2]).toBe(sell[i][2])
      expect(tag?.[1]).toBeCloseTo(sell[i][1] + SELL_TAG_LIFT_Y, 6)
      expect(pop?.[1]).toBeCloseTo(sell[i][1] + SELL_POPOVER_LIFT_Y, 6)
    }
    expect(points[buyTagPointId(3)]).toBeUndefined()
    expect(points[sellTagPointId(2)]).toBeUndefined()

    // Literal spot checks: index 0 upper-row vessel (stall-local x −0.9, y 1.40,
    // z 0.80) and index 0 front-row SELL vessel (table front-left), so a
    // change in either scene anchor surfaces here.
    expect(points["market-buy-tag:0"]).toEqual([3.3, 1.79, -1.6])
    expect(points["market-buy-pop:0"]).toEqual([3.3, 1.67, -1.6])
    expect(buildMarketPoints(6, 2)["market-buy-tag:5"]).toEqual(
      liftY(marketBuyItemWorldPositions(6)[5], 0.22)
    )
    // Lower row: index 5 sits at stall-local x −0.9, y 1.14, z 0.98.
    expect(buildMarketPoints(6, 2)["market-buy-tag:5"]).toEqual([
      3.3, 1.53, -1.42,
    ])
    expect(points["market-sell-tag:0"]).toEqual([1.994, 1.08, -0.401])
    expect(points["market-sell-pop:0"]).toEqual([1.994, 0.96, -0.401])
    // Index 4 sits on the back riser (y 0.94 + 0.14 lift + 0.20 tag lift).
    expect(buildMarketPoints(3, 5)["market-sell-tag:4"]?.[1]).toBeCloseTo(
      1.28,
      6
    )
  })

  it("clamps malformed / oversized counts like the scene helpers", () => {
    const points = buildMarketPoints(25, 25)
    expect(points[buyTagPointId(9)]).toBeDefined()
    expect(points[buyTagPointId(10)]).toBeUndefined()
    expect(points[sellTagPointId(7)]).toBeDefined()
    expect(points[sellTagPointId(8)]).toBeUndefined()
    expect(buildMarketPoints(-3, Number.NaN)[buyTagPointId(0)]).toBeUndefined()
    expect(buildMarketPoints(2.9, 1.9)[buyTagPointId(2)]).toBeUndefined()
    for (const point of Object.values(points)) {
      expect(point).toHaveLength(3)
      for (const value of point) expect(Number.isFinite(value)).toBe(true)
    }
  })
})

describe("marketCloseUpModel — listings, prices, labels", () => {
  const seller = makeMarketListing()
  const admin = makeAdminMarketListing()

  it("sanitises names, amounts and prices without inventing data", () => {
    expect(listingName(seller)).toBe("Fizzy Tonic")
    expect(listingName(makeMarketListing({ material_name: "   " }))).toBe(
      "Unnamed material"
    )
    expect(listingAmount(makeMarketListing({ amount: -2 }))).toBe(0)
    expect(listingAmount(makeMarketListing({ amount: 3.9 }))).toBe(3)
    expect(listingAmount(makeMarketListing({ amount: Number.NaN }))).toBe(0)
    expect(listingUnitPrice(makeMarketListing({ price: Number.NaN }))).toBe(0)
    expect(listingUnitPrice(makeMarketListing({ price: 25.7 }))).toBe(25)
    expect(buyTagCaption(seller)).toBe("×3")
    expect(buyTagCaption(makeMarketListing({ amount: 1250 }))).toBe("×1,250")
  })

  it("builds BUY tag accessible names and popover seller lines", () => {
    expect(buyTagAriaLabel(seller, ME)).toBe(
      "Fizzy Tonic by cozy_seller: 25 coins each, 3 available"
    )
    expect(buyTagAriaLabel(admin, ME)).toBe(
      "Glowing Dust by Workshop stall: 40 coins each, 10 available"
    )
    expect(
      buyTagAriaLabel(makeMarketListing({ user_id: ME, username: "wren" }), ME)
    ).toBe("Fizzy Tonic by You: 25 coins each, 3 available, your listing")
    expect(buyTagAriaLabel(makeMarketListing({ username: "  " }), ME)).toBe(
      "Fizzy Tonic by Fellow alchemist: 25 coins each, 3 available"
    )
    // No user id → own detection off, seller label falls back to the username.
    expect(buyTagAriaLabel(seller, null)).toBe(
      "Fizzy Tonic by cozy_seller: 25 coins each, 3 available"
    )
    expect(buySellerLine(seller, ME)).toBe("Sold by cozy_seller · 3 / 10 left")
    expect(buySellerLine(admin, ME)).toBe(
      "Sold by Workshop stall · 10 / 10 left"
    )
  })

  it("resolves the stall expansion cost only from a finite non-negative number", () => {
    expect(resolveExpansionCost({ market_expansion_cost: 500 })).toBe(500)
    expect(resolveExpansionCost({ market_expansion_cost: 0 })).toBe(0)
    expect(resolveExpansionCost({ market_expansion_cost: null })).toBeNull()
    expect(resolveExpansionCost({})).toBeNull()
    expect(resolveExpansionCost(null)).toBeNull()
    expect(resolveExpansionCost({ market_expansion_cost: -1 })).toBeNull()
    expect(
      resolveExpansionCost({ market_expansion_cost: Number.NaN })
    ).toBeNull()
    expect(resolveExpansionCost({ market_expansion_cost: Infinity })).toBeNull()
    expect(expandTagLabel(500)).toBe("Expand stall · 500")
    expect(expandTagLabel(1500)).toBe("Expand stall · 1,500")
    expect(expandTagAriaLabel(500)).toBe("Expand stall +10 spaces — 500 coins")
  })
})

describe("marketCloseUpModel — SELL tray views", () => {
  it("sums owned amounts, reads material_price (> 0) and falls back to a Material id name", () => {
    const slots = [
      makeSlotItem({
        slot_index: 1,
        material_id: 101,
        amount: 4,
        material_price: 40,
      }),
      makeSlotItem({
        slot_index: 2,
        material_id: 101,
        amount: 3,
        material_price: 40,
      }),
      makeSlotItem({
        slot_index: 3,
        material_id: 102,
        material_name: "   ",
        amount: 2,
        material_price: 0,
      }),
    ]
    const tray = aggregateSellTray(slots, 8)
    const dust = tray.find((row) => row.materialId === 101)!
    const view = sellTrayView(dust, slots)
    expect(view).toMatchObject({
      materialId: 101,
      name: "Glowing Dust",
      amount: 7,
      materialPrice: 40,
      type: "solid",
    })
    const legacy = tray.find((row) => row.materialId === 102)!
    const legacyView = sellTrayView(legacy, slots)
    expect(legacyView.name).toBe("Material 102")
    expect(legacyView.materialPrice).toBeNull()
    expect(legacyView.amount).toBe(2)
  })

  it("formats SELL tag captions + accessible names (price only from material_price)", () => {
    const view = {
      materialId: 101,
      name: "Glowing Dust",
      logo: null,
      type: "solid" as const,
      amount: 12,
      materialPrice: 40,
    }
    expect(sellTagCaption(view, 0)).toBe("×12 · 40 coins")
    expect(sellTagCaption(view, 3)).toBe("×12 · 40 coins · Listed 3/10")
    expect(sellTagCaption({ ...view, materialPrice: null }, 0)).toBe("×12")
    expect(sellTagCaption({ ...view, materialPrice: null }, 2)).toBe(
      "×12 · Listed 2/10"
    )
    expect(sellTagAriaLabel(view, 0)).toBe(
      "Glowing Dust, owned 12, unit price 40 coins"
    )
    expect(sellTagAriaLabel(view, 3)).toBe(
      "Glowing Dust, owned 12, unit price 40 coins, listed 3 of 10"
    )
    expect(sellTagAriaLabel({ ...view, materialPrice: null }, 0)).toBe(
      "Glowing Dust, owned 12"
    )
  })

  it("reads own listing amounts only for the requester", () => {
    const market: MarketExport = makeMarketExport({
      market_list: [
        makeMarketListing({
          id: 700,
          user_id: ME,
          material_id: 102,
          amount: 4,
        }),
        makeMarketListing({ id: 701, user_id: 9, material_id: 101, amount: 6 }),
      ],
    })
    expect(ownListingAmount(market, ME, 102)).toBe(4)
    expect(ownListingAmount(market, ME, 101)).toBe(0)
    expect(ownListingAmount(market, null, 102)).toBe(0)
    expect(ownListingAmount(null, ME, 102)).toBe(0)
    expect(ownListingAmount({ ...market, market_list: null }, ME, 102)).toBe(0)
    expect(
      ownListingAmount(
        makeMarketExport({
          market_list: [
            makeMarketListing({
              id: 702,
              user_id: ME,
              material_id: 103,
              amount: 3.8,
            }),
          ],
        }),
        ME,
        103
      )
    ).toBe(3)
  })
})

describe("marketCloseUpModel — prefill / notices / predicates", () => {
  it("validates positive integer ids", () => {
    expect(positiveId(101)).toBe(101)
    expect(positiveId(0)).toBeNull()
    expect(positiveId(-5)).toBeNull()
    expect(positiveId(1.5)).toBeNull()
    expect(positiveId(Number.NaN)).toBeNull()
    expect(positiveId(null)).toBeNull()
    expect(positiveId(undefined)).toBeNull()
  })

  it("finds a material name from inventory slots, else the own listing, else null", () => {
    const slots = [
      makeSlotItem({
        slot_index: 1,
        material_id: 101,
        material_name: "Glowing Dust",
        amount: 0,
      }),
    ]
    const market = makeMarketExport({
      market_list: [
        makeMarketListing({
          id: 700,
          user_id: ME,
          material_id: 102,
          material_name: "Fizzy Tonic",
          amount: 3,
        }),
        makeMarketListing({
          id: 701,
          user_id: 9,
          material_id: 103,
          material_name: "Other Brew",
          amount: 3,
        }),
      ],
    })
    expect(materialNameFor(slots, market, ME, 101)).toBe("Glowing Dust")
    expect(materialNameFor(slots, market, ME, 102)).toBe("Fizzy Tonic")
    // Someone else's listing never names the material.
    expect(materialNameFor(slots, market, ME, 103)).toBeNull()
    expect(materialNameFor([], null, ME, 104)).toBeNull()
  })

  it("builds the no-stock notice copy with a neutral fallback", () => {
    expect(noStockNoticeCopy("Glowing Dust")).toBe(
      "You have no Glowing Dust to sell."
    )
    expect(noStockNoticeCopy("  Fizzy Tonic  ")).toBe(
      "You have no Fizzy Tonic to sell."
    )
    expect(noStockNoticeCopy(null)).toBe(
      "You have no stock of that material to sell."
    )
    expect(noStockNoticeCopy("   ")).toBe(
      "You have no stock of that material to sell."
    )
  })

  it("closes a popover on Escape only when no inner control handled it", () => {
    expect(shouldCloseMarketPopoverOnEscape({ key: "Escape" })).toBe(true)
    expect(
      shouldCloseMarketPopoverOnEscape({
        key: "Escape",
        defaultPrevented: false,
      })
    ).toBe(true)
    expect(
      shouldCloseMarketPopoverOnEscape({
        key: "Escape",
        defaultPrevented: true,
      })
    ).toBe(false)
    expect(shouldCloseMarketPopoverOnEscape({ key: "Enter" })).toBe(false)
  })

  it("exports the exact shared copy", () => {
    expect(MARKET_WORKSHOP_NOTE).toBe(
      "The Workshop buyer collects unsold listings after about 20 seconds."
    )
    expect(MARKET_EMPTY_BUY_COPY).toBe(
      "The stall is empty — be the first to list a brew."
    )
    expect(MARKET_EMPTY_SELL_COPY).toBe(
      "Nothing to sell yet — brew or buy something first."
    )
    expect(MARKET_LOADING_BUY_COPY).toBe("Opening the market…")
    expect(MARKET_LOADING_SELL_COPY).toBe("Opening your shelves…")
    expect(MARKET_OPEN_SHELVES_LABEL).toBe("Open shelves")
    expect(OWN_LISTING_MARKER).toBe("Yours")
    expect(MARKET_ANNOUNCE).toBe("Market stall closeup.")
  })
})
