/**
 * Server clock synchronisation helpers (design 04 §5.4, F10).
 *
 * Every gameplay countdown is derived from a server `ready_at` timestamp
 * against `serverNow()` (= client clock + `offsetMs`). The offset is learned
 * from two sources:
 *
 * 1. The HTTP `Date` response header (`observeHttpDate`): `offset = Date.parse(header) - Date.now()`.
 *    Ignored when `null`/unreadable/invalid. The header has 1 s resolution.
 * 2. Mixer payload samples (`observeMixerClocks`): for every `active_mix` with
 *    `remaining_seconds > 0`, `serverNow ≈ Date.parse(ready_at) − remaining_seconds·1000 + 500`.
 *    The median of the samples in one response sets `offsetMs` only when it
 *    differs by more than 1500 ms from the current offset. This is the
 *    fallback when the `Date` header is unreadable cross-origin (C18).
 *
 * The module holds a single piece of module-level state, `offsetMs` (initially
 * 0, i.e. the client clock is trusted until a sync arrives). Between syncs
 * `serverNow()` advances 1:1 with the client clock, so countdowns are
 * monotonic and never depend on frame counts or timers; every helper that
 * derives a remaining time clamps at 0. Each new observation re-anchors the
 * offset, so a backwards client-clock jump self-heals on the next response.
 * `resetClock()` restores the fallback 0 (called on logout).
 *
 * Pure TypeScript: no React/Three/DOM imports. Functions that read the client
 * clock accept an optional `nowMs` / injectable client time for tests.
 */

/** Bias added to each mixer payload sample (half of the server's 1 s granularity). */
export const MIXER_SAMPLE_BIAS_MS = 500

/** Offset change (ms) a mixer-payload estimate must strictly exceed to replace the offset. */
export const MIXER_OFFSET_THRESHOLD_MS = 1500

/** The parts of `active_mix` needed for a clock sample. */
export interface ClockSample {
  ready_at: string
  remaining_seconds: number
}

/**
 * Minimal structural shape of a mixer state. `MixerState[]` from
 * `api/types.ts` (and test fixtures) satisfy it without importing the API
 * layer, keeping this module dependency-free.
 */
export interface MixerClockSource {
  active_mix: ClockSample | null
}

/** Anything carrying a server `ready_at` timestamp (`ActiveMix` and `Mix` both qualify). */
export interface ReadyAtLike {
  ready_at: string
}

let offsetMs = 0

/** Current learned offset in ms (`serverTime - clientTime`). Starts at 0. */
export function serverOffsetMs(): number {
  return offsetMs
}

/**
 * Current server time in epoch ms: `clientNow + offsetMs`.
 * `nowMs` defaults to `Date.now()`; tests may inject the client clock.
 */
export function serverNow(nowMs: number = Date.now()): number {
  return nowMs + offsetMs
}

/** Restores the fallback offset 0 (logout / session expiry). */
export function resetClock(): void {
  offsetMs = 0
}

/**
 * Learns the offset from an HTTP `Date` header: `offset = Date.parse(header) - clientNow`.
 * `null`, blank or unparseable values are ignored and leave the offset untouched.
 * Note: the header has 1 s resolution, so the learned offset is accurate to <1 s.
 */
export function observeHttpDate(
  header: string | null | undefined,
  nowMs: number = Date.now()
): void {
  if (typeof header !== "string") return
  const trimmed = header.trim()
  if (trimmed === "") return
  const serverMs = Date.parse(trimmed)
  if (!Number.isFinite(serverMs) || !Number.isFinite(nowMs)) return
  offsetMs = serverMs - nowMs
}

/**
 * Descriptive alias of {@link observeHttpDate} for callers that prefer an
 * imperative name. The API wrapper (`api/http.ts`, §5.2) calls
 * `observeHttpDate(res.headers.get('Date'))` on every response.
 */
export const setServerDateHeader = observeHttpDate

/** Estimates server "now" from one `(ready_at, remaining_seconds)` sample, or null if unusable. */
function estimateServerTime(readyAtValue: unknown, remainingSeconds: unknown): number | null {
  if (typeof readyAtValue !== "string") return null
  if (typeof remainingSeconds !== "number" || !Number.isFinite(remainingSeconds)) return null
  if (remainingSeconds <= 0) return null
  const readyMs = Date.parse(readyAtValue)
  if (!Number.isFinite(readyMs)) return null
  return readyMs - remainingSeconds * 1000 + MIXER_SAMPLE_BIAS_MS
}

/** Median of an ascending-sorted list (mean of the two middle values when even). */
function median(sorted: readonly number[]): number | null {
  const count = sorted.length
  if (count === 0) return null
  const mid = Math.floor(count / 2)
  if (count % 2 === 1) return sorted[mid]
  return (sorted[mid - 1] + sorted[mid]) / 2
}

/** Applies a server-time estimate to the offset when it moves by more than the threshold. */
function applyServerEstimate(estimateMs: number | null, nowMs: number): void {
  if (estimateMs === null || !Number.isFinite(estimateMs) || !Number.isFinite(nowMs)) return
  const candidate = estimateMs - nowMs
  if (!Number.isFinite(candidate)) return
  if (Math.abs(candidate - offsetMs) > MIXER_OFFSET_THRESHOLD_MS) {
    offsetMs = candidate
  }
}

/**
 * Samples the server clock from a mixers response (§5.4).
 *
 * For every mixer whose `active_mix` has a finite `remaining_seconds > 0` and a
 * parseable `ready_at`, one estimate is taken:
 * `Date.parse(ready_at) − remaining_seconds·1000 + 500`.
 * The median of those samples (per response) becomes the new offset against
 * the single `nowMs` reading used for the response, but only when it differs
 * by strictly more than 1500 ms from the current offset. Mixers without an
 * active, non-expired mix or with malformed fields are skipped.
 */
export function observeMixerClocks(
  mixers: readonly MixerClockSource[] | null | undefined,
  nowMs: number = Date.now()
): void {
  if (!Array.isArray(mixers) || !Number.isFinite(nowMs)) return
  const samples: number[] = []
  for (const mixer of mixers) {
    const active = mixer?.active_mix
    const estimate = estimateServerTime(active?.ready_at, active?.remaining_seconds)
    if (estimate !== null) samples.push(estimate)
  }
  samples.sort((a, b) => a - b)
  applyServerEstimate(median(samples), nowMs)
}

/**
 * Single-sample variant of {@link observeMixerClocks} for endpoints that return
 * one mix with `ready_at` + `remaining_seconds` (`POST /mixer/check`,
 * `POST /mixer`, ...). Same rules: `remaining_seconds > 0` only, +500 ms bias,
 * applied only when the offset moves by more than 1500 ms.
 */
export function observeReadyAt(
  readyAtValue: string,
  remainingSeconds: number,
  nowMs: number = Date.now()
): void {
  if (!Number.isFinite(nowMs)) return
  applyServerEstimate(estimateServerTime(readyAtValue, remainingSeconds), nowMs)
}

/** `readyAt(mix | active_mix) = Date.parse(ready_at)` (epoch ms; `NaN` when unparseable). */
export function readyAt(mix: ReadyAtLike | null | undefined): number {
  const raw = mix?.ready_at
  return typeof raw === "string" ? Date.parse(raw) : Number.NaN
}

/**
 * Milliseconds until `readyAtValue` (ISO string or epoch ms), clamped at 0.
 * `nowMs` defaults to `serverNow()`. Invalid dates yield 0 so a broken payload
 * can never produce a negative or `NaN` countdown.
 */
export function remainingMs(
  readyAtValue: string | number,
  nowMs: number = serverNow()
): number {
  const readyMs = typeof readyAtValue === "number" ? readyAtValue : Date.parse(readyAtValue)
  if (!Number.isFinite(readyMs) || !Number.isFinite(nowMs)) return 0
  const diff = readyMs - nowMs
  return diff > 0 ? diff : 0
}

/**
 * Whole seconds still remaining, rounded up like the `MIXING mm:ss` plate
 * (`ceil(remainingMs / 1000)`), clamped at 0. Invalid dates yield 0.
 */
export function remainingSecondsFromReadyAt(
  readyAtValue: string | number,
  nowMs: number = serverNow()
): number {
  const ms = remainingMs(readyAtValue, nowMs)
  return ms <= 0 ? 0 : Math.ceil(ms / 1000)
}

/**
 * Formats a countdown from seconds remaining as `mm:ss` (minutes are never
 * truncated: 3600 s → `60:00`). Fractional seconds round up, so 0.2 s still
 * reads `00:01`; zero, negative and non-finite inputs read `00:00`.
 */
export function formatCountdown(seconds: number): string {
  const totalSeconds = Number.isFinite(seconds) && seconds > 0 ? Math.ceil(seconds) : 0
  const minutes = Math.floor(totalSeconds / 60)
  const secs = totalSeconds % 60
  return `${String(minutes).padStart(2, "0")}:${String(secs).padStart(2, "0")}`
}
