/**
 * Small, never-throwing JSON helpers around `localStorage`.
 *
 * Keys are namespaced and versioned: `storageKey("session")` ->
 * `"chem-factory.session.v1"`. When storage is unavailable (SSR, privacy
 * mode, quota exceeded, blocked cookies) reads return the fallback and writes
 * return `false` instead of throwing.
 */

export const STORAGE_NAMESPACE = "chem-factory"
export const STORAGE_VERSION = 1

/** Builds a namespaced, versioned storage key. */
export function storageKey(name: string, version: number = STORAGE_VERSION) {
  return `${STORAGE_NAMESPACE}.${name}.v${version}`
}

function getStorage(): Storage | null {
  try {
    if (typeof globalThis === "undefined") return null
    return globalThis.localStorage ?? null
  } catch {
    return null
  }
}

/**
 * Reads and parses a JSON value stored under `key`.
 * Returns `fallback` when the key is missing, storage is unavailable, or the
 * stored value is not valid JSON.
 */
export function readJson<T>(key: string, fallback: T): T {
  const storage = getStorage()
  if (!storage) return fallback
  try {
    const raw = storage.getItem(key)
    if (raw === null) return fallback
    return JSON.parse(raw) as T
  } catch {
    return fallback
  }
}

/**
 * Serializes `value` as JSON and stores it under `key`.
 * Returns `true` on success, `false` when serialization or storage fails.
 */
export function writeJson(key: string, value: unknown): boolean {
  const storage = getStorage()
  if (!storage) return false
  try {
    const raw = JSON.stringify(value)
    if (raw === undefined) return false
    storage.setItem(key, raw)
    return true
  } catch {
    return false
  }
}

/**
 * Removes `key` from storage.
 * Returns `true` on success, `false` when storage is unavailable or fails.
 */
export function removeKey(key: string): boolean {
  const storage = getStorage()
  if (!storage) return false
  try {
    storage.removeItem(key)
    return true
  } catch {
    return false
  }
}
