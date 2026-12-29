/**
 * marketCloseUpPopovers — body components of the market close-up's anchored
 * `WorldPopover` bubbles (BUY listing + SELL material).
 *
 * They mirror `BuyPanel` / `SellTab` copy, data slots and behaviour on the
 * dark glass popover surface:
 * - BUY: logo, seller + availability line, unit price / total `CoinAmount`s,
 *   amount `Stepper`, capped-amount hint, purse before → after, block reasons
 *   (`buyBlockingReasons`) with Open chest / Open inventory recovery, inline
 *   `AlertBanner` errors (`describeBuyError`), primary "Buy · {total} coins".
 * - SELL: logo + `ContainerPreview`, owned qty / own listing amount, unit
 *   price line (`sellRules`), exact Workshop-buyer note, space helper, amount
 *   `Stepper` + Max, limit hint, block reasons (`sellRules`) with "Expand
 *   stall +10 spaces — {cost} coins" on stall-full, inline `AlertBanner`
 *   errors (`describeSellError`), primary "List for sale".
 *
 * Escape pressed inside the popover closes ONLY the popover (element-level
 * `onKeyDown` + `stopPropagation` + `preventDefault`, so the close-up's window
 * `useWorldEscape` listener does not close the whole close-up). Escape that an
 * inner control already handled (e.g. a `Stepper` cancelling a typed edit) is
 * ignored.
 */
import { useCallback } from "react"
import type { KeyboardEvent, ReactNode } from "react"
import { ExpandIcon, StoreIcon } from "lucide-react"

import type { MarketExport, MarketListing, SlotItem } from "@/api/types"
import { AlertBanner } from "@/components/game/AlertBanner"
import { CoinAmount } from "@/components/game/CoinAmount"
import { ContainerPreview } from "@/components/game/ContainerPreview"
import { LogoBadge } from "@/components/game/LogoBadge"
import { PendingButton } from "@/components/game/PendingButton"
import { Stepper } from "@/components/game/Stepper"
import { formatNumber } from "@/lib/format"
import { MAX_LISTING_AMOUNT, type BuyBlockReason } from "@/lib/market"
import type { UpgradeTarget } from "@/lib/upgrades"
import {
  MARKET_WORKSHOP_NOTE,
  OWN_LISTING_MARKER,
  buySellerLine,
  shouldCloseMarketPopoverOnEscape,
  type SellTrayView,
} from "./marketCloseUpModel"
import { useWorldBuy } from "./useWorldBuy"
import { useWorldSell } from "./useWorldSell"
import { WORLD_OVERLINE } from "./styles"
import { WorldPopover } from "./WorldPopover"

/** Quiet dark-glass outline button used by recovery / Max / Expand controls. */
const POPOVER_OUTLINE_BUTTON =
  "min-h-11 border-cf-brass/35 bg-cf-deepwood/60 text-cf-parchment hover:border-cf-brass/60 hover:bg-cf-deepwood"

const POPOVER_ROW =
  "rounded-xl border border-cf-brass/25 bg-cf-deepwood/50 px-3 py-2"

/** Element-level Escape handler for a market popover wrapper. */
function usePopoverEscape(onClose: () => void) {
  return useCallback(
    (event: KeyboardEvent<HTMLDivElement>) => {
      if (
        !shouldCloseMarketPopoverOnEscape({
          key: event.key,
          defaultPrevented: event.defaultPrevented,
        })
      ) {
        return
      }
      event.preventDefault()
      event.stopPropagation()
      onClose()
    },
    [onClose]
  )
}

/* -------------------------------------------------------------------------- */
/* BUY popover                                                                */
/* -------------------------------------------------------------------------- */

function buyRecoveryButton(
  recovery: "chest" | "inventory" | "expand" | undefined,
  pending: boolean,
  onOpenChest?: () => void,
  onOpenInventory?: () => void
): ReactNode {
  if (recovery === "chest" && onOpenChest) {
    return (
      <PendingButton
        type="button"
        variant="outline"
        disabled={pending}
        onClick={onOpenChest}
        className={POPOVER_OUTLINE_BUTTON}
      >
        Open chest
      </PendingButton>
    )
  }
  if (recovery === "inventory" && onOpenInventory) {
    return (
      <PendingButton
        type="button"
        variant="outline"
        disabled={pending}
        onClick={onOpenInventory}
        className={POPOVER_OUTLINE_BUTTON}
      >
        Open inventory
      </PendingButton>
    )
  }
  return undefined
}

function buyBlockAction(
  reason: BuyBlockReason,
  pending: boolean,
  onOpenChest?: () => void,
  onOpenInventory?: () => void
): ReactNode {
  if (reason.code === "insufficient-balance") {
    return buyRecoveryButton("chest", pending, onOpenChest, onOpenInventory)
  }
  if (reason.code === "inventory-full") {
    return buyRecoveryButton("inventory", pending, onOpenChest, onOpenInventory)
  }
  return undefined
}

export interface BuyPopoverProps {
  listing: MarketListing
  userId: number | null
  balance: number
  inventorySlots: readonly SlotItem[] | null
  /** Focus trigger passed to `WorldPopover` (listing id). */
  focusKey: number
  /** Closes the popover (never the close-up). */
  onClose: () => void
  onOpenChest?: () => void
  onOpenInventory?: () => void
}

/**
 * Anchored BUY popover for one listing. Mount with `key={listing.id}` so the
 * draft resets to amount 1 when another listing is opened.
 */
export function BuyPopover({
  listing,
  userId,
  balance,
  inventorySlots,
  focusKey,
  onClose,
  onOpenChest,
  onOpenInventory,
}: BuyPopoverProps) {
  const draft = useWorldBuy({
    listing,
    userId,
    balance,
    inventorySlots,
    onBought: () => onClose(),
  })
  const onKeyDown = usePopoverEscape(onClose)
  const { summary, error, pending } = draft

  const footer = (
    <PendingButton
      type="button"
      data-part="buy-submit"
      pending={pending}
      pendingLabel={draft.pendingLabel}
      disabled={!draft.canBuy}
      onClick={() => {
        void draft.buy()
      }}
      className="w-full"
    >
      Buy · {formatNumber(summary.total)} <span className="sr-only">coins</span>
    </PendingButton>
  )

  return (
    <div data-part="market-buy-popover" onKeyDown={onKeyDown}>
      <WorldPopover
        title={draft.name}
        label={`Buy ${draft.name}`}
        closeLabel={`Close ${draft.name}`}
        icon={<StoreIcon aria-hidden="true" className="size-4" />}
        side="left"
        focusKey={focusKey}
        onClose={onClose}
        footer={footer}
      >
        <div data-part="buy-trader" className="flex items-start gap-2.5">
          <LogoBadge
            logo={listing.material_logo}
            materialId={listing.material_id}
            type={listing.material_type}
            size="md"
            decorative
          />
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <p
              data-part="buy-seller"
              className="font-body text-xs leading-snug font-bold text-cf-parchment/85"
            >
              {buySellerLine(listing, userId)}
            </p>
            {draft.own ? (
              <span
                data-part="own-marker"
                className="inline-flex w-fit items-center rounded-full border border-cf-brass/40 bg-cf-deepwood/70 px-2 py-0.5 font-body text-[10px] leading-none font-bold text-cf-amber"
              >
                {OWN_LISTING_MARKER}
              </span>
            ) : null}
          </div>
        </div>

        <dl
          data-part="buy-prices"
          className={`grid grid-cols-2 gap-2 ${POPOVER_ROW}`}
        >
          <div className="flex flex-col gap-1">
            <dt className={WORLD_OVERLINE}>Unit price</dt>
            <dd>
              <CoinAmount
                value={draft.unitPrice}
                tone="dark"
                size="sm"
                label="coins each"
              />
            </dd>
          </div>
          <div className="flex flex-col gap-1">
            <dt className={WORLD_OVERLINE}>Total</dt>
            <dd data-slot="buy-total">
              <CoinAmount
                value={summary.total}
                tone="dark"
                size="sm"
                label="coins"
                affordable={summary.affordable}
              />
            </dd>
          </div>
        </dl>

        <div
          data-slot="buy-amount"
          className={`flex flex-wrap items-center justify-between gap-x-3 gap-y-2 ${POPOVER_ROW}`}
        >
          <span className={WORLD_OVERLINE}>Amount</span>
          <Stepper
            value={draft.amount}
            onChange={draft.setAmount}
            min={1}
            max={draft.stepperMax}
            disabled={pending || draft.own || draft.soldOut || draft.maxBuy < 1}
            label="Buy amount"
            decrementLabel="Decrease buy amount"
            incrementLabel="Increase buy amount"
          />
        </div>

        {draft.maxHint !== null ? (
          <p
            data-slot="buy-max-hint"
            className="font-body text-xs leading-snug font-semibold text-cf-parchment/80"
          >
            {draft.maxHint}
          </p>
        ) : null}

        <p
          data-slot="buy-purse"
          className="font-body text-sm leading-snug font-semibold text-cf-parchment"
        >
          In your chest:{" "}
          <CoinAmount
            value={summary.balanceBefore}
            after={Math.max(0, summary.balanceAfter)}
            tone="dark"
            size="sm"
            hideIcon
            affordable={summary.affordable}
          />{" "}
          after purchase.
        </p>

        {draft.reasons.map((reason) => (
          <AlertBanner
            key={reason.code}
            tone="warning"
            data-slot="buy-block-reason"
            data-reason={reason.code}
            title={reason.title}
            action={buyBlockAction(
              reason,
              pending,
              onOpenChest,
              onOpenInventory
            )}
          >
            {reason.detail ?? null}
          </AlertBanner>
        ))}

        {error !== null ? (
          <AlertBanner
            tone="error"
            data-slot="buy-error"
            data-kind={error.kind}
            title={error.title}
            action={buyRecoveryButton(
              error.recovery,
              pending,
              onOpenChest,
              onOpenInventory
            )}
          >
            {error.detail ?? null}
          </AlertBanner>
        ) : null}
      </WorldPopover>
    </div>
  )
}

/* -------------------------------------------------------------------------- */
/* SELL popover                                                               */
/* -------------------------------------------------------------------------- */

export interface SellPopoverProps {
  material: SellTrayView
  market: MarketExport | null | undefined
  inventorySlots: readonly SlotItem[] | null | undefined
  userId: number | null | undefined
  /** Focus trigger passed to `WorldPopover` (material id). */
  focusKey: number
  /** Closes the popover (never the close-up). */
  onClose: () => void
  /** "Expand stall +10 spaces" → opens the Upgrade dialog for `{kind:'market'}`. */
  onOpenUpgrade?: (target: UpgradeTarget) => void
}

/**
 * Anchored SELL popover for one SELL-tray material. Mount with
 * `key={materialId}` so the draft resets to amount 1 when another material is
 * opened.
 */
export function SellPopover({
  material,
  market,
  inventorySlots,
  userId,
  focusKey,
  onClose,
  onOpenUpgrade,
}: SellPopoverProps) {
  const draft = useWorldSell({ material, market, inventorySlots, userId })
  const onKeyDown = usePopoverEscape(onClose)
  const { rules, amount, pending, error, expansionCost } = draft
  const priceKnown = rules.priceKnown && rules.unitPrice !== null
  const unitPrice = rules.unitPrice ?? 0

  const expandButton =
    onOpenUpgrade && expansionCost !== null ? (
      <PendingButton
        type="button"
        data-part="sell-expand"
        variant="outline"
        disabled={pending}
        icon={<ExpandIcon aria-hidden="true" />}
        onClick={() => onOpenUpgrade({ kind: "market" })}
        className={POPOVER_OUTLINE_BUTTON}
      >
        Expand stall +10 spaces — {formatNumber(expansionCost)} coins
      </PendingButton>
    ) : undefined

  const footer = (
    <PendingButton
      type="button"
      data-part="sell-submit"
      pending={pending}
      pendingLabel={draft.pendingLabel}
      disabled={!draft.canSell}
      onClick={() => {
        void draft.list()
      }}
      className="w-full"
    >
      List for sale
    </PendingButton>
  )

  return (
    <div data-part="market-sell-popover" onKeyDown={onKeyDown}>
      <WorldPopover
        title={material.name}
        label={`Sell ${material.name}`}
        closeLabel={`Close ${material.name}`}
        icon={<StoreIcon aria-hidden="true" className="size-4" />}
        side="right"
        focusKey={focusKey}
        onClose={onClose}
        footer={footer}
      >
        <div data-part="sell-header" className="flex items-start gap-2.5">
          <LogoBadge
            logo={material.logo}
            materialId={material.materialId}
            type={material.type}
            size="md"
            decorative
          />
          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <p
              data-slot="sell-owned"
              className="font-body text-xs leading-snug font-bold text-cf-parchment/85"
            >
              Owned: {formatNumber(rules.ownedQty)}
            </p>
            {rules.existingQty > 0 ? (
              <p
                data-slot="sell-existing"
                className="font-body text-xs leading-snug font-bold text-cf-amber"
              >
                Your listing: {formatNumber(rules.existingQty)} /{" "}
                {MAX_LISTING_AMOUNT}
              </p>
            ) : null}
          </div>
          <ContainerPreview
            type={material.type}
            logo={material.logo}
            materialId={material.materialId}
            size="sm"
            decorative
          />
        </div>

        <p
          data-slot="sell-price"
          className="font-body text-sm leading-snug font-semibold text-cf-parchment"
        >
          {priceKnown
            ? rules.canListAtAll
              ? `Unit price: ${formatNumber(unitPrice)} coins · You'll receive ${formatNumber(amount * unitPrice)} coins when sold.`
              : `Unit price: ${formatNumber(unitPrice)} coins.`
            : "Sells at the stall's going price when a buyer purchases."}
        </p>

        <p
          data-slot="sell-workshop-helper"
          className="font-body text-xs leading-snug font-semibold text-cf-parchment/75"
        >
          {MARKET_WORKSHOP_NOTE}
        </p>

        {rules.helper !== null ? (
          <p
            data-slot="sell-space-helper"
            className="font-body text-sm leading-snug font-bold text-cf-parchment"
          >
            {rules.helper}
          </p>
        ) : null}

        <div
          data-slot="sell-amount"
          className={`flex flex-wrap items-center justify-between gap-x-3 gap-y-2 ${POPOVER_ROW}`}
        >
          <span className={WORLD_OVERLINE}>Amount</span>
          <div className="flex items-center gap-2">
            <Stepper
              value={amount}
              onChange={draft.setAmount}
              min={1}
              max={draft.stepperMax}
              disabled={pending || rules.maxSellAmount < 1}
              label="Sell amount"
              decrementLabel="Decrease sell amount"
              incrementLabel="Increase sell amount"
            />
            <PendingButton
              type="button"
              data-part="sell-max"
              variant="outline"
              onClick={draft.setMax}
              disabled={
                pending ||
                rules.maxSellAmount < 1 ||
                amount === rules.maxSellAmount
              }
              className={POPOVER_OUTLINE_BUTTON}
            >
              Max
            </PendingButton>
          </div>
        </div>

        {rules.maxSellAmount >= 1 ? (
          <p
            data-slot="sell-limit"
            className="font-body text-xs leading-snug font-semibold text-cf-parchment/80"
          >
            You can list up to {rules.maxSellAmount} right now.
          </p>
        ) : null}

        {rules.reasons.map((reason) => (
          <AlertBanner
            key={reason.code}
            tone="warning"
            data-slot="sell-block-reason"
            data-reason={reason.code}
            title={reason.title}
            action={reason.code === "stall-full" ? expandButton : undefined}
          >
            {reason.detail ?? null}
          </AlertBanner>
        ))}

        {error !== null ? (
          <AlertBanner
            tone="error"
            data-slot="sell-error"
            data-kind={error.kind}
            title={error.title}
            action={error.recovery === "expand" ? expandButton : undefined}
          >
            {error.detail ?? null}
          </AlertBanner>
        ) : null}
      </WorldPopover>
    </div>
  )
}
