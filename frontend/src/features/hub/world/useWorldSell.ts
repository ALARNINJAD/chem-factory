/**
 * useWorldSell — sale draft for the market close-up's SELL popover.
 *
 * Faithful adaptation of `SellTab`'s selected-material panel (`SellTab.tsx`):
 * `sellRules` for the material, amount `Stepper` 1..`maxSellAmount` (+ Max),
 * `useSetForSell()` with `{ material_id, amount }`, double-submit guard,
 * success toast "Listed for sale!" (description "Listed {a} × {name}…") with
 * the draft amount reset to 1 (the popover stays open so the player sees the
 * updated listing), `describeSellError` mapping after refetching the affected
 * resources, 409 `stall-full` re-read from the fresh market (§12.2 copy) and
 * network unknown-outcome resolution from fresh server state (never a blind
 * retry).
 *
 * The popover body is mounted with `key={materialId}` so the draft resets to
 * amount 1 whenever another material is opened. Must render under a
 * `QueryClientProvider`.
 */
import * as React from "react"
import { useQueryClient } from "@tanstack/react-query"

import type { NormalizedMarketExport } from "@/api/endpoints"
import type { MarketExport, SlotItem } from "@/api/types"
import { useToast } from "@/components/ui/use-toast"
import { formatNumber } from "@/lib/format"
import {
  describeSellError,
  ownListing,
  sellRules,
  type MarketErrorInfo,
  type SellRules,
} from "@/lib/market"
import { qk } from "@/queries/keys"
import { useSetForSell } from "@/queries/mutations/market"
import type { SellTrayView } from "./marketCloseUpModel"

export interface UseWorldSellOptions {
  /** SELL-tray material being listed. */
  material: SellTrayView
  /** Market snapshot (stall spaces, own listing, legacy price fallback). */
  market: MarketExport | null | undefined
  /** Inventory slots (owned stock + economy v2 `material_price`). */
  inventorySlots: readonly SlotItem[] | null | undefined
  /** Requester's user id (own listing detection). */
  userId: number | null | undefined
}

export interface WorldSellDraft {
  rules: SellRules
  /** Stepper upper bound (`max(1, rules.maxSellAmount)`). */
  stepperMax: number
  /** Clamped draft amount (1..stepperMax). */
  amount: number
  pending: boolean
  pendingLabel: string
  /** `true` when listing is allowed and no request is in flight. */
  canSell: boolean
  error: MarketErrorInfo | null
  /** Stall expansion cost for the "Expand stall" CTA (`null` when maxed). */
  expansionCost: number | null
  /** Sets the draft amount and clears any stale error. */
  setAmount: (next: number) => void
  /** Jumps the draft to `rules.maxSellAmount` (when >= 1) and clears errors. */
  setMax: () => void
  /** Submits the listing (guarded against double submits). */
  list: () => Promise<void>
}

export function useWorldSell({
  material,
  market,
  inventorySlots,
  userId,
}: UseWorldSellOptions): WorldSellDraft {
  const { toast } = useToast()
  const queryClient = useQueryClient()
  const setForSell = useSetForSell()

  const [requested, setRequested] = React.useState(1)
  const [error, setError] = React.useState<MarketErrorInfo | null>(null)
  const [refreshing, setRefreshing] = React.useState<{
    unknown: boolean
  } | null>(null)
  const inFlightRef = React.useRef(false)

  const rules = React.useMemo(
    () =>
      sellRules({
        inventorySlots,
        materialId: material.materialId,
        materialName: material.name,
        materialPrice: material.materialPrice,
        market,
        userId,
      }),
    [
      inventorySlots,
      market,
      material.materialId,
      material.materialPrice,
      material.name,
      userId,
    ]
  )

  const pending = setForSell.isPending || refreshing !== null
  const pendingLabel =
    refreshing?.unknown === true ? "Checking what happened…" : "Listing…"
  const stepperMax = Math.max(1, rules.maxSellAmount)
  const amount = Math.min(Math.max(1, requested), stepperMax)
  const canSell = rules.canListAtAll && !pending
  const expansionCost = rules.expansionCost

  function listedToast(listAmount: number) {
    const priceNote =
      rules.priceKnown && rules.unitPrice !== null
        ? ` at ${formatNumber(rules.unitPrice)} coins each`
        : ""
    toast({
      title: "Listed for sale!",
      description: `Listed ${listAmount} × ${material.name}${priceNote}.`,
      type: "success",
    })
  }

  async function resolveSellError(
    caught: unknown,
    listAmount: number
  ): Promise<void> {
    let info = describeSellError(caught, {
      materialName: material.name,
      materialId: material.materialId,
      market,
      userId,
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
      if (info.unknown) {
        // Unknown outcome (§12.3): resolve from fresh server state; never blind-retry.
        const before =
          ownListing(market, userId, material.materialId)?.amount ?? 0
        const after = fresh
          ? (ownListing(fresh, userId, material.materialId)?.amount ?? 0)
          : before
        if (after >= before + listAmount) {
          listedToast(listAmount)
          setRequested(1)
          setError(null)
          return
        }
      }
      if (fresh && info.kind === "stall-full") {
        // Re-read the stall numbers from the refreshed market (§12.2 copy).
        info = describeSellError(caught, {
          materialName: material.name,
          materialId: material.materialId,
          market: fresh,
          userId,
        })
      }
      setError(info)
    } finally {
      setRefreshing(null)
    }
  }

  async function handleList(): Promise<void> {
    if (inFlightRef.current || pending || !rules.canListAtAll) {
      return
    }
    inFlightRef.current = true
    const listAmount = amount
    setError(null)
    try {
      await setForSell.mutateAsync({
        material_id: material.materialId,
        amount: listAmount,
      })
      listedToast(listAmount)
      setRequested(1)
    } catch (caught) {
      await resolveSellError(caught, listAmount)
    } finally {
      inFlightRef.current = false
    }
  }

  function setAmount(next: number) {
    setRequested(next)
    setError(null)
  }

  function setMax() {
    if (rules.maxSellAmount >= 1) {
      setRequested(rules.maxSellAmount)
      setError(null)
    }
  }

  return {
    rules,
    stepperMax,
    amount,
    pending,
    pendingLabel,
    canSell,
    error,
    expansionCost,
    setAmount,
    setMax,
    list: handleList,
  }
}
