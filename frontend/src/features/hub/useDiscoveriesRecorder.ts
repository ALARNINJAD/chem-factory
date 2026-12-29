/**
 * Records materials the hub sees into the client-side discoveries cache
 * (design 04 §2 C6, §6.3, §10.2; FE-4j; economy v2).
 *
 * Mount once inside the hub (it must sit under `QueryClientProvider`):
 *
 * ```tsx
 * function HubShell() {
 *   useDiscoveriesRecorder()
 *   // …
 * }
 * ```
 *
 * How it works:
 * - It subscribes to the TanStack Query **cache** for the root keys
 *   `inventory`, `mixes` and `robotEvents` instead of mounting its own query
 *   observers. The hub already mounts those queries, so this adds zero
 *   fetches and zero poll subscriptions — it can never override the
 *   robot-events `visible` polling options.
 * - Economy v2: discoveries are materials you actually own/named/picked.
 *   The market cache is deliberately **not** watched — browsing or buying
 *   from the shop is not a discovery, and other players' listings never end
 *   up on the board.
 * - On every cache update of those keys it reads the current data and calls
 *   `recordDiscoveriesFromSources(...)` (effect, not render). Unchanged data
 *   references are skipped, and the cache itself only writes/notifies when an
 *   entry actually changed.
 * - Favorites stay in sync for free: `useToggleFavorite` optimistically
 *   patches the inventory, market and mixes caches (and rolls them back on
 *   error); the inventory/mixes cache updates fire here and the recorder
 *   copies the authoritative flag into the discoveries cache.
 * - Naming responses: `useNameMix` writes the returned named `Mix` straight
 *   into the `mixes` cache before invalidating, so the new discovery is
 *   recorded even before the refetch lands (callers that only hold the
 *   response can call `recordMixDiscovery(mix)` directly).
 *
 * The hook renders nothing and returns `void`.
 */

import { useEffect } from "react"
import { useQueryClient } from "@tanstack/react-query"
import type { QueryClient } from "@tanstack/react-query"
import type {
  NormalizedInventoryExport,
  NormalizedMixesResponse,
  NormalizedRobotEventsResponse,
} from "@/api/endpoints"
import { recordDiscoveriesFromSources } from "@/lib/discoveries"
import type { DiscoverySources } from "@/lib/discoveries"
import { qk } from "@/queries/keys"

/** Single-segment root query keys scanned for discoveries (never `market`). */
const WATCHED_ROOTS: ReadonlySet<unknown> = new Set([
  qk.inventory[0],
  qk.mixes[0],
  qk.robotEvents[0],
])

/** True for the root query keys the recorder watches. */
export function isDiscoveryQueryKey(key: readonly unknown[]): boolean {
  return key.length === 1 && WATCHED_ROOTS.has(key[0])
}

/**
 * Reads the three watched query caches as recorder sources (pure read, never
 * fetches). Missing keys are passed as `undefined` and simply ignored.
 */
export function readDiscoverySources(
  queryClient: QueryClient
): DiscoverySources {
  return {
    inventory: queryClient.getQueryData<NormalizedInventoryExport>(
      qk.inventory
    ),
    mixes: queryClient.getQueryData<NormalizedMixesResponse>(qk.mixes),
    robotEvents: queryClient.getQueryData<NormalizedRobotEventsResponse>(
      qk.robotEvents
    ),
  }
}

/**
 * Hub-level effect hook: mirrors inventory, named mixes and robot events into
 * the discoveries cache as soon as they land in the query cache. Market
 * listings are ignored (economy v2: shop browsing is not a discovery).
 */
export function useDiscoveriesRecorder(): void {
  const queryClient = useQueryClient()

  useEffect(() => {
    let last: DiscoverySources | null = null

    const sync = () => {
      const sources = readDiscoverySources(queryClient)
      if (
        last !== null &&
        sources.inventory === last.inventory &&
        sources.mixes === last.mixes &&
        sources.robotEvents === last.robotEvents
      ) {
        return
      }
      last = sources
      recordDiscoveriesFromSources(sources)
    }

    // Pick up whatever the hub queries already resolved before this mounted.
    sync()

    return queryClient.getQueryCache().subscribe((event) => {
      if (event.type !== "updated") return
      if (!isDiscoveryQueryKey(event.query.queryKey)) return
      sync()
    })
  }, [queryClient])
}

export default useDiscoveriesRecorder
