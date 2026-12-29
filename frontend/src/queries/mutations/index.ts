/**
 * Public surface of the mutation layer (design `04` §5.6): every mutation
 * hook, the invalidation map (`MUTATION_INVALIDATIONS`) and the pure cache
 * helpers used by the hooks.
 *
 * Hooks never show toasts, announce, navigate, record discoveries or touch
 * the game store — callers own that UI wiring, error copy (§12.2) and the
 * unknown-outcome resync helper (§12.3).
 */

export * from "./invalidation"
export * from "./session"
export * from "./inventory"
export * from "./market"
export * from "./mixers"
export * from "./mixer"
export * from "./social"
