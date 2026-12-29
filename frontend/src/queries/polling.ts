/**
 * Polling rules for the gameplay queries (design `04` §5.5, §10.3, §12.1,
 * §15). Pure functions with no React or query-client dependencies, shared by
 * the hooks in `./queries` and the unit tests.
 *
 * Rules:
 * - mixers / mixes: every 5 s only while at least one brew is still in
 *   progress (`hasActiveMixing`). "In progress" means the server still reports
 *   `status: 'mixing'` on a mixer (this includes the locally derived
 *   *finishing* state, §12.1) or `remaining_seconds > 0` on a mix row. Ready
 *   brews and idle mixers stop polling; focus refetch and the clock-sync
 *   invalidations reconcile any remaining cross-tab drift.
 * - market: every 20 s while a Market layer is open (`active`), otherwise off.
 * - robot events: `max(5000, env.robotPollMs)` while the hub is visible
 *   (`visible`), otherwise off.
 * - Hidden tabs never poll: the hooks keep
 *   `refetchIntervalInBackground: false`, so TanStack Query pauses any
 *   interval while `document.visibilityState === 'hidden'`.
 */

import type { MixesResponse, MixersResponse } from "@/api/types"
import { env } from "@/lib/env"

/** Poll cadence for mixers / mixes while something is brewing. */
export const MIXER_POLL_MS = 5_000
/** Poll cadence for the market while a Market layer is open. */
export const MARKET_POLL_MS = 20_000
/** Lower bound for the robot-events poll, even if `VITE_ROBOT_POLL_MS` is smaller. */
export const ROBOT_POLL_MIN_MS = 5_000

/** `false` disables polling; a number is the delay in ms until the next refetch. */
export type PollInterval = number | false

/** `true` when any mixer slot has an active mix the server still calls `mixing`. */
export function hasActiveMixing(
  data: Pick<MixersResponse, "mixers"> | null | undefined
): boolean {
  const mixers = data?.mixers
  if (!Array.isArray(mixers)) return false
  return mixers.some((mixer) => mixer?.active_mix?.status === "mixing")
}

/**
 * `true` when any mix row is still in progress. `GET /mixer` reports
 * `remaining_seconds: 0` once a brew is ready, so a positive value marks an
 * unfinished brew (including legacy brews that occupy no mixer).
 */
export function hasActiveMixingInMixes(
  data: Pick<MixesResponse, "mixes"> | null | undefined
): boolean {
  const mixes = data?.mixes
  if (!Array.isArray(mixes)) return false
  return mixes.some(
    (mix) =>
      typeof mix?.remaining_seconds === "number" && mix.remaining_seconds > 0
  )
}

/** `refetchInterval` decision for the mixers query. */
export function mixersRefetchInterval(
  data: Pick<MixersResponse, "mixers"> | null | undefined
): PollInterval {
  return hasActiveMixing(data) ? MIXER_POLL_MS : false
}

/** `refetchInterval` decision for the mixes query (same rule as mixers). */
export function mixesRefetchInterval(
  data: Pick<MixesResponse, "mixes"> | null | undefined
): PollInterval {
  return hasActiveMixingInMixes(data) ? MIXER_POLL_MS : false
}

/** `refetchInterval` decision for the market query. */
export function marketRefetchInterval(active: boolean): PollInterval {
  return active ? MARKET_POLL_MS : false
}

/**
 * Robot-events poll delay in ms: `max(5000, env.robotPollMs)`. `pollMs` is
 * injectable for tests; non-finite values fall back to the 5 s floor.
 */
export function robotEventsPollMs(pollMs: number = env.robotPollMs): number {
  if (typeof pollMs !== "number" || !Number.isFinite(pollMs)) {
    return ROBOT_POLL_MIN_MS
  }
  return Math.max(ROBOT_POLL_MIN_MS, pollMs)
}

/** `refetchInterval` decision for the robot-events query. */
export function robotEventsRefetchInterval(
  visible: boolean,
  pollMs: number = env.robotPollMs
): PollInterval {
  return visible ? robotEventsPollMs(pollMs) : false
}
