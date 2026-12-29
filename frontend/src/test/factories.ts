/**
 * Typed fixture factories for every wire type in `api/types.ts` (design `04`
 * §5.1, FE-0e).
 *
 * Rules:
 * - Every `makeX(overrides?)` returns a fresh, valid object on every call and
 *   applies `Partial<T>` overrides last. No `Math.random`, no clocks and no
 *   module-level id counters: calling a factory twice with the same input
 *   yields deeply equal, non-shared objects.
 * - Defaults mirror the real backend economy (`gameconfig`): 10 starting
 *   slots, shelf costs 300/600, slot upgrade 150 (capacity 10 → 20), market
 *   10 → 20 for 500, mixer slots 2..4 at 800/1600/3200, tier 0 Woody with the
 *   real tier names/speeds/upgrade costs and a 30 s discovery mix.
 * - Collection helpers (`makeSlots`, `makeMixList`, …) assign distinct,
 *   index-based ids so lists are safe for React keys and query caches.
 * - Timestamps are pinned constants so tests can assert on them.
 */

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
  MaterialType,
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

// ---------------------------------------------------------------------------
// Shared constants (deterministic clock / ids / economy)
// ---------------------------------------------------------------------------

/** `date_time` / `created_at` used by every fixture. */
export const FIXTURE_DATE_TIME = "2026-01-15T12:00:00Z"
/** `ready_at` of a default 30 s mix started at `FIXTURE_DATE_TIME`. */
export const FIXTURE_READY_AT = "2026-01-15T12:00:30Z"
/** `acknowledged_at` written by `makeAckRobotEventResponse`. */
export const FIXTURE_ACKNOWLEDGED_AT = "2026-01-15T12:05:00Z"

export const FIXTURE_USER_ID = 7
export const FIXTURE_USERNAME = "alchemist"
export const FIXTURE_LOGO_FILL = "#3aa36b"
export const FIXTURE_LOGO_ACCENT = "#f2b33d"

/** Lowercase `#rrggbb` test used by the logo helpers and tests. */
export const HEX_COLOR_PATTERN = /^#[0-9a-f]{6}$/

/** Valid `MaterialType` values, in backend order. */
export const MATERIAL_TYPES: readonly MaterialType[] = [
  "solid",
  "gas",
  "liquid",
]

const EMPTY_META: MaterialMeta = {
  material_type: "",
  material_logo: null,
  favorite: false,
  sold_count: 0,
  material_price: 0,
}

const HEX_CHARS = "0123456789abcdef"

/** Deterministic lowercase hex color derived from an index (no randomness). */
function fixtureColor(index: number): string {
  let value = (index * 2654435761) >>> 0
  let color = "#"
  for (let i = 0; i < 6; i++) {
    color += HEX_CHARS[value & 0xf]
    value >>>= 4
  }
  return color
}

// ---------------------------------------------------------------------------
// Shared helpers: logo grid & material meta
// ---------------------------------------------------------------------------

/**
 * A fresh 10×10 grid of lowercase `#rrggbb` colors, row-major: `fill` with a
 * small square "sigil" in `accent`. Deterministic for the same arguments.
 */
export function aValidLogo(
  fill: string = FIXTURE_LOGO_FILL,
  accent: string = FIXTURE_LOGO_ACCENT
): LogoGrid {
  return Array.from({ length: 10 }, (_, row) =>
    Array.from({ length: 10 }, (_, col) => {
      const onRing =
        row >= 2 &&
        row <= 7 &&
        col >= 2 &&
        col <= 7 &&
        (row === 2 || row === 7 || col === 2 || col === 7)
      const inCore = row >= 4 && row <= 5 && col >= 4 && col <= 5
      return onRing || inCore ? accent : fill
    })
  )
}

/** Alias of `aValidLogo` for callers that prefer the `makeX` naming. */
export function makeLogoGrid(
  fill: string = FIXTURE_LOGO_FILL,
  accent: string = FIXTURE_LOGO_ACCENT
): LogoGrid {
  return aValidLogo(fill, accent)
}

/** A grid of `colors.length` distinct valid logos (deterministic by index). */
export function makeLogos(count: number): LogoGrid[] {
  return Array.from({ length: count }, (_, index) =>
    aValidLogo(fixtureColor(index + 1), fixtureColor(index + 41))
  )
}

/** Zeroed meta of an unnamed mix / empty slot. */
export function makeEmptyMaterialMeta(): MaterialMeta {
  return { ...EMPTY_META }
}

/** Default named-material meta: `solid`, fresh logo, not favorite, 0 sold, 25 coins. */
export function makeMaterialMeta(
  overrides: Partial<MaterialMeta> = {}
): MaterialMeta {
  return {
    material_type: "solid",
    material_logo: aValidLogo(),
    favorite: false,
    sold_count: 0,
    material_price: 25,
    ...overrides,
  }
}

// ---------------------------------------------------------------------------
// Errors & messages
// ---------------------------------------------------------------------------

export function makeErrorEnvelope(
  overrides: Partial<ErrorEnvelope> = {}
): ErrorEnvelope {
  return {
    error: "insufficient balance",
    message: "You do not have enough coins.",
    ...overrides,
  }
}

export function makeMessageResponse(
  overrides: Partial<MessageResponse> = {}
): MessageResponse {
  return { message: "ok", ...overrides }
}

// ---------------------------------------------------------------------------
// Auth & profile
// ---------------------------------------------------------------------------

export function makeRegisterRequest(
  overrides: Partial<RegisterRequest> = {}
): RegisterRequest {
  return {
    username: "new_alchemist",
    password: "cozy-secret-123",
    ...overrides,
  }
}

export function makeRegisterResponse(
  overrides: Partial<RegisterResponse> = {}
): RegisterResponse {
  return { message: "registration successful", ...overrides }
}

export function makeLoginRequest(
  overrides: Partial<LoginRequest> = {}
): LoginRequest {
  return {
    username: FIXTURE_USERNAME,
    password: "cozy-secret-123",
    ...overrides,
  }
}

export function makeLoginResponse(
  overrides: Partial<LoginResponse> = {}
): LoginResponse {
  return {
    user_id: FIXTURE_USER_ID,
    token: "test-session-token",
    message: "login successful",
    ...overrides,
  }
}

export function makeProfile(overrides: Partial<Profile> = {}): Profile {
  return {
    id: FIXTURE_USER_ID,
    username: FIXTURE_USERNAME,
    balance: 500,
    xp: 120,
    level: 3,
    ...overrides,
  }
}

// ---------------------------------------------------------------------------
// Inventory
// ---------------------------------------------------------------------------

/** One filled slot: material 101 "Glowing Dust" (40 coins), 4 of 10. */
export function makeSlotItem(overrides: Partial<SlotItem> = {}): SlotItem {
  return {
    slot_index: 1,
    capacity: 10,
    material_id: 101,
    material_name: "Glowing Dust",
    amount: 4,
    date_time: FIXTURE_DATE_TIME,
    is_legacy_overfull: false,
    material_type: "solid",
    material_logo: aValidLogo(),
    favorite: false,
    sold_count: 0,
    material_price: 40,
    ...overrides,
  }
}

/** Short alias of `makeSlotItem` (brief naming). */
export function aSlotItem(overrides: Partial<SlotItem> = {}): SlotItem {
  return makeSlotItem(overrides)
}

/** One empty slot: `material_id: null`, zero meta, `amount: 0`. */
export function anEmptySlotItem(overrides: Partial<SlotItem> = {}): SlotItem {
  return makeSlotItem({
    material_id: null,
    material_name: "",
    amount: 0,
    ...EMPTY_META,
    ...overrides,
  })
}

interface FilledContent {
  material_id: number
  material_name: string
  material_type: MaterialType
  material_price: number
  amount: number
}

function filledSlotContent(index: number): FilledContent {
  if (index === 1) {
    return {
      material_id: 101,
      material_name: "Glowing Dust",
      material_type: "solid",
      material_price: 40,
      amount: 4,
    }
  }
  if (index === 2) {
    return {
      material_id: 102,
      material_name: "Fizzy Tonic",
      material_type: "liquid",
      material_price: 25,
      amount: 7,
    }
  }
  return {
    material_id: 100 + index,
    material_name: `Brew ${index - 2}`,
    material_type: MATERIAL_TYPES[(index - 3) % MATERIAL_TYPES.length],
    material_price: 10 + index,
    amount: ((index - 1) % 10) + 1,
  }
}

/**
 * `count` slots indexed 1..count. The first `filled` slots hold materials
 * (slot 1 "Glowing Dust", slot 2 "Fizzy Tonic", then generated brews); the
 * rest are empty.
 */
export function makeSlots(count = 10, filled = 2): SlotItem[] {
  const filledCount = Math.max(0, Math.min(filled, count))
  return Array.from({ length: count }, (_, i) => {
    const index = i + 1
    if (index > filledCount) return anEmptySlotItem({ slot_index: index })
    return makeSlotItem({
      slot_index: index,
      ...filledSlotContent(index),
      material_logo: aValidLogo(fixtureColor(index), fixtureColor(index + 40)),
    })
  })
}

/** One aggregate row: material 101 "Glowing Dust", amount 4. */
export function makeInventoryListItem(
  overrides: Partial<InventoryListItem> = {}
): InventoryListItem {
  return {
    id: 1,
    user_id: FIXTURE_USER_ID,
    material_id: 101,
    material_name: "Glowing Dust",
    amount: 4,
    date_time: FIXTURE_DATE_TIME,
    material_type: "solid",
    material_logo: aValidLogo(),
    favorite: false,
    sold_count: 0,
    material_price: 40,
    ...overrides,
  }
}

/** Aggregates filled slots into one row per `material_id` (first-seen order). */
export function makeInventoryList(
  slots: readonly SlotItem[],
  overrides: Partial<InventoryListItem> = {}
): InventoryListItem[] {
  const byMaterial = new Map<number, InventoryListItem>()
  for (const slot of slots) {
    if (slot.material_id === null) continue
    const existing = byMaterial.get(slot.material_id)
    if (existing) {
      existing.amount += slot.amount
      continue
    }
    byMaterial.set(slot.material_id, {
      id: slot.slot_index,
      user_id: FIXTURE_USER_ID,
      material_id: slot.material_id,
      material_name: slot.material_name,
      amount: slot.amount,
      date_time: slot.date_time,
      material_type: slot.material_type,
      material_logo: slot.material_logo,
      favorite: slot.favorite,
      sold_count: slot.sold_count,
      material_price: slot.material_price,
      ...overrides,
    })
  }
  return [...byMaterial.values()]
}

function isFilledSlot(slot: SlotItem): boolean {
  return (
    slot.material_id !== null || slot.material_name !== "" || slot.amount > 0
  )
}

function defaultNextShelfCost(slotsTotal: number): number | null {
  if (slotsTotal < 20) return 300
  if (slotsTotal < 30) return 600
  return null
}

/**
 * Valid export derived from `overrides.slots` (default: 10 slots, 2 filled):
 * `slots_used`, `shelves_owned`, `next_shelf_cost` and `inventory_list`
 * follow the slots (and an overridden `slots_total`) unless explicitly
 * overridden.
 */
export function makeInventoryExport(
  overrides: Partial<InventoryExport> = {}
): InventoryExport {
  const slots = overrides.slots ?? makeSlots()
  const slotsTotal = overrides.slots_total ?? Math.max(10, slots.length)
  const slotsUsed = slots.filter(isFilledSlot).length
  const inventoryList = makeInventoryList(slots)
  return {
    slots,
    slots_total: slotsTotal,
    slots_used: slotsUsed,
    shelves_owned: Math.ceil(slotsTotal / 10),
    next_shelf_cost: defaultNextShelfCost(slotsTotal),
    slot_upgrade_cost: 150,
    balance: 500,
    inventory_list: inventoryList.length > 0 ? inventoryList : null,
    ...overrides,
  }
}

export function makeBuyShelfResponse(
  overrides: Partial<BuyShelfResponse> = {}
): BuyShelfResponse {
  return {
    message: "shelf purchased successfully",
    slots_added: 10,
    slots_total: 20,
    shelves_owned: 2,
    cost: 300,
    balance: 200,
    next_shelf_cost: 600,
    ...overrides,
  }
}

export function makeUpgradeSlotResponse(
  overrides: Partial<UpgradeSlotResponse> = {}
): UpgradeSlotResponse {
  return {
    message: "slot upgraded successfully",
    slot: makeSlotItem({ capacity: 20 }),
    cost: 150,
    balance: 350,
    ...overrides,
  }
}

// ---------------------------------------------------------------------------
// Market
// ---------------------------------------------------------------------------

/** Seller listing: id 601, user 5 "cozy_seller", 3 × "Fizzy Tonic" at 25. */
export function makeMarketListing(
  overrides: Partial<MarketListing> = {}
): MarketListing {
  return {
    id: 601,
    user_id: 5,
    material_id: 102,
    username: "cozy_seller",
    material_name: "Fizzy Tonic",
    amount: 3,
    price: 25,
    date_time: FIXTURE_DATE_TIME,
    material_type: "liquid",
    material_logo: aValidLogo(FIXTURE_LOGO_ACCENT, FIXTURE_LOGO_FILL),
    favorite: false,
    sold_count: 2,
    material_price: 25,
    ...overrides,
  }
}

/** Admin listing: `user_id: 0`, empty username (backend sends `""`). */
export function makeAdminMarketListing(
  overrides: Partial<MarketListing> = {}
): MarketListing {
  return makeMarketListing({
    id: 602,
    user_id: 0,
    username: "",
    material_id: 101,
    material_name: "Glowing Dust",
    material_type: "solid",
    amount: 10,
    price: 40,
    sold_count: 0,
    material_price: 40,
    material_logo: aValidLogo(),
    ...overrides,
  })
}

/** `count` listings: even indexes are sellers, odd indexes are admin rows. */
export function makeMarketList(count = 2): MarketListing[] {
  return Array.from({ length: count }, (_, index) =>
    index % 2 === 0
      ? makeMarketListing({ id: 601 + index })
      : makeAdminMarketListing({ id: 601 + index })
  )
}

/**
 * Valid export derived from `overrides.market_list` (default: one seller row
 * plus one admin row): `market_slots_used` follows the list length;
 * `market_expansion_cost` is `null` once the stall is at 20 spaces.
 */
export function makeMarketExport(
  overrides: Partial<MarketExport> = {}
): MarketExport {
  const marketList =
    overrides.market_list === undefined
      ? [makeMarketListing(), makeAdminMarketListing()]
      : overrides.market_list
  const slotsTotal = overrides.market_slots_total ?? 10
  return {
    market_slots_used: marketList?.length ?? 0,
    market_slots_total: slotsTotal,
    market_expansion_cost: slotsTotal >= 20 ? null : 500,
    market_list: marketList,
    ...overrides,
  }
}

export function makeSetForSellRequest(
  overrides: Partial<SetForSellRequest> = {}
): SetForSellRequest {
  return { material_id: 101, amount: 2, ...overrides }
}

export function makeSetForSellResponse(
  overrides: Partial<SetForSellResponse> = {}
): SetForSellResponse {
  return { message: "item listed for sale successfully", ...overrides }
}

export function makeBuyRequest(
  overrides: Partial<BuyRequest> = {}
): BuyRequest {
  return { market_id: 601, amount: 1, ...overrides }
}

export function makeBuyResponse(
  overrides: Partial<BuyResponse> = {}
): BuyResponse {
  return {
    message: "purchase completed successfully",
    material_id: 102,
    amount: 1,
    sold_count: 3,
    favorite: false,
    ...overrides,
  }
}

export function makeExpandMarketResponse(
  overrides: Partial<ExpandMarketResponse> = {}
): ExpandMarketResponse {
  return {
    message: "market expanded successfully",
    market_slots_used: 0,
    market_slots_total: 20,
    cost: 500,
    balance: 0,
    ...overrides,
  }
}

// ---------------------------------------------------------------------------
// Mixers
// ---------------------------------------------------------------------------

/** Tier table mirrored from backend `gameconfig.MixerTiers`. */
const MIXER_TIERS = [
  { key: "woody", name: "Woody", speed: 1, upgradeCost: 200 },
  { key: "rocky", name: "Rocky", speed: 1.25, upgradeCost: 400 },
  { key: "iron", name: "Iron", speed: 1.6, upgradeCost: 800 },
  { key: "bronze", name: "Bronze", speed: 2, upgradeCost: 1500 },
  { key: "silver", name: "Silver", speed: 2.5, upgradeCost: 2500 },
  { key: "golden", name: "Golden", speed: 3.2, upgradeCost: 4000 },
  { key: "diamond", name: "Diamond", speed: 4, upgradeCost: 6000 },
  {
    key: "rainbow_magician",
    name: "Rainbow Magician",
    speed: 5,
    upgradeCost: 0,
  },
] as const

/** Purchase cost indexed by locked mixer slot (2..4); slot 1 is never locked. */
const MIXER_SLOT_COSTS: Record<MixerSlot, number> = {
  1: 800,
  2: 800,
  3: 1600,
  4: 3200,
}

export function makeNextTier(overrides: Partial<NextTier> = {}): NextTier {
  return { key: "rocky", name: "Rocky", ...overrides }
}

export function makeActiveMix(overrides: Partial<ActiveMix> = {}): ActiveMix {
  return {
    mix_id: 501,
    status: "ready",
    ready_at: FIXTURE_READY_AT,
    remaining_seconds: 0,
    ...overrides,
  }
}

/** Default owned, idle slot 1 at tier 0 (Woody, ×1, next Rocky for 200). */
export function makeMixerState(
  overrides: Partial<MixerState> = {}
): MixerState {
  return makeOwnedMixerState(1, overrides)
}

export function makeOwnedMixerState(
  slot: MixerSlot = 1,
  overrides: Partial<MixerState> = {}
): MixerState {
  const tier = MIXER_TIERS[0]
  return {
    slot,
    owned: true,
    mixer_id: slot,
    tier: 0,
    tier_key: tier.key,
    tier_name: tier.name,
    speed_factor: tier.speed,
    next_tier: { key: MIXER_TIERS[1].key, name: MIXER_TIERS[1].name },
    upgrade_cost: tier.upgradeCost,
    purchase_cost: null,
    active_mix: null,
    ...overrides,
  }
}

/** Locked mixer slot: every owned field `null`, `purchase_cost` from economy. */
export function makeLockedMixerState(
  slot: MixerSlot = 2,
  overrides: Partial<MixerState> = {}
): MixerState {
  return {
    slot,
    owned: false,
    mixer_id: null,
    tier: null,
    tier_key: null,
    tier_name: null,
    speed_factor: null,
    next_tier: null,
    upgrade_cost: null,
    purchase_cost: MIXER_SLOT_COSTS[slot],
    active_mix: null,
    ...overrides,
  }
}

/**
 * Mixer state at any tier index 0..7 (helper for upgrade tests). Out-of-range
 * tiers clamp to 0 or 7. At the max tier `next_tier` and `upgrade_cost` are
 * `null`; `overrides` are applied last.
 */
export function makeMixerStateAtTier(
  slot: MixerSlot,
  tierIndex: number,
  overrides: Partial<MixerState> = {}
): MixerState {
  const index = Math.max(0, Math.min(MIXER_TIERS.length - 1, tierIndex))
  const tier = MIXER_TIERS[index]
  const next = MIXER_TIERS[index + 1]
  return makeOwnedMixerState(slot, {
    tier: index,
    tier_key: tier.key,
    tier_name: tier.name,
    speed_factor: tier.speed,
    next_tier: next ? { key: next.key, name: next.name } : null,
    upgrade_cost: next ? tier.upgradeCost : null,
    ...overrides,
  })
}

/** Always four entries: slot 1 owned, slots 2–4 locked. */
export function makeMixersResponse(
  overrides: Partial<MixersResponse> = {}
): MixersResponse {
  return {
    mixers: [
      makeOwnedMixerState(1),
      makeLockedMixerState(2),
      makeLockedMixerState(3),
      makeLockedMixerState(4),
    ],
    ...overrides,
  }
}

export function makeBuyMixerResponse(
  overrides: Partial<BuyMixerResponse> = {}
): BuyMixerResponse {
  return {
    message: "mixer purchased successfully",
    mixer: makeOwnedMixerState(2),
    balance: 200,
    ...overrides,
  }
}

export function makeUpgradeMixerResponse(
  overrides: Partial<UpgradeMixerResponse> = {}
): UpgradeMixerResponse {
  return {
    message: "mixer upgraded successfully",
    mixer: makeMixerStateAtTier(1, 1),
    cost: 200,
    balance: 300,
    ...overrides,
  }
}

// ---------------------------------------------------------------------------
// Mixes & naming
// ---------------------------------------------------------------------------

/** Named, finished mix ready to pick up: id 501, material 201 "Sunlit Tonic". */
export function makeMix(overrides: Partial<Mix> = {}): Mix {
  return {
    id: 501,
    user_id: FIXTURE_USER_ID,
    first_ingredient_id: 101,
    second_ingredient_id: 102,
    username: FIXTURE_USERNAME,
    material_name: "Sunlit Tonic",
    first_ingredient_name: "Glowing Dust",
    second_ingredient_name: "Fizzy Tonic",
    amount: 2,
    date_time: FIXTURE_DATE_TIME,
    remaining_seconds: 0,
    is_new: false,
    mixer_id: 1,
    duration_seconds: 30,
    ready_at: FIXTURE_READY_AT,
    material_id: 201,
    material_type: "liquid",
    material_logo: aValidLogo(),
    favorite: false,
    sold_count: 0,
    material_price: 25,
    ...overrides,
  }
}

/**
 * Unnamed finished mix (`is_new: true`): `material_id: 0`, empty name and
 * zeroed meta; the player still has to name it. Unnamed mixes carry the
 * server's naming bounds: `suggested_price: 100`, `max_price: 120` (named
 * mixes omit both keys).
 */
export function makeUnnamedMix(overrides: Partial<Mix> = {}): Mix {
  return makeMix({
    material_name: "",
    material_id: 0,
    is_new: true,
    ...EMPTY_META,
    suggested_price: 100,
    max_price: 120,
    ...overrides,
  })
}

/** `count` named mixes with distinct ids (501+i) and mixers cycling 1..4. */
export function makeMixList(count = 2): Mix[] {
  return Array.from({ length: count }, (_, index) =>
    makeMix({
      id: 501 + index,
      mixer_id: ((index % 4) + 1) as MixerSlot,
      material_id: 201 + index,
      material_name: `Brew ${index + 1}`,
      material_logo: aValidLogo(
        fixtureColor(index + 5),
        fixtureColor(index + 20)
      ),
    })
  )
}

/** Default: one named mix. Pass `{ mixes: null }` for the empty response. */
export function makeMixesResponse(
  overrides: Partial<MixesResponse> = {}
): MixesResponse {
  return { mixes: [makeMix()], ...overrides }
}

export function makeMixRequest(
  overrides: Partial<MixRequest> = {}
): MixRequest {
  return {
    first_ingredient_id: 101,
    second_ingredient_id: 102,
    amount: 2,
    mixer_id: 1,
    ...overrides,
  }
}

export function makeMixIdRequest(
  overrides: Partial<MixIdRequest> = {}
): MixIdRequest {
  return { id: 501, ...overrides }
}

export function makePickResponse(
  overrides: Partial<PickResponse> = {}
): PickResponse {
  return {
    is_picked: true,
    is_new: false,
    remaining_seconds: 0,
    message: "mix picked up successfully",
    ...overrides,
  }
}

/** Full naming body the UI sends: id 501, "Sunlit Tonic", 25 coins, 30 s. */
export function makeNewMaterialRequest(
  overrides: Partial<NewMaterialRequest> = {}
): NewMaterialRequest {
  return {
    id: 501,
    name: "Sunlit Tonic",
    price: 25,
    mix_time: 30,
    type: "liquid",
    logo: aValidLogo(),
    favorite: false,
    ...overrides,
  }
}

// ---------------------------------------------------------------------------
// Favorites
// ---------------------------------------------------------------------------

export function makeFavoriteResponse(
  overrides: Partial<FavoriteResponse> = {}
): FavoriteResponse {
  return {
    material_id: 101,
    favorite: true,
    message: "favorite added successfully",
    ...overrides,
  }
}

// ---------------------------------------------------------------------------
// Robot events
// ---------------------------------------------------------------------------

/** Unacknowledged sale notice for "Fizzy Tonic" (includes `favorite`/`sold_count`). */
export function makeRobotEvent(
  overrides: Partial<RobotEvent> = {}
): RobotEvent {
  return {
    id: 701,
    material_id: 102,
    material_name: "Fizzy Tonic",
    amount: 3,
    price: 25,
    market_id: 601,
    created_at: FIXTURE_DATE_TIME,
    acknowledged_at: null,
    material_type: "liquid",
    material_logo: aValidLogo(FIXTURE_LOGO_ACCENT, FIXTURE_LOGO_FILL),
    favorite: false,
    sold_count: 3,
    material_price: 25,
    ...overrides,
  }
}

/** `count` unacknowledged events with distinct ids (701+i, market 601+i). */
export function makeRobotEventList(count = 2): RobotEvent[] {
  return Array.from({ length: count }, (_, index) =>
    makeRobotEvent({
      id: 701 + index,
      market_id: 601 + index,
      material_id: 102 + index,
      material_name: `Brew ${index + 1}`,
      material_logo: aValidLogo(
        fixtureColor(index + 9),
        fixtureColor(index + 30)
      ),
    })
  )
}

/** Default: one unacknowledged event. Pass `{ events: null }` for empty. */
export function makeRobotEventsResponse(
  overrides: Partial<RobotEventsResponse> = {}
): RobotEventsResponse {
  return { events: [makeRobotEvent()], ...overrides }
}

export function makeRobotEventsQuery(
  overrides: Partial<RobotEventsQuery> = {}
): RobotEventsQuery {
  return { include_acknowledged: true, ...overrides }
}

export function makeAckRobotEventResponse(
  overrides: Partial<AckRobotEventResponse> = {}
): AckRobotEventResponse {
  return {
    message: "robot event acknowledged",
    id: 701,
    acknowledged_at: FIXTURE_ACKNOWLEDGED_AT,
    ...overrides,
  }
}
