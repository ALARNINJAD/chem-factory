/**
 * Selected inventory slot detail panel (design 04 §2 C1/C2/C17/C20, §5.6,
 * §12.2; cozy UX §4.5; FE-4f).
 *
 * Reusable in the Inventory card (inline side panel on desktop, below the
 * grid on mobile) and in 2D/3D wrappers: it takes a `SlotItem` and callbacks
 * only, and never imports Three.js.
 *
 * - Header (`PixelPanel` + oak title bar): `Slot {n} · capacity {cap}` with
 *   an optional 44 px close/deselect button.
 * - Body: large `ContainerPreview` (sealed empty jar for an empty slot),
 *   material name, container type label, `Stored: amount / capacity`, optional
 *   `Available` total across all shelves, and a 44 px favorite `StarToggle`
 *   (shared pending/error from the card via props, or its own
 *   `useToggleFavorite` mutation when used standalone).
 * - Legacy overfull slots show the explanation "Kept from before the shelf
 *   rules — can be used, not added to." — they can still be upgraded (C2).
 * - Capacity upgrade row (`UpgradeRow`) derived from the live server offer
 *   (`useUpgradeOffer({kind:'slot', slotIndex})`): "Bigger slot (capacity 20)
 *   — 150 coins" → `onUpgrade({kind:'slot', slotIndex})` (the caller opens
 *   `UpgradeDialog`). At capacity 20 it becomes the "Holds 20 · upgraded"
 *   badge; when coins are short (or the offer is unavailable / no handler is
 *   wired) the button is disabled with the visible reason and an optional
 *   "Open chest" recovery. Empty slots can be upgraded too.
 * - `tabIndex` defaults to `-1` so the Inventory card can move focus to the
 *   panel when it opens; it is a labelled `region`.
 */

import * as React from "react"
import { ExpandIcon, XIcon } from "lucide-react"
import { cn } from "cn"

import type { SlotItem } from "@/api/types"
import { AlertBanner } from "@/components/game/AlertBanner"
import { ContainerPreview } from "@/components/game/ContainerPreview"
import { PendingButton } from "@/components/game/PendingButton"
import { PixelPanel } from "@/components/game/PixelPanel"
import { StarToggle } from "@/components/game/StarToggle"
import { UpgradeRow } from "@/components/game/UpgradeRow"
import {
  upgradeBlockedCopy,
  upgradeCopy,
  useUpgradeOffer,
} from "@/features/hub/stations/upgrades/upgradeSpecs"
import { CONTAINER_LABELS, containerType } from "@/lib/container"
import { formatNumber } from "@/lib/format"
import { SLOT_UPGRADED_CAPACITY } from "@/lib/upgrades"
import type { UpgradeTarget } from "@/lib/upgrades"
import { useToggleFavorite } from "@/queries/mutations/social"
import {
  FAVORITE_ERROR_MESSAGE,
  favoriteToggleLabel,
  isFilledSlot,
  isSlotOverfull,
  isSlotUpgraded,
} from "./SlotTile"

/** Exact legacy-overfull explanation (cozy UX §4.5). */
export const OVERFULL_LEGACY_NOTE =
  "Kept from before the shelf rules — can be used, not added to."

const SECONDARY_BUTTON_CLASS =
  "border-2 border-cf-frame/20 bg-cf-parchment text-foreground shadow-sm transition-all duration-150 hover:bg-muted active:scale-[0.98]"

export interface SlotInspectorProps extends Omit<
  React.ComponentProps<"div">,
  "title" | "children" | "slot"
> {
  /** Physical slot to inspect (live inventory row). */
  slot: SlotItem
  /**
   * Opens the capacity upgrade confirm dialog with the exact target, e.g.
   * `onUpgrade={(target) => openUpgrade({ target })}` → `UpgradeDialog`
   * `{kind:'slot', slotIndex}`. Without it the upgrade row is disabled.
   */
  onUpgrade?: (target: UpgradeTarget) => void
  /** Deselects the slot / closes the inspector. */
  onClose?: () => void
  /** "Open chest" recovery shown when the purse is short of the slot price. */
  onOpenChest?: () => void
  /** Total units of this material across every shelf ("Available" line). */
  available?: number
  /** Shared favorite pending flag (card-owned mutation); omit for built-in state. */
  favoritePending?: boolean
  /** Shared favorite toggle `(slot, next)`; omit to run `useToggleFavorite` here. */
  onToggleFavorite?: (slot: SlotItem, next: boolean) => void
  /** Shared favorite error copy rendered inside the panel. */
  favoriteError?: string | null
}

/**
 * Selected slot detail panel: preview, quantities, favorite toggle, legacy
 * overfull note and the capacity upgrade row.
 */
function SlotInspector({
  slot,
  onUpgrade,
  onClose,
  onOpenChest,
  available,
  favoritePending,
  onToggleFavorite,
  favoriteError,
  className,
  tabIndex = -1,
  ref,
  ...props
}: SlotInspectorProps) {
  const { mutateAsync: mutateFavorite } = useToggleFavorite()
  const [localPending, setLocalPending] = React.useState(false)
  const [localError, setLocalError] = React.useState(false)

  const target = React.useMemo<UpgradeTarget>(
    () => ({ kind: "slot", slotIndex: slot.slot_index }),
    [slot.slot_index]
  )
  const offer = useUpgradeOffer(target)

  const filled = isFilledSlot(slot)
  const materialId = slot.material_id
  const name = slot.material_name.trim() || "Unnamed material"
  const capacity = Math.max(0, Math.trunc(slot.capacity))
  const amount = Math.max(0, Math.trunc(slot.amount))
  const overfull = filled && isSlotOverfull(slot)
  const upgraded = isSlotUpgraded(slot)
  const type = containerType(slot)

  const pending = favoritePending ?? localPending
  const errorMessage =
    favoriteError ?? (localError ? FAVORITE_ERROR_MESSAGE : null)

  function handleFavorite(next: boolean) {
    if (materialId == null || pending) return
    setLocalError(false)
    if (onToggleFavorite) {
      onToggleFavorite(slot, next)
      return
    }
    setLocalPending(true)
    // Per-call promise so the pending flag clears even with another favorite
    // request in flight at the same time.
    void mutateFavorite({ material_id: materialId, favorite: next })
      .catch(() => {
        setLocalError(true)
      })
      .finally(() => {
        setLocalPending(false)
      })
  }

  // Capacity upgrade: server-derived offer, with a slot-only fallback while
  // the profile snapshot is not ready (price then comes from the offer only).
  const maxed = upgraded || offer?.status === "maxed"
  const copy = offer != null ? upgradeCopy(offer) : null
  const blockedReason =
    offer != null && !maxed ? upgradeBlockedCopy(offer) : null
  const insufficient = !maxed && offer?.blocked === "insufficient-balance"
  const maxedLabel =
    copy?.maxedLabel ?? `Holds ${SLOT_UPGRADED_CAPACITY} · upgraded`
  const actionLabel = maxed
    ? maxedLabel
    : (copy?.actionLabel ?? `Bigger slot (capacity ${SLOT_UPGRADED_CAPACITY})`)
  const upgradeTitle = maxed ? "Slot fully upgraded" : "Bigger slot"
  const upgradeDescription = maxed
    ? `This slot already holds up to ${formatNumber(capacity)} units.`
    : `This slot will hold up to ${SLOT_UPGRADED_CAPACITY} units. Works on empty, filled or overfull slots.`
  const disabledReason = maxed
    ? undefined
    : (blockedReason ??
      (onUpgrade == null ? "Upgrades aren't available here." : undefined))

  return (
    <PixelPanel
      ref={ref}
      tone="parchment"
      role="region"
      aria-label={`Slot ${slot.slot_index} details`}
      title={`Slot ${slot.slot_index} · capacity ${capacity}`}
      titleAs="h3"
      titleIcon={<ExpandIcon aria-hidden="true" />}
      titleRight={
        onClose ? (
          <button
            type="button"
            onClick={onClose}
            aria-label="Close slot details"
            className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-xl border border-cf-parchment/20 bg-cf-deepwood/40 px-2 text-cf-parchment transition-colors hover:bg-cf-walnut/70 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cf-potion"
          >
            <XIcon aria-hidden="true" className="size-5" />
          </button>
        ) : undefined
      }
      bodyClassName="flex flex-col gap-3 p-3 sm:p-4"
      className={cn("w-full", className)}
      data-slot="slot-inspector"
      data-slot-index={slot.slot_index}
      data-material-id={materialId ?? undefined}
      data-empty={filled ? "false" : "true"}
      data-overfull={overfull ? "true" : "false"}
      data-upgraded={upgraded ? "true" : "false"}
      tabIndex={tabIndex}
      {...props}
    >
      <div className="flex items-start gap-3">
        <ContainerPreview
          type={filled ? type : "unknown"}
          logo={filled ? slot.material_logo : null}
          materialId={filled ? (materialId ?? undefined) : undefined}
          size="lg"
          empty={!filled}
          decorative
        />
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <p
                data-part="inspector-name"
                className="font-pixel text-lg leading-tight font-bold break-words text-foreground"
              >
                {filled ? name : "Empty slot"}
              </p>
              <p
                data-part="inspector-type"
                className="mt-0.5 font-body text-xs leading-snug font-bold text-muted-foreground"
              >
                {filled ? CONTAINER_LABELS[type] : "Nothing stored here yet."}
              </p>
            </div>
            {filled && materialId != null ? (
              <StarToggle
                pressed={slot.favorite}
                pending={pending}
                onPressedChange={handleFavorite}
                aria-label={favoriteToggleLabel(name, slot.favorite)}
              />
            ) : null}
          </div>

          {filled ? (
            <dl className="grid grid-cols-[auto_minmax(0,1fr)] items-baseline gap-x-2 gap-y-0.5 text-sm">
              <dt className="font-bold text-muted-foreground">Stored</dt>
              <dd
                data-part="inspector-qty"
                className="font-pixel font-bold text-foreground tabular-nums"
              >
                {formatNumber(amount)} / {formatNumber(capacity)}
              </dd>
              {available != null ? (
                <>
                  <dt className="font-bold text-muted-foreground">Available</dt>
                  <dd
                    data-part="inspector-available"
                    className="font-pixel font-bold text-foreground tabular-nums"
                  >
                    {formatNumber(available)} on your shelves
                  </dd>
                </>
              ) : null}
            </dl>
          ) : null}
        </div>
      </div>

      {overfull ? (
        <AlertBanner tone="warning" data-slot="slot-overfull-note">
          {OVERFULL_LEGACY_NOTE}
        </AlertBanner>
      ) : null}

      <UpgradeRow
        data-slot="slot-upgrade"
        titleAs="h4"
        icon={<ExpandIcon aria-hidden="true" />}
        title={upgradeTitle}
        description={upgradeDescription}
        cost={maxed ? null : (offer?.cost ?? undefined)}
        balance={maxed ? undefined : offer?.balance}
        affordable={offer?.affordable ?? true}
        actionLabel={actionLabel}
        onAction={onUpgrade ? () => onUpgrade(target) : undefined}
        disabled={
          onUpgrade == null ||
          (!maxed && offer != null && offer.blocked === "unavailable")
        }
        disabledReason={disabledReason}
        maxed={maxed}
        maxedLabel={maxedLabel}
      />

      {insufficient && onOpenChest ? (
        <PendingButton
          type="button"
          variant="outline"
          data-slot="inspector-open-chest"
          onClick={onOpenChest}
          className={cn(SECONDARY_BUTTON_CLASS, "w-full sm:w-auto sm:self-end")}
        >
          Open chest
        </PendingButton>
      ) : null}

      {errorMessage != null ? (
        <p
          role="alert"
          data-slot="inspector-favorite-error"
          className="rounded-xl border border-cf-alert/50 bg-cf-alert/10 px-3 py-2 text-center font-body text-sm font-bold text-cf-alert"
        >
          {errorMessage}
        </p>
      ) : null}
    </PixelPanel>
  )
}

export { SlotInspector }
export default SlotInspector
