/**
 * Inventory mutations (design `04` §5.6): `useBuyShelf` and `useUpgradeSlot`.
 *
 * No economy state is written optimistically — the server response is the
 * only source of balance/slot truth, and the affected queries are invalidated
 * so the banner, chest and shelves re-render from fresh server data.
 *
 * Errors (409 `insufficient balance`, 409 `max inventory shelves reached`,
 * 409 `slot already upgraded`, 404 `slot not found`, network/5xx) propagate
 * to the caller, which owns toasts, error copy and the §12.3 resync.
 */

import { useMutation, useQueryClient } from "@tanstack/react-query"
import { buyShelf, upgradeSlot } from "@/api/endpoints"
import { playSfx } from "@/audio/sfx"
import type { BuyShelfResponse, UpgradeSlotResponse } from "@/api/types"
import { invalidateResources, MUTATION_INVALIDATIONS } from "./invalidation"

/**
 * `POST /inventory/shelves` — unlocks the next shelf (10 more slots).
 *
 * Variables: none (`mutate()` / `mutateAsync()`).
 * Invalidates on success: inventory, profile.
 */
export function useBuyShelf() {
  const queryClient = useQueryClient()
  return useMutation<BuyShelfResponse, Error, void>({
    mutationFn: () => buyShelf(),
    retry: 0,
    onSuccess: () => {
      playSfx("unlock")
      void invalidateResources(queryClient, MUTATION_INVALIDATIONS.buyShelf)
    },
    onError: () => {
      playSfx("error")
    },
  })
}

/**
 * `POST /inventory/slots/:slot_index/upgrade` — raises one slot's capacity
 * from 10 to 20 (works on empty, filled and overfull slots, C2).
 *
 * The slot index is fixed per hook instance (`useUpgradeSlot(slotIndex)`,
 * §5.6); variables: none. Invalidates on success: inventory, profile.
 */
export function useUpgradeSlot(slotIndex: number) {
  const queryClient = useQueryClient()
  return useMutation<UpgradeSlotResponse, Error, void>({
    mutationFn: () => upgradeSlot(slotIndex),
    retry: 0,
    onSuccess: () => {
      playSfx("upgrade")
      void invalidateResources(queryClient, MUTATION_INVALIDATIONS.upgradeSlot)
    },
    onError: () => {
      playSfx("error")
    },
  })
}
