/**
 * useWorldBuy — purchase draft for the market close-up's BUY popover.
 *
 * Faithful adaptation of `BuyPanel`'s body (`BuyPanel.tsx`): 1..`maxBuyAmount`
 * draft, `buySummary` purse preview, `buyBlockingReasons`, `useBuyMarket()`
 * with `{ market_id, amount, row }`, double-submit guard, sold-out buyer robot
 * cue (C9), `describeBuyError` mapping with refetch-before-reenable, 409
 * `insufficient items` resolved against fresh market data ("Only N left —
 * amount adjusted." vs "That crate just sold out." + robot cue) and network
 * unknown-outcome resolution from fresh server state (never a blind retry).
 *
 * The popover body is mounted with `key={listing.id}` so the draft resets to
 * amount 1 whenever another listing is selected. Must render under a
 * `QueryClientProvider`.
 */
import * as React from "react"
import { useQueryClient } from "@tanstack/react-query"

import type { NormalizedMarketExport } from "@/api/endpoints"
import type { MarketListing, SlotItem } from "@/api/types"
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
  type BuyBlockReason,
  type BuySummary,
  type MarketErrorInfo,
} from "@/lib/market"
import { qk } from "@/queries/keys"
import { useBuyMarket, type BuyMarketResult } from "@/queries/mutations/market"
import { useGameStore } from "@/stores/game.store"
import { listingName, listingUnitPrice } from "./marketCloseUpModel"

export interface UseWorldBuyOptions {
  /** Listing being purchased (from the BUY shelf). */
  listing: MarketListing
  /** Requester's user id (`null` when the profile is unknown). */
  userId: number | null
  /** Balance from the profile (purse before). */
  balance: number
  /** Inventory slots for the shelf-fit mirror (`null` while shelves are unknown). */
  inventorySlots: readonly SlotItem[] | null
  /** Called after a confirmed purchase (or a resolved unknown outcome). */
  onBought?: (listing: MarketListing, result: BuyMarketResult | null) => void
}

export interface WorldBuyDraft {
  name: string
  own: boolean
  unitPrice: number
  /** Largest amount affordable / fitting the shelves right now. */
  maxBuy: number
  /** Stepper upper bound (`max(1, maxBuy)`). */
  stepperMax: number
  /** Clamped draft amount (1..stepperMax). */
  amount: number
  summary: BuySummary
  reasons: BuyBlockReason[]
  /** Short hint when the stepper is capped by purse / shelves, else `null`. */
  maxHint: string | null
  soldOut: boolean
  pending: boolean
  pendingLabel: string
  /** `true` when nothing blocks the purchase and no request is in flight. */
  canBuy: boolean
  error: MarketErrorInfo | null
  /** Sets the draft amount and clears any stale error. */
  setAmount: (next: number) => void
  /** Submits the purchase (guarded against double submits). */
  buy: () => Promise<void>
}

export function useWorldBuy({
  listing,
  userId,
  balance,
  inventorySlots,
  onBought,
}: UseWorldBuyOptions): WorldBuyDraft {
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

  const name = listingName(listing)
  const own = isOwnListing(listing, userId)
  const unitPrice = listingUnitPrice(listing)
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
    Math.max(
      0,
      Math.floor(Number.isFinite(listing.amount) ? listing.amount : 0)
    )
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
          detail:
            "Your purchase didn't go through. Check your chest and try again.",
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

  function setAmount(next: number) {
    setRequested(next)
    setError(null)
  }

  return {
    name,
    own,
    unitPrice,
    maxBuy,
    stepperMax,
    amount,
    summary,
    reasons,
    maxHint,
    soldOut,
    pending,
    pendingLabel,
    canBuy,
    error,
    setAmount,
    buy: handleBuy,
  }
}
