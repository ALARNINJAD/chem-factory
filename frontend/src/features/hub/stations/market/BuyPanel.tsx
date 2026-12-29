/**
 * Buy panel (design 04 §2 C4/C7/C9, §5.6, §12.2–12.3; cozy UX §4.3 B;
 * FE-4g).
 *
 * Detail panel for the listing selected in `BuyTab` (desktop: right column;
 * mobile: stacked under the list). With no listing it shows the empty prompt
 * "Pick a listing to buy". With a listing it owns the purchase draft:
 *
 * - Amount `Stepper` 1..`maxBuyAmount` (min(10, listing.amount, affordable,
 *   shelf fit)); the stepper stays visible but disabled when nothing can be
 *   bought, and the explicit blocking reason explains why.
 * - Total + purse before → after ("In your chest: 250 coins → 175 after
 *   purchase.") from `buySummary`; no balance is ever shown at rest.
 * - Blocking reasons from `buyBlockingReasons` with recovery controls:
 *   insufficient coins → **Open chest** (`onOpenChest`); shelves too full →
 *   **Open inventory** (`onOpenInventory`); own listing / sold out → copy only.
 * - Buy (`PendingButton`, pending "Buying…") calls `useBuyMarket()` with
 *   `{ market_id, amount, row: {id, amount, material_name, price} }`; the hook
 *   invalidates market/inventory/profile/robotEvents on success. Double-submit
 *   is guarded (`inFlightRef` + pending state).
 * - Success: `soldOut` (C9: purchase emptied the listing) → buyer robot cue
 *   `useGameStore.getState().startBuyerRobotCue()` + toast "Sold out! The
 *   robot is hauling the empty crate away."; otherwise toast "Bought {a} ×
 *   {name} for {total} coins."; `onBought` lets `BuyTab` clear the selection.
 * - Failure: `describeBuyError` maps API/network errors to human copy, the
 *   affected queries are refetched before re-enabling, and the panel stays
 *   open. 409 `insufficient items` resolves against fresh market data ("Only
 *   N left — amount adjusted." vs "That crate just sold out." + robot cue);
 *   a network failure (unknown outcome, §12.3) resolves from fresh server
 *   state and is never blind-retried.
 * - No optimistic economy changes: balance, listings and shelves re-render
 *   only from refetched query data.
 */

import * as React from "react"
import { useQueryClient } from "@tanstack/react-query"
import { StoreIcon } from "lucide-react"
import { cn } from "cn"

import type { NormalizedMarketExport } from "@/api/endpoints"
import type { MarketListing, SlotItem } from "@/api/types"
import { AlertBanner } from "@/components/game/AlertBanner"
import { CoinAmount } from "@/components/game/CoinAmount"
import { LogoBadge } from "@/components/game/LogoBadge"
import { PendingButton } from "@/components/game/PendingButton"
import { Stepper } from "@/components/game/Stepper"
import { useToast } from "@/components/ui/use-toast"
import { formatNumber } from "@/lib/format"
import {
  buyBlockingReasons,
  buySummary,
  describeBuyError,
  inventoryFitFor,
  isOwnListing,
  MAX_BUY_AMOUNT,
  maxBuyAmount,
  sellerLabel,
} from "@/lib/market"
import type { BuyBlockReason, MarketErrorInfo } from "@/lib/market"
import { qk } from "@/queries/keys"
import { useBuyMarket } from "@/queries/mutations/market"
import type { BuyMarketResult } from "@/queries/mutations/market"
import { useGameStore } from "@/stores/game.store"

export interface BuyPanelProps {
  /** Selected listing, or `null` for the empty prompt. */
  listing: MarketListing | null
  /** Requester's user id. */
  userId: number
  /** Balance from the profile query (purse before). */
  balance: number
  /**
   * Inventory slots used to predict whether the purchase fits (AddToSlots
   * mirror). `null` while shelves are unknown → the shelf check is skipped.
   */
  inventorySlots: readonly SlotItem[] | null
  /** Recovery for "Not enough coins" / 409 `insufficient balance`. */
  onOpenChest?: () => void
  /** Recovery for "Not enough room in your shelves" / 409 `inventory full`. */
  onOpenInventory?: () => void
  /** Called after a successful purchase (or resolved unknown outcome) to clear the selection. */
  onBought?: (listing: MarketListing, result: BuyMarketResult | null) => void
  /** Extra classes for the panel section. */
  className?: string
}

const OUTLINE_BUTTON_CLASSES =
  "border-2 border-cf-frame/20 bg-cf-parchment text-foreground shadow-sm transition-all duration-150 hover:bg-muted active:scale-[0.98]"

function recoveryButton(
  recovery: "chest" | "inventory" | "expand" | undefined,
  pending: boolean,
  onOpenChest?: () => void,
  onOpenInventory?: () => void
): React.ReactNode {
  if (recovery === "chest" && onOpenChest) {
    return (
      <PendingButton
        type="button"
        variant="outline"
        disabled={pending}
        onClick={onOpenChest}
        className={OUTLINE_BUTTON_CLASSES}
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
        className={OUTLINE_BUTTON_CLASSES}
      >
        Open inventory
      </PendingButton>
    )
  }
  return undefined
}

function blockAction(
  reason: BuyBlockReason,
  pending: boolean,
  onOpenChest?: () => void,
  onOpenInventory?: () => void
): React.ReactNode {
  if (reason.code === "insufficient-balance") {
    return recoveryButton("chest", pending, onOpenChest, onOpenInventory)
  }
  if (reason.code === "inventory-full") {
    return recoveryButton("inventory", pending, onOpenChest, onOpenInventory)
  }
  return undefined
}

/** Empty state: nothing selected yet. */
function BuyPanelEmpty({ className }: { className?: string }) {
  return (
    <section
      aria-label="Buy a listing"
      data-slot="buy-panel"
      data-empty="true"
      className={cn(
        "flex min-h-44 flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-cf-oak/35 bg-muted/40 px-4 py-6 text-center",
        className
      )}
    >
      <span
        aria-hidden="true"
        className="inline-flex size-12 items-center justify-center rounded-full border border-cf-oak/30 bg-cf-parchment text-cf-oak shadow-sm"
      >
        <StoreIcon aria-hidden="true" className="size-6" />
      </span>
      <p className="font-pixel text-base leading-snug font-semibold text-foreground">
        Pick a listing to buy
      </p>
      <p className="max-w-xs font-body text-sm leading-snug font-semibold text-muted-foreground">
        Choose a crate on the stall to see the total and pick an amount.
      </p>
    </section>
  )
}

/**
 * Buy panel. Renders the empty prompt when `listing` is `null`; otherwise
 * mounts a fresh draft keyed by the listing id (amount resets to 1, stale
 * errors clear). Must render under `QueryClientProvider`.
 */
export function BuyPanel({ listing, ...rest }: BuyPanelProps) {
  if (listing === null) return <BuyPanelEmpty className={rest.className} />
  return <BuyPanelBody key={listing.id} listing={listing} {...rest} />
}

function BuyPanelBody({
  listing,
  userId,
  balance,
  inventorySlots,
  onOpenChest,
  onOpenInventory,
  onBought,
  className,
}: Omit<BuyPanelProps, "listing"> & { listing: MarketListing }) {
  const queryClient = useQueryClient()
  const { toast } = useToast()
  const buyMarket = useBuyMarket()

  const [requested, setRequested] = React.useState(1)
  const [error, setError] = React.useState<MarketErrorInfo | null>(null)
  const [soldOut, setSoldOut] = React.useState(false)
  const [refreshing, setRefreshing] = React.useState<{
    unknown: boolean
  } | null>(null)
  const inFlightRef = React.useRef(false)

  const pending = buyMarket.isPending || refreshing !== null
  const pendingLabel =
    refreshing?.unknown === true ? "Checking what happened…" : "Buying…"

  const name = listing.material_name?.trim() || "Unnamed material"
  const own = isOwnListing(listing, userId)
  const unitPrice = Number.isFinite(listing.price)
    ? Math.max(0, listing.price)
    : 0
  const maxBuy = soldOut
    ? 0
    : maxBuyAmount(listing, balance, unitPrice, inventorySlots ?? undefined)
  const stepperMax = Math.max(1, maxBuy)
  const amount = Math.min(Math.max(1, requested), stepperMax)
  const summary = buySummary(listing, amount, balance)

  // A 409 sold-out is surfaced by the error alert below (with its detail);
  // the local `soldOut` flag just keeps Buy and the stepper locked.
  const reasons: BuyBlockReason[] = soldOut
    ? []
    : buyBlockingReasons({
        listing,
        amount,
        balance,
        userId,
        inventorySlots,
      })

  const blocked = reasons.length > 0
  const canBuy = !blocked && !own && !pending && !soldOut

  // Short hint when the stepper tops out below the listing quantity because
  // of the purse or the shelves (nothing is blocked — the amount is capped).
  const quantityCap = Math.min(
    MAX_BUY_AMOUNT,
    Math.max(0, Math.floor(Number.isFinite(listing.amount) ? listing.amount : 0))
  )
  const balanceCap =
    unitPrice > 0
      ? Math.floor(Math.max(0, Math.floor(balance)) / unitPrice)
      : quantityCap
  const shelfCap =
    inventorySlots === null
      ? quantityCap
      : inventoryFitFor(inventorySlots, listing.material_id, quantityCap)
  let maxHint: string | null = null
  if (!own && !soldOut && maxBuy >= 1 && maxBuy < quantityCap) {
    maxHint =
      shelfCap <= balanceCap
        ? `Only ${maxBuy} ${maxBuy === 1 ? "fits" : "fit"} in your shelves right now.`
        : `Your coins cover up to ${maxBuy} right now.`
  }

  async function resolveBuyError(
    caught: unknown,
    purchasedAmount: number,
    total: number
  ): Promise<void> {
    const info = describeBuyError(caught, {
      listing,
      amount: purchasedAmount,
      balance,
    })
    setRefreshing({ unknown: info.unknown })
    try {
      if (info.refetch.length > 0) {
        await Promise.allSettled(
          info.refetch.map((resource) =>
            queryClient.invalidateQueries({ queryKey: qk[resource] })
          )
        )
      }
      const fresh = queryClient.getQueryData<NormalizedMarketExport>(qk.market)
      const freshListing =
        fresh?.market_list.find((row) => row.id === listing.id) ?? null
      const freshAmount = freshListing
        ? Math.max(0, Math.floor(freshListing.amount))
        : 0

      if (info.kind === "insufficient-items") {
        if (freshListing && freshAmount >= 1) {
          // Still on the stall with fewer units: clamp the draft and explain.
          setRequested(Math.max(1, Math.min(freshAmount, purchasedAmount)))
          setError({
            kind: "insufficient-items",
            title: `Only ${formatNumber(freshAmount)} left — amount adjusted.`,
            detail: "We lowered the amount to what's still on the stall.",
            refetch: [],
            unknown: false,
          })
        } else {
          // Gone: sold out — disable Buy, alert, and walk the buyer robot.
          setSoldOut(true)
          setError({
            kind: "insufficient-items",
            title: "That crate just sold out.",
            detail: "Someone grabbed those before you.",
            refetch: [],
            unknown: false,
          })
          useGameStore.getState().startBuyerRobotCue()
        }
        return
      }

      if (info.unknown) {
        // Unknown outcome (§12.3): resolve from fresh server state, never blind-retry.
        if (freshListing === null) {
          // The purchase went through and emptied the listing (C9).
          useGameStore.getState().startBuyerRobotCue()
          toast({
            title: "Sold out! The robot is hauling the empty crate away.",
            type: "info",
          })
          onBought?.(listing, null)
          return
        }
        if (
          freshListing.amount ===
          Math.max(0, Math.floor(listing.amount) - purchasedAmount)
        ) {
          toast({
            title: `Bought ${purchasedAmount} × ${name} for ${formatNumber(total)} coins.`,
            type: "success",
          })
          onBought?.(listing, null)
          return
        }
        setError({
          ...info,
          detail: "Your purchase didn't go through. Check your chest and try again.",
        })
        return
      }

      setError(info)
    } finally {
      setRefreshing(null)
    }
  }

  async function handleBuy(): Promise<void> {
    if (inFlightRef.current || pending || !canBuy) return
    inFlightRef.current = true
    const purchaseAmount = amount
    const total = summary.total
    // Snapshot captured before invalidation — the hook compares the response
    // amount against `row.amount` to detect a sold-out listing (C9).
    const row = {
      id: listing.id,
      amount: listing.amount,
      material_name: listing.material_name,
      price: listing.price,
    }
    setError(null)
    try {
      const result = await buyMarket.mutateAsync({
        market_id: listing.id,
        amount: purchaseAmount,
        row,
      })
      if (result.soldOut) {
        useGameStore.getState().startBuyerRobotCue()
        toast({
          title: "Sold out! The robot is hauling the empty crate away.",
          type: "info",
        })
      } else {
        toast({
          title: `Bought ${purchaseAmount} × ${name} for ${formatNumber(total)} coins.`,
          type: "success",
        })
      }
      onBought?.(listing, result)
    } catch (caught) {
      await resolveBuyError(caught, purchaseAmount, total)
    } finally {
      inFlightRef.current = false
    }
  }

  return (
    <section
      aria-label={`Buy ${name}`}
      data-slot="buy-panel"
      data-listing-id={listing.id}
      data-sold-out={soldOut ? "true" : undefined}
      className={cn(
        "flex min-w-0 flex-col gap-3 rounded-xl border border-cf-deepwood/15 bg-muted/50 p-3",
        className
      )}
    >
      <header className="flex items-start gap-2.5">
        <LogoBadge
          logo={listing.material_logo}
          materialId={listing.material_id}
          type={listing.material_type}
          size="md"
          decorative
        />
        <div className="min-w-0 flex-1">
          <h3 className="font-pixel text-lg leading-tight font-semibold break-words text-foreground">
            {name}
          </h3>
          <p className="mt-0.5 font-body text-xs leading-snug font-bold text-muted-foreground">
            Sold by {sellerLabel(listing, userId)} ·{" "}
            {formatNumber(Math.max(0, Math.floor(listing.amount)))} / 10 left
          </p>
        </div>
      </header>

      <dl className="grid grid-cols-2 gap-2 rounded-xl border border-cf-deepwood/15 bg-muted/60 px-3 py-2">
        <div className="flex flex-col gap-0.5">
          <dt className="font-pixel text-[0.6875rem] font-bold tracking-wide text-muted-foreground uppercase">
            Unit price
          </dt>
          <dd>
            <CoinAmount value={unitPrice} size="sm" label="coins each" />
          </dd>
        </div>
        <div className="flex flex-col gap-0.5">
          <dt className="font-pixel text-[0.6875rem] font-bold tracking-wide text-muted-foreground uppercase">
            Total
          </dt>
          <dd data-slot="buy-total">
            <CoinAmount
              value={summary.total}
              size="sm"
              label="coins"
              affordable={summary.affordable}
            />
          </dd>
        </div>
      </dl>

      <div
        data-slot="buy-amount"
        className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 rounded-xl border border-cf-deepwood/15 bg-muted/60 px-3 py-2.5"
      >
        <span className="font-pixel text-xs leading-[1.6] font-bold tracking-wide text-cf-oak uppercase">
          Amount
        </span>
        <div className="flex items-center gap-2">
          <Stepper
            value={amount}
            onChange={(next) => {
              setRequested(next)
              setError(null)
            }}
            min={1}
            max={stepperMax}
            disabled={pending || own || soldOut || maxBuy < 1}
            label="Buy amount"
            decrementLabel="Decrease buy amount"
            incrementLabel="Increase buy amount"
          />
        </div>
      </div>

      {maxHint !== null ? (
        <p
          data-slot="buy-max-hint"
          className="font-body text-xs leading-snug font-semibold text-muted-foreground"
        >
          {maxHint}
        </p>
      ) : null}

      <p
        data-slot="buy-purse"
        className="font-body text-sm leading-snug font-semibold text-foreground"
      >
        In your chest:{" "}
        <CoinAmount
          value={summary.balanceBefore}
          after={Math.max(0, summary.balanceAfter)}
          size="sm"
          hideIcon
          affordable={summary.affordable}
          className="text-foreground"
        />{" "}
        after purchase.
      </p>

      {reasons.map((reason) => (
        <AlertBanner
          key={reason.code}
          tone="warning"
          data-slot="buy-block-reason"
          data-reason={reason.code}
          title={reason.title}
          action={blockAction(reason, pending, onOpenChest, onOpenInventory)}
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
          action={recoveryButton(
            error.recovery,
            pending,
            onOpenChest,
            onOpenInventory
          )}
        >
          {error.detail ?? null}
        </AlertBanner>
      ) : null}

      <PendingButton
        type="button"
        pending={pending}
        pendingLabel={pendingLabel}
        disabled={!canBuy}
        onClick={() => {
          void handleBuy()
        }}
        className="w-full"
      >
        Buy {formatNumber(amount)} for {formatNumber(summary.total)} coins
      </PendingButton>
    </section>
  )
}

export default BuyPanel
