/**
 * Mutation → invalidation map (design `04` §5.6) and the shared helper every
 * mutation hook uses to refresh server-owned resources after a write.
 *
 * Only the resources listed in the §5.6 "invalidateQueries" column are
 * touched. The table lives here as data so hooks, tests and reviewers can
 * check the contract in one place.
 */

import type { QueryClient } from "@tanstack/react-query"
import type { QueryKey } from "../keys"
import { qk } from "../keys"

/**
 * Exact `invalidateQueries` targets per mutation (design §5.6, table order).
 *
 * - `checkMixReady` applies only when `checkMix` returns `remaining_seconds === 0`.
 * - `toggleFavorite` runs in `onSettled` (success and error, after rollback).
 * - `useLogin` is not listed: it calls `queryClient.clear()` instead.
 * - `useRegister` invalidates nothing.
 */
export const MUTATION_INVALIDATIONS = {
  buyShelf: [qk.inventory, qk.profile],
  upgradeSlot: [qk.inventory, qk.profile],
  expandMarket: [qk.market, qk.profile],
  buyMarket: [qk.market, qk.inventory, qk.profile, qk.robotEvents],
  setForSell: [qk.market, qk.inventory],
  startMix: [qk.mixers, qk.mixes, qk.inventory],
  checkMixReady: [qk.mixers, qk.mixes],
  pickMix: [qk.mixers, qk.mixes, qk.inventory, qk.profile],
  nameMix: [qk.mixes, qk.mixers, qk.inventory, qk.profile],
  buyMixer: [qk.mixers, qk.profile],
  upgradeMixer: [qk.mixers, qk.profile],
  toggleFavorite: [qk.inventory, qk.market, qk.mixes],
  ackRobotEvent: [qk.robotEvents],
} as const satisfies Record<string, readonly QueryKey[]>

/** Name of one entry of the §5.6 invalidation map. */
export type MutationName = keyof typeof MUTATION_INVALIDATIONS

/**
 * Marks every listed resource stale with one `invalidateQueries({ queryKey })`
 * call per root key: active queries refetch now, inactive ones on next mount.
 * The returned promise settles when those refetches settle and does not
 * reject when a refetch fails (the error lands in the query state instead).
 */
export function invalidateResources(
  queryClient: QueryClient,
  keys: readonly QueryKey[]
): Promise<void> {
  return Promise.all(
    keys.map((queryKey) => queryClient.invalidateQueries({ queryKey }))
  ).then(() => undefined)
}
