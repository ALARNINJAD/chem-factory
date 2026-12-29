/**
 * Wire types for the Chem-Factory HTTP API (backend design `03` §4 and
 * `02` §2). Field names, casing and nullability mirror the JSON exactly —
 * nothing here is renamed, defaulted or normalized. `null` means the server
 * can send JSON `null`; optional (`?`) means the key can be absent.
 *
 * Collections the backend sends as `null` when empty (`mixes`,
 * `events`, `inventory_list`, `market_list`) stay nullable here; the
 * endpoint functions (`api/endpoints.ts`, FE-1b) normalize them to `[]`.
 */

/** Material phase. `""` only appears as the zero meta of an unnamed mix. */
export type MaterialType = "solid" | "gas" | "liquid"

/** 10×10 grid of lowercase `#rrggbb` colors, row-major. */
export type LogoGrid = string[][]

/** Mixer slots are 1-based and at most four. */
export type MixerSlot = 1 | 2 | 3 | 4

export type ActiveMixStatus = "mixing" | "ready"

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

/** Error envelope written by the backend (`respond.Error`). */
export interface ErrorEnvelope {
  error: string
  message?: string
}

/** Backend `MessageResponse` (`message` is omitted on some bodies). */
export interface MessageResponse {
  message?: string
}

// ---------------------------------------------------------------------------
// Auth & profile
// ---------------------------------------------------------------------------

export interface RegisterRequest {
  username: string
  password: string
}

/** `POST /api/auth/register` → 201. */
export interface RegisterResponse {
  message: string
}

export interface LoginRequest {
  username: string
  password: string
}

/** `POST /api/auth/login` → 200. */
export interface LoginResponse {
  user_id: number
  token: string
  message: string
}

/** `GET /api/user/profile` → 200. */
export interface Profile {
  id: number
  username: string
  balance: number
  xp: number
  level: number
}

// ---------------------------------------------------------------------------
// Shared material metadata
// ---------------------------------------------------------------------------

/**
 * Embedded (flattened) in every material-bearing item: inventory slot,
 * inventory aggregate, market listing, mix response, naming response and
 * robot event. Zeroed for unnamed mixes / empty slots (economy v2):
 * `material_type: ""`, `material_logo: null`, `favorite: false`,
 * `sold_count: 0`, `material_price: 0`. Every named material has a
 * `material_price` of at least 1 (its base sell price).
 */
export interface MaterialMeta {
  material_type: MaterialType | ""
  material_logo: LogoGrid | null
  favorite: boolean
  sold_count: number
  material_price: number
}

// ---------------------------------------------------------------------------
// Inventory
// ---------------------------------------------------------------------------

/** One physical inventory slot. Empty slot: `material_id: null`, zero meta. */
export interface SlotItem extends MaterialMeta {
  slot_index: number
  /** 10 or 20; legacy overfull slots keep `amount > capacity`. */
  capacity: number
  material_id: number | null
  material_name: string
  amount: number
  date_time: string
  is_legacy_overfull: boolean
}

/** Backward-compatible aggregate: one entry per distinct owned material. */
export interface InventoryListItem extends MaterialMeta {
  /** DB id of the lowest `slot_index` slot holding the material. */
  id: number
  user_id: number
  material_id: number
  material_name: string
  amount: number
  date_time: string
}

/** `GET /api/inventory/export` → 200. */
export interface InventoryExport {
  /** Always an array ordered by `slot_index` asc (never null). */
  slots: SlotItem[]
  slots_total: number
  slots_used: number
  shelves_owned: number
  /** `null` once the user owns the maximum number of shelves. */
  next_shelf_cost: number | null
  slot_upgrade_cost: number
  balance: number
  /** `null` when no material is owned (never `[]`). */
  inventory_list: InventoryListItem[] | null
}

/** `POST /api/inventory/shelves` → 200. */
export interface BuyShelfResponse {
  message: string
  slots_added: number
  slots_total: number
  shelves_owned: number
  cost: number
  balance: number
  next_shelf_cost: number | null
}

/** `POST /api/inventory/slots/:slot_index/upgrade` → 200. */
export interface UpgradeSlotResponse {
  message: string
  slot: SlotItem
  cost: number
  balance: number
}

// ---------------------------------------------------------------------------
// Market
// ---------------------------------------------------------------------------

/** One market listing row (seller row or admin row with `user_id: 0`). */
export interface MarketListing extends MaterialMeta {
  id: number
  user_id: number
  material_id: number
  username: string
  material_name: string
  amount: number
  price: number
  date_time: string
}

/** `GET /api/market/export` → 200. Owner fields describe the requester. */
export interface MarketExport {
  market_slots_used: number
  market_slots_total: number
  /** `null` once the stall is fully expanded. */
  market_expansion_cost: number | null
  /** `null` when there are no listings (never `[]`). */
  market_list: MarketListing[] | null
}

export interface SetForSellRequest {
  material_id: number
  amount: number
}

/** `POST /api/market/set-for-sell` → 200 (message only). */
export interface SetForSellResponse {
  message: string
}

export interface BuyRequest {
  market_id: number
  amount: number
}

/** `POST /api/market/buy` → 200. */
export interface BuyResponse {
  message: string
  material_id: number
  amount: number
  /** Material `sold_count` after the purchase. */
  sold_count: number
  /** Buyer's favorite flag for the material. */
  favorite: boolean
}

/** `POST /api/market/expand` → 200. */
export interface ExpandMarketResponse {
  message: string
  market_slots_used: number
  market_slots_total: number
  cost: number
  balance: number
}

// ---------------------------------------------------------------------------
// Mixers
// ---------------------------------------------------------------------------

export interface ActiveMix {
  mix_id: number
  status: ActiveMixStatus
  ready_at: string
  remaining_seconds: number
}

export interface NextTier {
  key: string
  name: string
}

/**
 * One of the four mixer slots. Locked slot: `owned: false`, `mixer_id`…
 * `active_mix` are `null`, `purchase_cost` holds the price. Owned slot:
 * `purchase_cost: null`; at max tier `next_tier` and `upgrade_cost` are `null`.
 */
export interface MixerState {
  slot: MixerSlot
  owned: boolean
  mixer_id: number | null
  tier: number | null
  tier_key: string | null
  tier_name: string | null
  speed_factor: number | null
  next_tier: NextTier | null
  upgrade_cost: number | null
  purchase_cost: number | null
  active_mix: ActiveMix | null
}

/** `GET /api/mixers` → 200 (always four entries, slot 1..4). */
export interface MixersResponse {
  mixers: MixerState[]
}

/** `POST /api/mixers/slots` → 200. */
export interface BuyMixerResponse {
  message: string
  mixer: MixerState
  balance: number
}

/** `POST /api/mixers/:id/upgrade` → 200. */
export interface UpgradeMixerResponse {
  message: string
  mixer: MixerState
  cost: number
  balance: number
}

// ---------------------------------------------------------------------------
// Mixes & naming
// ---------------------------------------------------------------------------

/**
 * Mix response used by `GET /api/mixer`, `POST /api/mixer`,
 * `POST /api/mixer/check` and `PATCH /api/mixer/new`.
 */
export interface Mix extends MaterialMeta {
  id: number
  user_id: number
  first_ingredient_id: number
  second_ingredient_id: number
  username: string
  material_name: string
  first_ingredient_name: string
  second_ingredient_name: string
  amount: number
  date_time: string
  remaining_seconds: number
  is_new: boolean
  /** `null` for legacy mixes that occupy no mixer. */
  mixer_id: number | null
  duration_seconds: number
  ready_at: string
  /** `0` for an unnamed mix (`is_new: true`). */
  material_id: number
  /**
   * Unnamed mixes (`is_new: true`) only: the suggested default price for
   * naming. Named mixes omit this key.
   */
  suggested_price?: number
  /**
   * Unnamed mixes (`is_new: true`) only: the highest price naming accepts
   * (`1..max_price`). Named mixes omit this key.
   */
  max_price?: number
  message?: string
}

/** `GET /api/mixer` → 200. `null` when the user has no mixes. */
export interface MixesResponse {
  mixes: Mix[] | null
}

/** `POST /api/mixer` body. Omit `mixer_id` (or send 0) to auto-pick. */
export interface MixRequest {
  first_ingredient_id: number
  second_ingredient_id: number
  amount: number
  mixer_id?: number
}

/** Body of `POST /api/mixer/check` and `PATCH /api/mixer` (pick). */
export interface MixIdRequest {
  id: number
}

/** `PATCH /api/mixer` (pick) → 200. */
export interface PickResponse {
  is_picked: boolean
  is_new: boolean
  remaining_seconds: number
  message?: string
}

/**
 * `PATCH /api/mixer/new` body. `type`, `logo` and `favorite` are optional on
 * the wire; the UI always sends all three explicitly (design C13).
 */
export interface NewMaterialRequest {
  id: number
  name: string
  price: number
  mix_time: number
  type?: MaterialType
  logo?: LogoGrid
  favorite?: boolean
}

// ---------------------------------------------------------------------------
// Favorites
// ---------------------------------------------------------------------------

/** `PUT`/`DELETE /api/materials/:id/favorite` → 200. */
export interface FavoriteResponse {
  material_id: number
  favorite: boolean
  message: string
}

// ---------------------------------------------------------------------------
// Robot events
// ---------------------------------------------------------------------------

/**
 * One robot event (seller side), ordered by `id` asc from the API.
 *
 * `03` §4.1 embeds the full `MaterialMeta` (`material_type`, `material_logo`,
 * `favorite`, `sold_count`, `material_price`) in robot-event items; `04`
 * §5.1 lists only the first two, so the rest are included here to match the
 * wire.
 */
export interface RobotEvent extends MaterialMeta {
  id: number
  material_id: number
  material_name: string
  /** Units bought in the purchase that emptied the listing. */
  amount: number
  /** Unit price of that purchase. */
  price: number
  market_id: number
  created_at: string
  acknowledged_at: string | null
}

/** `GET /api/robot-events` → 200. `events` is `null` when there are none. */
export interface RobotEventsResponse {
  events: RobotEvent[] | null
}

/** Query for `GET /api/robot-events`. Anything but `true` means false. */
export interface RobotEventsQuery {
  include_acknowledged?: boolean
}

/** `PATCH /api/robot-events/:id/ack` → 200. */
export interface AckRobotEventResponse {
  message: string
  id: number
  acknowledged_at: string
}

// ---------------------------------------------------------------------------
// Aliases used interchangeably in briefs / docs
// ---------------------------------------------------------------------------

export type MixResponse = Mix
export type InventoryAggregate = InventoryListItem
export type MarketItem = MarketListing
export type RobotEventItem = RobotEvent
export type BuyMarketRequest = BuyRequest
export type StartMixRequest = MixRequest
