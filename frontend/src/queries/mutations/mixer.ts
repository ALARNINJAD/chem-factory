/**
 * Brewing mutations (design `04` §5.6): `useStartMix`, `useCheckMix`,
 * `usePickMix` and `useNameMix`.
 *
 * No economy state is written optimistically. The only cache writes mirror
 * the server's own response (`checkMix` replaces its mix row, `nameMix`
 * replaces its row with the returned named mix) before invalidating.
 */

import { useMutation, useQueryClient } from "@tanstack/react-query"
import { checkMix, nameMix, pickMix, startMix } from "@/api/endpoints"
import type { NormalizedMixesResponse } from "@/api/endpoints"
import { playSfx } from "@/audio/sfx"
import type {
  Mix,
  MixIdRequest,
  MixRequest,
  NewMaterialRequest,
  PickResponse,
} from "@/api/types"
import { serverNow } from "@/lib/clock"
import { qk } from "../keys"
import { invalidateResources, MUTATION_INVALIDATIONS } from "./invalidation"

/**
 * Returns a copy of `mixes` with the row whose id equals `mix.id` replaced by
 * `mix`. When no row matches, the original array is returned unchanged.
 */
export function replaceMix(mixes: Mix[], mix: Mix): Mix[] {
  if (!mixes.some((row) => row.id === mix.id)) return mixes
  return mixes.map((row) => (row.id === mix.id ? mix : row))
}

// In-flight checks per mix id: concurrent `checkMix` calls for the same mix
// share one request (design §5.6: "deduped per mix id").
const inFlightChecks = new Map<number, Promise<Mix>>()

function checkMixOnce(id: number): Promise<Mix> {
  const inFlight = inFlightChecks.get(id)
  if (inFlight !== undefined) return inFlight
  const request = checkMix({ id }).finally(() => {
    inFlightChecks.delete(id)
  })
  inFlightChecks.set(id, request)
  return request
}

/**
 * `POST /mixer` — starts a brew.
 *
 * Variables: `MixRequest` (`first_ingredient_id`, `second_ingredient_id`,
 * `amount`, optional `mixer_id`; the caller normalizes ingredient order and
 * omits `mixer_id` to let the backend pick an idle mixer).
 * Invalidates on success: mixers, mixes, inventory.
 * Clearing the draft, toasts and the §12.3 unknown-outcome resync stay with
 * the caller.
 */
export function useStartMix() {
  const queryClient = useQueryClient()
  return useMutation<Mix, Error, MixRequest>({
    mutationFn: (request) => startMix(request),
    retry: 0,
    onSuccess: () => {
      playSfx("mix-start")
      void invalidateResources(queryClient, MUTATION_INVALIDATIONS.startMix)
    },
    onError: () => {
      playSfx("error")
    },
  })
}

/**
 * `POST /mixer/check` — server-confirmed finish check, fired only by the
 * clock-sync hook (`useMixClockSync`).
 *
 * Variables: `{ id }` (mix id).
 *
 * - Concurrent calls for the same mix id share one request; once that
 *   request settles, a later check for the id starts a new request.
 * - On success the returned mix replaces its row in `qk.mixes` (when the
 *   cache exists and holds that row). If the server still needs time
 *   (`remaining_seconds > 0`), the cached row's `ready_at` is re-based to
 *   `serverNow() + remaining_seconds * 1000` (§12.1); the mutation result
 *   itself is the unmodified server `Mix`.
 * - `remaining_seconds === 0` → invalidates mixers, mixes. Otherwise nothing
 *   is invalidated.
 */
export function useCheckMix() {
  const queryClient = useQueryClient()
  return useMutation<Mix, Error, MixIdRequest>({
    mutationFn: ({ id }) => checkMixOnce(id),
    retry: 0,
    onSuccess: (mix) => {
      const cachedMix: Mix =
        mix.remaining_seconds > 0
          ? {
              ...mix,
              ready_at: new Date(
                serverNow() + mix.remaining_seconds * 1000
              ).toISOString(),
            }
          : mix
      queryClient.setQueryData<NormalizedMixesResponse>(qk.mixes, (old) => {
        if (old === undefined) return old
        const mixes = replaceMix(old.mixes, cachedMix)
        return mixes === old.mixes ? old : { ...old, mixes }
      })
      if (mix.remaining_seconds === 0) {
        void invalidateResources(
          queryClient,
          MUTATION_INVALIDATIONS.checkMixReady
        )
      }
    },
  })
}

/**
 * `PATCH /mixer` — picks up a ready mix.
 *
 * Variables: `{ id }`. Invalidates on success: mixers, mixes, inventory,
 * profile. The picked / needs-naming branching, toast, naming layer and the
 * 404 / 409 `inventory full` handling of §5.6 stay with the caller.
 */
export function usePickMix() {
  const queryClient = useQueryClient()
  return useMutation<PickResponse, Error, MixIdRequest>({
    mutationFn: ({ id }) => pickMix({ id }),
    retry: 0,
    onSuccess: () => {
      playSfx("pickup")
      void invalidateResources(queryClient, MUTATION_INVALIDATIONS.pickMix)
    },
    onError: () => {
      playSfx("error")
    },
  })
}

/**
 * `PATCH /mixer/new` — names an unnamed mix.
 *
 * Variables: the full `NewMaterialRequest` (the UI always sends `type`,
 * `logo` and `favorite` explicitly, C13).
 *
 * On success the returned named `Mix` replaces its row in `qk.mixes` (when
 * the cache exists and holds that row), then mixes, mixers, inventory and
 * profile are invalidated. Recording the discovery and the §11.2 error
 * mapping stay with the caller.
 */
export function useNameMix() {
  const queryClient = useQueryClient()
  return useMutation<Mix, Error, NewMaterialRequest>({
    mutationFn: (request) => nameMix(request),
    retry: 0,
    onSuccess: (mix) => {
      playSfx("name-saved")
      queryClient.setQueryData<NormalizedMixesResponse>(qk.mixes, (old) => {
        if (old === undefined) return old
        const mixes = replaceMix(old.mixes, mix)
        return mixes === old.mixes ? old : { ...old, mixes }
      })
      void invalidateResources(queryClient, MUTATION_INVALIDATIONS.nameMix)
    },
    onError: () => {
      playSfx("error")
    },
  })
}
