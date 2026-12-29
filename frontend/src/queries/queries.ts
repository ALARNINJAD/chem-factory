/**
 * TanStack Query v5 hooks for all server state (design `04` §5.5, §10.3,
 * §12.1; decisions F2 / F10). Server payloads live in the query cache only and
 * are never copied into Zustand.
 *
 * Options implemented per the §5.5 table:
 *
 * | query       | staleTime | refetchInterval                                     |
 * |-------------|-----------|-----------------------------------------------------|
 * | profile     | 30 s      | false                                               |
 * | inventory   | 15 s      | false                                               |
 * | market      | 10 s      | 20 s while a Market layer is open (`active`)         |
 * | mixers      | 3 s       | 5 s while a mixer's `active_mix.status === 'mixing'` |
 * | mixes       | 3 s       | 5 s while any mix has `remaining_seconds > 0`        |
 * | robotEvents | 0         | max(5 s, env.robotPollMs) while `/play` is visible   |
 *
 * Shared rules:
 * - Every hook is enabled only when a session exists (`selectIsAuthenticated`)
 *   and the caller has not passed `enabled: false`. Hub components mount all
 *   six hooks unconditionally; signing out (or a 401 that clears the session)
 *   disables them, signing in starts them. No 401 handling lives here — a
 *   protected 401 is handled by the `api()` hook / router (`onUnauthorized`).
 * - `refetchOnWindowFocus: true` on all six: returning to the tab refetches
 *   stale data. TanStack Query's focus manager listens to both `focus` and
 *   `visibilitychange`, so robot events (staleTime 0) also refetch when the
 *   tab becomes visible again (§5.5, §10.3). `refetchIntervalInBackground`
 *   stays `false`: hidden tabs never poll.
 * - `retry` retries once (network errors and 5xx) but never a 4xx `ApiError`
 *   (§5.5).
 * - Clock sync (§5.4): `observeMixerClocks` runs inside the mixers and mixes
 *   query functions *before* the data is committed to the cache, so the new
 *   server offset is already applied on the render that receives the data —
 *   no extra render and no effect. `observeMixerClocks` takes the median of
 *   all in-progress brews in one response, which is why mixes are fed through
 *   the same sampler (a row with `remaining_seconds <= 0` is ignored).
 *
 * List endpoints normalize `null` collections to `[]` (`api/endpoints.ts`), so
 * `data.inventory_list`, `data.market_list`, `data.mixes` and `data.events`
 * are always arrays here.
 */

import { useQuery } from "@tanstack/react-query"
import {
  getInventory,
  getMarket,
  getMixes,
  getMixers,
  getProfile,
  getRobotEvents,
} from "@/api/endpoints"
import type { NormalizedMixesResponse } from "@/api/endpoints"
import { isApiError } from "@/api/errors"
import type { MixersResponse } from "@/api/types"
import { observeMixerClocks } from "@/lib/clock"
import { selectIsAuthenticated, useAuthStore } from "@/stores/auth.store"
import { qk } from "./keys"
import {
  marketRefetchInterval,
  mixersRefetchInterval,
  mixesRefetchInterval,
  robotEventsRefetchInterval,
} from "./polling"

/** Freshness windows from the §5.5 table (ms). */
export const STALE_TIME = {
  profile: 30_000,
  inventory: 15_000,
  market: 10_000,
  mixers: 3_000,
  mixes: 3_000,
  robotEvents: 0,
} as const

/** Number of retries for a failed query (total attempts = 1 + QUERY_RETRIES). */
export const QUERY_RETRIES = 1

/**
 * Query `retry` predicate: retry once for network failures / 5xx, never for a
 * 4xx `ApiError` (401, 403, 404, 409, … — retrying cannot change the answer).
 * `failureCount` is 0 after the first failed attempt.
 */
export function shouldRetryQuery(
  failureCount: number,
  error: unknown
): boolean {
  if (failureCount >= QUERY_RETRIES) return false
  if (isApiError(error) && error.status >= 400 && error.status < 500) {
    return false
  }
  return true
}

/** Common options for every hub query hook. */
export interface AuthQueryOptions {
  /**
   * Set `false` to keep the query disabled even while signed in. It can only
   * narrow the auth gate, never fetch without a session. Default `true`.
   */
  enabled?: boolean
}

/** `useMarket` options. */
export interface MarketQueryOptions extends AuthQueryOptions {
  /**
   * `true` while a Market layer is open → poll every 20 s. The market still
   * loads and refetches on focus when closed; only the interval is gated.
   * Default `false`.
   */
  active?: boolean
}

/** `useRobotEvents` options. */
export interface RobotEventsQueryOptions extends AuthQueryOptions {
  /**
   * `true` while `/play` is visible → poll at `env.robotPollMs` (≥ 5 s).
   * Default `true`. Hidden tabs are paused by the query client itself
   * (`refetchIntervalInBackground: false`).
   */
  visible?: boolean
}

// ---------------------------------------------------------------------------
// Query functions
// ---------------------------------------------------------------------------

/** Mixers: sample the server clock before committing the payload (§5.4). */
async function fetchMixersAndSyncClock() {
  const data = await getMixers()
  observeMixerClocks(data.mixers)
  return data
}

/**
 * Mixes: the in-progress rows (`remaining_seconds > 0`) are clock samples too,
 * so every mixer/mixes fetch refreshes the offset (§5.4). The sampler skips
 * ready rows defensively as well.
 */
async function fetchMixesAndSyncClock() {
  const data = await getMixes()
  observeMixerClocks(
    data.mixes
      .filter((mix) => mix.remaining_seconds > 0)
      .map((mix) => ({ active_mix: mix }))
  )
  return data
}

// ---------------------------------------------------------------------------
// Option builders
//
// Exported so tests can assert the exact §5.5 table and callers can prefetch
// the same entries (`queryClient.prefetchQuery(...)`) without duplicating the
// keys or options. The hooks below are the normal entry points.
// ---------------------------------------------------------------------------

/** Options for `qk.profile` (GET `/user/profile`). */
export function profileQueryOptions(enabled: boolean) {
  return {
    queryKey: qk.profile,
    queryFn: () => getProfile(),
    staleTime: STALE_TIME.profile,
    refetchInterval: false as const,
    refetchOnWindowFocus: true,
    refetchIntervalInBackground: false,
    retry: shouldRetryQuery,
    enabled,
  }
}

/** Options for `qk.inventory` (GET `/inventory/export`). */
export function inventoryQueryOptions(enabled: boolean) {
  return {
    queryKey: qk.inventory,
    queryFn: () => getInventory(),
    staleTime: STALE_TIME.inventory,
    refetchInterval: false as const,
    refetchOnWindowFocus: true,
    refetchIntervalInBackground: false,
    retry: shouldRetryQuery,
    enabled,
  }
}

/** Options for `qk.market` (GET `/market/export`). */
export function marketQueryOptions(enabled: boolean, active: boolean) {
  return {
    queryKey: qk.market,
    queryFn: () => getMarket(),
    staleTime: STALE_TIME.market,
    refetchInterval: () => marketRefetchInterval(active),
    refetchOnWindowFocus: true,
    refetchIntervalInBackground: false,
    retry: shouldRetryQuery,
    enabled,
  }
}

/** Options for `qk.mixers` (GET `/mixers`). */
export function mixersQueryOptions(enabled: boolean) {
  return {
    queryKey: qk.mixers,
    queryFn: fetchMixersAndSyncClock,
    staleTime: STALE_TIME.mixers,
    refetchInterval: (query: { state: { data?: MixersResponse } }) =>
      mixersRefetchInterval(query.state.data),
    refetchOnWindowFocus: true,
    refetchIntervalInBackground: false,
    retry: shouldRetryQuery,
    enabled,
  }
}

/** Options for `qk.mixes` (GET `/mixer`). */
export function mixesQueryOptions(enabled: boolean) {
  return {
    queryKey: qk.mixes,
    queryFn: fetchMixesAndSyncClock,
    staleTime: STALE_TIME.mixes,
    refetchInterval: (query: { state: { data?: NormalizedMixesResponse } }) =>
      mixesRefetchInterval(query.state.data),
    refetchOnWindowFocus: true,
    refetchIntervalInBackground: false,
    retry: shouldRetryQuery,
    enabled,
  }
}

/** Options for `qk.robotEvents` (GET `/robot-events`). */
export function robotEventsQueryOptions(enabled: boolean, visible: boolean) {
  return {
    queryKey: qk.robotEvents,
    queryFn: () => getRobotEvents(),
    staleTime: STALE_TIME.robotEvents,
    refetchInterval: () => robotEventsRefetchInterval(visible),
    refetchOnWindowFocus: true,
    refetchIntervalInBackground: false,
    retry: shouldRetryQuery,
    enabled,
  }
}

// ---------------------------------------------------------------------------
// Hooks
// ---------------------------------------------------------------------------

/** `GET /user/profile` — banner, chest balance, purse lines. */
export function useProfile(options: AuthQueryOptions = {}) {
  const isAuthenticated = useAuthStore(selectIsAuthenticated)
  return useQuery(
    profileQueryOptions(isAuthenticated && options.enabled !== false)
  )
}

/** `GET /inventory/export` — shelves, slots and the aggregate list. */
export function useInventory(options: AuthQueryOptions = {}) {
  const isAuthenticated = useAuthStore(selectIsAuthenticated)
  return useQuery(
    inventoryQueryOptions(isAuthenticated && options.enabled !== false)
  )
}

/** `GET /market/export` — stall listings; polls every 20 s while open. */
export function useMarket(options: MarketQueryOptions = {}) {
  const isAuthenticated = useAuthStore(selectIsAuthenticated)
  return useQuery(
    marketQueryOptions(
      isAuthenticated && options.enabled !== false,
      options.active === true
    )
  )
}

/** `GET /mixers` — four mixer slots; polls every 5 s while a brew is mixing. */
export function useMixers(options: AuthQueryOptions = {}) {
  const isAuthenticated = useAuthStore(selectIsAuthenticated)
  return useQuery(
    mixersQueryOptions(isAuthenticated && options.enabled !== false)
  )
}

/** `GET /mixer` — every mix row (named, unnamed and legacy). */
export function useMixes(options: AuthQueryOptions = {}) {
  const isAuthenticated = useAuthStore(selectIsAuthenticated)
  return useQuery(
    mixesQueryOptions(isAuthenticated && options.enabled !== false)
  )
}

/**
 * `GET /robot-events` — unacknowledged seller notices, ordered by id asc.
 * Polls at `env.robotPollMs` (≥ 5 s) while visible, refetches on focus /
 * visibility and is invalidated by `useBuyMarket` (§5.6).
 */
export function useRobotEvents(options: RobotEventsQueryOptions = {}) {
  const isAuthenticated = useAuthStore(selectIsAuthenticated)
  return useQuery(
    robotEventsQueryOptions(
      isAuthenticated && options.enabled !== false,
      options.visible !== false
    )
  )
}
