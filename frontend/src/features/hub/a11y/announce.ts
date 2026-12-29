/**
 * Single polite live-region announcer (design 04 §8.3, UX §5 "Live
 * announcements").
 *
 * `LiveRegion` mounts once in the hub shell and subscribes here; any module
 * (shell effects, drop intent, robot cue, level-up watcher) calls
 * `announce(text)` for non-toast events. Toasts keep their own Base UI live
 * region and must never be duplicated through `announce`.
 */

export type AnnounceListener = (message: string) => void

const listeners = new Set<AnnounceListener>()
let sequence = 0

/** Normalises whitespace and drops empty announcements. */
export function normalizeAnnouncement(message: unknown): string {
  if (typeof message !== "string") return ""
  return message.replace(/\s+/g, " ").trim()
}

/**
 * Sends one polite announcement to the mounted live region. Returns `false`
 * when the message was empty / not a string. Safe with no mounted region.
 */
export function announce(message: string): boolean {
  const text = normalizeAnnouncement(message)
  if (text === "") return false
  sequence += 1
  for (const listener of [...listeners]) listener(text)
  return true
}

/** Subscribes a live region to announcements; returns the unsubscribe fn. */
export function subscribeAnnounce(listener: AnnounceListener): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** Current announcement sequence (monotonic; test helper). */
export function announceSequence(): number {
  return sequence
}

/** Test helper: forget subscribers (call in `afterEach`). */
export function resetAnnounceForTests(): void {
  listeners.clear()
  sequence = 0
}
