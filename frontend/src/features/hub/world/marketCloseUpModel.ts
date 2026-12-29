/**
 * marketCloseUpModel — pure helpers for the market-stall world close-up
 * (`WorldMarketCloseUp`): listing / SELL-tray ordering, world anchor math,
 * tag copy + accessible names, prefill name lookup and tiny predicates.
 *
 * Everything here is deterministic and side-effect free (no React / Three /
 * DOM imports) so the exact numbers and strings are unit-tested once.
 *
 * Ordering is shared 1:1 with the 3D scene (`RealMarketStall.tsx`):
 * - BUY shelf: `(market.market_list ?? []).slice(0, MARKET_BUY_MAX)` in array
 *   order → `marketBuyItemWorldPositions(count)[index]` (0–4 upper row,
 *   5–9 lower row).
 * - SELL table: `aggregateSellTray(inventory.slots, MARKET_SELL_MAX)` →
 *   `marketSellItemWorldPositions(count)[index]` (0–3 front row, 4–7 riser).
 */
import type {
  InventoryExport,
  LogoGrid,
  MarketExport,
  MarketListing,
  MaterialType,
  SlotItem,
} from "@/api/types"
import { formatNumber } from "@/lib/format"
import {
  isOwnListing,
  materialPriceFor,
  ownListing,
  sellerLabel,
  MAX_LISTING_AMOUNT,
  type MarketLike,
} from "@/lib/market"
import { MARKET_STALL, type Vec3 } from "@/three/anchors"
import {
  MARKET_BUY_MAX,
  MARKET_BUY_SHELF,
  MARKET_SELL_MAX,
  MARKET_SELL_TABLE,
  aggregateSellTray,
  marketBuyItemWorldPositions,
  marketSellItemWorldPositions,
  type SellTrayItem,
} from "@/three/real/realAnchors"

// ---------------------------------------------------------------------------
// Copy / size constants
// ---------------------------------------------------------------------------

/** World +Y lift of a BUY vessel's tag anchor above its visual centre. */
export const BUY_TAG_LIFT_Y = 0.22
/** World +Y lift of a BUY vessel's popover anchor above its visual centre. */
export const BUY_POPOVER_LIFT_Y = 0.1
/** World +Y lift of a SELL vessel's tag anchor above its visual centre. */
export const SELL_TAG_LIFT_Y = 0.2
/** World +Y lift of a SELL vessel's popover anchor above its visual centre. */
export const SELL_POPOVER_LIFT_Y = 0.08
/** Height of the fixed notice anchor above the SELL side table centre. */
export const SELL_TABLE_NOTICE_Y = 1.25
/** Extra lift above the upper display-shelf plank for the shelf centre anchor. */
export const MARKET_SHELF_LIFT_Y = 0.35
/** Max code points of a SELL material name on its tag (full name in title/aria). */
export const SELL_TAG_NAME_MAX = 14

/** Exact Workshop-buyer note (same copy as `SellTab`). */
export const MARKET_WORKSHOP_NOTE =
  "The Workshop buyer collects unsold listings after about 20 seconds."
/** Empty BUY shelf copy. */
export const MARKET_EMPTY_BUY_COPY =
  "The stall is empty — be the first to list a brew."
/** Empty SELL tray copy. */
export const MARKET_EMPTY_SELL_COPY =
  "Nothing to sell yet — brew or buy something first."
/** Loading copy while `market` is null/undefined. */
export const MARKET_LOADING_BUY_COPY = "Opening the market…"
/** Loading copy while `inventory` is null/undefined. */
export const MARKET_LOADING_SELL_COPY = "Opening your shelves…"
/** Label of the recovery tag in empty / no-stock notices. */
export const MARKET_OPEN_SHELVES_LABEL = "Open shelves"
/** Small marker on own-listing BUY tags + popovers. */
export const OWN_LISTING_MARKER = "Yours"
/** Polite live-region announcement when the close-up mounts. */
export const MARKET_ANNOUNCE = "Market stall closeup."
/** Accessible names of the keyboard groups. */
export const MARKET_BUY_GROUP_LABEL = "Buy shelf"
export const MARKET_SELL_GROUP_LABEL = "Sell table"
/** Visible copy of the in-world stall expansion tag. */
export function expandTagLabel(cost: number): string {
  return `Expand stall · ${formatNumber(cost)}`
}
/** Accessible name of the in-world stall expansion tag (same copy as SellTab CTA). */
export function expandTagAriaLabel(cost: number): string {
  return `Expand stall +10 spaces — ${formatNumber(cost)} coins`
}

// ---------------------------------------------------------------------------
// World point ids + geometry
// ---------------------------------------------------------------------------

/** Fixed (non-item) world point ids. */
export const MARKET_POINTS = {
  /** Stall body centre (`MARKET_STALL.anchor`). */
  stall: "market-stall",
  /** Front display-shelf centre (empty / loading BUY notices). */
  shelf: "market-shelf",
  /** SELL side table notice anchor (empty / loading / no-stock notices). */
  sellTable: "market-sell-table",
  /** Stall expansion plank (`MARKET_STALL.extensionPlank`). */
  plank: "market-plank",
} as const

export const buyTagPointId = (index: number): string =>
  `market-buy-tag:${index}`
export const buyPopoverPointId = (index: number): string =>
  `market-buy-pop:${index}`
export const sellTagPointId = (index: number): string =>
  `market-sell-tag:${index}`
export const sellPopoverPointId = (index: number): string =>
  `market-sell-pop:${index}`

const round3 = (value: number): number => Math.round(value * 1000) / 1000

/** Copy of `point` lifted `dy` world units in +Y (rounded to 3 decimals). */
export function liftY(point: Vec3, dy: number): Vec3 {
  return [point[0], round3(point[1] + dy), point[2]]
}

/** World centre of the stall-front display shelf (BUY empty / loading notice). */
export function marketShelfCenter(): Vec3 {
  const [x, y, z] = MARKET_STALL.ground
  const { upper, lower } = MARKET_BUY_SHELF
  return [
    x,
    round3(y + upper.surfaceY + MARKET_SHELF_LIFT_Y),
    round3(z + (upper.z + lower.z) / 2),
  ]
}

/** World anchor of the notices pinned above the alchemist's SELL side table. */
export function marketSellTableCenter(): Vec3 {
  const [x, , z] = MARKET_SELL_TABLE.center
  return [x, SELL_TABLE_NOTICE_Y, z]
}

/**
 * Every world point projected by the close-up: the fixed stall / shelf / sell
 * table / expansion-plank points plus, per rendered item in scene order, its
 * tag anchor (lifted above the vessel) and popover anchor.
 */
export function buildMarketPoints(
  buyCount: number,
  sellCount: number
): Record<string, Vec3> {
  const points: Record<string, Vec3> = {
    [MARKET_POINTS.stall]: MARKET_STALL.anchor,
    [MARKET_POINTS.shelf]: marketShelfCenter(),
    [MARKET_POINTS.sellTable]: marketSellTableCenter(),
    [MARKET_POINTS.plank]: MARKET_STALL.extensionPlank,
  }
  marketBuyItemWorldPositions(buyCount).forEach((base, index) => {
    points[buyTagPointId(index)] = liftY(base, BUY_TAG_LIFT_Y)
    points[buyPopoverPointId(index)] = liftY(base, BUY_POPOVER_LIFT_Y)
  })
  marketSellItemWorldPositions(sellCount).forEach((base, index) => {
    points[sellTagPointId(index)] = liftY(base, SELL_TAG_LIFT_Y)
    points[sellPopoverPointId(index)] = liftY(base, SELL_POPOVER_LIFT_Y)
  })
  return points
}

// ---------------------------------------------------------------------------
// Scene-identical ordering
// ---------------------------------------------------------------------------

/** BUY listings rendered on the stall display shelf — identical to `RealMarketStall`. */
export function marketBuyListings(
  market: MarketExport | null | undefined
): MarketListing[] {
  return (market?.market_list ?? []).slice(0, MARKET_BUY_MAX)
}

/** SELL tray rows rendered on the side table — identical to `RealMarketStall`. */
export function marketSellTray(
  inventory: InventoryExport | null | undefined
): SellTrayItem[] {
  return aggregateSellTray(inventory?.slots ?? [], MARKET_SELL_MAX)
}

/** Stall expansion cost, or `null` when maxed / unknown / not loaded. */
export function resolveExpansionCost(
  market: MarketLike | null | undefined
): number | null {
  const cost = market?.market_expansion_cost
  return typeof cost === "number" && Number.isFinite(cost) && cost >= 0
    ? cost
    : null
}

// ---------------------------------------------------------------------------
// Listing helpers (sanitised, never invent data)
// ---------------------------------------------------------------------------

function whole(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.max(0, Math.floor(value))
    : 0
}

/** Display name of a listing (`"Unnamed material"` when blank). */
export function listingName(
  listing: Pick<MarketListing, "material_name"> | null | undefined
): string {
  const name =
    typeof listing?.material_name === "string"
      ? listing.material_name.trim()
      : ""
  return name === "" ? "Unnamed material" : name
}

/** Whole, non-negative units left on a listing. */
export function listingAmount(
  listing: Pick<MarketListing, "amount"> | null | undefined
): number {
  return whole(listing?.amount)
}

/** Whole, non-negative unit price of a listing. */
export function listingUnitPrice(
  listing: Pick<MarketListing, "price"> | null | undefined
): number {
  return whole(listing?.price)
}

/** Own listing quantity for a material (whole, `0` when none). */
export function ownListingAmount(
  market: MarketLike | null | undefined,
  userId: number | null | undefined,
  materialId: number | null | undefined
): number {
  return listingAmount(ownListing(market, userId, materialId))
}

/** Compact BUY tag caption: `×{amount}`. */
export function buyTagCaption(listing: Pick<MarketListing, "amount">): string {
  return `×${formatNumber(listingAmount(listing))}`
}

/**
 * Accessible name of a BUY tag:
 * `"{name} by {seller}: {price} coins each, {amount} available"` (+
 * `", your listing"` for own rows).
 */
export function buyTagAriaLabel(
  listing: MarketListing,
  userId: number | null | undefined
): string {
  const own = isOwnListing(listing, userId)
  const base = `${listingName(listing)} by ${sellerLabel(listing, userId)}: ${formatNumber(listingUnitPrice(listing))} coins each, ${formatNumber(listingAmount(listing))} available`
  return own ? `${base}, your listing` : base
}

/** Seller + availability line inside the BUY popover (same copy as BuyPanel). */
export function buySellerLine(
  listing: MarketListing,
  userId: number | null | undefined
): string {
  return `Sold by ${sellerLabel(listing, userId)} · ${formatNumber(listingAmount(listing))} / 10 left`
}

// ---------------------------------------------------------------------------
// SELL tray views
// ---------------------------------------------------------------------------

/** One SELL-tray vessel as the close-up renders it. */
export interface SellTrayView {
  readonly materialId: number
  readonly name: string
  readonly logo: LogoGrid | null
  readonly type: MaterialType | ""
  /** Total owned units across every slot (whole, >= 0). */
  readonly amount: number
  /** Economy v2 `material_price` (> 0) from the owned slots, else `null`. */
  readonly materialPrice: number | null
}

/** Builds the display view of one scene SELL-tray row. */
export function sellTrayView(
  item: SellTrayItem,
  slots: readonly SlotItem[] | null | undefined
): SellTrayView {
  const raw =
    typeof item.item?.material_name === "string"
      ? item.item.material_name.trim()
      : ""
  return {
    materialId: item.materialId,
    name: raw === "" ? `Material ${item.materialId}` : raw,
    logo: item.item?.material_logo ?? null,
    type: item.item?.material_type ?? "",
    amount: whole(item.amount),
    materialPrice: materialPriceFor(slots, item.materialId),
  }
}

/**
 * Compact SELL tag caption: `×{qty}` + ` · {price} coins` when the material
 * has its own `material_price > 0` + ` · Listed {E}/10` for an active own
 * listing.
 */
export function sellTagCaption(
  view: SellTrayView,
  listedAmount: number
): string {
  const parts = [`×${formatNumber(view.amount)}`]
  if (view.materialPrice !== null) {
    parts.push(`${formatNumber(view.materialPrice)} coins`)
  }
  const listed = whole(listedAmount)
  if (listed > 0) {
    parts.push(`Listed ${formatNumber(listed)}/${MAX_LISTING_AMOUNT}`)
  }
  return parts.join(" · ")
}

/** Accessible name of a SELL tag (full name, owned qty, price, listed qty). */
export function sellTagAriaLabel(
  view: SellTrayView,
  listedAmount: number
): string {
  const parts = [view.name, `owned ${formatNumber(view.amount)}`]
  if (view.materialPrice !== null) {
    parts.push(`unit price ${formatNumber(view.materialPrice)} coins`)
  }
  const listed = whole(listedAmount)
  if (listed > 0) {
    parts.push(`listed ${formatNumber(listed)} of ${MAX_LISTING_AMOUNT}`)
  }
  return parts.join(", ")
}

// ---------------------------------------------------------------------------
// Prefill / no-stock notice
// ---------------------------------------------------------------------------

/** Positive safe integer id, else `null`. */
export function positiveId(value: number | null | undefined): number | null {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0
    ? value
    : null
}

/**
 * Display name of a material that is not in the SELL tray (prefill with no
 * stock): first non-empty name from an inventory slot holding it, else the
 * requester's own listing row, else `null`.
 */
export function materialNameFor(
  slots: readonly SlotItem[] | null | undefined,
  market: MarketLike | null | undefined,
  userId: number | null | undefined,
  materialId: number | null | undefined
): string | null {
  if (positiveId(materialId) === null) return null
  for (const slot of slots ?? []) {
    if (slot?.material_id !== materialId) continue
    const name =
      typeof slot.material_name === "string" ? slot.material_name.trim() : ""
    if (name !== "") return name
  }
  const own = ownListing(market, userId, materialId)
  const ownName =
    typeof own?.material_name === "string" ? own.material_name.trim() : ""
  return ownName === "" ? null : ownName
}

/**
 * No-stock notice copy: `"You have no {name} to sell."` when the name is
 * known, else a neutral fallback that never reads "no that material".
 */
export function noStockNoticeCopy(name: string | null | undefined): string {
  const clean = typeof name === "string" ? name.trim() : ""
  return clean === ""
    ? "You have no stock of that material to sell."
    : `You have no ${clean} to sell.`
}

// ---------------------------------------------------------------------------
// Popover state + Escape predicate
// ---------------------------------------------------------------------------

export type MarketFocus = "buy" | "sell"

/** One popover at a time, keyed by listing id (BUY) or material id (SELL). */
export type MarketPopoverState =
  | { readonly kind: "buy"; readonly marketId: number }
  | { readonly kind: "sell"; readonly materialId: number }
  | null

/**
 * Element-level Escape decision inside a market popover: closes the popover
 * only when the key is Escape and no inner control (e.g. a Stepper cancelling
 * a typed edit) already handled it.
 */
export function shouldCloseMarketPopoverOnEscape(event: {
  key: string
  defaultPrevented?: boolean
}): boolean {
  return event.key === "Escape" && event.defaultPrevented !== true
}
