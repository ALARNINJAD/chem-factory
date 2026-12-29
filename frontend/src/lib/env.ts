/**
 * Runtime configuration read from Vite env vars (`import.meta.env`).
 *
 * `env` exposes live getters, so values are resolved on access: tests can use
 * `vi.stubEnv(...)`, and no module-load ordering matters for consumers.
 */

export const DEFAULT_ASSET_BASE_URL =
  "http://localhost:9000/chem-factory-assets"
export const DEFAULT_ROBOT_POLL_MS = 15_000

function asTrimmedString(raw: unknown): string {
  return typeof raw === "string" ? raw.trim() : ""
}

/** Removes any trailing `/` characters (`"http://x///"` -> `"http://x"`). */
export function stripTrailingSlashes(value: string): string {
  return value.replace(/\/+$/, "")
}

/**
 * Parses a strictly positive, safe integer from a string or number.
 * Anything else — empty, `"0"`, negative, decimals, `"15s"`, `"1e3"` — yields
 * `fallback`.
 */
export function parsePositiveInt(raw: unknown, fallback: number): number {
  if (typeof raw === "number") {
    return Number.isSafeInteger(raw) && raw > 0 ? raw : fallback
  }
  if (typeof raw !== "string") return fallback
  const trimmed = raw.trim()
  if (!/^\d+$/.test(trimmed)) return fallback
  const parsed = Number(trimmed)
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : fallback
}

/** API origin without a trailing slash; empty input means same-origin `""`. */
export function resolveApiBaseUrl(raw: unknown): string {
  return stripTrailingSlashes(asTrimmedString(raw))
}

/** Asset bucket base URL without a trailing slash; empty input uses the default. */
export function resolveAssetBaseUrl(raw: unknown): string {
  const value = stripTrailingSlashes(asTrimmedString(raw))
  return value === "" ? DEFAULT_ASSET_BASE_URL : value
}

/** Robot event poll interval in ms; invalid or non-positive input uses 15000. */
export function resolveRobotPollMs(raw: unknown): number {
  return parsePositiveInt(raw, DEFAULT_ROBOT_POLL_MS)
}

export const env = {
  /** Origin for `/api` requests. `""` = same-origin (Vite dev proxy to :8090). */
  get apiBaseUrl(): string {
    return resolveApiBaseUrl(import.meta.env?.VITE_API_BASE_URL)
  },
  /** MinIO asset bucket base URL, no trailing slash. */
  get assetBaseUrl(): string {
    return resolveAssetBaseUrl(import.meta.env?.VITE_ASSET_BASE_URL)
  },
  /** Robot event polling interval in milliseconds. */
  get robotPollMs(): number {
    return resolveRobotPollMs(import.meta.env?.VITE_ROBOT_POLL_MS)
  },
} as const
