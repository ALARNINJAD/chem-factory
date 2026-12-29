/**
 * One physical inventory slot tile (design 04 §2 C1/C2/C20, §7.4, §8.3,
 * §12.4; cozy UX §4.5; FE-4f).
 *
 * Parchment pixel tile for a single `SlotItem` of the Inventory card:
 * - Filled: container preview (type sprite + 10×10 logo / sigil fallback),
 *   material name, qty chip (`×N`, or `amount/capacity` for legacy overfull
 *   slots), capacity chip (`Cap 10` / `Cap 20` + an "Upgraded" badge) and an
 *   "Overfull" badge for legacy overfull slots.
 * - Empty: dashed groove placeholder + "Empty" + capacity chip.
 * - The tile body is a ≥ 44 px `<button>` whose aria-label names the slot
 *   index, material, quantity and capacity (`aria-pressed` = selected), so
 *   click, Enter and Space all call `onSelect(slot)`. The favorite
 *   `StarToggle` (44 px) is a sibling button overlaid on the top-right corner
 *   (buttons are never nested) and runs `useToggleFavorite` — the optimistic
 *   inventory cache patch flips the star immediately, the request disables it
 *   with `aria-busy`, and a failure rolls back and announces inline.
 * - `data-slot-index` / `data-material-id` on the root let a drag layer
 *   address tiles later. Physical order belongs to the card (`slot_index`,
 *   C20); tiles never sort or reorder themselves.
 * - `disabled` / pending state keeps the tile mounted and laid out (no
 *   flicker): the select button is disabled and the star stays in place.
 *
 * No Three.js imports. Must render under `QueryClientProvider` because the
 * favorite mutation hook is always instantiated (a parent may own the
 * mutation instead via `onToggleFavorite` + `favoritePending`).
 */

import * as React from "react"
import { ArrowUpIcon, MinusIcon } from "lucide-react"
import { cn } from "cn"

import type { SlotItem } from "@/api/types"
import { ContainerPreview } from "@/components/game/ContainerPreview"
import { StarToggle } from "@/components/game/StarToggle"
import { containerType, isOverfullSlot, qtyChipLabel } from "@/lib/container"
import { formatNumber } from "@/lib/format"
import { SLOT_UPGRADED_CAPACITY } from "@/lib/upgrades"
import { useToggleFavorite } from "@/queries/mutations/social"

/** Inline error shown when toggling a favorite fails. */
export const FAVORITE_ERROR_MESSAGE =
  "Couldn't update that favorite. Try again."

/** True when the slot holds a material (server empty slots: `material_id: null`, zero meta). */
export function isFilledSlot(slot: SlotItem): boolean {
  return (
    slot.material_id !== null ||
    slot.amount > 0 ||
    slot.material_name.trim() !== ""
  )
}

/** True for legacy overfull slots (`is_legacy_overfull` flag or `amount > capacity`). */
export function isSlotOverfull(slot: SlotItem): boolean {
  return slot.is_legacy_overfull || isOverfullSlot(slot.amount, slot.capacity)
}

/** True once the slot's capacity is upgraded (10 → 20). */
export function isSlotUpgraded(slot: SlotItem): boolean {
  return slot.capacity >= SLOT_UPGRADED_CAPACITY
}

/** Quantity text on a tile: `×N`, or `amount/capacity` for an overfull legacy slot. */
export function slotQtyText(slot: SlotItem): string {
  const label = qtyChipLabel(slot.amount, slot.capacity)
  if (label !== null) return label
  return `×${formatNumber(Math.max(0, Math.trunc(slot.amount)))}`
}

/** Accessible name of a favorite star for a material. */
export function favoriteToggleLabel(name: string, favorite: boolean): string {
  return favorite ? `Remove ${name} from favorites` : `Add ${name} to favorites`
}

/**
 * Accessible name of a tile button: slot index, material, quantity, capacity
 * and the visible states (overfull / upgraded / favorite / selected).
 */
export function slotTileAriaLabel(slot: SlotItem, selected = false): string {
  const capacity = Math.max(0, Math.trunc(slot.capacity))
  const parts: string[] = [`Slot ${slot.slot_index}`]
  if (!isFilledSlot(slot)) {
    parts.push("empty", `capacity ${capacity}`)
  } else {
    const name = slot.material_name.trim() || "Unnamed material"
    const amount = Math.max(0, Math.trunc(slot.amount))
    parts.push(name, `${amount} of ${capacity} units`, `capacity ${capacity}`)
    if (isSlotOverfull(slot)) parts.push("overfull")
    if (isSlotUpgraded(slot)) parts.push("upgraded")
    if (slot.favorite) parts.push("favorite")
  }
  if (selected) parts.push("selected")
  return parts.join(", ")
}

export interface SlotTileProps {
  /** Physical slot row from `GET /inventory/export` (live inventory cache so favorites are optimistic). */
  slot: SlotItem
  /** Highlight the tile as the inspector target (`aria-pressed` + potion-blue ring). */
  selected?: boolean
  /** Disable both the select button and the favorite star without changing layout. */
  disabled?: boolean
  /**
   * Pending favorite request for this slot's material. Pass it from a parent
   * that shares one favorite mutation between the tile and `SlotInspector`;
   * omit it to use the tile's built-in pending state.
   */
  favoritePending?: boolean
  /**
   * Parent-owned favorite toggle `(slot, nextFavorite)`. When omitted the tile
   * calls `useToggleFavorite` itself (optimistic cache patch + rollback).
   */
  onToggleFavorite?: (slot: SlotItem, next: boolean) => void
  /**
   * Parent-owned favorite error copy rendered under the tile. When omitted
   * the tile shows its own inline error after a failed built-in mutation.
   */
  favoriteError?: string | null
  /** Called on click / Enter / Space with the physical slot. */
  onSelect?: (slot: SlotItem) => void
  className?: string
}

const CHIP_BASE =
  "inline-flex max-w-full items-center gap-0.5 rounded-full border px-1 font-pixel text-[10px] leading-[1.4] font-bold whitespace-nowrap tabular-nums sm:gap-1 sm:px-1.5 sm:text-xs"
const QTY_FILLED_CHIP = "border-cf-deepwood bg-cf-deepwood text-cf-parchment"
const QTY_OVERFULL_CHIP = "border-cf-alert/50 bg-cf-alert/10 text-cf-alert"
const CAPACITY_CHIP = "border-cf-oak/25 bg-cf-parchment text-foreground"
const UPGRADED_CHIP = "border-cf-moss/60 bg-cf-leaf/30 text-foreground"
const OVERFULL_CHIP = "border-cf-alert bg-cf-alert text-cf-parchment"

/**
 * One physical slot tile. Render inside a list/grid cell sized by the parent
 * (the Inventory card uses a 2×5 grid in `slot_index` order).
 */
function SlotTile({
  slot,
  selected = false,
  disabled = false,
  favoritePending,
  onToggleFavorite,
  favoriteError,
  onSelect,
  className,
}: SlotTileProps) {
  const { mutateAsync: mutateFavorite } = useToggleFavorite()
  const [localPending, setLocalPending] = React.useState(false)
  const [localError, setLocalError] = React.useState(false)

  const filled = isFilledSlot(slot)
  const materialId = slot.material_id
  const name = slot.material_name.trim() || "Unnamed material"
  const capacity = Math.max(0, Math.trunc(slot.capacity))
  const overfull = filled && isSlotOverfull(slot)
  const upgraded = isSlotUpgraded(slot)
  const type = containerType(slot)
  const hasFavorite = filled && materialId != null
  const pending = favoritePending ?? localPending
  const errorMessage =
    favoriteError ?? (localError ? FAVORITE_ERROR_MESSAGE : null)
  const ariaLabel = slotTileAriaLabel(slot, selected)

  function handleFavorite(next: boolean) {
    if (materialId == null || pending || disabled) return
    setLocalError(false)
    if (onToggleFavorite) {
      onToggleFavorite(slot, next)
      return
    }
    setLocalPending(true)
    // Per-call promise so each tile clears its own pending flag even when
    // another favorite request is in flight at the same time.
    void mutateFavorite({ material_id: materialId, favorite: next })
      .catch(() => {
        setLocalError(true)
      })
      .finally(() => {
        setLocalPending(false)
      })
  }

  return (
    <div
      data-slot="slot-tile"
      data-slot-index={slot.slot_index}
      data-material-id={materialId ?? undefined}
      data-state={filled ? "filled" : "empty"}
      data-selected={selected ? "true" : undefined}
      data-overfull={overfull ? "true" : undefined}
      data-upgraded={upgraded ? "true" : undefined}
      data-favorite={filled ? (slot.favorite ? "true" : "false") : undefined}
      className={cn("relative h-full min-w-0", className)}
    >
      <button
        type="button"
        data-slot="slot-tile-select"
        aria-label={ariaLabel}
        aria-pressed={selected}
        disabled={disabled}
        onClick={() => onSelect?.(slot)}
        className={cn(
          "flex h-full min-h-[8.5rem] w-full min-w-0 flex-col items-center gap-1 rounded-2xl border-2 px-1 py-1.5 text-center transition-all duration-150 sm:px-1.5",
          // Filled tiles carry the 44 px favorite star in the top-right
          // corner; on narrow (mobile) tiles it would cover the container
          // preview, so the preview starts below the star there.
          hasFavorite && "pt-11 sm:pt-1.5",
          "focus-visible:border-cf-oak focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cf-potion",
          selected
            ? "border-cf-amber/70 bg-cf-frost shadow-md shadow-black/10 outline-2 outline-offset-2 outline-cf-potion"
            : filled
              ? "border-cf-oak/25 bg-muted/70 hover:border-cf-oak/40 hover:bg-cf-frost/70"
              : "border-dashed border-cf-oak/25 bg-muted/40 hover:border-cf-oak/40 hover:bg-cf-frost/60",
          disabled && "cursor-not-allowed opacity-60"
        )}
      >
        {filled ? (
          <span className="flex w-full justify-center sm:justify-start">
            <ContainerPreview
              type={type}
              logo={slot.material_logo}
              materialId={materialId ?? undefined}
              size="sm"
              decorative
              className="size-10 sm:size-12"
            />
          </span>
        ) : (
          <span className="flex w-full justify-center">
            <span
              aria-hidden="true"
              data-part="empty-groove"
              className="inline-flex size-10 items-center justify-center rounded-xl border-2 border-dashed border-cf-oak/30 bg-cf-parchment/50 text-cf-oak/60 sm:size-12"
            >
              <MinusIcon aria-hidden="true" className="size-4 sm:size-5" />
            </span>
          </span>
        )}

        <span
          data-part="name"
          className={cn(
            "line-clamp-2 max-w-full font-pixel leading-tight font-bold break-words",
            filled
              ? "text-xs text-foreground sm:text-sm"
              : "text-xs text-muted-foreground"
          )}
        >
          {filled ? name : "Empty"}
        </span>

        <span className="mt-auto flex flex-wrap items-center justify-center gap-1">
          {filled ? (
            <span
              data-part="qty"
              className={cn(
                CHIP_BASE,
                overfull ? QTY_OVERFULL_CHIP : QTY_FILLED_CHIP
              )}
            >
              {slotQtyText(slot)}
            </span>
          ) : null}
          <span
            data-part="capacity"
            data-upgraded={upgraded ? "true" : undefined}
            className={cn(CHIP_BASE, CAPACITY_CHIP)}
          >
            Cap {formatNumber(capacity)}
          </span>
          {upgraded ? (
            <span
              data-part="upgraded"
              title="Upgraded"
              className={cn(CHIP_BASE, UPGRADED_CHIP)}
            >
              <ArrowUpIcon aria-hidden="true" className="size-3 shrink-0" />
              <span className="hidden sm:inline">Upgraded</span>
            </span>
          ) : null}
          {overfull ? (
            <span
              data-part="overfull"
              title="Overfull"
              className={cn(CHIP_BASE, OVERFULL_CHIP)}
            >
              <span className="sm:hidden">Over</span>
              <span className="hidden sm:inline">Overfull</span>
            </span>
          ) : null}
        </span>
      </button>

      {hasFavorite ? (
        <StarToggle
          data-part="favorite"
          pressed={slot.favorite}
          pending={pending}
          disabled={disabled}
          onPressedChange={handleFavorite}
          aria-label={favoriteToggleLabel(name, slot.favorite)}
          className="absolute top-1 right-0.5 z-10"
        />
      ) : null}

      {errorMessage != null ? (
        <p
          role="alert"
          data-part="favorite-error"
          className="mt-1 rounded-lg border border-cf-alert/50 bg-cf-alert/10 px-1.5 py-1 text-center font-body text-xs leading-snug font-bold text-cf-alert"
        >
          {errorMessage}
        </p>
      ) : null}
    </div>
  )
}

export { SlotTile }
export default SlotTile
