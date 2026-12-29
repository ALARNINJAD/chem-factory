/**
 * Error model of the API layer.
 *
 * - `ApiError` — the server answered with a non-2xx status (or a malformed
 *   2xx body). Carries the HTTP status, the backend error name (`code`, e.g.
 *   `"insufficient balance"`), a safe `serverMessage` and optional extra
 *   envelope fields (`details`). Raw codes/statuses are for logic only — the
 *   UI copy comes from `api/errorCopy.ts`.
 * - `NetworkError` — fetch never produced a usable response: offline, DNS,
 *   CORS, abort or timeout. `status` is always `0`.
 */

import type { ErrorEnvelope } from "./types"

/** Code used when the body has no usable `{error, message}` envelope. */
export const FALLBACK_ERROR_CODE = "unexpected error"

/** Code used when a 2xx body could not be parsed as JSON. */
export const INVALID_RESPONSE_CODE = "invalid response"

const MAX_PLAIN_MESSAGE_LENGTH = 200

/** Why a request produced no usable response. */
export type NetworkErrorKind = "network" | "timeout" | "aborted"

/** A structured backend error. */
export class ApiError extends Error {
  /** HTTP status of the response. */
  readonly status: number
  /** Backend error name (`error` field), or a local fallback code. */
  readonly code: string
  /** Human-readable message from the server, or a safe local fallback. */
  readonly serverMessage: string
  /** Extra fields of the error envelope (if the server sent any). */
  readonly details?: unknown

  constructor(
    status: number,
    code: string,
    serverMessage = "",
    details?: unknown
  ) {
    super(serverMessage || code || `Request failed with status ${status}`)
    this.name = "ApiError"
    this.status = status
    this.code = code
    this.serverMessage = serverMessage
    if (details !== undefined) this.details = details
  }
}

const NETWORK_ERROR_MESSAGES: Record<NetworkErrorKind, string> = {
  network: "Network request failed",
  timeout: "Request timed out",
  aborted: "Request was aborted",
}

/** The request never produced a usable HTTP response. */
export class NetworkError extends Error {
  /** Always `0`: there is no HTTP status. */
  readonly status = 0
  readonly kind: NetworkErrorKind

  constructor(
    kind: NetworkErrorKind = "network",
    message?: string,
    cause?: unknown
  ) {
    super(
      message ?? NETWORK_ERROR_MESSAGES[kind],
      cause === undefined ? undefined : { cause }
    )
    this.name = "NetworkError"
    this.kind = kind
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

/** True for an `ApiError` instance (also across duplicated module copies). */
export function isApiError(error: unknown): error is ApiError {
  if (error instanceof ApiError) return true
  if (!(error instanceof Error) || error.name !== "ApiError") return false
  const candidate = error as unknown as Record<string, unknown>
  return (
    typeof candidate.status === "number" &&
    typeof candidate.code === "string" &&
    typeof candidate.serverMessage === "string"
  )
}

/** True for a `NetworkError` instance (also across duplicated module copies). */
export function isNetworkError(error: unknown): error is NetworkError {
  if (error instanceof NetworkError) return true
  if (!(error instanceof Error) || error.name !== "NetworkError") return false
  const candidate = error as unknown as Record<string, unknown>
  return (
    candidate.status === 0 &&
    (candidate.kind === "network" ||
      candidate.kind === "timeout" ||
      candidate.kind === "aborted")
  )
}

/** True when `error` looks like a fetch/DOM abort (`name === "AbortError"`). */
export function isAbortError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    (error as { name?: unknown }).name === "AbortError"
  )
}

/** Safe, generic server message for a status when the body gives none. */
function fallbackMessage(status: number): string {
  if (status === 400) return "The request could not be processed."
  if (status === 401) return "Your session has expired. Please sign in again."
  if (status === 403) return "You do not have access to that."
  if (status === 404) return "That could not be found."
  if (status === 409) return "That action conflicts with the current state."
  if (status === 429) return "Too many requests. Please try again shortly."
  if (status >= 500) return "The server ran into a problem. Please try again."
  return "The request failed."
}

function collapseWhitespace(value: string): string {
  return value.replace(/\s+/g, " ").trim()
}

/** Detects HTML/XML markup so proxy error pages never reach the UI. */
function looksLikeHtml(value: string): boolean {
  return /<\/?[a-z!][^>]*>/i.test(value)
}

/**
 * Cleans a server-provided message: collapses whitespace, drops HTML and
 * caps the length. Returns `""` when nothing safe remains.
 */
function sanitizeMessage(value: string): string {
  const collapsed = collapseWhitespace(value)
  if (collapsed === "" || looksLikeHtml(collapsed)) return ""
  return collapsed.slice(0, MAX_PLAIN_MESSAGE_LENGTH)
}

function pickDetails(envelope: Record<string, unknown>): unknown | undefined {
  const extras: Record<string, unknown> = {}
  let hasExtras = false
  for (const [key, value] of Object.entries(envelope)) {
    if (key === "error" || key === "message") continue
    extras[key] = value
    hasExtras = true
  }
  return hasExtras ? extras : undefined
}

export interface ParsedApiError {
  code: string
  message: string
  details?: unknown
}

/**
 * Turns a non-2xx response body into `{code, message, details}`:
 *
 * - JSON object with a non-empty string `error`: `code = error`,
 *   `message` = sanitized string `message` (`""` when absent), plus any extra
 *   envelope fields as `details`.
 * - Plain text (not JSON, not HTML): `code = "unexpected error"`,
 *   `message` = sanitized text (collapsed, capped at 200 chars).
 * - Anything else (empty, HTML, JSON without `error`, scalars): fallback
 *   code `"unexpected error"` and a generic message chosen by status.
 */
export function parseApiError(status: number, rawBody: string): ParsedApiError {
  const fallback = fallbackMessage(status)
  const raw = typeof rawBody === "string" ? rawBody : ""
  const trimmed = raw.trim()

  if (trimmed !== "") {
    let parsed: unknown
    let isJson = true
    try {
      parsed = JSON.parse(trimmed)
    } catch {
      isJson = false
    }

    if (isJson) {
      if (isRecord(parsed)) {
        const code = typeof parsed.error === "string" ? parsed.error.trim() : ""
        if (code !== "") {
          const message =
            typeof parsed.message === "string"
              ? sanitizeMessage(parsed.message)
              : ""
          const details = pickDetails(parsed)
          return details === undefined
            ? { code, message }
            : { code, message, details }
        }
      }
      return { code: FALLBACK_ERROR_CODE, message: fallback }
    }

    const plain = sanitizeMessage(trimmed)
    if (plain !== "") return { code: FALLBACK_ERROR_CODE, message: plain }
  }

  return { code: FALLBACK_ERROR_CODE, message: fallback }
}

/** Re-exported for callers that only import from the error module. */
export type { ErrorEnvelope }
