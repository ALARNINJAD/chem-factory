/**
 * Query keys for every server-owned resource (design `04` §5.5, §5.6).
 *
 * Each resource has one stable, single-segment root key. Mutation hooks
 * invalidate a whole resource with `invalidateQueries({ queryKey: qk.x })`
 * (the invalidation table in §5.6) and the query hooks in `./queries` read
 * their cache entry with the very same arrays. Because the keys are flat
 * roots, an invalidation matches the resource query and nothing else.
 *
 * `as const` keeps each key readonly and literal-typed, so keys can be passed
 * straight to TanStack Query without widening to `string[]`.
 */

export const qk = {
  profile: ["profile"],
  inventory: ["inventory"],
  market: ["market"],
  mixers: ["mixers"],
  mixes: ["mixes"],
  robotEvents: ["robot-events"],
} as const

/** Name of one server resource ("profile" | "inventory" | …). */
export type QueryResource = keyof typeof qk

/** A root query key (`readonly ["profile"]`, …). */
export type QueryKey = (typeof qk)[QueryResource]

/**
 * All six root keys, for the flows that refresh everything at once: the
 * offline "Try again" action and the unknown-outcome resync (§12.3).
 */
export const allQueryKeys: readonly QueryKey[] = [
  qk.profile,
  qk.inventory,
  qk.market,
  qk.mixers,
  qk.mixes,
  qk.robotEvents,
]
