/**
 * WorldInventoryCloseUp — shelves close-up of an owned (or locked) shelf
 * section. No bottom sheet: every slot in the section gets a compact dark
 * glass tag pinned above its 3D container; clicking a tag opens an anchored
 * material popover beside that container.
 *
 * - Owned section: 10 tags in `slot_index` ascending order (keyboard order).
 *   Filled → `LogoBadge` + name + `×amount` (+ ★ when favorite). Empty →
 *   faint ghost `+`. Selecting a filled tag mirrors the slot into
 *   `game.store.selection` (`setSelection({slotIndex, materialId})`), closing
 *   clears it; the close-up clears selection on unmount.
 * - Tags are pinned just above each 3D container rim (`worldAnchors.ts`:
 *   container centre + 0.24, outer columns nudged 0.08 toward the bay centre
 *   to clear the frame post). Escape inside an open popover closes only the
 *   popover (element-level keydown + stopPropagation); a second Escape closes
 *   the close-up through the root `useWorldEscape`.
 * - Popover (one at a time, same tag toggles): container preview, name,
 *   container type, `Stored: amount / capacity`, `Unit price` (when > 0),
 *   favorite `StarToggle` (optimistic `useToggleFavorite`, inline error),
 *   legacy overfull note, **Sell at market** (filled + handler) and
 *   **Upgrade slot** (live `useUpgradeOffer({kind:'slot', slotIndex})`;
 *   disabled + reason when blocked, "Open chest" link when coins are short,
 *   "Holds 20 · upgraded" when maxed).
 * - Locked section: one tag at the bay anchor (sections 1–4 map to
 *   `ANCHORS["shelf-N"]`). Next purchasable shelf → primary
 *   "Unlock · {cost} coins" → `onOpenUpgrade({kind:'shelf'})` (Shelf 4 · 1,200
 *   once Shelf 3 is owned); a not-yet-purchasable shelf (Shelf 3 while
 *   Shelf 2 is locked, Shelf 4 while Shelf 3 is locked) → disabled
 *   "Locked · {cost} coins".
 * - Loading / null inventory: pulsing "Opening your shelves…" pill at the
 *   bay anchor.
 */
import { useCallback, useEffect, useMemo, useState } from "react"
import type { KeyboardEvent as ReactKeyboardEvent } from "react"
import {
  Loader2Icon,
  LockIcon,
  LockOpenIcon,
  StarIcon,
} from "lucide-react"
import { cn } from "cn"

import type { InventoryExport, Profile } from "@/api/types"
import { LogoBadge } from "@/components/game/LogoBadge"
import { useUpgradeOffer } from "@/features/hub/stations/upgrades/upgradeSpecs"
import {
  defaultShelfCost,
  planShelfBays,
} from "@/lib/container"
import { formatCoins } from "@/lib/format"
import type { UpgradeTarget } from "@/lib/upgrades"
import { useGameStore } from "@/stores/game.store"
import {
  shelfLockedAriaLabel,
  shelfUnlockAriaLabel,
  slotAmountCaption,
  slotTagAriaLabel,
} from "./labels"
import {
  SHELF_CENTER_POINT,
  buildShelfPoints,
  buildShelfSlots,
  slotPopoverPointId,
  slotTagPointId,
  type ShelfSlotView,
} from "./inventoryModel"
import { INVENTORY_OVERFULL_NOTE, SlotPopover } from "./InventorySlotPopover"
import { WORLD_PANEL } from "./styles"
import { useWorldAnnounce } from "./useWorldAnnounce"
import { useWorldAnchors } from "./useWorldAnchors"
import { shouldCloseWorldOnEscape } from "./useWorldEscape"
import { WorldBackChip } from "./WorldBackChip"
import { WorldSpot } from "./WorldSpot"
import { WorldTag } from "./WorldTag"

/** Estimated tag / popover boxes used for clamping before layout (and in tests). */
const TAG_ESTIMATE = { width: 120, height: 44 } as const
const POPOVER_ESTIMATE = { width: 280, height: 230 } as const
const CLUSTER_ESTIMATE = { width: 230, height: 52 } as const
/** Pixel gap between a container's popover anchor and the bubble's left edge. */
const POPOVER_OFFSET_X = 26

/** Re-exported for tests / hosts that quote the legacy-overfull note. */
export { INVENTORY_OVERFULL_NOTE }

export interface WorldInventoryCloseUpProps {
  inventory: InventoryExport | null | undefined
  /** 1-based shelf section shown in the close-up. */
  section: number
  onClose: () => void
  onOpenUpgrade: (target: UpgradeTarget) => void
  /** Opens the market close-up on the sell tab for a material. */
  onOpenMarket?: (materialId?: number) => void
  /** "Open chest" recovery when the purse is short of the slot upgrade. */
  onOpenChest?: () => void
  /** Profile snapshot (optional; live offers come from the query cache). */
  profile?: Profile | null
}

/* -------------------------------------------------------------------------- */
/* Close-up                                                                   */
/* -------------------------------------------------------------------------- */

export function WorldInventoryCloseUp({
  inventory,
  section,
  onClose,
  onOpenUpgrade,
  onOpenMarket,
  onOpenChest,
}: WorldInventoryCloseUpProps) {
  const loaded = inventory != null
  useWorldAnnounce(loaded ? `Shelf ${section} closeup.` : "Opening your shelves.")

  // Section-scoped selection: switching sections never needs a reset effect.
  const [selection, setSelection] = useState<{
    readonly section: number
    readonly slotIndex: number
  } | null>(null)
  const selectedIndex =
    selection !== null && selection.section === section
      ? selection.slotIndex
      : null

  // Leaving the close-up always clears the shared world selection.
  useEffect(
    () => () => {
      useGameStore.getState().setSelection(null)
    },
    []
  )

  const plan = useMemo(() => {
    if (!inventory) return null
    const plans = planShelfBays({
      slotsTotal: inventory.slots_total,
      nextShelfCost: inventory.next_shelf_cost,
      shelvesOwned: inventory.shelves_owned,
    })
    return plans.find((candidate) => candidate.section === section) ?? null
  }, [inventory, section])

  const owned = plan?.owned === true
  const interactive = plan?.interactive === true
  const lockCost = plan?.cost ?? defaultShelfCost(section)

  // Live shelf offer only while this section is the next purchasable shelf.
  const shelfOffer = useUpgradeOffer(interactive ? { kind: "shelf" } : null)

  const slots = useMemo(
    () => (loaded && owned ? buildShelfSlots(inventory, section) : []),
    [loaded, owned, inventory, section]
  )
  const selectedView =
    selectedIndex === null
      ? null
      : (slots.find((view) => view.slotIndex === selectedIndex) ?? null)

  const points = useMemo(() => buildShelfPoints(section), [section])
  const anchors = useWorldAnchors(points)

  const closePopover = useCallback(() => {
    setSelection(null)
    useGameStore.getState().setSelection(null)
  }, [])

  /* ── Keyboard: Escape closes the slot popover before the close-up ───────── */

  // Element-level handler (attached to the tag group and the popover wrapper):
  // while a slot popover is open, Escape closes ONLY the popover and stops the
  // event before it reaches the window listeners (`useWorldEscape` on the
  // WorldCloseUps root). A second Escape (no popover open) falls through and
  // closes the close-up. Mirrors WorldMixerCloseUp / the market popovers.
  const handleEscapeKeyDown = useCallback(
    (event: ReactKeyboardEvent<HTMLElement>) => {
      if (selectedIndex === null) return
      if (
        !shouldCloseWorldOnEscape({
          key: event.key,
          defaultPrevented: event.defaultPrevented,
          target: event.target,
        })
      ) {
        return
      }
      event.preventDefault()
      event.stopPropagation()
      closePopover()
    },
    [closePopover, selectedIndex]
  )

  const toggleSlot = useCallback(
    (view: ShelfSlotView) => {
      if (selectedIndex === view.slotIndex) {
        closePopover()
        return
      }
      setSelection({ section, slotIndex: view.slotIndex })
      const materialId = view.filled ? view.slot.material_id : null
      useGameStore
        .getState()
        .setSelection(
          materialId != null
            ? { slotIndex: view.slotIndex, materialId }
            : null
        )
    },
    [closePopover, section, selectedIndex]
  )

  const stationLabel = `Shelf ${section} closeup`

  if (!loaded) {
    return (
      <div
        data-slot="world-inventory-closeup"
        data-state="loading"
        data-section={section}
        className="pointer-events-none absolute inset-0"
      >
        <WorldBackChip
          backLabel="Back to workshop"
          label={stationLabel}
          onBack={onClose}
        />
        <WorldSpot
          anchors={anchors}
          anchorId={SHELF_CENTER_POINT}
          placement="center"
          estimate={CLUSTER_ESTIMATE}
        >
          <span
            data-part="loading"
            role="status"
            className={cn(
              WORLD_PANEL,
              "inline-flex min-h-11 animate-pulse items-center gap-2 px-3.5 font-body text-sm font-semibold motion-reduce:animate-none"
            )}
          >
            <Loader2Icon aria-hidden="true" className="size-4 animate-spin" />
            Opening your shelves…
          </span>
        </WorldSpot>
      </div>
    )
  }

  if (!owned) {
    const unlockCost = shelfOffer?.cost ?? lockCost
    const unlockable = interactive && shelfOffer?.status !== "maxed"
    return (
      <div
        data-slot="world-inventory-closeup"
        data-state="locked"
        data-section={section}
        className="pointer-events-none absolute inset-0"
      >
        <WorldBackChip
          backLabel="Back to workshop"
          label={stationLabel}
          onBack={onClose}
        />
        <WorldSpot
          anchors={anchors}
          anchorId={SHELF_CENTER_POINT}
          placement="center"
          estimate={CLUSTER_ESTIMATE}
        >
          {unlockable ? (
            <WorldTag
              data-part="unlock"
              tone="primary"
              size="md"
              icon={<LockOpenIcon aria-hidden="true" className="size-4" />}
              label={
                unlockCost != null
                  ? `Unlock · ${formatCoins(unlockCost)} coins`
                  : "Unlock shelf"
              }
              caption={`Shelf ${section} is locked`}
              aria-label={shelfUnlockAriaLabel(section, unlockCost)}
              onClick={() => onOpenUpgrade({ kind: "shelf" })}
            />
          ) : (
            <WorldTag
              data-part="locked"
              tone="ghost"
              size="md"
              disabled
              icon={<LockIcon aria-hidden="true" className="size-4" />}
              label={
                lockCost != null
                  ? `Locked · ${formatCoins(lockCost)} coins`
                  : "Locked"
              }
              caption={`Shelf ${section} is locked`}
              aria-label={shelfLockedAriaLabel(section, lockCost)}
            />
          )}
        </WorldSpot>
      </div>
    )
  }

  return (
    <div
      data-slot="world-inventory-closeup"
      data-state="open"
      data-section={section}
      className="pointer-events-none absolute inset-0"
    >
      <WorldBackChip
        backLabel="Back to workshop"
        label={stationLabel}
        onBack={onClose}
      />
      <div
        role="group"
        aria-label={`Shelf ${section} slots`}
        className="pointer-events-none absolute inset-0"
        onKeyDown={handleEscapeKeyDown}
      >
        {slots.map((view) => {
          const { slot } = view
          const selected = selectedIndex === view.slotIndex
          const filled = view.filled
          const name = slot.material_name.trim() || "Unnamed material"
          return (
            <WorldSpot
              key={view.slotIndex}
              anchors={anchors}
              anchorId={slotTagPointId(view.slotIndex)}
              placement="center-bottom"
              estimate={TAG_ESTIMATE}
            >
              {filled ? (
                <WorldTag
                  data-part="slot-tag"
                  data-slot-index={view.slotIndex}
                  icon={
                    <LogoBadge
                      logo={slot.material_logo}
                      materialId={slot.material_id ?? undefined}
                      type={slot.material_type || null}
                      size="sm"
                      decorative
                    />
                  }
                  label={name}
                  caption={slotAmountCaption(slot)}
                  badge={
                    slot.favorite ? (
                      <StarIcon
                        data-part="favorite-mark"
                        aria-hidden="true"
                        className="size-3.5 fill-cf-amber text-cf-amber"
                      />
                    ) : undefined
                  }
                  tone={selected ? "selected" : "default"}
                  size="sm"
                  pressed={selected}
                  aria-label={slotTagAriaLabel(slot)}
                  onClick={() => toggleSlot(view)}
                />
              ) : (
                <WorldTag
                  data-part="slot-tag"
                  data-slot-index={view.slotIndex}
                  tone={selected ? "selected" : "ghost"}
                  size="sm"
                  pressed={selected}
                  label="+"
                  aria-label={slotTagAriaLabel(slot)}
                  title={`Slot ${view.slotIndex}: empty`}
                  onClick={() => toggleSlot(view)}
                  className={cn(
                    "min-w-10 justify-center px-2.5",
                    !selected && "opacity-70"
                  )}
                />
              )}
            </WorldSpot>
          )
        })}
      </div>

      {selectedView ? (
        <WorldSpot
          key={`popover-${selectedView.slotIndex}`}
          anchors={anchors}
          anchorId={slotPopoverPointId(selectedView.slotIndex)}
          placement="right"
          offset={[POPOVER_OFFSET_X, 0]}
          estimate={POPOVER_ESTIMATE}
          className="z-20"
        >
          <div onKeyDown={handleEscapeKeyDown}>
            <SlotPopover
              slot={selectedView.slot}
              filled={selectedView.filled}
              focusKey={selectedView.slotIndex}
              fallbackUpgradeCost={
                typeof inventory.slot_upgrade_cost === "number" &&
                Number.isFinite(inventory.slot_upgrade_cost)
                  ? inventory.slot_upgrade_cost
                  : null
              }
              onClose={closePopover}
              onOpenUpgrade={onOpenUpgrade}
              onOpenMarket={onOpenMarket}
              onOpenChest={onOpenChest}
            />
          </div>
        </WorldSpot>
      ) : null}
    </div>
  )
}
