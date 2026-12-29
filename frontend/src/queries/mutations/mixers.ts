/**
 * Mixer-slot mutations (design `04` §5.6): `useBuyMixer` (also exported as
 * `useBuyMixerSlot`) and `useUpgradeMixer`.
 *
 * Tier names, speeds, costs and prices always come from the server response
 * or the refreshed `qk.mixers` cache (C3); nothing is computed here and no
 * mixer state is written optimistically.
 */

import { useMutation, useQueryClient } from "@tanstack/react-query"
import { buyMixerSlot, upgradeMixer } from "@/api/endpoints"
import { playSfx } from "@/audio/sfx"
import type { BuyMixerResponse, UpgradeMixerResponse } from "@/api/types"
import { invalidateResources, MUTATION_INVALIDATIONS } from "./invalidation"

/**
 * `POST /mixers/slots` — unlocks the next mixer slot.
 *
 * Variables: none. Invalidates on success: mixers, profile.
 * Errors (409 `insufficient balance`, 409 `max mixers reached`, …) propagate.
 */
export function useBuyMixer() {
  const queryClient = useQueryClient()
  return useMutation<BuyMixerResponse, Error, void>({
    mutationFn: () => buyMixerSlot(),
    retry: 0,
    onSuccess: () => {
      playSfx("unlock")
      void invalidateResources(queryClient, MUTATION_INVALIDATIONS.buyMixer)
    },
    onError: () => {
      playSfx("error")
    },
  })
}

/** Alias of `useBuyMixer` matching the endpoint function `buyMixerSlot`. */
export const useBuyMixerSlot = useBuyMixer

/**
 * `POST /mixers/:mixer_id/upgrade` — upgrades one owned mixer to its next
 * tier.
 *
 * Variables: the mixer id (`number`), e.g. `mutate(mixerId)`.
 * Invalidates on success: mixers, profile.
 * Errors (409 `mixer busy`, 409 `mixer already at max tier`, …) propagate.
 */
export function useUpgradeMixer() {
  const queryClient = useQueryClient()
  return useMutation<UpgradeMixerResponse, Error, number>({
    mutationFn: (mixerId) => upgradeMixer(mixerId),
    retry: 0,
    onSuccess: () => {
      playSfx("upgrade")
      void invalidateResources(queryClient, MUTATION_INVALIDATIONS.upgradeMixer)
    },
    onError: () => {
      playSfx("error")
    },
  })
}
