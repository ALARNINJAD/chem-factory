/**
 * Pure copy / accessible-name builders for the world close-ups. Kept separate
 * from the components so the exact strings are unit-tested once.
 */
import type { SlotItem } from "@/api/types"
import type { DiscoveryEntry, DiscoveryType } from "@/lib/discoveries"
import { CONTAINER_LABELS } from "@/lib/container"
import { formatCoins, formatNumber, pluralize } from "@/lib/format"
import {
  isFilledSlot,
  isSlotOverfull,
} from "@/features/hub/stations/inventory/SlotTile"

/** Unit price of a slot (`material_price`; missing / invalid → `0`). */
export function materialPrice(slot: Pick<SlotItem, "material_price">): number {
  const raw = slot.material_price
  return typeof raw === "number" && Number.isFinite(raw) && raw > 0 ? raw : 0
}

/** Visible quantity caption of a shelf tag: `×{amount}` (amount truncated, min 0). */
export function slotAmountCaption(
  slot: Pick<SlotItem, "amount">
): string {
  const amount =
    typeof slot.amount === "number" && Number.isFinite(slot.amount)
      ? Math.max(0, Math.trunc(slot.amount))
      : 0
  return `×${formatNumber(amount)}`
}

/**
 * Accessible name of a shelf slot tag:
 * - filled: `Slot 3, Glowmoss, 4 stored, price 25 coins` (+ favorite / overfull)
 * - empty: `Slot 3: empty`
 */
export function slotTagAriaLabel(slot: SlotItem): string {
  const head = `Slot ${slot.slot_index}`
  if (!isFilledSlot(slot)) return `${head}: empty`
  const name = slot.material_name.trim() || "Unnamed material"
  const amount =
    typeof slot.amount === "number" && Number.isFinite(slot.amount)
      ? Math.max(0, Math.trunc(slot.amount))
      : 0
  const parts = [head, name, `${formatNumber(amount)} stored`]
  const price = materialPrice(slot)
  if (price > 0) parts.push(`price ${formatCoins(price)} coins`)
  if (slot.favorite) parts.push("favorite")
  if (isSlotOverfull(slot)) parts.push("overfull")
  return parts.join(", ")
}

/** Accessible name of the shelf tag (same as the tag label, kept for symmetry). */
export function shelfUnlockAriaLabel(section: number, cost: number | null): string {
  return cost != null
    ? `Unlock Shelf ${section} for ${formatCoins(cost)} coins`
    : `Unlock Shelf ${section}`
}

/** Accessible name of a dimmed, not-yet-purchasable shelf tag. */
export function shelfLockedAriaLabel(section: number, cost: number | null): string {
  return cost != null
    ? `Shelf ${section} locked, ${formatCoins(cost)} coins`
    : `Shelf ${section} locked`
}

/** Display label of a discovery type (`""` → `"Material"`). */
export function discoveryTypeLabel(type: DiscoveryType): string {
  return type === "" ? "Material" : CONTAINER_LABELS[type]
}

/** `"Sold 3 times"` when `soldCount > 0`, else `null`. */
export function discoverySoldCopy(soldCount: number): string | null {
  if (typeof soldCount !== "number" || !Number.isFinite(soldCount)) return null
  const count = Math.trunc(soldCount)
  if (count <= 0) return null
  return `Sold ${formatNumber(count)} ${pluralize(count, "time")}`
}

/** Accessible name of a pinned discovery note tag. */
export function discoveryTagAriaLabel(entry: DiscoveryEntry): string {
  const parts = [entry.name, discoveryTypeLabel(entry.type)]
  const sold = discoverySoldCopy(entry.soldCount)
  if (sold) parts.push(sold)
  if (entry.favorite) parts.push("favorite")
  return parts.join(", ")
}
