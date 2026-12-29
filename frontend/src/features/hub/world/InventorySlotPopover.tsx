/**
 * InventorySlotPopover — compact material detail bubble pinned beside one 3D
 * shelf container (body of the shelves close-up's `WorldPopover`).
 *
 * Header `Slot {n}`; body: `ContainerPreview` (sealed empty jar for an empty
 * slot), material name, container type pill (+ Overfull), favorite
 * `StarToggle`, `Stored: amount / capacity`, `Unit price` (when > 0), legacy
 * overfull note, upgrade state ("Holds 20 · upgraded" / blocked reason /
 * "Open chest" recovery) and inline favorite error. Footer: **Sell at
 * market** (filled + handler) and **Upgrade slot** (live
 * `useUpgradeOffer({kind:'slot', slotIndex})`; disabled + reason when
 * blocked).
 */
import { useMemo, useState } from "react"
import { CheckIcon, ExpandIcon, StoreIcon } from "lucide-react"
import { cn } from "cn"

import type { SlotItem } from "@/api/types"
import { CoinAmount } from "@/components/game/CoinAmount"
import { ContainerPreview } from "@/components/game/ContainerPreview"
import { StarToggle } from "@/components/game/StarToggle"
import {
  FAVORITE_ERROR_MESSAGE,
  favoriteToggleLabel,
  isSlotOverfull,
  isSlotUpgraded,
} from "@/features/hub/stations/inventory/SlotTile"
import {
  upgradeBlockedCopy,
  upgradeCopy,
  useUpgradeOffer,
} from "@/features/hub/stations/upgrades/upgradeSpecs"
import { CONTAINER_LABELS, containerType } from "@/lib/container"
import { formatCoins, formatNumber } from "@/lib/format"
import { SLOT_UPGRADED_CAPACITY, type UpgradeTarget } from "@/lib/upgrades"
import { useToggleFavorite } from "@/queries/mutations/social"
import { materialPrice } from "./labels"
import {
  WORLD_ALERT_TEXT,
  WORLD_FOCUS_RING,
  WORLD_OVERLINE,
} from "./styles"
import { WorldPopover } from "./WorldPopover"
import { WorldTag } from "./WorldTag"

/** Exact legacy-overfull explanation (same copy as `SlotInspector`). */
export const INVENTORY_OVERFULL_NOTE =
  "Kept from before the shelf rules — can be used, not added to."

interface SlotPopoverProps {
  slot: SlotItem
  filled: boolean
  focusKey: number
  fallbackUpgradeCost: number | null
  onClose: () => void
  onOpenUpgrade: (target: UpgradeTarget) => void
  onOpenMarket?: (materialId?: number) => void
  onOpenChest?: () => void
}

export function SlotPopover({
  slot,
  filled,
  focusKey,
  fallbackUpgradeCost,
  onClose,
  onOpenUpgrade,
  onOpenMarket,
  onOpenChest,
}: SlotPopoverProps) {
  const { mutateAsync: mutateFavorite } = useToggleFavorite()
  const [favoritePending, setFavoritePending] = useState(false)
  const [favoriteError, setFavoriteError] = useState(false)

  const target = useMemo<UpgradeTarget>(
    () => ({ kind: "slot", slotIndex: slot.slot_index }),
    [slot.slot_index]
  )
  const offer = useUpgradeOffer(target)

  const materialId = slot.material_id
  const name = slot.material_name.trim() || "Unnamed material"
  const capacity = Math.max(0, Math.trunc(slot.capacity))
  const amount = Math.max(0, Math.trunc(slot.amount))
  const price = materialPrice(slot)
  const type = containerType(slot)
  const overfull = filled && isSlotOverfull(slot)

  function handleFavorite(next: boolean) {
    if (materialId == null || favoritePending) return
    setFavoriteError(false)
    setFavoritePending(true)
    void mutateFavorite({ material_id: materialId, favorite: next })
      .catch(() => {
        setFavoriteError(true)
      })
      .finally(() => {
        setFavoritePending(false)
      })
  }

  // Capacity upgrade: live server offer, with a slot-only fallback while the
  // query snapshot is not ready.
  const upgraded = isSlotUpgraded(slot)
  const maxed = upgraded || offer?.status === "maxed"
  const copy = offer != null ? upgradeCopy(offer) : null
  const blockedReason =
    offer != null && !maxed ? upgradeBlockedCopy(offer) : null
  const insufficient = !maxed && offer?.blocked === "insufficient-balance"
  const maxedLabel =
    copy?.maxedLabel ?? `Holds ${SLOT_UPGRADED_CAPACITY} · upgraded`
  const upgradeCost = maxed ? null : (offer?.cost ?? fallbackUpgradeCost)
  const upgradeLabel = maxed
    ? maxedLabel
    : upgradeCost != null
      ? `Upgrade slot · ${formatCoins(upgradeCost)} coins`
      : "Upgrade slot"
  const upgradeDisabled =
    maxed || (offer != null && offer.status !== "available")

  const sellable = filled && materialId != null && onOpenMarket != null

  const footer =
    sellable || !maxed ? (
      <>
        {sellable ? (
          <WorldTag
            data-part="sell"
            tone="primary"
            size="sm"
            icon={<StoreIcon aria-hidden="true" className="size-4" />}
            label="Sell at market"
            onClick={() => onOpenMarket?.(materialId)}
            className="min-h-11 flex-1 justify-center"
          />
        ) : null}
        {!maxed ? (
          <WorldTag
            data-part="upgrade"
            tone={sellable ? "default" : "primary"}
            size="sm"
            icon={<ExpandIcon aria-hidden="true" className="size-4" />}
            label={upgradeLabel}
            disabled={upgradeDisabled}
            title={blockedReason ?? undefined}
            onClick={() => onOpenUpgrade(target)}
            className="min-h-11 flex-1 justify-center"
          />
        ) : null}
      </>
    ) : undefined

  return (
    <WorldPopover
      title={`Slot ${slot.slot_index}`}
      label={`Slot ${slot.slot_index} details`}
      closeLabel={`Close slot ${slot.slot_index} details`}
      side="left"
      focusKey={focusKey}
      onClose={onClose}
      footer={footer}
    >
      <div className="flex items-start gap-3">
        <ContainerPreview
          type={filled ? type : "unknown"}
          logo={filled ? slot.material_logo : null}
          materialId={filled ? (materialId ?? undefined) : undefined}
          size="md"
          empty={!filled}
          decorative
        />
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          {filled ? (
            <>
              <p
                data-part="material-name"
                className="font-display text-lg leading-tight font-bold break-words text-cf-parchment"
              >
                {name}
              </p>
              <div className="flex flex-wrap items-center gap-1.5">
                <span
                  data-part="container-type"
                  className="inline-flex items-center rounded-full border border-cf-brass/30 bg-cf-deepwood/60 px-2 py-0.5 font-body text-[11px] leading-none font-bold text-cf-parchment/85"
                >
                  {CONTAINER_LABELS[type]}
                </span>
                {overfull ? (
                  <span className="inline-flex items-center rounded-full border border-cf-alert/50 bg-cf-alert/10 px-2 py-0.5 font-body text-[11px] leading-none font-bold text-cf-alert">
                    Overfull
                  </span>
                ) : null}
              </div>
            </>
          ) : (
            <p className="font-display text-base leading-tight font-bold text-cf-parchment/85">
              Empty slot
            </p>
          )}
        </div>
        {filled && materialId != null ? (
          <StarToggle
            data-part="favorite"
            pressed={slot.favorite}
            pending={favoritePending}
            onPressedChange={handleFavorite}
            aria-label={favoriteToggleLabel(name, slot.favorite)}
          />
        ) : null}
      </div>

      {filled ? (
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3 gap-y-1">
          <dt className={WORLD_OVERLINE}>Stored</dt>
          <dd
            data-part="stored"
            className="font-body text-sm font-bold tabular-nums text-cf-parchment"
          >
            {formatNumber(amount)} / {formatNumber(capacity)}
          </dd>
          {price > 0 ? (
            <>
              <dt className={WORLD_OVERLINE}>Unit price</dt>
              <dd data-part="price">
                <CoinAmount value={price} tone="dark" size="sm" label="coins" />
              </dd>
            </>
          ) : null}
        </dl>
      ) : (
        <p
          data-part="empty-copy"
          className="font-body text-sm font-semibold text-cf-parchment/80"
        >
          Nothing stored here yet.
        </p>
      )}

      {overfull ? (
        <p
          data-part="overfull-note"
          className="rounded-xl border border-cf-amber/40 bg-cf-deepwood/50 px-2.5 py-1.5 font-body text-xs leading-snug font-semibold text-cf-parchment/90"
        >
          {INVENTORY_OVERFULL_NOTE}
        </p>
      ) : null}

      {maxed ? (
        <p
          data-part="upgrade-maxed"
          className="inline-flex items-center gap-1.5 self-start rounded-full border border-cf-brass/35 bg-cf-deepwood/60 px-2.5 py-1 font-body text-xs leading-none font-bold text-cf-amber"
        >
          <CheckIcon aria-hidden="true" className="size-3.5" />
          {maxedLabel}
        </p>
      ) : null}

      {blockedReason != null ? (
        <p
          data-part="upgrade-blocked"
          role="status"
          className="font-body text-xs leading-snug font-semibold text-cf-amber"
        >
          {blockedReason}
        </p>
      ) : null}

      {insufficient && onOpenChest ? (
        <button
          type="button"
          data-part="open-chest"
          onClick={onOpenChest}
          className={cn(
            WORLD_FOCUS_RING,
            "inline-flex min-h-11 items-center self-start rounded-full px-1 font-body text-sm font-bold text-cf-amber underline decoration-cf-amber/60 underline-offset-4 transition-colors hover:text-cf-parchment"
          )}
        >
          Open chest
        </button>
      ) : null}

      {favoriteError ? (
        <p role="alert" data-part="favorite-error" className={WORLD_ALERT_TEXT}>
          {FAVORITE_ERROR_MESSAGE}
        </p>
      ) : null}
    </WorldPopover>
  )
}
