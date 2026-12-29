/**
 * Pure market rules for the stall (design 04 §2 C4/C7/C9, §6.3, §12.2;
 * cozy UX §4.3 "Market stall"; FE-4g / FE-4h).
 *
 * Everything here is deterministic, side-effect free and unit-tested:
 * - Space accounting: a market space is one listing **row** (never a unit);
 *   units per listing are capped at 10 (`MAX_LISTING_AMOUNT`).
 * - `sellRules` — the C4 row-based rules: `canList = E > 0 ? E < 10 : used < total`,
 *   `max = min(10, ownedQty, 10 − E)`, new-listing helper vs existing-listing
 *   merge helper, blocked reasons (stall full, listing cap, no stock).
 * - `inventoryFitFor` / `inventoryFreeCapacity` — a frontend mirror of the
 *   backend `AddToSlots` plan: pass 1 fills partial slots of the same material
 *   (amount < capacity) in ascending `slot_index` order, pass 2 opens empty
 *   slots; full and overfull slots never take more. Used to predict 409
 *   `inventory full` and disable Buy with recovery copy.
 * - `maxBuyAmount`, `buySummary`, `buyBlockingReasons` — 1..10 per purchase,
 *   purse before → after, explicit blocking reasons.
 * - `materialPriceFor` / `goingPrice` — economy v2: a material's unit price
 *   is its own `material_price` (from owned inventory slots) whenever that is
 *   > 0; legacy payloads without it fall back to a `market_list` row with the
 *   same `material_id` (C7). Nothing is ever invented.
 * - `describeBuyError` / `describeSellError` — map API/network failures to the
 *   canonical §12.2 / UX §6.3 player-facing copy plus the resources to refetch
 *   before re-enabling. Raw error codes and HTTP numbers never reach the UI.
 *
 * No React / Three / DOM imports.
 */

import { isApiError, isNetworkError } from "@/api/errors"
import type {
  LogoGrid,
  MarketListing,
  MaterialType,
  SlotItem,
} from "@/api/types"
import { formatNumber } from "@/lib/format"

/** Maximum units one listing row (and one purchase/sale request) may hold. */
export const MAX_LISTING_AMOUNT = 10

/** Maximum units one purchase may buy (same 10-unit cap as listings). */
export const MAX_BUY_AMOUNT = 10

const ADMIN_USER_ID = 0
const FALLBACK_SELLER = "Fellow alchemist"
const FALLBACK_MATERIAL = "this material"

/** Minimal market shape accepted by the pure helpers (wire or normalized). */
export interface MarketLike {
  market_list?: readonly MarketListing[] | null
  market_slots_used?: number
  market_slots_total?: number
  market_expansion_cost?: number | null
}

// ---------------------------------------------------------------------------
// Sanitising primitives
// ---------------------------------------------------------------------------

function isPositiveInt(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0
}

/** Whole, non-negative, finite integer (invalid input → 0). */
function toWhole(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.max(0, Math.floor(value))
    : 0
}

/** Whole, non-negative price (invalid input → 0). */
function toPrice(value: unknown): number {
  return toWhole(value)
}

function rowsOf(market: MarketLike | null | undefined): readonly MarketListing[] {
  const rows = market?.market_list
  return Array.isArray(rows) ? rows : []
}

// ---------------------------------------------------------------------------
// Listing identity & seller copy
// ---------------------------------------------------------------------------

/** `true` when the listing row belongs to `userId` (admin rows never match). */
export function isOwnListing(
  listing: Pick<MarketListing, "user_id"> | null | undefined,
  userId: number | null | undefined
): boolean {
  if (!listing || !isPositiveInt(userId)) return false
  return listing.user_id === userId
}

/**
 * The listing's own row for `userId` + `materialId` (C4: one own row per
 * material). `null` when the user has no listing for that material.
 */
export function ownListing(
  market: MarketLike | null | undefined,
  userId: number | null | undefined,
  materialId: number | null | undefined
): MarketListing | null {
  if (!isPositiveInt(userId) || !isPositiveInt(materialId)) return null
  return (
    rowsOf(market).find(
      (row) => row.user_id === userId && row.material_id === materialId
    ) ?? null
  )
}

/** Every listing row owned by `userId`, in market order. */
export function ownListings(
  market: MarketLike | null | undefined,
  userId: number | null | undefined
): MarketListing[] {
  if (!isPositiveInt(userId)) return []
  return rowsOf(market).filter((row) => row.user_id === userId)
}

/**
 * Seller label shown on a listing row (UX §4.3 B.1): admin listings
 * (`user_id: 0`) are the "Workshop stall", the requester's own rows read
 * "You", and player rows show their username (blank → "Fellow alchemist").
 */
export function sellerLabel(
  listing: Pick<MarketListing, "user_id" | "username">,
  userId?: number | null
): string {
  if (listing.user_id === ADMIN_USER_ID) return "Workshop stall"
  if (isOwnListing(listing, userId)) return "You"
  const name = typeof listing.username === "string" ? listing.username.trim() : ""
  return name === "" ? FALLBACK_SELLER : name
}

/**
 * Economy v2: the material's own base unit price (`material_price`) taken
 * from any owned inventory slot holding `materialId`. Returns `null` when the
 * material is not owned or its meta is legacy/unnamed (`material_price <= 0`).
 */
export function materialPriceFor(
  slots: readonly SlotItem[] | null | undefined,
  materialId: number | null | undefined
): number | null {
  if (!isPositiveInt(materialId) || !Array.isArray(slots)) return null
  for (const slot of slots) {
    if (slot?.material_id !== materialId) continue
    const price = toPrice(slot.material_price)
    if (price > 0) return price
  }
  return null
}

/**
 * The unit price a material sells for, or `null` when unknown (nothing is
 * invented):
 * 1. Economy v2: the material's own `material_price` from `inventorySlots`
 *    when it is > 0 (pass the owned slots to opt in).
 * 2. Legacy fallback (C7): the price of the first `market_list` row with the
 *    same `material_id`.
 */
export function goingPrice(
  market: MarketLike | null | undefined,
  materialId: number | null | undefined,
  inventorySlots?: readonly SlotItem[] | null
): number | null {
  if (!isPositiveInt(materialId)) return null
  const materialPrice = materialPriceFor(inventorySlots, materialId)
  if (materialPrice !== null) return materialPrice
  const row = rowsOf(market).find((item) => item.material_id === materialId)
  if (!row) return null
  return toPrice(row.price)
}

// ---------------------------------------------------------------------------
// Space usage
// ---------------------------------------------------------------------------

export interface SpaceUsage {
  used: number
  total: number
  /** Free listing rows (`max(0, total − used)`). */
  free: number
  /** `true` once every listing row is occupied (`used >= total`). */
  full: boolean
  /** `clamp(used / total, 0, 1)`; `0` when the stall has no spaces at all. */
  ratio: number
}

/** Sanitised stall-space meter (`used / total` listing rows, C4). */
export function spaceUsage(used: number, total: number): SpaceUsage {
  const safeUsed = toWhole(used)
  const safeTotal = toWhole(total)
  const free = Math.max(0, safeTotal - safeUsed)
  return {
    used: safeUsed,
    total: safeTotal,
    free,
    full: safeUsed >= safeTotal,
    ratio: safeTotal > 0 ? Math.min(1, safeUsed / safeTotal) : 0,
  }
}

/** Stall-space meter read from a market export. */
export function marketSpaceUsage(
  market: Pick<
    MarketLike,
    "market_slots_used" | "market_slots_total"
  > | null | undefined
): SpaceUsage {
  return spaceUsage(
    market?.market_slots_used ?? 0,
    market?.market_slots_total ?? 0
  )
}

/** Free listing rows of a market export (`max(0, total − used)`). */
export function freeSpaces(market: MarketLike | null | undefined): number {
  return marketSpaceUsage(market).free
}

// ---------------------------------------------------------------------------
// Inventory capacity (mirror of backend AddToSlots)
// ---------------------------------------------------------------------------

/** Total owned units of `materialId` across every slot (overfull included). */
export function ownedQuantity(
  slots: readonly SlotItem[] | null | undefined,
  materialId: number | null | undefined
): number {
  if (!isPositiveInt(materialId) || !Array.isArray(slots)) return 0
  let total = 0
  for (const slot of slots) {
    if (slot?.material_id === materialId) total += toWhole(slot.amount)
  }
  return total
}

/**
 * How many units of `materialId` the shelves can still accept, mirroring
 * backend `AddToSlots` exactly:
 *
 * 1. Pass 1 — matching partial slots (`material_id === materialId` and
 *    `amount < capacity`), ascending `slot_index`: `capacity − amount` each.
 *    Full and overfull legacy slots never take more.
 * 2. Pass 2 — empty slots (`material_id === null`), ascending `slot_index`:
 *    their full `capacity` each.
 *
 * A new material therefore only ever uses empty slots.
 */
export function inventoryFreeCapacity(
  slots: readonly SlotItem[] | null | undefined,
  materialId: number | null | undefined
): number {
  if (!isPositiveInt(materialId) || !Array.isArray(slots)) return 0
  const ordered = [...slots].sort(
    (a, b) => toWhole(a?.slot_index) - toWhole(b?.slot_index)
  )
  let capacity = 0

  // Pass 1: matching partial slots (ascending slot_index).
  for (const slot of ordered) {
    if (!slot || slot.material_id !== materialId) continue
    const cap = toWhole(slot.capacity)
    const amount = toWhole(slot.amount)
    if (amount >= cap) continue // full or overfull: frozen for additions
    capacity += cap - amount
  }

  // Pass 2: empty slots (ascending slot_index).
  for (const slot of ordered) {
    if (!slot || slot.material_id !== null) continue
    capacity += toWhole(slot.capacity)
  }

  return capacity
}

/**
 * How many of the requested `amount` units of `materialId` fit on the
 * shelves right now (never more than `amount`). When `amount` is omitted the
 * full free capacity is returned. `inventoryFitFor(slots, id, n) >= n` means
 * the whole amount fits; anything less predicts a 409 `inventory full`.
 */
export function inventoryFitFor(
  slots: readonly SlotItem[] | null | undefined,
  materialId: number | null | undefined,
  amount: number = Number.POSITIVE_INFINITY
): number {
  const capacity = inventoryFreeCapacity(slots, materialId)
  if (amount === Number.POSITIVE_INFINITY) return capacity
  return Math.min(capacity, toWhole(amount))
}

/** `true` when the whole `amount` fits on the shelves (AddToSlots mirror). */
export function inventoryFits(
  slots: readonly SlotItem[] | null | undefined,
  materialId: number | null | undefined,
  amount: number
): boolean {
  const wanted = toWhole(amount)
  if (wanted === 0) return true
  return inventoryFitFor(slots, materialId, wanted) >= wanted
}

// ---------------------------------------------------------------------------
// Buying
// ---------------------------------------------------------------------------

/**
 * Largest amount a buyer can pick for one listing:
 * `min(10, listing.amount, affordable, inventory fit)`.
 *
 * - `price` defaults to the listing's own unit price (pass an explicit price
 *   to preview another one).
 * - `affordable = floor(balance / price)`; a free listing (`price <= 0`) is
 *   affordable up to its quantity.
 * - `inventory` is optional: when omitted (slots still loading) the shelf fit
 *   is treated as unconstrained; when provided it uses {@link inventoryFitFor}.
 */
export function maxBuyAmount(
  listing: Pick<MarketListing, "amount" | "price" | "material_id"> | null | undefined,
  balance: number,
  price: number = listing?.price ?? 0,
  inventory?: readonly SlotItem[] | null
): number {
  if (!listing) return 0
  const quantity = Math.min(MAX_BUY_AMOUNT, toWhole(listing.amount))
  if (quantity <= 0) return 0
  const unitPrice = toPrice(price)
  const affordable =
    unitPrice > 0 ? Math.floor(toWhole(balance) / unitPrice) : quantity
  const fits =
    inventory == null
      ? quantity
      : inventoryFitFor(inventory, listing.material_id, quantity)
  return Math.max(0, Math.min(quantity, affordable, fits))
}

export interface BuySummary {
  /** Purchase amount (whole, >= 0). */
  amount: number
  unitPrice: number
  /** `amount × unitPrice`. */
  total: number
  balanceBefore: number
  /** `balanceBefore − total` (may be negative when not affordable). */
  balanceAfter: number
  affordable: boolean
  /** `max(0, total − balanceBefore)` — the "you need N more coins" amount. */
  shortfall: number
}

/** Purse summary for the Buy panel: total plus balance before → after. */
export function buySummary(
  listing: Pick<MarketListing, "price" | "amount"> | null | undefined,
  amount: number,
  balance: number
): BuySummary {
  const unitPrice = toPrice(listing?.price)
  const wholeAmount = toWhole(amount)
  const balanceBefore = toWhole(balance)
  const total = wholeAmount * unitPrice
  return {
    amount: wholeAmount,
    unitPrice,
    total,
    balanceBefore,
    balanceAfter: balanceBefore - total,
    affordable: total <= balanceBefore,
    shortfall: Math.max(0, total - balanceBefore),
  }
}

export type BuyBlockCode =
  | "sold-out"
  | "own-listing"
  | "insufficient-balance"
  | "inventory-full"

/** One explicit, player-facing reason why Buy is disabled. */
export interface BuyBlockReason {
  code: BuyBlockCode
  title: string
  detail?: string
  /** Extra coins needed (only for `insufficient-balance`). */
  shortfall?: number
}

export interface BuyBlockInput {
  listing:
    | Pick<MarketListing, "amount" | "price" | "material_id" | "user_id">
    | null
    | undefined
  amount: number
  balance: number
  /** Requester id (detects the own-listing block). */
  userId?: number | null
  /** Inventory slots; `null`/`undefined` skips the shelf pre-check. */
  inventorySlots?: readonly SlotItem[] | null
}

/**
 * All blocking reasons for the current Buy draft, in display order: sold out
 * → own listing → not enough coins → shelves full. Empty array = can buy.
 */
export function buyBlockingReasons(input: BuyBlockInput): BuyBlockReason[] {
  const { listing } = input
  if (!listing) return []
  const reasons: BuyBlockReason[] = []

  if (toWhole(listing.amount) < 1) {
    // Nothing left on the stall: other checks (coins, shelves) are moot.
    return [{ code: "sold-out", title: "That crate just sold out." }]
  }
  if (isOwnListing(listing, input.userId)) {
    reasons.push({
      code: "own-listing",
      title: "That's your own crate. You can't buy it back.",
    })
  }

  const summary = buySummary(listing, input.amount, input.balance)
  if (!summary.affordable) {
    reasons.push({
      code: "insufficient-balance",
      title: "Not enough coins in your chest.",
      detail: `You need ${formatNumber(summary.shortfall)} more coins.`,
      shortfall: summary.shortfall,
    })
  }

  if (input.inventorySlots != null) {
    const wanted = toWhole(input.amount)
    if (wanted > 0) {
      const fits = inventoryFitFor(input.inventorySlots, listing.material_id, wanted)
      if (fits < wanted) {
        reasons.push({
          code: "inventory-full",
          title:
            "Not enough room in your shelves — free a slot or upgrade one.",
        })
      }
    }
  }

  return reasons
}

// ---------------------------------------------------------------------------
// Selling
// ---------------------------------------------------------------------------

export type SellBlockCode = "listing-full" | "stall-full" | "no-stock"

/** One explicit, player-facing reason why List for sale is disabled. */
export interface SellBlockReason {
  code: SellBlockCode
  title: string
  detail?: string
}

export interface SellRulesInput {
  inventorySlots?: readonly SlotItem[] | null
  materialId?: number | null
  /** Display name used in the reasons ("Your listing for {name}…"). */
  materialName?: string
  market?: MarketLike | null
  /** Requester id — finds the existing own listing row (E). */
  userId?: number | null
  /** Overrides `market.market_slots_used` when provided. */
  spacesUsed?: number
  /** Overrides `market.market_slots_total` when provided. */
  spacesTotal?: number
  /** Overrides `market.market_expansion_cost` when provided (`null` = maxed). */
  expansionCost?: number | null
  /**
   * Economy v2: the selected material's own base price (`material_price`).
   * When > 0 it wins over the inventory-slot lookup and the legacy market-row
   * fallback; `null`/0/missing falls through.
   */
  materialPrice?: number | null
}

export interface SellRules {
  materialId: number | null
  /** Total owned units of the material across all slots. */
  ownedQty: number
  /** Own listing row id for the material (`null` when none). */
  existingListingId: number | null
  /** E — units already in the own listing for this material (0 when none). */
  existingQty: number
  spacesUsed: number
  spacesTotal: number
  freeSpaces: number
  expansionCost: number | null
  /** `true` when every listing row is occupied (`used >= total`). */
  stallFull: boolean
  /** C4: `E > 0 ? E < 10 : used < total` — the row/space rule alone. */
  canList: boolean
  /**
   * Final gate: `canList`, at least 1 unit owned and no blocking reason.
   * Equivalent to `reasons.length === 0`.
   */
  canListAtAll: boolean
  /** `true` when listing this material opens a new stall row (not a merge). */
  usesNewSpace: boolean
  /**
   * `canList ? min(10, ownedQty, 10 − E) : 0`. Adding to an existing listing
   * never consumes a new space; units are always capped at 10 per row.
   */
  maxSellAmount: number
  /**
   * `true` when the unit price is known: the material's `material_price` is
   * > 0 (explicit `materialPrice` or an owned slot), or — legacy — a
   * `market_list` row has the same material.
   */
  priceKnown: boolean
  unitPrice: number | null
  reasons: SellBlockReason[]
  blockedReason: SellBlockReason | null
  /** "Uses 1 of F free stall spaces." / "Adds to your listing (E/10)." */
  helper: string | null
}

/**
 * C4 row-based sell rules for `materialId` (UX §4.3 A.2–A.4):
 *
 * - A space is a listing row. `E` = owned units already listed for this
 *   material (0 if no own listing row).
 * - `canList = E > 0 ? E < 10 : used < total`.
 * - `maxSellAmount = canList ? min(10, ownedQty, 10 − E) : 0`.
 * - Stall full blocks only a **new** listing; adding to an existing listing
 *   still works while `E < 10`.
 * - `helper`: new listing → "Uses 1 of F free stall spaces."; existing →
 *   "Adds to your listing (E/10)." (only while `canList`).
 * - `unitPrice` comes from `input.materialPrice` when > 0, otherwise
 *   `goingPrice(market, materialId, inventorySlots)`: the material's own
 *   `material_price` from the owned slots (economy v2), falling back to the
 *   legacy market-row price (C7). Unknown → `unitPrice: null`.
 */
export function sellRules(input: SellRulesInput): SellRules {
  const market = input.market ?? null
  const usage = spaceUsage(
    input.spacesUsed ?? market?.market_slots_used ?? 0,
    input.spacesTotal ?? market?.market_slots_total ?? 0
  )
  const expansionCost =
    input.expansionCost !== undefined
      ? input.expansionCost
      : (market?.market_expansion_cost ?? null)
  const materialId = isPositiveInt(input.materialId) ? input.materialId : null
  const ownedQty =
    materialId === null
      ? 0
      : ownedQuantity(input.inventorySlots, materialId)
  const existing =
    materialId === null ? null : ownListing(market, input.userId, materialId)
  const hasExisting = existing !== null && toWhole(existing.amount) > 0
  const existingQty = hasExisting ? toWhole(existing?.amount) : 0

  const canList =
    materialId !== null &&
    (hasExisting ? existingQty < MAX_LISTING_AMOUNT : !usage.full)
  const maxSellAmount = canList
    ? Math.max(
        0,
        Math.min(MAX_LISTING_AMOUNT, ownedQty, MAX_LISTING_AMOUNT - existingQty)
      )
    : 0
  const usesNewSpace = materialId !== null && !hasExisting

  let slotName = ""
  if (materialId !== null) {
    slotName =
      (input.materialName ?? "").trim() ||
      (input.inventorySlots ?? [])
        .find((slot) => slot.material_id === materialId)
        ?.material_name.trim() ||
      existing?.material_name.trim() ||
      ""
  }

  const reasons: SellBlockReason[] = []
  if (materialId !== null) {
    if (hasExisting && existingQty >= MAX_LISTING_AMOUNT) {
      reasons.push({
        code: "listing-full",
        title: `Your listing for ${slotName || FALLBACK_MATERIAL} is full (10/10).`,
      })
    }
    if (!hasExisting && usage.full) {
      reasons.push({
        code: "stall-full",
        title: `Your stall is full (${usage.used} of ${usage.total}).`,
        detail:
          expansionCost === null
            ? "Stall fully expanded — sell out a listing to free a space, or add to an existing listing."
            : "Sell out a listing to free a space, or expand your stall.",
      })
    }
    if (ownedQty < 1) {
      reasons.push({
        code: "no-stock",
        title: slotName
          ? `You have no ${slotName} to sell.`
          : "You have nothing to sell.",
      })
    }
  }

  const explicitPrice = toPrice(input.materialPrice)
  const unitPrice =
    materialId === null
      ? null
      : explicitPrice > 0
        ? explicitPrice
        : goingPrice(market, materialId, input.inventorySlots)
  const helper =
    materialId === null || !canList
      ? null
      : hasExisting
        ? `Adds to your listing (${existingQty}/${MAX_LISTING_AMOUNT}).`
        : `Uses 1 of ${usage.free} free stall spaces.`

  return {
    materialId,
    ownedQty,
    existingListingId: hasExisting ? (existing?.id ?? null) : null,
    existingQty,
    spacesUsed: usage.used,
    spacesTotal: usage.total,
    freeSpaces: usage.free,
    expansionCost,
    stallFull: usage.full,
    canList,
    canListAtAll: materialId !== null && canList && reasons.length === 0,
    usesNewSpace,
    maxSellAmount,
    priceKnown: unitPrice !== null,
    unitPrice,
    reasons,
    blockedReason: reasons[0] ?? null,
    helper,
  }
}

// ---------------------------------------------------------------------------
// Owned materials (Sell picker)
// ---------------------------------------------------------------------------

/** One owned material aggregated from every inventory slot holding it. */
export interface OwnedMaterial {
  id: number
  name: string
  /** Total owned units across all slots. */
  amount: number
  type: MaterialType | ""
  logo: LogoGrid | null
  favorite: boolean
  /** Economy v2 base unit price (`material_price`); `null` when unknown/legacy (0). */
  materialPrice: number | null
}

/** Favorites first, then name (case-insensitive), then id for stability. */
export function compareOwnedMaterials(a: OwnedMaterial, b: OwnedMaterial): number {
  if (a.favorite !== b.favorite) return a.favorite ? -1 : 1
  const byName = a.name.localeCompare(b.name, "en", { sensitivity: "base" })
  return byName !== 0 ? byName : a.id - b.id
}

/**
 * Aggregates inventory slots into Sell picker entries: one row per
 * `material_id`, summed across slots, favorites first then name. Empty slots
 * (`material_id: null`) are skipped. Never reads `inventory_list[].id` (C17).
 */
export function aggregateOwnedMaterials(
  slots: readonly SlotItem[] | null | undefined
): OwnedMaterial[] {
  const byId = new Map<number, OwnedMaterial>()
  for (const slot of slots ?? []) {
    const id = slot?.material_id
    if (!isPositiveInt(id)) continue
    const amount = toWhole(slot.amount)
    const existing = byId.get(id)
    if (existing) {
      existing.amount += amount
      if (slot.favorite) existing.favorite = true
      if (existing.type === "" && slot.material_type) {
        existing.type = slot.material_type
      }
      if (existing.logo === null && slot.material_logo) {
        existing.logo = slot.material_logo
      }
      const slotName = slot.material_name?.trim() ?? ""
      if (existing.name === `Material ${id}` && slotName !== "") {
        existing.name = slotName
      }
      if (existing.materialPrice === null) {
        const price = toPrice(slot.material_price)
        if (price > 0) existing.materialPrice = price
      }
      continue
    }
    const name = slot.material_name?.trim() ?? ""
    const price = toPrice(slot.material_price)
    byId.set(id, {
      id,
      name: name === "" ? `Material ${id}` : name,
      amount,
      type: slot.material_type ?? "",
      logo: slot.material_logo ?? null,
      favorite: slot.favorite === true,
      materialPrice: price > 0 ? price : null,
    })
  }
  return [...byId.values()].sort(compareOwnedMaterials)
}

// ---------------------------------------------------------------------------
// Error copy (§12.2 / UX §6.3)
// ---------------------------------------------------------------------------

export type MarketResource = "market" | "inventory" | "profile"

export type MarketErrorKind =
  | "insufficient-balance"
  | "insufficient-items"
  | "inventory-full"
  | "own-item"
  | "listing-limit"
  | "stall-full"
  | "not-found"
  | "invalid-amount"
  | "forbidden"
  | "unauthorized"
  | "offline"
  | "server"

/** Player-facing failure copy plus the recovery/refetch work it implies. */
export interface MarketErrorInfo {
  kind: MarketErrorKind
  /** Canonical human copy — never a raw backend code or HTTP status. */
  title: string
  detail?: string
  /** Optional recovery control the panel should surface. */
  recovery?: "chest" | "inventory" | "expand"
  /** Resources to refetch before the action re-enables. */
  refetch: readonly MarketResource[]
  /** `true` = network failure with unknown outcome (never blindly retried). */
  unknown: boolean
}

const ERROR_FALLBACK =
  "The workshop lamp flickered. Nothing was lost — try again."
const ERROR_OFFLINE = "The workshop is offline. We'll reconnect when we can."
const ERROR_SESSION = "Your session expired. Sign in again to continue."

function normalizeCode(error: { code: string }): string {
  return error.code.trim().toLowerCase()
}

const BUY_REFETCH_ALL: readonly MarketResource[] = [
  "market",
  "inventory",
  "profile",
]

export interface BuyErrorContext {
  listing?: Pick<MarketListing, "material_name" | "amount" | "price"> | null
  /** Units requested in the failed purchase. */
  amount?: number
  /** Balance the buyer had when submitting (for the shortfall line). */
  balance?: number
}

/**
 * Maps a failed `POST /market/buy` to the canonical §12.2 copy. 402 is treated
 * as 409 `insufficient balance` defensively (C11). `insufficient items` is
 * resolved by the caller against the refreshed market (remaining qty vs gone).
 */
export function describeBuyError(
  error: unknown,
  ctx: BuyErrorContext = {}
): MarketErrorInfo {
  if (isNetworkError(error)) {
    return {
      kind: "offline",
      title: ERROR_OFFLINE,
      detail: "Checking what happened to your purchase…",
      refetch: BUY_REFETCH_ALL,
      unknown: true,
    }
  }
  if (isApiError(error)) {
    const code = normalizeCode(error)
    if (error.status === 402 || (error.status === 409 && code === "insufficient balance")) {
      const summary = buySummary(
        ctx.listing ?? null,
        ctx.amount ?? 0,
        ctx.balance ?? 0
      )
      return {
        kind: "insufficient-balance",
        title: "Not enough coins in your chest.",
        ...(summary.shortfall > 0
          ? { detail: `You need ${formatNumber(summary.shortfall)} more coins.` }
          : {}),
        recovery: "chest",
        refetch: ["profile"],
        unknown: false,
      }
    }
    switch (error.status) {
      case 401:
        return {
          kind: "unauthorized",
          title: ERROR_SESSION,
          refetch: [],
          unknown: false,
        }
      case 403:
        return {
          kind: "forbidden",
          title: "That belongs to another alchemist's workshop.",
          refetch: ["market"],
          unknown: false,
        }
      case 404:
        return {
          kind: "not-found",
          title: "That crate has already left the stall.",
          detail: "We refreshed the market for you.",
          refetch: ["market"],
          unknown: false,
        }
      case 400:
        return {
          kind: "invalid-amount",
          title: code.includes("amount")
            ? "Choose an amount from 1 to 10."
            : ERROR_FALLBACK,
          refetch: code.includes("amount") ? ["market"] : [],
          unknown: false,
        }
      case 409:
        if (code === "insufficient items") {
          return {
            kind: "insufficient-items",
            title: "That crate just sold out.",
            refetch: ["market"],
            unknown: false,
          }
        }
        if (code === "cannot buy own item") {
          return {
            kind: "own-item",
            title: "That's your own crate. You can't buy it back.",
            refetch: ["market"],
            unknown: false,
          }
        }
        if (code === "inventory full") {
          return {
            kind: "inventory-full",
            title: "Your shelves are full — make room and try again.",
            detail: "Sell something or unlock a shelf.",
            recovery: "inventory",
            refetch: ["inventory"],
            unknown: false,
          }
        }
        return {
          kind: "server",
          title: ERROR_FALLBACK,
          refetch: BUY_REFETCH_ALL,
          unknown: false,
        }
      default:
        break
    }
  }
  return {
    kind: "server",
    title: ERROR_FALLBACK,
    refetch: BUY_REFETCH_ALL,
    unknown: false,
  }
}

export interface SellErrorContext {
  materialName?: string
  materialId?: number | null
  market?: MarketLike | null
  userId?: number | null
}

/** Maps a failed `POST /market/set-for-sell` to the canonical §12.2 copy. */
export function describeSellError(
  error: unknown,
  ctx: SellErrorContext = {}
): MarketErrorInfo {
  if (isNetworkError(error)) {
    return {
      kind: "offline",
      title: ERROR_OFFLINE,
      detail: "Checking what happened to your listing…",
      refetch: ["market", "inventory"],
      unknown: true,
    }
  }
  if (isApiError(error)) {
    const code = normalizeCode(error)
    if (
      error.status === 402 ||
      (error.status === 409 && code === "insufficient balance")
    ) {
      return {
        kind: "insufficient-balance",
        title: "Not enough coins in your chest.",
        refetch: ["profile"],
        unknown: false,
      }
    }
    switch (error.status) {
      case 401:
        return {
          kind: "unauthorized",
          title: ERROR_SESSION,
          refetch: [],
          unknown: false,
        }
      case 403:
        return {
          kind: "forbidden",
          title: "That belongs to another alchemist's workshop.",
          refetch: ["market"],
          unknown: false,
        }
      case 404:
        return {
          kind: "not-found",
          title: "That material isn't on your shelves anymore.",
          detail: "We refreshed your shelves and the market.",
          refetch: ["inventory", "market"],
          unknown: false,
        }
      case 400:
        return {
          kind: "invalid-amount",
          title: code.includes("amount")
            ? "Choose an amount from 1 to 10."
            : ERROR_FALLBACK,
          refetch: code.includes("amount") ? ["market"] : [],
          unknown: false,
        }
      case 409:
        if (code === "listing limit reached") {
          return {
            kind: "listing-limit",
            title: "This listing is full — it holds up to 10.",
            detail: "Each listing holds up to 10 units.",
            refetch: ["market"],
            unknown: false,
          }
        }
        if (code === "no free market spaces") {
          const usage = marketSpaceUsage(ctx.market)
          const expansionCost = ctx.market?.market_expansion_cost ?? null
          return {
            kind: "stall-full",
            title: `Your stall is full (${usage.used} of ${usage.total}).`,
            detail:
              expansionCost === null
                ? "Stall fully expanded — sell out a listing to free a space, or add to an existing listing."
                : "Sell out a listing to free a space, or expand your stall.",
            ...(expansionCost !== null ? { recovery: "expand" as const } : {}),
            refetch: ["market"],
            unknown: false,
          }
        }
        if (code === "insufficient items") {
          return {
            kind: "insufficient-items",
            title: "Your shelves changed — you don't have that many to sell.",
            detail: "We refreshed your shelves — check the amount and try again.",
            refetch: ["inventory"],
            unknown: false,
          }
        }
        return {
          kind: "server",
          title: ERROR_FALLBACK,
          refetch: ["market", "inventory"],
          unknown: false,
        }
      default:
        break
    }
  }
  return {
    kind: "server",
    title: ERROR_FALLBACK,
    refetch: ["market", "inventory"],
    unknown: false,
  }
}
