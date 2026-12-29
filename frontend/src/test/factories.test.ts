import { describe, expect, expectTypeOf, it } from "vitest"
import type {
  AckRobotEventResponse,
  ActiveMix,
  BuyMixerResponse,
  BuyRequest,
  BuyResponse,
  BuyShelfResponse,
  ErrorEnvelope,
  ExpandMarketResponse,
  FavoriteResponse,
  InventoryExport,
  InventoryListItem,
  LoginRequest,
  LoginResponse,
  LogoGrid,
  MarketExport,
  MarketListing,
  MaterialMeta,
  MessageResponse,
  Mix,
  MixerSlot,
  MixerState,
  MixersResponse,
  MixIdRequest,
  MixRequest,
  MixesResponse,
  NewMaterialRequest,
  NextTier,
  PickResponse,
  Profile,
  RegisterRequest,
  RegisterResponse,
  RobotEvent,
  RobotEventsQuery,
  RobotEventsResponse,
  SetForSellRequest,
  SetForSellResponse,
  SlotItem,
  UpgradeMixerResponse,
  UpgradeSlotResponse,
} from "../api/types"
import {
  FIXTURE_ACKNOWLEDGED_AT,
  FIXTURE_DATE_TIME,
  FIXTURE_READY_AT,
  HEX_COLOR_PATTERN,
  MATERIAL_TYPES,
  aSlotItem,
  aValidLogo,
  anEmptySlotItem,
  makeAckRobotEventResponse,
  makeActiveMix,
  makeAdminMarketListing,
  makeBuyMixerResponse,
  makeBuyRequest,
  makeBuyResponse,
  makeBuyShelfResponse,
  makeEmptyMaterialMeta,
  makeErrorEnvelope,
  makeExpandMarketResponse,
  makeFavoriteResponse,
  makeInventoryExport,
  makeInventoryList,
  makeInventoryListItem,
  makeLockedMixerState,
  makeLoginRequest,
  makeLoginResponse,
  makeLogoGrid,
  makeLogos,
  makeMarketExport,
  makeMarketList,
  makeMarketListing,
  makeMaterialMeta,
  makeMessageResponse,
  makeMix,
  makeMixerState,
  makeMixerStateAtTier,
  makeMixersResponse,
  makeMixIdRequest,
  makeMixList,
  makeMixRequest,
  makeMixesResponse,
  makeNewMaterialRequest,
  makeNextTier,
  makeOwnedMixerState,
  makePickResponse,
  makeProfile,
  makeRegisterRequest,
  makeRegisterResponse,
  makeRobotEvent,
  makeRobotEventList,
  makeRobotEventsQuery,
  makeRobotEventsResponse,
  makeSetForSellRequest,
  makeSetForSellResponse,
  makeSlotItem,
  makeSlots,
  makeUnnamedMix,
  makeUpgradeMixerResponse,
  makeUpgradeSlotResponse,
} from "./factories"

function expectValidLogo(logo: LogoGrid): void {
  expect(logo).toHaveLength(10)
  for (const row of logo) {
    expect(row).toHaveLength(10)
    for (const cell of row) {
      expect(cell).toMatch(HEX_COLOR_PATTERN)
    }
  }
}

describe("factories — type coverage", () => {
  it("every factory returns exactly its wire type", () => {
    expectTypeOf(makeErrorEnvelope()).toEqualTypeOf<ErrorEnvelope>()
    expectTypeOf(makeMessageResponse()).toEqualTypeOf<MessageResponse>()
    expectTypeOf(makeRegisterRequest()).toEqualTypeOf<RegisterRequest>()
    expectTypeOf(makeRegisterResponse()).toEqualTypeOf<RegisterResponse>()
    expectTypeOf(makeLoginRequest()).toEqualTypeOf<LoginRequest>()
    expectTypeOf(makeLoginResponse()).toEqualTypeOf<LoginResponse>()
    expectTypeOf(makeProfile()).toEqualTypeOf<Profile>()
    expectTypeOf(makeMaterialMeta()).toEqualTypeOf<MaterialMeta>()
    expectTypeOf(makeEmptyMaterialMeta()).toEqualTypeOf<MaterialMeta>()
    expectTypeOf(aValidLogo()).toEqualTypeOf<LogoGrid>()
    expectTypeOf(makeLogoGrid()).toEqualTypeOf<LogoGrid>()
    expectTypeOf(makeSlotItem()).toEqualTypeOf<SlotItem>()
    expectTypeOf(aSlotItem()).toEqualTypeOf<SlotItem>()
    expectTypeOf(anEmptySlotItem()).toEqualTypeOf<SlotItem>()
    expectTypeOf(makeInventoryListItem()).toEqualTypeOf<InventoryListItem>()
    expectTypeOf(makeInventoryExport()).toEqualTypeOf<InventoryExport>()
    expectTypeOf(makeBuyShelfResponse()).toEqualTypeOf<BuyShelfResponse>()
    expectTypeOf(makeUpgradeSlotResponse()).toEqualTypeOf<UpgradeSlotResponse>()
    expectTypeOf(makeMarketListing()).toEqualTypeOf<MarketListing>()
    expectTypeOf(makeAdminMarketListing()).toEqualTypeOf<MarketListing>()
    expectTypeOf(makeMarketExport()).toEqualTypeOf<MarketExport>()
    expectTypeOf(makeSetForSellRequest()).toEqualTypeOf<SetForSellRequest>()
    expectTypeOf(makeSetForSellResponse()).toEqualTypeOf<SetForSellResponse>()
    expectTypeOf(makeBuyRequest()).toEqualTypeOf<BuyRequest>()
    expectTypeOf(makeBuyResponse()).toEqualTypeOf<BuyResponse>()
    expectTypeOf(
      makeExpandMarketResponse()
    ).toEqualTypeOf<ExpandMarketResponse>()
    expectTypeOf(makeActiveMix()).toEqualTypeOf<ActiveMix>()
    expectTypeOf(makeNextTier()).toEqualTypeOf<NextTier>()
    expectTypeOf(makeMixerState()).toEqualTypeOf<MixerState>()
    expectTypeOf(makeOwnedMixerState(2)).toEqualTypeOf<MixerState>()
    expectTypeOf(makeLockedMixerState(2)).toEqualTypeOf<MixerState>()
    expectTypeOf(makeMixerStateAtTier(1, 0)).toEqualTypeOf<MixerState>()
    expectTypeOf(makeMixersResponse()).toEqualTypeOf<MixersResponse>()
    expectTypeOf(makeBuyMixerResponse()).toEqualTypeOf<BuyMixerResponse>()
    expectTypeOf(
      makeUpgradeMixerResponse()
    ).toEqualTypeOf<UpgradeMixerResponse>()
    expectTypeOf(makeMix()).toEqualTypeOf<Mix>()
    expectTypeOf(makeUnnamedMix()).toEqualTypeOf<Mix>()
    expectTypeOf(makeMixesResponse()).toEqualTypeOf<MixesResponse>()
    expectTypeOf(makeMixRequest()).toEqualTypeOf<MixRequest>()
    expectTypeOf(makeMixIdRequest()).toEqualTypeOf<MixIdRequest>()
    expectTypeOf(makePickResponse()).toEqualTypeOf<PickResponse>()
    expectTypeOf(makeNewMaterialRequest()).toEqualTypeOf<NewMaterialRequest>()
    expectTypeOf(makeFavoriteResponse()).toEqualTypeOf<FavoriteResponse>()
    expectTypeOf(makeRobotEvent()).toEqualTypeOf<RobotEvent>()
    expectTypeOf(makeRobotEventsResponse()).toEqualTypeOf<RobotEventsResponse>()
    expectTypeOf(makeRobotEventsQuery()).toEqualTypeOf<RobotEventsQuery>()
    expectTypeOf(
      makeAckRobotEventResponse()
    ).toEqualTypeOf<AckRobotEventResponse>()
    expect(MATERIAL_TYPES).toEqual(["solid", "gas", "liquid"])
  })
})

describe("factories — required wire keys", () => {
  const SLOT_KEYS = [
    "slot_index",
    "capacity",
    "material_id",
    "material_name",
    "amount",
    "date_time",
    "is_legacy_overfull",
    "material_type",
    "material_logo",
    "favorite",
    "sold_count",
    "material_price",
  ]
  const LISTING_KEYS = [
    "id",
    "user_id",
    "material_id",
    "username",
    "material_name",
    "amount",
    "price",
    "date_time",
    "material_type",
    "material_logo",
    "favorite",
    "sold_count",
    "material_price",
  ]
  const MIXER_KEYS = [
    "slot",
    "owned",
    "mixer_id",
    "tier",
    "tier_key",
    "tier_name",
    "speed_factor",
    "next_tier",
    "upgrade_cost",
    "purchase_cost",
    "active_mix",
  ]
  const MIX_KEYS = [
    "id",
    "user_id",
    "first_ingredient_id",
    "second_ingredient_id",
    "username",
    "material_name",
    "first_ingredient_name",
    "second_ingredient_name",
    "amount",
    "date_time",
    "remaining_seconds",
    "is_new",
    "mixer_id",
    "duration_seconds",
    "ready_at",
    "material_id",
    "material_type",
    "material_logo",
    "favorite",
    "sold_count",
    "material_price",
  ]
  const UNNAMED_MIX_KEYS = [
    ...MIX_KEYS,
    "suggested_price",
    "max_price",
  ]

  const cases: ReadonlyArray<readonly [string, object, readonly string[]]> = [
    ["makeErrorEnvelope", makeErrorEnvelope(), ["error", "message"]],
    ["makeMessageResponse", makeMessageResponse(), ["message"]],
    ["makeRegisterRequest", makeRegisterRequest(), ["username", "password"]],
    ["makeRegisterResponse", makeRegisterResponse(), ["message"]],
    ["makeLoginRequest", makeLoginRequest(), ["username", "password"]],
    ["makeLoginResponse", makeLoginResponse(), ["user_id", "token", "message"]],
    [
      "makeProfile",
      makeProfile(),
      ["id", "username", "balance", "xp", "level"],
    ],
    [
      "makeMaterialMeta",
      makeMaterialMeta(),
      [
        "material_type",
        "material_logo",
        "favorite",
        "sold_count",
        "material_price",
      ],
    ],
    ["makeSlotItem", makeSlotItem(), SLOT_KEYS],
    ["anEmptySlotItem", anEmptySlotItem(), SLOT_KEYS],
    ["aSlotItem", aSlotItem(), SLOT_KEYS],
    [
      "makeInventoryListItem",
      makeInventoryListItem(),
      [
        "id",
        "user_id",
        "material_id",
        "material_name",
        "amount",
        "date_time",
        "material_type",
        "material_logo",
        "favorite",
        "sold_count",
        "material_price",
      ],
    ],
    [
      "makeInventoryExport",
      makeInventoryExport(),
      [
        "slots",
        "slots_total",
        "slots_used",
        "shelves_owned",
        "next_shelf_cost",
        "slot_upgrade_cost",
        "balance",
        "inventory_list",
      ],
    ],
    [
      "makeBuyShelfResponse",
      makeBuyShelfResponse(),
      [
        "message",
        "slots_added",
        "slots_total",
        "shelves_owned",
        "cost",
        "balance",
        "next_shelf_cost",
      ],
    ],
    [
      "makeUpgradeSlotResponse",
      makeUpgradeSlotResponse(),
      ["message", "slot", "cost", "balance"],
    ],
    ["makeMarketListing", makeMarketListing(), LISTING_KEYS],
    ["makeAdminMarketListing", makeAdminMarketListing(), LISTING_KEYS],
    [
      "makeMarketExport",
      makeMarketExport(),
      [
        "market_slots_used",
        "market_slots_total",
        "market_expansion_cost",
        "market_list",
      ],
    ],
    [
      "makeSetForSellRequest",
      makeSetForSellRequest(),
      ["material_id", "amount"],
    ],
    ["makeSetForSellResponse", makeSetForSellResponse(), ["message"]],
    ["makeBuyRequest", makeBuyRequest(), ["market_id", "amount"]],
    [
      "makeBuyResponse",
      makeBuyResponse(),
      ["message", "material_id", "amount", "sold_count", "favorite"],
    ],
    [
      "makeExpandMarketResponse",
      makeExpandMarketResponse(),
      ["message", "market_slots_used", "market_slots_total", "cost", "balance"],
    ],
    [
      "makeActiveMix",
      makeActiveMix(),
      ["mix_id", "status", "ready_at", "remaining_seconds"],
    ],
    ["makeNextTier", makeNextTier(), ["key", "name"]],
    ["makeMixerState", makeMixerState(), MIXER_KEYS],
    ["makeOwnedMixerState", makeOwnedMixerState(1), MIXER_KEYS],
    ["makeLockedMixerState", makeLockedMixerState(2), MIXER_KEYS],
    ["makeMixerStateAtTier", makeMixerStateAtTier(1, 0), MIXER_KEYS],
    ["makeMixersResponse", makeMixersResponse(), ["mixers"]],
    [
      "makeBuyMixerResponse",
      makeBuyMixerResponse(),
      ["message", "mixer", "balance"],
    ],
    [
      "makeUpgradeMixerResponse",
      makeUpgradeMixerResponse(),
      ["message", "mixer", "cost", "balance"],
    ],
    ["makeMix", makeMix(), MIX_KEYS],
    ["makeUnnamedMix", makeUnnamedMix(), UNNAMED_MIX_KEYS],
    ["makeMixesResponse", makeMixesResponse(), ["mixes"]],
    [
      "makeMixRequest",
      makeMixRequest(),
      ["first_ingredient_id", "second_ingredient_id", "amount", "mixer_id"],
    ],
    ["makeMixIdRequest", makeMixIdRequest(), ["id"]],
    [
      "makePickResponse",
      makePickResponse(),
      ["is_picked", "is_new", "remaining_seconds", "message"],
    ],
    [
      "makeNewMaterialRequest",
      makeNewMaterialRequest(),
      ["id", "name", "price", "mix_time", "type", "logo", "favorite"],
    ],
    [
      "makeFavoriteResponse",
      makeFavoriteResponse(),
      ["material_id", "favorite", "message"],
    ],
    [
      "makeRobotEvent",
      makeRobotEvent(),
      [
        "id",
        "material_id",
        "material_name",
        "amount",
        "price",
        "market_id",
        "created_at",
        "acknowledged_at",
        "material_type",
        "material_logo",
        "favorite",
        "sold_count",
        "material_price",
      ],
    ],
    ["makeRobotEventsResponse", makeRobotEventsResponse(), ["events"]],
    [
      "makeAckRobotEventResponse",
      makeAckRobotEventResponse(),
      ["message", "id", "acknowledged_at"],
    ],
    ["makeRobotEventsQuery", makeRobotEventsQuery(), ["include_acknowledged"]],
  ]

  it.each(cases)("%s emits exactly its wire keys", (_name, value, keys) => {
    expect(Object.keys(value).sort()).toEqual([...keys].sort())
  })

  it("keeps the optional message key out of plain mixes", () => {
    expect("message" in makeMix()).toBe(false)
    expect(makeMix({ message: "named" }).message).toBe("named")
  })

  it("keeps naming price bounds on unnamed mixes only", () => {
    expect("suggested_price" in makeMix()).toBe(false)
    expect("max_price" in makeMix()).toBe(false)
    expect("suggested_price" in makeMixList()[0]).toBe(false)
    expect("max_price" in makeMixList()[0]).toBe(false)
    expect(makeUnnamedMix()).toMatchObject({
      suggested_price: 100,
      max_price: 120,
    })
    expect(makeUnnamedMix({ suggested_price: 50, max_price: 80 })).toMatchObject({
      suggested_price: 50,
      max_price: 80,
    })
  })
})

describe("factories — determinism, freshness and overrides", () => {
  const repeatable: ReadonlyArray<readonly [string, () => object]> = [
    ["makeErrorEnvelope", makeErrorEnvelope],
    ["makeMessageResponse", makeMessageResponse],
    ["makeRegisterRequest", makeRegisterRequest],
    ["makeRegisterResponse", makeRegisterResponse],
    ["makeLoginRequest", makeLoginRequest],
    ["makeLoginResponse", makeLoginResponse],
    ["makeProfile", makeProfile],
    ["makeMaterialMeta", makeMaterialMeta],
    ["makeSlotItem", makeSlotItem],
    ["anEmptySlotItem", anEmptySlotItem],
    ["makeInventoryListItem", makeInventoryListItem],
    ["makeInventoryExport", makeInventoryExport],
    ["makeBuyShelfResponse", makeBuyShelfResponse],
    ["makeUpgradeSlotResponse", makeUpgradeSlotResponse],
    ["makeMarketListing", makeMarketListing],
    ["makeAdminMarketListing", makeAdminMarketListing],
    ["makeMarketExport", makeMarketExport],
    ["makeSetForSellRequest", makeSetForSellRequest],
    ["makeSetForSellResponse", makeSetForSellResponse],
    ["makeBuyRequest", makeBuyRequest],
    ["makeBuyResponse", makeBuyResponse],
    ["makeExpandMarketResponse", makeExpandMarketResponse],
    ["makeActiveMix", makeActiveMix],
    ["makeNextTier", makeNextTier],
    ["makeMixerState", makeMixerState],
    ["makeLockedMixerState", makeLockedMixerState],
    ["makeMixersResponse", makeMixersResponse],
    ["makeBuyMixerResponse", makeBuyMixerResponse],
    ["makeUpgradeMixerResponse", makeUpgradeMixerResponse],
    ["makeMix", makeMix],
    ["makeUnnamedMix", makeUnnamedMix],
    ["makeMixesResponse", makeMixesResponse],
    ["makeMixRequest", makeMixRequest],
    ["makeMixIdRequest", makeMixIdRequest],
    ["makePickResponse", makePickResponse],
    ["makeNewMaterialRequest", makeNewMaterialRequest],
    ["makeFavoriteResponse", makeFavoriteResponse],
    ["makeRobotEvent", makeRobotEvent],
    ["makeRobotEventsResponse", makeRobotEventsResponse],
    ["makeRobotEventsQuery", makeRobotEventsQuery],
    ["makeAckRobotEventResponse", makeAckRobotEventResponse],
  ]

  it.each(repeatable)(
    "%s is deterministic and returns a fresh object",
    (_name, make) => {
      const first = make()
      const second = make()
      expect(second).toEqual(first)
      expect(second).not.toBe(first)
    }
  )

  it("never shares nested objects or arrays between calls", () => {
    const slotA = makeSlotItem()
    const slotB = makeSlotItem()
    expect(slotA.material_logo).not.toBe(slotB.material_logo)
    expect(slotA.material_logo?.[0]).not.toBe(slotB.material_logo?.[0])

    const inventoryA = makeInventoryExport()
    const inventoryB = makeInventoryExport()
    expect(inventoryA.slots).not.toBe(inventoryB.slots)
    expect(inventoryA.slots[0]).not.toBe(inventoryB.slots[0])
    expect(inventoryA.inventory_list).not.toBe(inventoryB.inventory_list)
    expect(inventoryA.inventory_list?.[0]).not.toBe(
      inventoryB.inventory_list?.[0]
    )

    const marketA = makeMarketExport()
    const marketB = makeMarketExport()
    expect(marketA.market_list).not.toBe(marketB.market_list)
    expect(marketA.market_list?.[0]).not.toBe(marketB.market_list?.[0])

    const mixersA = makeMixersResponse()
    const mixersB = makeMixersResponse()
    expect(mixersA.mixers).not.toBe(mixersB.mixers)
    expect(mixersA.mixers[0]).not.toBe(mixersB.mixers[0])
    expect(mixersA.mixers[0].next_tier).not.toBe(mixersB.mixers[0].next_tier)

    const mixesA = makeMixesResponse()
    const mixesB = makeMixesResponse()
    expect(mixesA.mixes).not.toBe(mixesB.mixes)
    expect(mixesA.mixes?.[0]).not.toBe(mixesB.mixes?.[0])

    const eventsA = makeRobotEventsResponse()
    const eventsB = makeRobotEventsResponse()
    expect(eventsA.events).not.toBe(eventsB.events)
    expect(eventsA.events?.[0]).not.toBe(eventsB.events?.[0])

    const upgradeA = makeUpgradeSlotResponse()
    const upgradeB = makeUpgradeSlotResponse()
    expect(upgradeA.slot).not.toBe(upgradeB.slot)

    const buyMixerA = makeBuyMixerResponse()
    const buyMixerB = makeBuyMixerResponse()
    expect(buyMixerA.mixer).not.toBe(buyMixerB.mixer)

    const nameA = makeNewMaterialRequest()
    const nameB = makeNewMaterialRequest()
    expect(nameA.logo).not.toBe(nameB.logo)

    const callsA = makeSlots()
    const callsB = makeSlots()
    expect(callsA).not.toBe(callsB)
    expect(callsA[0]).not.toBe(callsB[0])
  })

  it("applies Partial<T> overrides last without mutating the override object", () => {
    const profileOverrides = { balance: 42, username: "override" }
    const profile = makeProfile(profileOverrides)
    expect(profile).toMatchObject(profileOverrides)
    expect(profile.id).toBe(7)
    expect(profileOverrides).toEqual({ balance: 42, username: "override" })

    expect(makeMix({ id: 999, is_new: true }).id).toBe(999)
    expect(makeMix({ material_logo: null }).material_logo).toBeNull()
    expect(
      makeRobotEvent({ acknowledged_at: FIXTURE_ACKNOWLEDGED_AT })
        .acknowledged_at
    ).toBe(FIXTURE_ACKNOWLEDGED_AT)
    expect(makeSlotItem({ slot_index: 4, capacity: 20 }).capacity).toBe(20)
    expect(makeMixerState({ active_mix: makeActiveMix() }).active_mix).toEqual(
      makeActiveMix()
    )
    expect(makeInventoryExport({ slots: makeSlots(10, 0) }).slots_used).toBe(0)
  })

  it("supports explicit null collections on response wrappers", () => {
    expect(makeMixesResponse({ mixes: null }).mixes).toBeNull()
    expect(makeRobotEventsResponse({ events: null }).events).toBeNull()
    expect(makeMarketExport({ market_list: null }).market_list).toBeNull()
    expect(
      makeInventoryExport({ slots: makeSlots(10, 0) }).inventory_list
    ).toBeNull()
  })
})

describe("factories — logo helpers", () => {
  it("aValidLogo returns a fresh 10×10 grid of lowercase #rrggbb colors", () => {
    const logo = aValidLogo()
    expectValidLogo(logo)
    expect(logo).toEqual(makeLogoGrid())
    expect(new Set(logo.flat()).size).toBe(2)
    expect(logo.flat().every((cell) => cell === cell.toLowerCase())).toBe(true)
  })

  it("aValidLogo is deterministic per argument and returns fresh arrays", () => {
    const first = aValidLogo("#112233", "#aabbcc")
    const second = aValidLogo("#112233", "#aabbcc")
    expect(second).toEqual(first)
    expect(second).not.toBe(first)
    expect(second[0]).not.toBe(first[0])
    expect(first.flat()).toContain("#112233")
    expect(first.flat()).toContain("#aabbcc")
  })

  it("makeLogos builds distinct valid grids by index", () => {
    const logos = makeLogos(4)
    expect(logos).toHaveLength(4)
    logos.forEach(expectValidLogo)
    expect(new Set(logos.map((logo) => logo.flat().join(""))).size).toBe(4)
    expect(makeLogos(4)).toEqual(logos)
  })
})

describe("factories — material meta & slots", () => {
  it("builds a filled material meta and the zeroed empty meta", () => {
    const meta = makeMaterialMeta()
    expect(meta.material_type).toBe("solid")
    expect(meta.favorite).toBe(false)
    expect(meta.sold_count).toBe(0)
    expect(meta.material_price).toBe(25)
    expect(meta.material_logo).not.toBeNull()
    expectValidLogo(meta.material_logo as LogoGrid)
    expect(makeMaterialMeta({ material_price: 99 }).material_price).toBe(99)
    expect(makeEmptyMaterialMeta()).toEqual({
      material_type: "",
      material_logo: null,
      favorite: false,
      sold_count: 0,
      material_price: 0,
    })
  })

  it("makeSlotItem is a valid filled slot and anEmptySlotItem is the zero slot", () => {
    const filled = makeSlotItem()
    expect(filled).toMatchObject({
      slot_index: 1,
      capacity: 10,
      material_id: 101,
      material_name: "Glowing Dust",
      amount: 4,
      material_type: "solid",
      favorite: false,
      sold_count: 0,
      material_price: 40,
      date_time: FIXTURE_DATE_TIME,
      is_legacy_overfull: false,
    })
    expectValidLogo(filled.material_logo as LogoGrid)
    expect(aSlotItem()).toEqual(filled)

    const empty = anEmptySlotItem()
    expect(empty).toMatchObject({
      material_id: null,
      material_name: "",
      amount: 0,
      material_type: "",
      material_logo: null,
      favorite: false,
      sold_count: 0,
      material_price: 0,
      is_legacy_overfull: false,
    })
    expect(anEmptySlotItem({ slot_index: 9 }).slot_index).toBe(9)
    expect(anEmptySlotItem({ material_id: 5 }).material_id).toBe(5)
  })

  it("makeSlots produces ordered slots with filled ones first", () => {
    const slots = makeSlots()
    expect(slots).toHaveLength(10)
    expect(slots.map((slot) => slot.slot_index)).toEqual([
      1, 2, 3, 4, 5, 6, 7, 8, 9, 10,
    ])
    expect(slots.slice(0, 2).every((slot) => slot.material_id !== null)).toBe(
      true
    )
    expect(slots.slice(2).every((slot) => slot.material_id === null)).toBe(true)
    expect(slots[0].material_name).toBe("Glowing Dust")
    expect(slots[0].material_price).toBe(40)
    expect(slots[1].material_name).toBe("Fizzy Tonic")
    expect(slots[1].material_type).toBe("liquid")
    expect(slots[1].material_price).toBe(25)

    const full = makeSlots(12, 12)
    expect(full).toHaveLength(12)
    expect(full.every((slot) => slot.material_id !== null)).toBe(true)
    expect(new Set(full.map((slot) => slot.material_id)).size).toBe(12)
    expect(full[2].material_name).toBe("Brew 1")
    expect(full[11].material_name).toBe("Brew 10")
    expect(slots.map((slot) => slot.slot_index)).toEqual(
      makeSlots().map((slot) => slot.slot_index)
    )
  })

  it("makeInventoryList aggregates slots per material, keeping the lowest slot id", () => {
    const list = makeInventoryList([
      makeSlotItem({ slot_index: 1, material_id: 101, amount: 3 }),
      makeSlotItem({ slot_index: 2, material_id: 102, amount: 5 }),
      makeSlotItem({ slot_index: 3, material_id: 101, amount: 4 }),
      anEmptySlotItem({ slot_index: 4 }),
    ])
    expect(list).toHaveLength(2)
    expect(list[0]).toMatchObject({
      id: 1,
      material_id: 101,
      amount: 7,
      material_price: 40,
    })
    expect(list[1]).toMatchObject({
      id: 2,
      material_id: 102,
      amount: 5,
      material_price: 40,
    })
    expect(makeInventoryList([])).toEqual([])
    expect(
      makeInventoryList([makeSlotItem()], { user_id: 99 })[0].user_id
    ).toBe(99)
  })
})

describe("factories — inventory", () => {
  it("makeInventoryExport defaults to 10 slots with 2 filled and a derived list", () => {
    const inventory = makeInventoryExport()
    expect(inventory.slots).toHaveLength(10)
    expect(inventory.slots_total).toBe(10)
    expect(inventory.slots_used).toBe(2)
    expect(inventory.shelves_owned).toBe(1)
    expect(inventory.next_shelf_cost).toBe(300)
    expect(inventory.slot_upgrade_cost).toBe(150)
    expect(inventory.balance).toBe(500)
    expect(inventory.inventory_list).toHaveLength(2)
    expect(inventory.inventory_list?.map((item) => item.material_id)).toEqual([
      101, 102,
    ])
    expect(inventory.inventory_list?.map((item) => item.amount)).toEqual([4, 7])
    expect(inventory.inventory_list?.map((item) => item.id)).toEqual([1, 2])
    expect(inventory.inventory_list?.[0].user_id).toBe(7)
  })

  it("derives totals, shelf cost and list from an overridden slots array", () => {
    const twenty = makeInventoryExport({ slots: makeSlots(20, 3) })
    expect(twenty.slots_total).toBe(20)
    expect(twenty.shelves_owned).toBe(2)
    expect(twenty.next_shelf_cost).toBe(600)
    expect(twenty.slots_used).toBe(3)
    expect(twenty.inventory_list?.map((item) => item.material_id)).toEqual([
      101, 102, 103,
    ])

    const maxed = makeInventoryExport({ slots: makeSlots(30, 0) })
    expect(maxed.slots_total).toBe(30)
    expect(maxed.shelves_owned).toBe(3)
    expect(maxed.next_shelf_cost).toBeNull()
    expect(maxed.slots_used).toBe(0)
    expect(maxed.inventory_list).toBeNull()
  })

  it("respects explicit overrides on derived inventory fields", () => {
    const grown = makeInventoryExport({ slots_total: 20 })
    expect(grown.slots_total).toBe(20)
    expect(grown.shelves_owned).toBe(2)
    expect(grown.next_shelf_cost).toBe(600)

    const inventory = makeInventoryExport({
      slots_used: 9,
      next_shelf_cost: null,
      inventory_list: null,
    })
    expect(inventory.slots_used).toBe(9)
    expect(inventory.next_shelf_cost).toBeNull()
    expect(inventory.inventory_list).toBeNull()
    expect(inventory.slots).toHaveLength(10)
  })

  it("builds shelf and slot upgrade responses", () => {
    expect(makeBuyShelfResponse()).toEqual({
      message: "shelf purchased successfully",
      slots_added: 10,
      slots_total: 20,
      shelves_owned: 2,
      cost: 300,
      balance: 200,
      next_shelf_cost: 600,
    })
    const upgrade = makeUpgradeSlotResponse()
    expect(upgrade).toMatchObject({
      message: "slot upgraded successfully",
      cost: 150,
      balance: 350,
    })
    expect(upgrade.slot.capacity).toBe(20)
    expect(upgrade.slot.slot_index).toBe(1)
  })
})

describe("factories — market", () => {
  it("builds a seller listing, an admin listing and a mixed list", () => {
    const seller = makeMarketListing()
    expect(seller).toMatchObject({
      id: 601,
      user_id: 5,
      username: "cozy_seller",
      material_id: 102,
      material_name: "Fizzy Tonic",
      amount: 3,
      price: 25,
      material_type: "liquid",
      favorite: false,
      sold_count: 2,
      material_price: 25,
    })
    expectValidLogo(seller.material_logo as LogoGrid)

    const admin = makeAdminMarketListing()
    expect(admin).toMatchObject({
      id: 602,
      user_id: 0,
      username: "",
      material_id: 101,
      amount: 10,
      price: 40,
      material_price: 40,
    })

    const list = makeMarketList(3)
    expect(list.map((row) => row.id)).toEqual([601, 602, 603])
    expect(list.map((row) => row.user_id)).toEqual([5, 0, 5])
  })

  it("derives market export totals from market_list", () => {
    const market = makeMarketExport()
    expect(market.market_slots_used).toBe(2)
    expect(market.market_slots_total).toBe(10)
    expect(market.market_expansion_cost).toBe(500)
    expect(market.market_list).toHaveLength(2)

    const empty = makeMarketExport({ market_list: null })
    expect(empty.market_slots_used).toBe(0)
    expect(empty.market_list).toBeNull()

    const expanded = makeMarketExport({
      market_list: makeMarketList(12),
      market_slots_total: 20,
    })
    expect(expanded.market_slots_used).toBe(12)
    expect(expanded.market_expansion_cost).toBeNull()
  })

  it("builds trade request/response fixtures", () => {
    expect(makeSetForSellRequest()).toEqual({ material_id: 101, amount: 2 })
    expect(makeSetForSellResponse().message).toBe(
      "item listed for sale successfully"
    )
    expect(makeBuyRequest()).toEqual({ market_id: 601, amount: 1 })
    expect(makeBuyResponse()).toEqual({
      message: "purchase completed successfully",
      material_id: 102,
      amount: 1,
      sold_count: 3,
      favorite: false,
    })
    expect(makeExpandMarketResponse()).toMatchObject({
      message: "market expanded successfully",
      market_slots_total: 20,
      cost: 500,
    })
  })
})

describe("factories — mixers", () => {
  it("defaults to an owned, idle Woody slot 1", () => {
    const mixer = makeMixerState()
    expect(mixer).toEqual({
      slot: 1,
      owned: true,
      mixer_id: 1,
      tier: 0,
      tier_key: "woody",
      tier_name: "Woody",
      speed_factor: 1,
      next_tier: { key: "rocky", name: "Rocky" },
      upgrade_cost: 200,
      purchase_cost: null,
      active_mix: null,
    })
  })

  it("builds coherent locked slots with the backend purchase costs", () => {
    expect(makeLockedMixerState(2)).toEqual({
      slot: 2,
      owned: false,
      mixer_id: null,
      tier: null,
      tier_key: null,
      tier_name: null,
      speed_factor: null,
      next_tier: null,
      upgrade_cost: null,
      purchase_cost: 800,
      active_mix: null,
    })
    expect(makeLockedMixerState(3).purchase_cost).toBe(1600)
    expect(makeLockedMixerState(4).purchase_cost).toBe(3200)
    expect(makeOwnedMixerState(3)).toMatchObject({
      slot: 3,
      owned: true,
      mixer_id: 3,
      purchase_cost: null,
    })
  })

  it("mirrors the eight backend tiers, nulling next_tier/upgrade_cost at max", () => {
    const expected = [
      ["woody", "Woody", 1, 200, "rocky", "Rocky"],
      ["rocky", "Rocky", 1.25, 400, "iron", "Iron"],
      ["iron", "Iron", 1.6, 800, "bronze", "Bronze"],
      ["bronze", "Bronze", 2, 1500, "silver", "Silver"],
      ["silver", "Silver", 2.5, 2500, "golden", "Golden"],
      ["golden", "Golden", 3.2, 4000, "diamond", "Diamond"],
      ["diamond", "Diamond", 4, 6000, "rainbow_magician", "Rainbow Magician"],
    ] as const
    expected.forEach(([key, name, speed, cost, nextKey, nextName], tier) => {
      const mixer = makeMixerStateAtTier(1, tier)
      expect(mixer).toMatchObject({
        slot: 1,
        owned: true,
        tier,
        tier_key: key,
        tier_name: name,
        speed_factor: speed,
        upgrade_cost: cost,
        next_tier: { key: nextKey, name: nextName },
      })
    })

    const max = makeMixerStateAtTier(2, 7)
    expect(max).toMatchObject({
      slot: 2,
      mixer_id: 2,
      tier: 7,
      tier_key: "rainbow_magician",
      tier_name: "Rainbow Magician",
      speed_factor: 5,
      next_tier: null,
      upgrade_cost: null,
      purchase_cost: null,
    })
    expect(makeMixerStateAtTier(1, -3).tier).toBe(0)
    expect(makeMixerStateAtTier(1, 99).tier).toBe(7)
    expect(
      makeMixerStateAtTier(1, 1, { active_mix: makeActiveMix() }).active_mix
    ).not.toBeNull()
  })

  it("makeMixersResponse always lists four slots: 1 owned, 2–4 locked", () => {
    const response = makeMixersResponse()
    expect(response.mixers).toHaveLength(4)
    expect(response.mixers.map((mixer) => mixer.slot)).toEqual([1, 2, 3, 4])
    const ownedSlots: MixerSlot[] = response.mixers
      .filter((mixer) => mixer.owned)
      .map((mixer) => mixer.slot)
    expect(ownedSlots).toEqual([1])
    expect(
      response.mixers
        .filter((mixer) => !mixer.owned)
        .map((m) => m.purchase_cost)
    ).toEqual([800, 1600, 3200])
  })

  it("builds active mix, next tier, buy and upgrade responses", () => {
    expect(makeActiveMix()).toEqual({
      mix_id: 501,
      status: "ready",
      ready_at: FIXTURE_READY_AT,
      remaining_seconds: 0,
    })
    expect(makeActiveMix({ status: "mixing", remaining_seconds: 12 })).toEqual({
      mix_id: 501,
      status: "mixing",
      ready_at: FIXTURE_READY_AT,
      remaining_seconds: 12,
    })
    expect(makeNextTier()).toEqual({ key: "rocky", name: "Rocky" })

    const buy = makeBuyMixerResponse()
    expect(buy.message).toBe("mixer purchased successfully")
    expect(buy.mixer).toMatchObject({
      slot: 2,
      owned: true,
      tier: 0,
      purchase_cost: null,
    })
    expect(typeof buy.balance).toBe("number")

    const upgrade = makeUpgradeMixerResponse()
    expect(upgrade).toMatchObject({
      message: "mixer upgraded successfully",
      cost: 200,
    })
    expect(upgrade.mixer).toMatchObject({
      slot: 1,
      tier: 1,
      tier_key: "rocky",
      tier_name: "Rocky",
      speed_factor: 1.25,
      next_tier: { key: "iron", name: "Iron" },
      upgrade_cost: 400,
    })
  })
})

describe("factories — mixes, naming & favorites", () => {
  it("makeMix is a named, finished, ready-to-pick mix", () => {
    const mix = makeMix()
    expect(mix).toMatchObject({
      id: 501,
      user_id: 7,
      username: "alchemist",
      first_ingredient_id: 101,
      second_ingredient_id: 102,
      first_ingredient_name: "Glowing Dust",
      second_ingredient_name: "Fizzy Tonic",
      material_name: "Sunlit Tonic",
      material_id: 201,
      material_type: "liquid",
      amount: 2,
      remaining_seconds: 0,
      is_new: false,
      mixer_id: 1,
      duration_seconds: 30,
      favorite: false,
      sold_count: 0,
      material_price: 25,
      date_time: FIXTURE_DATE_TIME,
      ready_at: FIXTURE_READY_AT,
    })
    expect("suggested_price" in mix).toBe(false)
    expect("max_price" in mix).toBe(false)
    expectValidLogo(mix.material_logo as LogoGrid)
    expect(Date.parse(mix.ready_at) - Date.parse(mix.date_time)).toBe(30_000)
  })

  it("makeUnnamedMix is the zeroed, still-unnamed recipe result", () => {
    const mix = makeUnnamedMix()
    expect(mix).toMatchObject({
      is_new: true,
      material_id: 0,
      material_name: "",
      material_type: "",
      material_logo: null,
      favorite: false,
      sold_count: 0,
      material_price: 0,
      suggested_price: 100,
      max_price: 120,
    })
    expect(mix.id).toBe(501)
    expect(mix.mixer_id).toBe(1)
    expect(mix.is_new && mix.material_id === 0).toBe(true)
    expect(
      makeUnnamedMix({ is_new: false, material_id: 300, material_name: "X" })
    ).toMatchObject({ is_new: false, material_id: 300, material_name: "X" })
  })

  it("makeMixList assigns distinct index-based ids and cycles mixers 1..4", () => {
    const mixes = makeMixList(5)
    expect(mixes.map((mix) => mix.id)).toEqual([501, 502, 503, 504, 505])
    expect(mixes.map((mix) => mix.mixer_id)).toEqual([1, 2, 3, 4, 1])
    expect(mixes.map((mix) => mix.material_id)).toEqual([
      201, 202, 203, 204, 205,
    ])
    expect(new Set(mixes.map((mix) => mix.material_name)).size).toBe(5)
    expect(makeMixList(5)).toEqual(mixes)
    expect(makeMixList()).toHaveLength(2)
  })

  it("wraps mixes and builds pick / naming / favorite fixtures", () => {
    expect(makeMixesResponse().mixes).toEqual([makeMix()])
    expect(makeMixesResponse({ mixes: null }).mixes).toBeNull()

    expect(makeMixRequest()).toEqual({
      first_ingredient_id: 101,
      second_ingredient_id: 102,
      amount: 2,
      mixer_id: 1,
    })
    expect(makeMixRequest({ amount: 5 })).toEqual({
      first_ingredient_id: 101,
      second_ingredient_id: 102,
      amount: 5,
      mixer_id: 1,
    })
    expect(makeMixIdRequest()).toEqual({ id: 501 })
    expect(makePickResponse()).toEqual({
      is_picked: true,
      is_new: false,
      remaining_seconds: 0,
      message: "mix picked up successfully",
    })
    expect(makePickResponse({ is_picked: false, is_new: true })).toMatchObject({
      is_picked: false,
      is_new: true,
    })

    const named = makeNewMaterialRequest()
    expect(named).toMatchObject({
      id: 501,
      name: "Sunlit Tonic",
      price: 25,
      mix_time: 30,
      type: "liquid",
      favorite: false,
    })
    expectValidLogo(named.logo as LogoGrid)
    expect(makeNewMaterialRequest({ name: "Other" }).logo).toHaveLength(10)

    expect(makeFavoriteResponse()).toEqual({
      material_id: 101,
      favorite: true,
      message: "favorite added successfully",
    })
    expect(makeFavoriteResponse({ favorite: false }).favorite).toBe(false)
  })
})

describe("factories — robot events, auth & misc", () => {
  it("makeRobotEvent carries the full MaterialMeta including favorite and sold_count", () => {
    const event = makeRobotEvent()
    expect(event).toMatchObject({
      id: 701,
      material_id: 102,
      material_name: "Fizzy Tonic",
      amount: 3,
      price: 25,
      market_id: 601,
      created_at: FIXTURE_DATE_TIME,
      acknowledged_at: null,
      material_type: "liquid",
      favorite: false,
      sold_count: 3,
      material_price: 25,
    })
    expect(typeof event.favorite).toBe("boolean")
    expect(typeof event.sold_count).toBe("number")
    expect(typeof event.material_price).toBe("number")
    expectValidLogo(event.material_logo as LogoGrid)
    expect(makeRobotEvent({ favorite: true, sold_count: 9 })).toMatchObject({
      favorite: true,
      sold_count: 9,
    })
  })

  it("makeRobotEventList assigns distinct ids, markets and names", () => {
    const events = makeRobotEventList(3)
    expect(events.map((event) => event.id)).toEqual([701, 702, 703])
    expect(events.map((event) => event.market_id)).toEqual([601, 602, 603])
    expect(events.map((event) => event.material_id)).toEqual([102, 103, 104])
    expect(new Set(events.map((event) => event.material_name)).size).toBe(3)
    expect(events.every((event) => event.acknowledged_at === null)).toBe(true)
    expect(makeRobotEventList(3)).toEqual(events)
  })

  it("wraps robot events and builds ack/query fixtures", () => {
    expect(makeRobotEventsResponse().events).toEqual([makeRobotEvent()])
    expect(makeRobotEventsResponse({ events: null }).events).toBeNull()
    expect(makeRobotEventsQuery()).toEqual({ include_acknowledged: true })
    expect(makeRobotEventsQuery({ include_acknowledged: false })).toEqual({
      include_acknowledged: false,
    })

    const ack = makeAckRobotEventResponse()
    expect(ack).toEqual({
      message: "robot event acknowledged",
      id: 701,
      acknowledged_at: FIXTURE_ACKNOWLEDGED_AT,
    })
    expect(Date.parse(ack.acknowledged_at)).toBeGreaterThan(
      Date.parse(FIXTURE_DATE_TIME)
    )
  })

  it("builds auth fixtures and error/message envelopes", () => {
    expect(makeRegisterRequest()).toEqual({
      username: "new_alchemist",
      password: "cozy-secret-123",
    })
    expect(makeRegisterResponse()).toEqual({
      message: "registration successful",
    })
    expect(makeLoginRequest()).toEqual({
      username: "alchemist",
      password: "cozy-secret-123",
    })
    expect(makeLoginResponse()).toEqual({
      user_id: 7,
      token: "test-session-token",
      message: "login successful",
    })
    expect(makeProfile()).toEqual({
      id: 7,
      username: "alchemist",
      balance: 500,
      xp: 120,
      level: 3,
    })
    expect(makeProfile({ level: 9, xp: 0 })).toEqual({
      id: 7,
      username: "alchemist",
      balance: 500,
      xp: 0,
      level: 9,
    })

    expect(makeErrorEnvelope()).toEqual({
      error: "insufficient balance",
      message: "You do not have enough coins.",
    })
    expect(makeErrorEnvelope({ error: "mixer busy" })).toMatchObject({
      error: "mixer busy",
    })
    expect(makeMessageResponse()).toEqual({ message: "ok" })
    expect(makeMessageResponse({ message: "saved" }).message).toBe("saved")
  })
})
