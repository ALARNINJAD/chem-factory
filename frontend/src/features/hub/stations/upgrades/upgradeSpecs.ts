/**
 * Copy, icons and live-offer wiring for the upgrade confirm dialog (FE-4i,
 * design 04 §2 C1–C3, §5.6, §12.2, UX §4.5 "Confirmation dialog" and §10
 * terms).
 *
 * Two layers:
 * - Pure copy builders (`upgradeCopy`, `upgradeSummary`, `upgradeBlockedCopy`,
 *   `upgradeErrorCopy`) that turn an `UpgradeOffer` / `UpgradeErrorInfo` into
 *   the exact UX strings. Prices, tier names and speeds always come from the
 *   offer (server snapshot) — nothing is hardcoded except the display-only
 *   next-tier speed hint below.
 * - React hooks (`useUpgradeSnapshot`, `useUpgradeOffer`) that derive live
 *   offers from the current `profile` / `inventory` / `market` / `mixers`
 *   query data, so the dialog re-derives after every invalidation and the
 *   server stays the source of truth.
 */

import {
  CookingPotIcon,
  ExpandIcon,
  LayoutGridIcon,
  StoreIcon,
  TrendingUpIcon,
} from "lucide-react"
import type { LucideIcon } from "lucide-react"

import type {
  InventoryExport,
  MarketExport,
  MixersResponse,
} from "@/api/types"
import { formatCoins } from "@/lib/format"
import {
  deriveUpgradeOffer,
  MARKET_EXPANDED_SPACES,
  SLOTS_PER_SHELF,
  SLOT_UPGRADED_CAPACITY,
} from "@/lib/upgrades"
import type {
  UpgradeErrorInfo,
  UpgradeKind,
  UpgradeOffer,
  UpgradeSnapshot,
  UpgradeTarget,
} from "@/lib/upgrades"
import type { QueryKey } from "@/queries/keys"
import { MUTATION_INVALIDATIONS } from "@/queries/mutations/invalidation"
import {
  useInventory,
  useMarket,
  useMixers,
  useProfile,
} from "@/queries/queries"

// ---------------------------------------------------------------------------
// Icons & refetch keys
// ---------------------------------------------------------------------------

/** Decorative icon per upgrade kind (dialog title bar and entry rows). */
export const UPGRADE_ICONS: Record<UpgradeKind, LucideIcon> = {
  shelf: LayoutGridIcon,
  slot: ExpandIcon,
  market: StoreIcon,
  mixerSlot: CookingPotIcon,
  mixerTier: TrendingUpIcon,
}

/**
 * Server resources each upgrade touches — the same keys the matching
 * mutation hook invalidates on success (§5.6). Used to refresh before
 * re-enabling the confirm button after a 409/5xx error.
 */
export const UPGRADE_AFFECTED_KEYS: Record<UpgradeKind, readonly QueryKey[]> =
  {
    shelf: MUTATION_INVALIDATIONS.buyShelf,
    slot: MUTATION_INVALIDATIONS.upgradeSlot,
    market: MUTATION_INVALIDATIONS.expandMarket,
    mixerSlot: MUTATION_INVALIDATIONS.buyMixer,
    mixerTier: MUTATION_INVALIDATIONS.upgradeMixer,
  }

/**
 * Display-only speed hints keyed by `next_tier.key` (C3). The server sends
 * `next_tier.{key,name}` and `upgrade_cost` but not the next tier's speed
 * factor, so this table only enriches confirmation/toast copy ("×1.6
 * faster"). It is never used for pricing, eligibility or mix timers, and an
 * unknown key falls back to generic copy.
 */
const NEXT_TIER_SPEED_HINT: Readonly<Record<string, number>> = {
  rocky: 1.25,
  iron: 1.6,
  bronze: 2,
  silver: 2.5,
  golden: 3.2,
  diamond: 4,
  rainbow_magician: 5,
}

// ---------------------------------------------------------------------------
// Copy builders (pure)
// ---------------------------------------------------------------------------

/** All user-facing strings for one offer. */
export interface UpgradeCopy {
  /** Icon component for the kind. */
  icon: LucideIcon
  /** Dialog wood-bar heading, e.g. `"Unlock Shelf 2?"` (maxed: completed heading). */
  title: string
  /** Entry-point / row label, e.g. `"Unlock Shelf 2 — 300 coins"` (maxed: badge text). */
  actionLabel: string
  /** What changes, e.g. `"Adds 10 empty slots to Shelf 2."` */
  body: string
  /** Primary button label, e.g. `"Unlock for 300"`. */
  confirmLabel: string
  /** Primary button label while the request is in flight. */
  pendingLabel: string
  /** Success toast title, e.g. `"Shelf 2 unlocked!"`. */
  successToast: string
  /** Completed / limit-reached badge, e.g. `"Top tier reached"`. */
  maxedLabel: string
}

function priceSuffix(cost: number | null): string {
  return cost != null ? ` — ${formatCoins(cost)} coins` : ""
}

function forCoins(verb: string, cost: number | null): string {
  return cost != null ? `${verb} for ${formatCoins(cost)}` : verb
}

/** Builds the UX §4.5 / §10 copy for an offer from its server-derived facts. */
export function upgradeCopy(offer: UpgradeOffer): UpgradeCopy {
  const icon = UPGRADE_ICONS[offer.kind]
  const cost = offer.cost
  const maxed = offer.status === "maxed"
  const base = {
    icon,
    confirmLabel: "Upgrade",
    pendingLabel: "Working…",
    successToast: "",
    maxedLabel: "",
  }

  switch (offer.kind) {
    case "shelf": {
      const section = offer.section
      const label = section != null ? `Shelf ${section}` : "the next shelf"
      const maxedLabel = "All shelves are unlocked."
      return {
        ...base,
        title: maxed
          ? "All shelves unlocked"
          : section != null
            ? `Unlock ${label}?`
            : "Unlock a shelf?",
        actionLabel: maxed ? maxedLabel : `Unlock ${label}${priceSuffix(cost)}`,
        body: maxed
          ? `Every shelf is yours — all ${offer.currentSlots ?? 0} slots are open for ingredients.`
          : `Adds ${SLOTS_PER_SHELF} empty slots to ${label}.`,
        confirmLabel: forCoins("Unlock", cost),
        successToast: section != null ? `${label} unlocked!` : "Shelf unlocked!",
        maxedLabel,
      }
    }
    case "slot": {
      const from = offer.fromCapacity ?? 10
      const to = offer.toCapacity ?? SLOT_UPGRADED_CAPACITY
      const index = offer.slotIndex
      // Completed-state label always names the upgraded capacity (20), also on
      // an available offer (where `fromCapacity` is still 10).
      const maxedLabel = `Holds ${SLOT_UPGRADED_CAPACITY} · upgraded`
      return {
        ...base,
        title: maxed
          ? index != null
            ? `Slot ${index} is fully upgraded`
            : "Slot fully upgraded"
          : index != null
            ? `Bigger slot ${index}?`
            : "Bigger slot?",
        actionLabel: maxed
          ? maxedLabel
          : `Bigger slot (capacity ${to})${priceSuffix(cost)}`,
        body: maxed
          ? `This slot already holds up to ${from} units.`
          : `This slot will hold up to ${to} units.`,
        confirmLabel: forCoins("Upgrade", cost),
        successToast:
          index != null
            ? `Slot ${index} is bigger — holds ${to} now.`
            : `Slot is bigger — holds ${to} now.`,
        maxedLabel,
      }
    }
    case "market": {
      // Server `market_slots_total` is 10 while expandable and 20 when maxed.
      const spaces = offer.currentSpaces ?? 10
      const maxedLabel = `Stall fully expanded · ${MARKET_EXPANDED_SPACES} spaces`
      return {
        ...base,
        title: maxed ? "Stall fully expanded" : "Expand your stall?",
        actionLabel: maxed
          ? maxedLabel
          : `Expand stall +10 spaces${priceSuffix(cost)}`,
        body: maxed
          ? `Your stall already has ${spaces} listing spaces.`
          : "Adds 10 listing spaces to your stall.",
        confirmLabel: forCoins("Expand", cost),
        successToast: `Stall expanded to ${offer.nextSpaces ?? MARKET_EXPANDED_SPACES} spaces.`,
        maxedLabel,
      }
    }
    case "mixerSlot": {
      const slot = offer.mixerSlot
      const label = slot != null ? `Mixer ${slot}` : "a mixer"
      const maxedLabel = "All four cauldrons are yours."
      return {
        ...base,
        title: maxed
          ? "All mixers unlocked"
          : slot != null
            ? `Unlock ${label}?`
            : "Unlock a mixer?",
        actionLabel: maxed ? maxedLabel : `Unlock ${label}${priceSuffix(cost)}`,
        body: maxed
          ? "All four cauldrons are already yours."
          : "Robots haul in a fresh cauldron. It starts at Tier 1 Woody.",
        confirmLabel: forCoins("Unlock", cost),
        successToast: slot != null ? `Mixer ${slot} unlocked!` : "Mixer unlocked!",
        maxedLabel,
      }
    }
    case "mixerTier": {
      const nextName = offer.nextTierName ?? "the next tier"
      const speedHint =
        offer.nextTierKey != null
          ? NEXT_TIER_SPEED_HINT[offer.nextTierKey]
          : undefined
      const maxedLabel = "Top tier reached"
      return {
        ...base,
        title: maxed ? "Top tier reached" : `Upgrade to ${nextName}?`,
        actionLabel: maxed
          ? maxedLabel
          : `Upgrade to ${nextName}${priceSuffix(cost)}`,
        body: maxed
          ? offer.tierName != null
            ? `${offer.tierName} is already the top tier.`
            : "This mixer is already at the top tier."
          : speedHint != null
            ? `Future batches brew ×${speedHint} faster.`
            : `Future batches brew faster with ${nextName}.`,
        confirmLabel: forCoins("Upgrade", cost),
        successToast:
          speedHint != null
            ? `${nextName} ready — ×${speedHint} speed.`
            : `${nextName} ready — future brews are faster.`,
        maxedLabel,
      }
    }
  }
}

/**
 * Optional before → after summary line (server numbers), e.g.
 * `"Slots 10 → 20"`, `"Woody ×1 → Rocky"`. `null` when nothing numeric
 * changes or the offer is maxed / missing its price.
 */
export function upgradeSummary(offer: UpgradeOffer): string | null {
  if (offer.cost == null || offer.status === "maxed") return null
  switch (offer.kind) {
    case "shelf":
      return offer.currentSlots != null && offer.nextSlots != null
        ? `Slots ${offer.currentSlots} → ${offer.nextSlots}`
        : null
    case "slot":
      return offer.fromCapacity != null && offer.toCapacity != null
        ? `Capacity ${offer.fromCapacity} → ${offer.toCapacity}`
        : null
    case "market":
      return offer.currentSpaces != null && offer.nextSpaces != null
        ? `Spaces ${offer.currentSpaces} → ${offer.nextSpaces}`
        : null
    case "mixerSlot":
      return null
    case "mixerTier": {
      if (offer.tierName == null || offer.nextTierName == null) return null
      const speed =
        offer.speedFactor != null ? ` ×${offer.speedFactor}` : ""
      return `${offer.tierName}${speed} → ${offer.nextTierName}`
    }
  }
}

/**
 * Completed-state label for a server "already at the limit" conflict
 * (`slot already upgraded`, `market already expanded`, …). Uses the backend
 * limits rather than a possibly stale offer snapshot, so e.g. a slot conflict
 * always reads "Holds 20 · upgraded" even when the snapshot still said 10.
 */
export function upgradeCompletedLabel(
  offer: UpgradeOffer | null | undefined
): string {
  switch (offer?.kind) {
    case "shelf":
      return "All shelves are unlocked."
    case "slot":
      return `Holds ${SLOT_UPGRADED_CAPACITY} · upgraded`
    case "market":
      return `Stall fully expanded · ${MARKET_EXPANDED_SPACES} spaces`
    case "mixerSlot":
      return "All four cauldrons are yours."
    case "mixerTier":
      return "Top tier reached"
    default:
      return "Already yours — updated."
  }
}

/**
 * Visible inline reason for a blocked (non-maxed) offer, or `null` when the
 * offer is purchasable. Maxed offers use `upgradeCopy(offer).maxedLabel`.
 */
export function upgradeBlockedCopy(offer: UpgradeOffer): string | null {
  switch (offer.blocked) {
    case null:
      return null
    case "insufficient-balance":
      return `Not enough coins in your chest — you need ${formatCoins(offer.shortfall)} more.`
    case "mixer-busy":
      return "Finish or collect the current brew first."
    case "unavailable":
      return "This upgrade isn't available right now."
    case "maxed":
      return upgradeCopy(offer).maxedLabel
  }
}

/** User-facing copy for a classified upgrade failure (raw codes never shown). */
export interface UpgradeErrorCopy {
  title: string
  detail?: string
  /** Render the "Open chest" recovery action (insufficient balance). */
  openChest: boolean
}

/** Maps a classified mutation error to the §12.2 / UX §6 upgrade copy. */
export function upgradeErrorCopy(
  error: UpgradeErrorInfo,
  offer?: UpgradeOffer | null
): UpgradeErrorCopy {
  switch (error.kind) {
    case "insufficient-balance":
      return {
        title: "Not enough coins in your chest.",
        detail:
          error.shortfall > 0
            ? `You need ${formatCoins(error.shortfall)} more. Nothing was charged.`
            : "Your purse changed while you were shopping — nothing was charged.",
        openChest: true,
      }
    case "mixer-busy":
      return {
        title: "Finish or collect the current brew first.",
        detail: "Nothing was charged — collect the brew, then upgrade.",
        openChest: false,
      }
    case "maxed":
      return {
        title: upgradeCompletedLabel(offer),
        detail: "Nothing was charged. Your workshop has been refreshed.",
        openChest: false,
      }
    case "not-found":
      return {
        title: "That upgrade isn't on the workbench anymore.",
        detail: "Nothing was charged. Your workshop has been refreshed.",
        openChest: false,
      }
    case "forbidden":
      return {
        title: "That belongs to another alchemist's workshop.",
        detail: "Nothing was charged.",
        openChest: false,
      }
    case "session":
      return {
        title: "Your session has expired.",
        detail: "Sign in again to keep upgrading — nothing was charged.",
        openChest: false,
      }
    case "invalid":
      return {
        title: "That upgrade couldn't be processed.",
        detail: "Nothing was charged — try again.",
        openChest: false,
      }
    case "conflict":
      return {
        title: "That upgrade couldn't be completed.",
        detail: "Nothing was charged. Your workshop has been refreshed.",
        openChest: false,
      }
    case "offline":
      return {
        title: "The workshop is offline.",
        detail:
          "We refreshed your workshop to check what happened — try again once you're back online.",
        openChest: false,
      }
    case "server":
      return {
        title: "The workshop lamp flickered. Nothing was lost — try again.",
        detail: "We refreshed your workshop to be safe.",
        openChest: false,
      }
  }
}

// ---------------------------------------------------------------------------
// Live offers from query data
// ---------------------------------------------------------------------------

/** Stand-in slices for queries a given upgrade kind never reads. */
const EMPTY_INVENTORY: InventoryExport = {
  slots: [],
  slots_total: 0,
  slots_used: 0,
  shelves_owned: 0,
  next_shelf_cost: null,
  slot_upgrade_cost: 0,
  balance: 0,
  inventory_list: null,
}
const EMPTY_MARKET: MarketExport = {
  market_slots_used: 0,
  market_slots_total: 0,
  market_expansion_cost: null,
  market_list: null,
}
const EMPTY_MIXERS: MixersResponse = { mixers: [] }

/**
 * Current server snapshot from the four hub queries, or `null` while any of
 * them has no data yet (boot / error). Mirrors the query cache, never copies
 * server payloads into client state (F2).
 */
export function useUpgradeSnapshot(): UpgradeSnapshot | null {
  const profile = useProfile()
  const inventory = useInventory()
  const market = useMarket()
  const mixers = useMixers()
  if (
    profile.data == null ||
    inventory.data == null ||
    market.data == null ||
    mixers.data == null
  ) {
    return null
  }
  return {
    profile: profile.data,
    inventory: inventory.data,
    market: market.data,
    mixers: mixers.data,
  }
}

/**
 * Live offer for `target` (or `null` when there is no target, the data that
 * kind needs is not ready, or the target no longer resolves). Re-derives on
 * every query update, so after a purchase or conflict the refetched server
 * state immediately turns the offer into the next shelf / maxed badge /
 * blocked state.
 *
 * Only the queries a kind actually reads gate the offer: a still-loading or
 * failed `market` query never blocks a shelf / slot / mixer upgrade (shelf and
 * slot need `inventory` + `profile`; market needs `market` + `profile`;
 * mixer kinds need `mixers` + `profile`).
 */
export function useUpgradeOffer(
  target: UpgradeTarget | null | undefined
): UpgradeOffer | null {
  const profile = useProfile()
  const inventory = useInventory()
  const market = useMarket()
  const mixers = useMixers()
  if (target == null || profile.data == null) return null
  const kind = target.kind
  if ((kind === "shelf" || kind === "slot") && inventory.data == null) {
    return null
  }
  if (kind === "market" && market.data == null) return null
  if ((kind === "mixerSlot" || kind === "mixerTier") && mixers.data == null) {
    return null
  }
  return deriveUpgradeOffer(
    {
      profile: profile.data,
      inventory: inventory.data ?? EMPTY_INVENTORY,
      market: market.data ?? EMPTY_MARKET,
      mixers: mixers.data ?? EMPTY_MIXERS,
    },
    target
  )
}
