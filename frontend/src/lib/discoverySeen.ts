/**
 * Session-scoped "already seen" tracking for discovery entries, used to flash
 * newly discovered entries once when the discoveries board/card opens.
 *
 * Stored in `sessionStorage` (survives in-tab refreshes, resets per tab) and
 * seeded on the first load of the discoveries list so entries the player
 * already knew never flash as "new". Never throws: when storage is blocked
 * the state lives in memory for the tab's lifetime.
 */
import { storageKey } from "./storage"

export const DISCOVERY_SEEN_STORAGE_KEY = storageKey("discoverySeen", 1)

export interface DiscoverySeenState {
  readonly seeded: boolean
  readonly seen: readonly number[]
}

const EMPTY: DiscoverySeenState = { seeded: false, seen: [] }

let memoryState: DiscoverySeenState = EMPTY

function getSessionStorage(): Storage | null {
  try {
    return globalThis.sessionStorage ?? null
  } catch {
    return null
  }
}

function uniqueSorted(ids: readonly number[]): number[] {
  const unique = new Set<number>()
  for (const id of ids) {
    if (typeof id === "number" && Number.isFinite(id)) unique.add(id)
  }
  return [...unique].sort((a, b) => a - b)
}

function sanitize(value: unknown): DiscoverySeenState {
  if (typeof value !== "object" || value === null) return EMPTY
  const record = value as { seeded?: unknown; seen?: unknown }
  const seen = Array.isArray(record.seen) ? uniqueSorted(record.seen) : []
  return { seeded: record.seeded === true, seen }
}

/** Reads the current state (`{ seeded: false, seen: [] }` when absent/corrupt). */
export function readDiscoverySeen(): DiscoverySeenState {
  const storage = getSessionStorage()
  if (!storage) return memoryState
  let raw: string | null
  try {
    raw = storage.getItem(DISCOVERY_SEEN_STORAGE_KEY)
  } catch {
    return memoryState
  }
  if (raw === null) {
    memoryState = EMPTY
    return memoryState
  }
  try {
    memoryState = sanitize(JSON.parse(raw))
  } catch {
    memoryState = EMPTY
  }
  return memoryState
}

/** Writes the state to `sessionStorage` and memory (never throws). */
export function writeDiscoverySeen(state: DiscoverySeenState): void {
  const next = sanitize(state)
  memoryState = next
  const storage = getSessionStorage()
  if (!storage) return
  try {
    storage.setItem(DISCOVERY_SEEN_STORAGE_KEY, JSON.stringify(next))
  } catch {
    /* keep the in-memory copy */
  }
}

/** Seeds the seen-set once with the entries already known at first load. */
export function seedIfUnseeded(ids: readonly number[]): void {
  if (readDiscoverySeen().seeded) return
  writeDiscoverySeen({ seeded: true, seen: uniqueSorted(ids) })
}

/** Ids not in the seen-set (does not write). */
export function unseenDiscoveryIds(ids: readonly number[]): number[] {
  const seen = new Set(readDiscoverySeen().seen)
  return uniqueSorted(ids).filter((id) => !seen.has(id))
}

/** Adds ids to the seen-set and persists the union. */
export function markDiscoveriesSeen(ids: readonly number[]): void {
  const current = readDiscoverySeen()
  writeDiscoverySeen({
    seeded: true,
    seen: uniqueSorted([...current.seen, ...ids]),
  })
}

/** Removes the stored state and resets memory (tests). */
export function clearDiscoverySeen(): void {
  memoryState = EMPTY
  const storage = getSessionStorage()
  if (!storage) return
  try {
    storage.removeItem(DISCOVERY_SEEN_STORAGE_KEY)
  } catch {
    /* ignore */
  }
}
