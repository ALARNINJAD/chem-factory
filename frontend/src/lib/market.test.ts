import { describe, expect, it } from "vitest"
import { ApiError, NetworkError } from "@/api/errors"
import type { SlotItem } from "@/api/types"
import {
  makeAdminMarketListing,
  makeMarketExport,
  makeMarketListing,
  makeSlotItem,
  anEmptySlotItem,
} from "@/test/factories"
import {
  aggregateOwnedMaterials,
  buyBlockingReasons,
  buySummary,
  describeBuyError,
  describeSellError,
  freeSpaces,
  goingPrice,
  inventoryFitFor,
  inventoryFits,
  inventoryFreeCapacity,
  isOwnListing,
  MAX_LISTING_AMOUNT,
  materialPriceFor,
  maxBuyAmount,
  marketSpaceUsage,
  ownListing,
  ownListings,
  ownedQuantity,
  sellRules,
  sellerLabel,
  spaceUsage,
} from "./market"

const ME = 7

function emptySlot(index: number, capacity = 10): SlotItem {
  return anEmptySlotItem({ slot_index: index, capacity })
}

describe("listing identity & seller copy", () => {
  it("labels admin rows as Workshop stall, own rows as You, others by username", () => {
    const admin = makeAdminMarketListing()
    expect(sellerLabel(admin, ME)).toBe("Workshop stall")
    expect(sellerLabel(admin, 0)).toBe("Workshop stall")
    expect(sellerLabel({ user_id: 5, username: "cozy_seller" }, ME)).toBe(
      "cozy_seller"
    )
    expect(sellerLabel({ user_id: 5, username: "  " }, ME)).toBe(
      "Fellow alchemist"
    )
    expect(sellerLabel({ user_id: ME, username: "wren" }, ME)).toBe("You")
  })

  it("detects own listings, never admin rows", () => {
    expect(isOwnListing({ user_id: ME }, ME)).toBe(true)
    expect(isOwnListing({ user_id: 0 }, 0)).toBe(false)
    expect(isOwnListing({ user_id: 5 }, ME)).toBe(false)
    expect(isOwnListing({ user_id: ME }, null)).toBe(false)
    expect(isOwnListing(null, ME)).toBe(false)
  })

  it("finds the own listing row and lists own rows in market order", () => {
    const mine = makeMarketListing({ id: 700, user_id: ME, material_id: 101 })
    const mine2 = makeAdminMarketListing({ id: 701, user_id: ME })
    const market = makeMarketExport({
      market_list: [makeMarketListing(), mine, mine2],
    })
    expect(ownListing(market, ME, 101)?.id).toBe(700)
    expect(ownListing(market, ME, 102)).toBeNull()
    expect(ownListing(market, 0, 101)).toBeNull()
    expect(ownListings(market, ME).map((row) => row.id)).toEqual([700, 701])
    expect(ownListings(null, ME)).toEqual([])
  })
})

describe("materialPriceFor & goingPrice (economy v2 + C7 fallback)", () => {
  const market = makeMarketExport({
    market_list: [
      makeMarketListing({ material_id: 102, price: 25 }),
      makeAdminMarketListing({ material_id: 101, price: 40 }),
      makeMarketListing({ id: 603, material_id: 102, price: 25 }),
    ],
  })

  it("materialPriceFor reads the material's own material_price from owned slots", () => {
    const slots: SlotItem[] = [
      emptySlot(1),
      makeSlotItem({ slot_index: 2, material_id: 101, material_price: 55 }),
      makeSlotItem({ slot_index: 3, material_id: 102, material_price: 0 }), // legacy/unknown
    ]
    expect(materialPriceFor(slots, 101)).toBe(55)
    expect(materialPriceFor(slots, 102)).toBeNull() // 0 is never a known price
    expect(materialPriceFor(slots, 999)).toBeNull()
    expect(materialPriceFor([], 101)).toBeNull()
    expect(materialPriceFor(null, 101)).toBeNull()
    expect(materialPriceFor(slots, 0)).toBeNull()
    expect(
      materialPriceFor(
        [
          makeSlotItem({ slot_index: 1, material_id: 101, material_price: 0 }),
          makeSlotItem({ slot_index: 2, material_id: 101, material_price: 30 }),
        ],
        101
      )
    ).toBe(30)
  })

  it("goingPrice prefers the owned material_price and falls back to a market row", () => {
    const slots: SlotItem[] = [
      makeSlotItem({ slot_index: 1, material_id: 101, material_price: 55 }),
      makeSlotItem({ slot_index: 2, material_id: 102, material_price: 0 }),
    ]
    // Economy v2: the material's own price wins even when the stall rows differ.
    expect(goingPrice(market, 101, slots)).toBe(55)
    // Legacy slot (material_price 0): falls back to the market row price.
    expect(goingPrice(market, 102, slots)).toBe(25)
    // No owned price and no market row → unknown (nothing invented).
    expect(goingPrice(market, 103, slots)).toBeNull()

    // Without slots the legacy market-row lookup is unchanged.
    expect(goingPrice(market, 102)).toBe(25)
    expect(goingPrice(market, 101)).toBe(40)
    expect(goingPrice(market, 999)).toBeNull()
    expect(goingPrice(makeMarketExport({ market_list: [] }), 101)).toBeNull()
    expect(goingPrice(null, 101)).toBeNull()
    expect(goingPrice(market, 0)).toBeNull()
  })
})

describe("space usage helpers", () => {
  it("computes free spaces, full flag and clamped ratio", () => {
    expect(spaceUsage(4, 10)).toEqual({
      used: 4,
      total: 10,
      free: 6,
      full: false,
      ratio: 0.4,
    })
    expect(spaceUsage(10, 10)).toMatchObject({ free: 0, full: true, ratio: 1 })
    expect(spaceUsage(12, 10)).toMatchObject({ free: 0, full: true, ratio: 1 })
    expect(spaceUsage(-3, 10)).toMatchObject({ used: 0, free: 10 })
    expect(spaceUsage(0, 0)).toMatchObject({ full: true, ratio: 0, free: 0 })
  })

  it("reads the meter from a market export", () => {
    const market = makeMarketExport({ market_list: [], market_slots_total: 20 })
    expect(marketSpaceUsage({ ...market, market_slots_used: 3 })).toMatchObject(
      { used: 3, total: 20, free: 17, full: false }
    )
    expect(freeSpaces({ ...market, market_slots_used: 21 })).toBe(0)
    expect(freeSpaces(null)).toBe(0)
  })
})

describe("inventoryFitFor (mirror of backend AddToSlots)", () => {
  it("adds free room of matching partial slots plus empty slots", () => {
    const slots: SlotItem[] = [
      makeSlotItem({ slot_index: 1, material_id: 101, amount: 4, capacity: 10 }), // +6
      makeSlotItem({ slot_index: 2, material_id: 102, amount: 10, capacity: 10 }), // other, full
      emptySlot(3, 10), // +10
      emptySlot(4, 20), // +20
    ]
    expect(inventoryFreeCapacity(slots, 101)).toBe(36)
    expect(inventoryFitFor(slots, 101)).toBe(36)
    expect(inventoryFitFor(slots, 101, 10)).toBe(10)
    expect(inventoryFits(slots, 101, 10)).toBe(true)
    expect(inventoryFits(slots, 101, 37)).toBe(false)
  })

  it("never counts full or overfull matching slots, but stays order-independent", () => {
    const slots: SlotItem[] = [
      emptySlot(3, 10),
      makeSlotItem({ slot_index: 1, material_id: 101, amount: 10, capacity: 10 }), // full
      makeSlotItem({ slot_index: 2, material_id: 101, amount: 14, capacity: 10 }), // overfull
    ]
    expect(inventoryFitFor(slots, 101, 10)).toBe(10)
    expect(inventoryFitFor(slots, 101, 11)).toBe(10)
    expect(inventoryFits(slots, 101, 11)).toBe(false)
  })

  it("lets a new material use only empty slots", () => {
    const slots: SlotItem[] = [
      makeSlotItem({ slot_index: 1, material_id: 101, amount: 3, capacity: 10 }),
      emptySlot(2, 10),
    ]
    expect(inventoryFitFor(slots, 999, 10)).toBe(10)
    expect(inventoryFitFor(slots, 999, 11)).toBe(10)
    expect(inventoryFitFor([slots[0]], 999, 1)).toBe(0)
  })

  it("supports upgraded partial slots (capacity 20)", () => {
    const slots: SlotItem[] = [
      makeSlotItem({ slot_index: 1, material_id: 101, amount: 5, capacity: 20 }),
      makeSlotItem({ slot_index: 2, material_id: 101, amount: 10, capacity: 10 }),
    ]
    expect(inventoryFitFor(slots, 101, 15)).toBe(15)
    expect(inventoryFitFor(slots, 101, 16)).toBe(15)
  })

  it("handles empty shelves and invalid inputs", () => {
    expect(inventoryFitFor([], 101, 1)).toBe(0)
    expect(inventoryFitFor(null, 101, 1)).toBe(0)
    expect(inventoryFitFor([emptySlot(1)], 0, 1)).toBe(0)
    expect(inventoryFitFor([emptySlot(1)], 1.5, 1)).toBe(0)
    expect(inventoryFitFor([emptySlot(1)], 101, 0)).toBe(0)
    expect(inventoryFreeCapacity([makeSlotItem({ amount: 9 })], 101)).toBe(1)
  })
})

describe("maxBuyAmount & buySummary", () => {
  const listing = makeAdminMarketListing({ material_id: 101, amount: 10, price: 40 })

  it("takes min(10, listing.amount, affordable, inventory fit)", () => {
    expect(maxBuyAmount(listing, 500, listing.price)).toBe(10) // capped at 10
    expect(maxBuyAmount({ ...listing, amount: 3 }, 500, 40)).toBe(3)
    expect(maxBuyAmount(listing, 100, 40)).toBe(2) // affordable
    expect(maxBuyAmount(listing, 39, 40)).toBe(0)
    expect(maxBuyAmount({ ...listing, price: 0 }, 0, 0)).toBe(10) // free
    const tight: SlotItem[] = [
      makeSlotItem({ slot_index: 1, material_id: 101, amount: 8, capacity: 10 }), // +2
    ]
    expect(maxBuyAmount(listing, 500, 40, tight)).toBe(2)
    expect(maxBuyAmount(listing, 500, 40, null)).toBe(10) // unknown shelves
    expect(maxBuyAmount(listing, 100, 100, [])).toBe(0) // no room
    expect(maxBuyAmount(null, 500, 40)).toBe(0)
    expect(maxBuyAmount({ ...listing, amount: 0 }, 500, 40)).toBe(0)
    expect(maxBuyAmount(listing, Number.NaN, 40)).toBe(0)
  })

  it("summarises total and purse before → after", () => {
    expect(buySummary({ price: 25, amount: 3 }, 2, 100)).toEqual({
      amount: 2,
      unitPrice: 25,
      total: 50,
      balanceBefore: 100,
      balanceAfter: 50,
      affordable: true,
      shortfall: 0,
    })
    expect(buySummary({ price: 25, amount: 3 }, 2, 30)).toMatchObject({
      total: 50,
      balanceAfter: -20,
      affordable: false,
      shortfall: 20,
    })
    expect(buySummary({ price: 0, amount: 3 }, 2, 0)).toMatchObject({
      total: 0,
      affordable: true,
    })
    expect(buySummary({ price: 25, amount: 3 }, 2.9, 100).amount).toBe(2)
  })

  it("lists blocking reasons with recovery copy in order", () => {
    const fullShelves = Array.from({ length: 5 }, (_, i) =>
      makeSlotItem({ slot_index: i + 1, material_id: 102, amount: 10 })
    )
    expect(
      buyBlockingReasons({
        listing,
        amount: 2,
        balance: 500,
        userId: ME,
        inventorySlots: [emptySlot(6)],
      })
    ).toEqual([])

    const broke = buyBlockingReasons({
      listing,
      amount: 2,
      balance: 50,
      userId: ME,
      inventorySlots: fullShelves,
    })
    expect(broke.map((r) => r.code)).toEqual([
      "insufficient-balance",
      "inventory-full",
    ])
    expect(broke[0].detail).toBe("You need 30 more coins.")
    expect(broke[1].title).toBe(
      "Not enough room in your shelves — free a slot or upgrade one."
    )

    const own = buyBlockingReasons({
      listing: { ...listing, user_id: ME },
      amount: 1,
      balance: 500,
      userId: ME,
      inventorySlots: null, // unknown shelves → skipped
    })
    expect(own.map((r) => r.code)).toEqual(["own-listing"])
    expect(own[0].title).toBe("That's your own crate. You can't buy it back.")

    // Sold out short-circuits: coins/shelves no longer matter.
    const soldOut = buyBlockingReasons({
      listing: { ...listing, amount: 0 },
      amount: 1,
      balance: 0,
      userId: ME,
      inventorySlots: fullShelves,
    })
    expect(soldOut.map((r) => r.code)).toEqual(["sold-out"])
  })
})

describe("sellRules (C4 row-based spaces)", () => {
  const slots: SlotItem[] = [
    makeSlotItem({ slot_index: 1, material_id: 101, material_name: "Glowing Dust", amount: 4 }),
    makeSlotItem({ slot_index: 2, material_id: 102, material_name: "Fizzy Tonic", amount: 7 }),
    emptySlot(3),
  ]
  const baseMarket = makeMarketExport({
    market_list: [makeMarketListing()],
    market_slots_used: 4,
    market_slots_total: 10,
    market_expansion_cost: 500,
  })

  it("new listing: uses one free space, max = min(10, owned), price from material_price", () => {
    const rules = sellRules({
      inventorySlots: slots,
      materialId: 101,
      materialName: "Glowing Dust",
      market: baseMarket,
      userId: ME,
    })
    expect(rules).toMatchObject({
      ownedQty: 4,
      existingQty: 0,
      existingListingId: null,
      freeSpaces: 6,
      stallFull: false,
      canList: true,
      canListAtAll: true,
      usesNewSpace: true,
      maxSellAmount: 4,
      // Economy v2: slot fixture carries material_price 40 even with no 101 row.
      priceKnown: true,
      unitPrice: 40,
      helper: "Uses 1 of 6 free stall spaces.",
      reasons: [],
      blockedReason: null,
    })

    const legacySlots: SlotItem[] = [
      makeSlotItem({ slot_index: 1, material_id: 101, material_price: 0, amount: 4 }),
    ]
    const unknown = sellRules({
      inventorySlots: legacySlots,
      materialId: 101,
      materialName: "Glowing Dust",
      market: baseMarket, // only a 102 row
      userId: ME,
    })
    expect(unknown.priceKnown).toBe(false)
    expect(unknown.unitPrice).toBeNull()
  })

  it("uses the owned material_price first, explicit materialPrice next, then the legacy market row", () => {
    const legacySlots: SlotItem[] = [
      makeSlotItem({ slot_index: 1, material_id: 101, material_price: 0, amount: 4 }),
    ]
    // 1. Owned slot material_price beats a different stall row price.
    const market = makeMarketExport({
      market_list: [makeMarketListing(), makeAdminMarketListing({ material_id: 101, price: 99 })],
      market_slots_used: 2,
      market_slots_total: 10,
    })
    const owned = sellRules({ inventorySlots: slots, materialId: 101, market, userId: ME })
    expect(owned.priceKnown).toBe(true)
    expect(owned.unitPrice).toBe(40)

    // 2. Explicit materialPrice overrides the slot lookup when > 0.
    const explicit = sellRules({
      inventorySlots: slots,
      materialId: 101,
      materialPrice: 55,
      market,
      userId: ME,
    })
    expect(explicit.unitPrice).toBe(55)
    expect(explicit.priceKnown).toBe(true)

    // Explicit null/0 falls through to the slot price.
    for (const materialPrice of [null, 0]) {
      const fallthrough = sellRules({
        inventorySlots: slots,
        materialId: 101,
        materialPrice,
        market,
        userId: ME,
      })
      expect(fallthrough.unitPrice).toBe(40)
    }

    // 3. Legacy slot (material_price 0): own explicit price still wins.
    const legacyExplicit = sellRules({
      inventorySlots: legacySlots,
      materialId: 101,
      materialPrice: 55,
      market,
      userId: ME,
    })
    expect(legacyExplicit.unitPrice).toBe(55)

    // 4. Legacy slot + no explicit price: market row price (C7 fallback).
    const legacyMarket = sellRules({
      inventorySlots: legacySlots,
      materialId: 101,
      market,
      userId: ME,
    })
    expect(legacyMarket.priceKnown).toBe(true)
    expect(legacyMarket.unitPrice).toBe(99)

    // 5. Legacy slot + no market row: still unknown.
    const unknown = sellRules({
      inventorySlots: legacySlots,
      materialId: 101,
      market: baseMarket,
      userId: ME,
    })
    expect(unknown.priceKnown).toBe(false)
    expect(unknown.unitPrice).toBeNull()
  })

  it("caps the sale at 10 even when more units are owned", () => {
    const big: SlotItem[] = [
      makeSlotItem({ slot_index: 1, material_id: 101, amount: 8 }),
      makeSlotItem({ slot_index: 2, material_id: 101, amount: 7 }),
    ]
    const rules = sellRules({ inventorySlots: big, materialId: 101, market: baseMarket, userId: ME })
    expect(rules.ownedQty).toBe(15)
    expect(rules.maxSellAmount).toBe(MAX_LISTING_AMOUNT)
  })

  it("merges into an existing listing without using a new space", () => {
    const mine = makeMarketListing({ id: 700, user_id: ME, material_id: 101, material_name: "Glowing Dust", amount: 4 })
    const market = makeMarketExport({ market_list: [makeMarketListing(), mine], market_slots_used: 4, market_slots_total: 10 })
    const rules = sellRules({
      inventorySlots: [makeSlotItem({ material_id: 101, amount: 12, capacity: 20 })],
      materialId: 101,
      materialName: "Glowing Dust",
      market,
      userId: ME,
    })
    expect(rules).toMatchObject({
      existingListingId: 700,
      existingQty: 4,
      ownedQty: 12,
      usesNewSpace: false,
      canList: true,
      canListAtAll: true,
      maxSellAmount: 6, // 10 − 4
      helper: "Adds to your listing (4/10).",
      reasons: [],
    })
  })

  it("keeps existing listings addable when the stall is full", () => {
    const mine = makeMarketListing({ id: 700, user_id: ME, material_id: 101, amount: 4 })
    const market = makeMarketExport({
      market_list: [makeMarketListing(), mine],
      market_slots_used: 10,
      market_slots_total: 10,
      market_expansion_cost: 500,
    })
    const rules = sellRules({ inventorySlots: slots, materialId: 101, market, userId: ME })
    expect(rules.stallFull).toBe(true)
    expect(rules.canList).toBe(true)
    expect(rules.canListAtAll).toBe(true)
    expect(rules.usesNewSpace).toBe(false)
    expect(rules.maxSellAmount).toBe(4)
    expect(rules.helper).toBe("Adds to your listing (4/10).")
    expect(rules.reasons).toEqual([])
  })

  it("blocks an existing listing that already holds 10 units", () => {
    const mine = makeMarketListing({ id: 700, user_id: ME, material_id: 101, material_name: "Glowing Dust", amount: 10 })
    const market = makeMarketExport({ market_list: [mine], market_slots_used: 1, market_slots_total: 10 })
    const rules = sellRules({ inventorySlots: slots, materialId: 101, materialName: "Glowing Dust", market, userId: ME })
    expect(rules).toMatchObject({
      existingQty: 10,
      canList: false,
      canListAtAll: false,
      maxSellAmount: 0,
      helper: null,
    })
    expect(rules.reasons.map((r) => r.code)).toEqual(["listing-full"])
    expect(rules.blockedReason?.title).toBe("Your listing for Glowing Dust is full (10/10).")
  })

  it("blocks a new listing when the stall is full, with expand copy", () => {
    const market = makeMarketExport({
      market_list: [makeMarketListing()],
      market_slots_used: 10,
      market_slots_total: 10,
      market_expansion_cost: 500,
    })
    const rules = sellRules({ inventorySlots: slots, materialId: 101, market, userId: ME })
    expect(rules).toMatchObject({
      stallFull: true,
      canList: false,
      canListAtAll: false,
      usesNewSpace: true,
      maxSellAmount: 0,
      helper: null,
      expansionCost: 500,
    })
    expect(rules.reasons.map((r) => r.code)).toEqual(["stall-full"])
    expect(rules.reasons[0].title).toBe("Your stall is full (10 of 10).")
    expect(rules.reasons[0].detail).toContain("expand your stall")
  })

  it("shows the fully-expanded detail and null cost when throw-in is maxed", () => {
    const market = makeMarketExport({ market_list: [], market_slots_used: 20, market_slots_total: 20 })
    const rules = sellRules({ inventorySlots: slots, materialId: 101, market, userId: ME })
    expect(rules.expansionCost).toBeNull()
    expect(rules.reasons[0].detail).toBe(
      "Stall fully expanded — sell out a listing to free a space, or add to an existing listing."
    )
  })

  it("honours explicit space/expansion overrides", () => {
    const rules = sellRules({
      inventorySlots: slots,
      materialId: 101,
      market: baseMarket,
      userId: ME,
      spacesUsed: 10,
      spacesTotal: 10,
      expansionCost: null,
    })
    expect(rules.stallFull).toBe(true)
    expect(rules.freeSpaces).toBe(0)
    expect(rules.expansionCost).toBeNull()
    expect(rules.blockedReason?.code).toBe("stall-full")
  })

  it("blocks with no stock, and stays neutral without a material", () => {
    const noStock = sellRules({ inventorySlots: slots, materialId: 103, materialName: "Moon Dew", market: baseMarket, userId: ME })
    expect(noStock).toMatchObject({ ownedQty: 0, canList: true, canListAtAll: false, maxSellAmount: 0 })
    expect(noStock.reasons.map((r) => r.code)).toEqual(["no-stock"])
    expect(noStock.blockedReason?.title).toBe("You have no Moon Dew to sell.")

    const none = sellRules({ inventorySlots: slots, materialId: null, market: baseMarket, userId: ME })
    expect(none).toMatchObject({
      materialId: null,
      ownedQty: 0,
      canList: false,
      canListAtAll: false,
      maxSellAmount: 0,
      usesNewSpace: false,
      helper: null,
      reasons: [],
      priceKnown: false,
    })
  })

  it("sums owned quantity across slots and ignores empty ones", () => {
    expect(ownedQuantity(slots, 101)).toBe(4)
    expect(ownedQuantity([...slots, makeSlotItem({ slot_index: 4, material_id: 101, amount: 6 })], 101)).toBe(10)
    expect(ownedQuantity(slots, null)).toBe(0)
  })
})

describe("aggregateOwnedMaterials", () => {
  it("sums slots per material, favorites first then name, skips empty", () => {
    const slots: SlotItem[] = [
      makeSlotItem({ slot_index: 1, material_id: 103, material_name: "Zesty Fizz", amount: 2 }),
      makeSlotItem({ slot_index: 2, material_id: 101, material_name: "Amber Resin", amount: 4, favorite: true }),
      emptySlot(3),
      makeSlotItem({ slot_index: 4, material_id: 103, material_name: "Zesty Fizz", amount: 5 }),
      makeSlotItem({ slot_index: 5, material_id: 102, material_name: "Bubble Tonic", amount: 1 }),
    ]
    const owned = aggregateOwnedMaterials(slots)
    expect(owned.map((m) => m.name)).toEqual(["Amber Resin", "Bubble Tonic", "Zesty Fizz"])
    expect(owned[0]).toMatchObject({ id: 101, amount: 4, favorite: true, materialPrice: 40 })
    expect(owned[1]).toMatchObject({ id: 102, materialPrice: 40 })
    expect(owned[2]).toMatchObject({ id: 103, amount: 7, favorite: false, materialPrice: 40 })
    expect(aggregateOwnedMaterials(null)).toEqual([])
  })

  it("keeps the first positive material_price per material and null when legacy", () => {
    const slots: SlotItem[] = [
      makeSlotItem({ slot_index: 1, material_id: 101, material_price: 0, amount: 2 }),
      makeSlotItem({ slot_index: 2, material_id: 101, material_price: 70, amount: 3 }),
      makeSlotItem({ slot_index: 3, material_id: 101, material_price: 80, amount: 1 }),
      makeSlotItem({ slot_index: 4, material_id: 102, material_price: 0, amount: 1 }),
    ]
    const owned = aggregateOwnedMaterials(slots)
    expect(owned.find((m) => m.id === 101)).toMatchObject({ materialPrice: 70, amount: 6 })
    expect(owned.find((m) => m.id === 102)).toMatchObject({ materialPrice: null, amount: 1 })
  })
})

describe("error mapping (§12.2)", () => {
  it("maps buy errors to canonical copy and refetch lists", () => {
    const balance = describeBuyError(new ApiError(409, "insufficient balance"), {
      listing: { material_name: "Glowing Dust", amount: 10, price: 40 },
      amount: 2,
      balance: 50,
    })
    expect(balance).toMatchObject({
      kind: "insufficient-balance",
      title: "Not enough coins in your chest.",
      detail: "You need 30 more coins.",
      recovery: "chest",
      refetch: ["profile"],
      unknown: false,
    })
    expect(describeBuyError(new ApiError(402, "payment required"))).toMatchObject({
      kind: "insufficient-balance",
      title: "Not enough coins in your chest.",
    })
    expect(describeBuyError(new ApiError(409, "insufficient items"))).toMatchObject({
      kind: "insufficient-items",
      title: "That crate just sold out.",
      refetch: ["market"],
    })
    expect(describeBuyError(new ApiError(409, "inventory full"))).toMatchObject({
      kind: "inventory-full",
      title: "Your shelves are full — make room and try again.",
      recovery: "inventory",
      refetch: ["inventory"],
    })
    expect(describeBuyError(new ApiError(409, "cannot buy own item"))).toMatchObject({
      kind: "own-item",
      title: "That's your own crate. You can't buy it back.",
    })
    expect(describeBuyError(new ApiError(404, "market not found"))).toMatchObject({
      kind: "not-found",
      title: "That crate has already left the stall.",
      refetch: ["market"],
    })
    expect(describeBuyError(new ApiError(400, "invalid market amount"))).toMatchObject({
      kind: "invalid-amount",
      title: "Choose an amount from 1 to 10.",
    })
    expect(describeBuyError(new ApiError(500, "internal error"))).toMatchObject({
      kind: "server",
      title: "The workshop lamp flickered. Nothing was lost — try again.",
      refetch: ["market", "inventory", "profile"],
    })
    expect(describeBuyError(new NetworkError("network"))).toMatchObject({
      kind: "offline",
      title: "The workshop is offline. We'll reconnect when we can.",
      unknown: true,
      refetch: ["market", "inventory", "profile"],
    })
  })

  it("maps sell errors, including stall-full expand recovery", () => {
    expect(describeSellError(new ApiError(409, "listing limit reached"))).toMatchObject({
      kind: "listing-limit",
      title: "This listing is full — it holds up to 10.",
      refetch: ["market"],
    })
    const market = makeMarketExport({ market_list: [], market_slots_used: 10, market_slots_total: 10, market_expansion_cost: 500 })
    const full = describeSellError(new ApiError(409, "no free market spaces"), { market })
    expect(full).toMatchObject({
      kind: "stall-full",
      title: "Your stall is full (10 of 10).",
      recovery: "expand",
      refetch: ["market"],
    })
    const maxed = describeSellError(new ApiError(409, "no free market spaces"), {
      market: { ...market, market_slots_used: 20, market_slots_total: 20, market_expansion_cost: null },
    })
    expect(maxed.recovery).toBeUndefined()
    expect(maxed.detail).toContain("Stall fully expanded")
    expect(describeSellError(new ApiError(409, "insufficient items"))).toMatchObject({
      kind: "insufficient-items",
      title: "Your shelves changed — you don't have that many to sell.",
      refetch: ["inventory"],
    })
    expect(describeSellError(new ApiError(409, "insufficient balance"))).toMatchObject({
      title: "Not enough coins in your chest.",
      refetch: ["profile"],
    })
    expect(describeSellError(new ApiError(404, "material not found"))).toMatchObject({
      kind: "not-found",
      title: "That material isn't on your shelves anymore.",
      refetch: ["inventory", "market"],
    })
    expect(describeSellError(new NetworkError("timeout"))).toMatchObject({
      kind: "offline",
      unknown: true,
      refetch: ["market", "inventory"],
    })
    expect(describeSellError(new ApiError(500, "boom"))).toMatchObject({
      kind: "server",
      title: "The workshop lamp flickered. Nothing was lost — try again.",
    })
  })
})
