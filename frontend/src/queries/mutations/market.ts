/**
 * Market mutations (design `04` §5.6): `useBuyMarket`, `useSetForSell` and
 * `useExpandMarket`. No economy state is written optimistically; the
 * resources named in the §5.6 table are invalidated on success only.
 */

import { useMutation, useQueryClient } from "@tanstack/react-query"
import { buyMarket, expandMarket, setForSell } from "@/api/endpoints"
import { playSfx } from "@/audio/sfx"
import type {
  BuyRequest,
  BuyResponse,
  ExpandMarketResponse,
  MarketListing,
  SetForSellRequest,
  SetForSellResponse,
} from "@/api/types"
import { invalidateResources, MUTATION_INVALIDATIONS } from "./invalidation"

/**
 * Pre-purchase listing snapshot passed to `useBuyMarket` (C9). `amount` is
 * the listing quantity before the buy; `id`, `material_name` and `price`
 * complete the snapshot so the caller can build its toast and buyer robot
 * cue from the mutation variables even after the market cache refreshed.
 */
export type BuyMarketRow = Pick<
  MarketListing,
  "id" | "amount" | "material_name" | "price"
>

/**
 * Variables for `useBuyMarket`: the buy request (`market_id`, `amount`) plus
 * the `row` snapshot. Only `market_id` and `amount` are sent to the API.
 */
export interface BuyMarketVariables extends BuyRequest {
  row: BuyMarketRow
}

/**
 * Result of `useBuyMarket`: the `BuyResponse` plus `soldOut`, `true` when the
 * purchased units equal the row's amount captured before invalidation (C9).
 */
export type BuyMarketResult = BuyResponse & { soldOut: boolean }

/**
 * `POST /market/buy` — body `{ market_id, amount }`.
 *
 * Variables: `BuyMarketVariables` (`{ market_id, amount, row }`).
 * Invalidates on success: market, inventory, profile, robotEvents.
 * Callers own the sold-out buyer robot cue, toasts and §12.2 error copy.
 */
export function useBuyMarket() {
  const queryClient = useQueryClient()
  return useMutation<BuyMarketResult, Error, BuyMarketVariables>({
    mutationFn: async ({ market_id, amount, row }) => {
      const response = await buyMarket({ market_id, amount })
      return { ...response, soldOut: response.amount === row.amount }
    },
    retry: 0,
    onSuccess: () => {
      playSfx("coin-buy")
      void invalidateResources(queryClient, MUTATION_INVALIDATIONS.buyMarket)
    },
    onError: () => {
      playSfx("error")
    },
  })
}

/**
 * `POST /market/set-for-sell` — lists a material on the stall.
 *
 * Variables: `{ material_id, amount }`.
 * Invalidates on success: market, inventory.
 */
export function useSetForSell() {
  const queryClient = useQueryClient()
  return useMutation<SetForSellResponse, Error, SetForSellRequest>({
    mutationFn: ({ material_id, amount }) =>
      setForSell({ material_id, amount }),
    retry: 0,
    onSuccess: () => {
      playSfx("coin-sell")
      void invalidateResources(queryClient, MUTATION_INVALIDATIONS.setForSell)
    },
    onError: () => {
      playSfx("error")
    },
  })
}

/**
 * `POST /market/expand` — expands the stall from 10 to 20 spaces.
 *
 * Variables: none. Invalidates on success: market, profile.
 */
export function useExpandMarket() {
  const queryClient = useQueryClient()
  return useMutation<ExpandMarketResponse, Error, void>({
    mutationFn: () => expandMarket(),
    retry: 0,
    onSuccess: () => {
      playSfx("upgrade")
      void invalidateResources(queryClient, MUTATION_INVALIDATIONS.expandMarket)
    },
    onError: () => {
      playSfx("error")
    },
  })
}
