/**
 * Client-side (unverified) JWT payload helpers.
 *
 * The token is issued by the backend with claims `username`, `user_id` and
 * `exp` (unix seconds). The client only decodes the payload to show the
 * username and schedule expiry — it NEVER verifies the signature and never
 * treats these claims as proof of identity. The server stays the only
 * authority: every protected request sends the raw token and a 401 clears the
 * session. No external libraries; works in browsers, jsdom and Node 18+.
 */

/** Subset of the JWT payload claims the frontend uses. */
export interface JwtPayload {
  /** Display name (`username` claim); non-empty string. */
  username: string
  /** Numeric user id (`user_id` claim); positive safe integer. */
  userId: number
  /** Expiry as unix seconds (`exp` claim); finite number > 0. */
  exp: number
}

/** Largest delay `setTimeout` accepts without overflowing (2^31 − 1 ms). */
export const MAX_TIMEOUT_MS = 2_147_483_647

/** Base64url body (no padding) followed by at most two `=` characters. */
const BASE64URL_SEGMENT = /^([A-Za-z0-9_-]+)(={0,2})$/

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

/** Strict base64url → bytes. Rejects foreign alphabets, bad length, bad padding. */
function decodeBase64Url(segment: string): Uint8Array | null {
  const match = BASE64URL_SEGMENT.exec(segment)
  if (!match) return null
  const body = match[1] ?? ""
  const padding = match[2] ?? ""
  const remainder = body.length % 4
  if (remainder === 1) return null
  const needed = remainder === 0 ? 0 : 4 - remainder
  // Unpadded base64url (the JWT spec) or padding that is exactly right.
  if (padding.length !== 0 && padding.length !== needed) return null

  const standard = body.replace(/-/g, "+").replace(/_/g, "/")
  const padded = standard + "=".repeat(needed)
  try {
    const binary = atob(padded)
    const bytes = new Uint8Array(binary.length)
    for (let index = 0; index < binary.length; index += 1) {
      bytes[index] = binary.charCodeAt(index)
    }
    return bytes
  } catch {
    return null
  }
}

/** Decodes a base64url JSON object segment; `null` on any failure. */
function decodeJsonSegment(segment: string): Record<string, unknown> | null {
  const bytes = decodeBase64Url(segment)
  if (!bytes) return null
  let text: string
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes)
  } catch {
    return null
  }
  try {
    const value: unknown = JSON.parse(text)
    return isRecord(value) ? value : null
  } catch {
    return null
  }
}

/**
 * Validates the three-part JWT shape and returns the decoded payload claims.
 * The header must be a base64url JSON object and the signature segment must
 * be non-empty, but neither the header contents nor the signature are trusted.
 */
function readClaims(token: unknown): Record<string, unknown> | null {
  if (typeof token !== "string") return null
  const parts = token.split(".")
  if (parts.length !== 3) return null
  const [header, payload, signature] = parts
  if (!header || !payload || !signature) return null
  if (decodeJsonSegment(header) === null) return null
  return decodeJsonSegment(payload)
}

function readExpSeconds(claims: Record<string, unknown>): number | null {
  const exp = claims.exp
  if (typeof exp !== "number" || !Number.isFinite(exp) || exp <= 0) return null
  return exp
}

/**
 * Decodes the payload of a JWT into `{ username, userId, exp }`
 * (`userId` is mapped from the wire claim `user_id`; `exp` stays in seconds).
 * Returns `null` for anything missing, malformed or with invalid claims:
 * non-string token, wrong segment count, empty segments, non-base64url
 * segments, invalid UTF-8, non-JSON or non-object segments, or a payload
 * without a non-empty `username`, a positive integer `user_id` and a
 * finite positive `exp`. Signature is intentionally not verified.
 */
export function decodeJwtPayload(token: unknown): JwtPayload | null {
  const claims = readClaims(token)
  if (!claims) return null

  const { username, user_id: userId } = claims
  if (typeof username !== "string" || username.length === 0) return null
  if (typeof userId !== "number" || !Number.isSafeInteger(userId)) return null
  if (userId <= 0) return null

  const exp = readExpSeconds(claims)
  if (exp === null) return null

  return { username, userId, exp }
}

/**
 * Expiry of `token` in epoch milliseconds (`exp * 1000`).
 * Returns `null` when the token is malformed or `exp` is not a finite
 * number greater than zero.
 */
export function getTokenExpiry(token: unknown): number | null {
  const claims = readClaims(token)
  if (!claims) return null
  const exp = readExpSeconds(claims)
  if (exp === null) return null
  const expMs = exp * 1000
  return Number.isFinite(expMs) ? expMs : null
}

/**
 * `true` when the token is expired, malformed, or has no usable `exp`.
 * A token is expired at the exact boundary (`exp * 1000 <= nowMs`), matching
 * the backend's `VerifyExpiresAt(now, true)`. No clock skew is applied.
 */
export function isTokenExpired(
  token: unknown,
  nowMs: number = Date.now()
): boolean {
  const expMs = getTokenExpiry(token)
  if (expMs === null) return true
  return expMs <= nowMs
}

/**
 * Milliseconds from `nowMs` until `token` expires, clamped at `0`.
 * Malformed tokens or tokens without a usable `exp` return `0`.
 */
export function msUntilExpiry(
  token: unknown,
  nowMs: number = Date.now()
): number {
  const expMs = getTokenExpiry(token)
  if (expMs === null) return 0
  return Math.max(0, expMs - nowMs)
}

/**
 * Clamps a remaining duration to a `setTimeout`-safe delay in
 * `0..maxDelayMs`. Non-finite or non-positive input returns `0`.
 * Expiry timers should re-check `msUntilExpiry` after each chunk fires
 * (design §6.1: chunk at `MAX_TIMEOUT_MS`).
 */
export function timeoutDelay(
  remainingMs: number,
  maxDelayMs: number = MAX_TIMEOUT_MS
): number {
  if (!Number.isFinite(remainingMs) || remainingMs <= 0) return 0
  return Math.min(remainingMs, maxDelayMs)
}
