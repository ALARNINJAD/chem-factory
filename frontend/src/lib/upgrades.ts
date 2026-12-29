/**
 * Pure upgrade rules for the five purchasable upgrades (design 04 §2 C1–C4,
 * §5.6, §6.3, §12.2, UX §4.5; FE-4i).
 *
 * Kinds match the backend economy exactly:
 *
 * | kind        | target                        | price (server field)                         | limit                         |
 * |-------------|-------------------------------|----------------------------------------------|-------------------------------|
 * | `shelf`     | next 10-slot inventory shelf  | `inventory.next_shelf_cost` (300 / 600 / 1200) | `null` at 40+ slots         |
 * | `slot`      | one inventory slot (capacity) | `inventory.slot_upgrade_cost` (150)          | capacity 20 (`slot already upgraded`) |
 * | `market`    | stall listing rows 10 → 20    | `market.market_expansion_cost` (500)         | `null` at 20 spaces (hidden)  |
 * | `mixerSlot` | next locked mixer pedestal    | `mixer.purchase_cost` (800 / 1600 / 3200)    | four mixers owned             |
 * | `mixerTier` | one owned mixer, next tier    | `mixer.upgrade_cost` + `next_tier` (server)  | `next_tier`/`upgrade_cost: null` |
 *
 * Nothing here is optimistic or hardcoded: prices, tier names, speeds and
 * maxed states are read from the server snapshot (`InventoryExport`,
 * `MarketExport`, `MixersResponse`, `Profile`). `SLOTS_PER_SHELF`,
 * `SLOT_UPGRADED_CAPACITY` and `MARKET_EXPANDED_SPACES` are backend
 * structural rules (a shelf appends 10 slots; an upgraded slot holds 20; an
 * expanded stall has 20 listing spaces), not price tables.
 *
 * Blocking reasons and error categories are semantic copy keys — never raw
 * backend `error` strings or HTTP numbers. Human copy lives in
 * `features/hub/stations/upgrades/upgradeSpecs.ts`.
 *
 * Pure TypeScript: no React, query or DOM imports.
 */

import { isApiError, isNetworkError } from "@/api/errors"
import type {
  InventoryExport,
  MarketExport,
  MixerSlot,
  MixerState,
  MixersResponse,
  Profile,
} from "@/api/types"

/** The five upgrade kinds (one per backend mutation endpoint). */
export type UpgradeKind =
  | "shelf"
  | "slot"
  | "market"
  | "mixerSlot"
  | "mixerTier"

/** Slots appended by one shelf purchase (backend: 10 per shelf). */
export const SLOTS_PER_SHELF = 10
/** Capacity of an upgraded inventory slot (backend: 10 → 20). */
export const SLOT_UPGRADED_CAPACITY = 20
/** Listing spaces of a fully expanded stall (backend: 10 → 20). */
export const MARKET_EXPANDED_SPACES = 20

/**
 * Which upgrade to derive.
 * - `shelf` / `market`: no target fields.
 * - `slot`: `slotIndex` (1-based physical inventory slot).
 * - `mixerSlot`: optional `slot`; defaults to the next locked pedestal.
 *   The server always unlocks the next pedestal in order, so an explicit
 *   `slot` only resolves while it IS that next pedestal.
 * - `mixerTier`: `mixerId` (preferred) or `slot` of the owned mixer.
 */
export interface UpgradeTarget {
  kind: UpgradeKind
  /** Inventory slot index for `kind: "slot"`. */
  slotIndex?: number
  /** Mixer pedestal 1..4 for `mixerSlot` / `mixerTier` (alternative to `mixerId`). */
  slot?: MixerSlot
  /** Mixer id for `kind: "mixerTier"` (what `POST /mixers/:id/upgrade` needs). */
  mixerId?: number
}

/** Server snapshot the offers are derived from. */
export interface UpgradeSnapshot {
  inventory: InventoryExport
  market: MarketExport
  mixers: MixersResponse
  profile: Profile
}

/**
 * Purchase state:
 * - `available` — purchasable right now (`blocked === null`).
 * - `blocked`   — not purchasable now; see `blocked` (insufficient balance,
 *   mixer busy, missing price).
 * - `maxed`     — completed / limit reached: no price, no CTA.
 */
export type UpgradeStatus = "available" | "blocked" | "maxed"

/** Why an offer cannot be purchased right now (copy keys, never raw errors). */
export type UpgradeBlockReason =
  | "insufficient-balance"
  | "mixer-busy"
  | "maxed"
  | "unavailable"

/** A resolved upgrade offer: server facts + purse math + block state. */
export interface UpgradeOffer {
  /** Stable identity, e.g. `shelf`, `slot:3`, `market`, `mixerSlot:2`, `mixerTier:1`. */
  id: string
  kind: UpgradeKind
  status: UpgradeStatus
  /** Server price in coins; `null` when maxed or no price is available. */
  cost: number | null
  /** Purse before purchase (`profile.balance` at derivation time). */
  balance: number
  /** Purse after purchase (`purseAfter(balance, cost)`), or `null` without a price. */
  balanceAfter: number | null
  /** Coins still missing (0 when affordable or without a price). */
  shortfall: number
  /** `cost !== null && balance >= cost` (always `false` for maxed offers). */
  affordable: boolean
  /**
   * First blocking reason, checked in server order (limit → prerequisite →
   * balance); `null` when the purchase can proceed now.
   */
  blocked: UpgradeBlockReason | null

  // --- shelf ---------------------------------------------------------------
  /** Slots owned before the purchase (authoritative `slots_total`, may exceed 40 for legacy users). */
  currentSlots?: number
  /** Slots owned after the purchase (`currentSlots + 10`). */
  nextSlots?: number
  /**
   * Shelf section being unlocked: 2 = slots 11–20, 3 = slots 21–30,
   * 4 = slots 31–40 (standard max), 5+ = legacy extra shelves.
   */
  section?: number

  // --- slot ----------------------------------------------------------------
  /** Physical inventory slot index. */
  slotIndex?: number
  /** Capacity now (10) or at the max state (20). */
  fromCapacity?: number
  /** Capacity after the upgrade (20); `undefined` when maxed. */
  toCapacity?: number

  // --- market --------------------------------------------------------------
  /** Listing spaces now (10, or 20 when maxed). */
  currentSpaces?: number
  /** Listing spaces after expanding (20); `undefined` when maxed. */
  nextSpaces?: number

  // --- mixerSlot / mixerTier ----------------------------------------------
  /** Mixer pedestal 1..4. */
  mixerSlot?: MixerSlot
  /** Mixer id (`POST /mixers/:id/upgrade` target). */
  mixerId?: number
  /** Current tier index 0..7 from the server. */
  tier?: number
  /** Current tier key (`woody`, `rocky`, …) from the server. */
  tierKey?: string | null
  /** Current tier display name (`Woody`, …) from the server. */
  tierName?: string | null
  /** Current speed factor (×1, ×1.25, …) from the server. */
  speedFactor?: number | null
  /** Next tier key from the server (`next_tier.key`). */
  nextTierKey?: string
  /** Next tier display name from the server (`next_tier.name`). */
  nextTierName?: string
}

// ---------------------------------------------------------------------------
// Purse / affordability math
// ---------------------------------------------------------------------------

/** Purse after paying `cost`: `balance - cost`, never below zero. */
export function purseAfter(balance: number, cost: number): number {
  return Math.max(0, balance - cost)
}

/** Coins missing to afford `cost` at `balance` (0 when affordable). */
export function shortfallFor(balance: number, cost: number): number {
  return Math.max(0, cost - balance)
}

/** Affordability summary for a purchase: `{ affordable, shortfall, balanceAfter }`. */
export function affordability(
  balance: number,
  cost: number
): { affordable: boolean; shortfall: number; balanceAfter: number } {
  return {
    affordable: balance >= cost,
    shortfall: shortfallFor(balance, cost),
    balanceAfter: purseAfter(balance, cost),
  }
}

/**
 * True when `offer` can be purchased right now: price known, affordable, not
 * blocked, and the mutation target is present (`slotIndex` for `slot`,
 * `mixerId` for `mixerTier`). Always `false` for maxed offers.
 */
export function canPurchaseUpgrade(
  offer: UpgradeOffer | null | undefined
): offer is UpgradeOffer {
  if (offer == null || offer.cost == null) return false
  if (!offer.affordable || offer.blocked !== null) return false
  if (offer.kind === "slot" && offer.slotIndex == null) return false
  if (offer.kind === "mixerTier" && offer.mixerId == null) return false
  return true
}

/**
 * True when an entry point (locked shelf bay, stall extension plank, market
 * "Expand stall" CTA, mixer card row, …) should offer this upgrade at all:
 * `false` for maxed offers. Market expand is hidden this way when
 * `market_expansion_cost` is `null`; shelf / slot / mixer maxed states may be
 * replaced by the matching completed badge (`upgradeCopy(offer).maxedLabel`).
 */
export function isUpgradeOffered(
  offer: UpgradeOffer | null | undefined
): offer is UpgradeOffer {
  return offer != null && offer.status !== "maxed"
}

// ---------------------------------------------------------------------------
// Offer builders
// ---------------------------------------------------------------------------

function pricedOffer(
  id: string,
  kind: UpgradeKind,
  cost: number,
  balance: number,
  prerequisiteBlock: UpgradeBlockReason | null,
  fields: Partial<UpgradeOffer>
): UpgradeOffer {
  const { affordable, shortfall, balanceAfter } = affordability(balance, cost)
  const blocked =
    prerequisiteBlock ?? (affordable ? null : "insufficient-balance")
  return {
    id,
    kind,
    status: blocked === null ? "available" : "blocked",
    cost,
    balance,
    balanceAfter,
    shortfall,
    affordable,
    blocked,
    ...fields,
  }
}

function maxedOffer(
  id: string,
  kind: UpgradeKind,
  balance: number,
  fields: Partial<UpgradeOffer>
): UpgradeOffer {
  return {
    id,
    kind,
    status: "maxed",
    cost: null,
    balance,
    balanceAfter: null,
    shortfall: 0,
    affordable: false,
    blocked: "maxed",
    ...fields,
  }
}

function unavailableOffer(
  id: string,
  kind: UpgradeKind,
  balance: number,
  fields: Partial<UpgradeOffer>
): UpgradeOffer {
  return {
    id,
    kind,
    status: "blocked",
    cost: null,
    balance,
    balanceAfter: null,
    shortfall: 0,
    affordable: false,
    blocked: "unavailable",
    ...fields,
  }
}

/**
 * Shelf: server `next_shelf_cost` (300 / 600 / 1200, or the server's own
 * price), `null` once every shelf is owned — 40 slots / 4 shelves for a
 * standard account (C1). No hardcoded cap: legacy accounts keep the server's
 * offer.
 */
function deriveShelfOffer(snapshot: UpgradeSnapshot): UpgradeOffer {
  const { inventory, profile } = snapshot
  const currentSlots = inventory.slots_total
  const balance = profile.balance
  const price = inventory.next_shelf_cost
  if (price == null) {
    return maxedOffer("shelf", "shelf", balance, { currentSlots })
  }
  const section = Math.floor(currentSlots / SLOTS_PER_SHELF) + 1
  return pricedOffer("shelf", "shelf", price, balance, null, {
    currentSlots,
    nextSlots: currentSlots + SLOTS_PER_SHELF,
    section,
  })
}

/** Inventory slot capacity 10 → 20 for one physical slot (C2). */
function deriveSlotOffer(
  snapshot: UpgradeSnapshot,
  slotIndex: number | undefined
): UpgradeOffer | null {
  if (slotIndex == null || !Number.isInteger(slotIndex)) return null
  const slot = snapshot.inventory.slots.find(
    (candidate) => candidate.slot_index === slotIndex
  )
  if (!slot) return null
  const id = `slot:${slot.slot_index}`
  const balance = snapshot.profile.balance
  const fields = {
    slotIndex: slot.slot_index,
    fromCapacity: slot.capacity,
  }
  if (slot.capacity >= SLOT_UPGRADED_CAPACITY) {
    return maxedOffer(id, "slot", balance, fields)
  }
  const cost = snapshot.inventory.slot_upgrade_cost
  if (typeof cost !== "number" || !Number.isFinite(cost)) {
    return unavailableOffer(id, "slot", balance, fields)
  }
  return pricedOffer(id, "slot", cost, balance, null, {
    ...fields,
    toCapacity: SLOT_UPGRADED_CAPACITY,
  })
}

/** Market stall 10 → 20 listing rows for 500; hidden (`market_expansion_cost: null`) at max (C4). */
function deriveMarketOffer(snapshot: UpgradeSnapshot): UpgradeOffer {
  const { market, profile } = snapshot
  const currentSpaces = market.market_slots_total
  const balance = profile.balance
  const price = market.market_expansion_cost
  if (price == null) {
    return maxedOffer("market", "market", balance, { currentSpaces })
  }
  return pricedOffer("market", "market", price, balance, null, {
    currentSpaces,
    nextSpaces: MARKET_EXPANDED_SPACES,
  })
}

/** Next locked mixer pedestal purchase (800 / 1600 / 3200 from `purchase_cost`). */
function deriveMixerSlotOffer(
  snapshot: UpgradeSnapshot,
  slot: MixerSlot | undefined
): UpgradeOffer | null {
  const balance = snapshot.profile.balance
  const nextLocked = snapshot.mixers.mixers
    .filter((mixer) => !mixer.owned)
    .sort((a, b) => a.slot - b.slot)[0]
  // All four owned, or an explicit target that is no longer the next pedestal
  // (owned or out of order): nothing purchasable for this target.
  if (!nextLocked) return null
  if (slot != null && slot !== nextLocked.slot) return null
  const id = `mixerSlot:${nextLocked.slot}`
  const fields = { mixerSlot: nextLocked.slot }
  const cost = nextLocked.purchase_cost
  if (typeof cost !== "number" || !Number.isFinite(cost)) {
    return unavailableOffer(id, "mixerSlot", balance, fields)
  }
  return pricedOffer(id, "mixerSlot", cost, balance, null, fields)
}

/** Owned mixer tier upgrade — server tier names, speeds and costs only (C3). */
function deriveMixerTierOffer(
  snapshot: UpgradeSnapshot,
  target: UpgradeTarget
): UpgradeOffer | null {
  const mixers = snapshot.mixers.mixers
  const mixer: MixerState | undefined =
    target.mixerId != null
      ? mixers.find((candidate) => candidate.mixer_id === target.mixerId)
      : target.slot != null
        ? mixers.find((candidate) => candidate.slot === target.slot)
        : undefined
  if (!mixer || !mixer.owned || mixer.mixer_id == null) return null
  const id = `mixerTier:${mixer.mixer_id}`
  const balance = snapshot.profile.balance
  const fields = {
    mixerSlot: mixer.slot,
    mixerId: mixer.mixer_id,
    tier: mixer.tier ?? 0,
    tierKey: mixer.tier_key,
    tierName: mixer.tier_name,
    speedFactor: mixer.speed_factor,
  }
  if (mixer.next_tier == null || mixer.upgrade_cost == null) {
    return maxedOffer(id, "mixerTier", balance, fields)
  }
  // Server order: max tier → busy (any active mix, mixing or ready) → balance.
  const prerequisite = mixer.active_mix != null ? "mixer-busy" : null
  return pricedOffer(id, "mixerTier", mixer.upgrade_cost, balance, prerequisite, {
    ...fields,
    nextTierKey: mixer.next_tier.key,
    nextTierName: mixer.next_tier.name,
  })
}

/**
 * Derives the offer for `target` from the current server snapshot.
 *
 * Returns `null` only when the target does not resolve to a purchasable
 * entity (unknown inventory slot, no locked mixer left / target pedestal
 * already owned, unknown or locked mixer for a tier upgrade). Maxed items
 * stay resolvable as `status: "maxed"` offers so an open dialog can show the
 * completed state after a refetch; entry points hide the CTA instead.
 */
export function deriveUpgradeOffer(
  snapshot: UpgradeSnapshot,
  target: UpgradeTarget | null | undefined
): UpgradeOffer | null {
  if (target == null) return null
  switch (target.kind) {
    case "shelf":
      return deriveShelfOffer(snapshot)
    case "slot":
      return deriveSlotOffer(snapshot, target.slotIndex)
    case "market":
      return deriveMarketOffer(snapshot)
    case "mixerSlot":
      return deriveMixerSlotOffer(snapshot, target.slot)
    case "mixerTier":
      return deriveMixerTierOffer(snapshot, target)
    default:
      return null
  }
}

// ---------------------------------------------------------------------------
// Error classification (§12.2, upgrade context)
// ---------------------------------------------------------------------------

/** Semantic category of a failed upgrade mutation (copy keys, never raw errors). */
export type UpgradeErrorKind =
  | "insufficient-balance"
  | "mixer-busy"
  | "maxed"
  | "not-found"
  | "forbidden"
  | "session"
  | "invalid"
  | "conflict"
  | "offline"
  | "server"

/**
 * Which server data to refetch before letting the player retry:
 * `affected` = profile + the offer's own resource, `all` = every hub query
 * (unknown outcome, e.g. a dropped connection), `none` = nothing to refresh.
 */
export type UpgradeRefetchScope = "affected" | "all" | "none"

/** Classified upgrade failure. `kind`/`shortfall`/`recover` drive the UI. */
export interface UpgradeErrorInfo {
  kind: UpgradeErrorKind
  /** HTTP status of the failed response, or `0` for network/unknown failures. */
  status: number
  /** Backend `error` code for diagnostics/tests only — never rendered. */
  code: string | null
  /** Coins missing for `insufficient-balance` (from the stale offer snapshot; 0 if unknown). */
  shortfall: number
  refetch: UpgradeRefetchScope
  /** Recovery affordance: `chest` = "Open chest"; `none` = retry/close only. */
  recover: "chest" | "none"
}

/** 409 conflict codes that mean "already owned / already at the limit". */
const MAXED_ERROR_CODES: ReadonlySet<string> = new Set([
  "max inventory shelves reached",
  "max mixers reached",
  "market already expanded",
  "slot already upgraded",
  "mixer already at max tier",
])

/**
 * Maps a thrown mutation error (ApiError, NetworkError or unknown) to a
 * semantic `UpgradeErrorInfo` per §12.2. `409 insufficient balance` and
 * `402` map to the same category (defensive, C11); raw codes never reach UI.
 */
export function classifyUpgradeError(
  error: unknown,
  offer?: UpgradeOffer | null
): UpgradeErrorInfo {
  if (isApiError(error)) {
    const status = error.status
    const code = error.code.trim().toLowerCase()
    const info = (
      kind: UpgradeErrorKind,
      refetch: UpgradeRefetchScope,
      recover: UpgradeErrorInfo["recover"] = "none",
      shortfall = 0
    ): UpgradeErrorInfo => ({ kind, status, code, shortfall, refetch, recover })

    if (status === 409 || status === 402) {
      if (code === "insufficient balance") {
        const shortfall =
          offer?.cost != null ? shortfallFor(offer.balance, offer.cost) : 0
        return info("insufficient-balance", "affected", "chest", shortfall)
      }
      if (code === "mixer busy") return info("mixer-busy", "affected")
      if (MAXED_ERROR_CODES.has(code)) return info("maxed", "affected")
      return info("conflict", "affected")
    }
    if (status === 401) return info("session", "none")
    if (status === 403) return info("forbidden", "none")
    if (status === 404) return info("not-found", "affected")
    if (status === 400) return info("invalid", "affected")
    return info("server", "affected")
  }
  if (isNetworkError(error)) {
    return {
      kind: "offline",
      status: 0,
      code: null,
      shortfall: 0,
      refetch: "all",
      recover: "none",
    }
  }
  return {
    kind: "server",
    status: 0,
    code: null,
    shortfall: 0,
    refetch: "affected",
    recover: "none",
  }
}

/**
 * True when the refreshed offer already shows the same conflict inline, so
 * the transient server-error banner can step aside: e.g. after `409
 * insufficient balance` + profile refetch the offer itself is blocked as
 * `insufficient-balance` (with shortfall and Open chest), after `mixer busy`
 * it is `mixer-busy`, and after a maxed conflict it is `maxed`.
 */
export function errorCoveredByOffer(
  error: UpgradeErrorInfo,
  offer: UpgradeOffer
): boolean {
  switch (error.kind) {
    case "insufficient-balance":
      return offer.blocked === "insufficient-balance"
    case "mixer-busy":
      return offer.blocked === "mixer-busy"
    case "maxed":
      return offer.status === "maxed"
    default:
      return false
  }
}
