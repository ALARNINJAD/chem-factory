/**
 * The single HTTP wrapper for the Chem-Factory API (design `04` §5.2).
 *
 * `api<T>(path, options)` builds `${VITE_API_BASE_URL}/api${path}`, sends JSON,
 * attaches `Authorization: Bearer <token>` for authenticated calls, parses
 * JSON responses, maps failures to `ApiError` / `NetworkError`, reports the
 * response `Date` header to the server-clock hook and fires the unauthorized
 * hook once on a protected 401.
 *
 * Wiring (no store imports here, so `api/` stays free of `stores/`):
 *
 * ```ts
 * configureHttp({
 *   getToken: () => useAuthStore.getState().token,   // FE-1a
 *   onUnauthorized: () => { ...redirect to /login?reason=expired }, // FE-1e
 *   onServerDate: observeHttpDate,                   // FE-0d / FE-1c
 * })
 * ```
 *
 * `configureHttp` merges, so each brief can register its own hook in any
 * order; `resetHttpConfig()` clears everything (tests).
 */

import { env } from "../lib/env"
import {
  ApiError,
  INVALID_RESPONSE_CODE,
  NetworkError,
  isAbortError,
  isApiError,
  isNetworkError,
  parseApiError,
} from "./errors"

export type HttpMethod = "GET" | "POST" | "PATCH" | "PUT" | "DELETE"

/** Query values are stringified; `null`/`undefined` entries are omitted. */
export type QueryValue = string | number | boolean | null | undefined
export type QueryParams = Record<string, QueryValue>

/** Called with the raw `Date` response header whenever the server sends one. */
export type ServerDateListener = (dateHeader: string) => void

export interface HttpConfig {
  /** Returns the current session token (or `null`). Read on every request. */
  getToken?: () => string | null | undefined
  /** Called once for a 401 on an authenticated call (not skipped). */
  onUnauthorized?: () => void
  /** Called with the `Date` header of every response that carries one. */
  onServerDate?: ServerDateListener
}

export interface ApiRequestOptions {
  /** Default `"GET"`. */
  method?: HttpMethod
  /** JSON request body. `undefined` means "no body" (no Content-Type sent). */
  body?: unknown
  /** Added to the query string; `null`/`undefined` values are skipped. */
  query?: QueryParams
  /**
   * Send `Authorization: Bearer <token>` when a token exists. Default `true`.
   * Pass `false` for public calls (login, register).
   */
  auth?: boolean
  /**
   * Do not fire `onUnauthorized` on 401. Default `false`. Only relevant when
   * `auth !== false` (login/register already skip via `auth: false`).
   */
  skipAuthRedirect?: boolean
  /** Caller abort signal; preserved and combined with the timeout. */
  signal?: AbortSignal
  /**
   * Per-request timeout in ms. Default `DEFAULT_TIMEOUT_MS`; `0` or `null`
   * disables the timeout. A timeout aborts the request and rejects with
   * `NetworkError` of kind `"timeout"`.
   */
  timeoutMs?: number | null
}

/** Default request timeout (ms). */
export const DEFAULT_TIMEOUT_MS = 30_000

let httpConfig: HttpConfig = {}

/**
 * Registers hooks used by every subsequent `api()` call. Merges with the
 * existing config (pass an explicit `undefined` to clear a single hook).
 */
export function configureHttp(config: HttpConfig): void {
  httpConfig = { ...httpConfig, ...config }
}

/** Removes every registered hook (used by tests and on full teardown). */
export function resetHttpConfig(): void {
  httpConfig = {}
}

function currentConfig(): HttpConfig {
  return httpConfig
}

function resolveTimeoutMs(timeoutMs: number | null | undefined): number {
  if (timeoutMs === undefined) return DEFAULT_TIMEOUT_MS
  if (timeoutMs === null || !Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    return 0
  }
  return timeoutMs
}

function splitOnce(value: string, separator: string): [string, string] {
  const index = value.indexOf(separator)
  if (index === -1) return [value, ""]
  return [value.slice(0, index), value.slice(index + separator.length)]
}

/**
 * Builds `${env.apiBaseUrl}/api${path}` (same-origin `/api` when the base URL
 * is empty) and appends `query`. A query already present in `path` is kept;
 * `query` entries override same-named ones.
 */
export function buildApiUrl(path: string, query?: QueryParams): string {
  const normalizedPath = path.startsWith("/") ? path : `/${path}`
  const [pathname, existingQuery] = splitOnce(normalizedPath, "?")
  const params = new URLSearchParams(existingQuery)
  if (query) {
    for (const [key, value] of Object.entries(query)) {
      if (value === null || value === undefined) continue
      params.set(key, String(value))
    }
  }
  const search = params.toString()
  return `${env.apiBaseUrl}/api${pathname}${search === "" ? "" : `?${search}`}`
}

function readToken(): string | null {
  let token: unknown
  try {
    token = currentConfig().getToken?.()
  } catch {
    return null
  }
  return typeof token === "string" && token.trim() !== "" ? token : null
}

/** Hooks must never break a request or mask its real outcome. */
function runHook(hook: () => void): void {
  try {
    hook()
  } catch {
    return
  }
}

function readDateHeader(response: Response): string | null {
  try {
    if (typeof response.headers?.get !== "function") return null
    return response.headers.get("Date")
  } catch {
    return null
  }
}

function captureServerDate(response: Response): void {
  const header = readDateHeader(response)
  if (header === null || header.trim() === "") return
  runHook(() => currentConfig().onServerDate?.(header))
}

function notifyUnauthorized(): void {
  runHook(() => currentConfig().onUnauthorized?.())
}

function classifyFailure(
  error: unknown,
  timeout: boolean,
  aborted: boolean
): Error {
  if (isApiError(error) || isNetworkError(error)) return error
  if (timeout) return new NetworkError("timeout", undefined, error)
  if (aborted || isAbortError(error)) {
    return new NetworkError("aborted", undefined, error)
  }
  return new NetworkError("network", undefined, error)
}

/**
 * Performs one API request.
 *
 * - `2xx` with JSON body → parsed value; `204`/`205`/empty body → `undefined`.
 * - `2xx` with an unparseable body → `ApiError(status, "invalid response", …)`.
 * - non-`2xx` → `ApiError(status, code, serverMessage, details?)` parsed from
 *   the `{error, message?}` envelope (see `parseApiError`).
 * - `401` on an authenticated call (`auth !== false`) without
 *   `skipAuthRedirect: true` → `onUnauthorized()` is called exactly once
 *   before the `ApiError` is thrown. Login/register pass `auth: false`.
 * - fetch rejection / abort / timeout → `NetworkError` (`status: 0`).
 */
export async function api<T>(
  path: string,
  options: ApiRequestOptions = {}
): Promise<T> {
  const method = options.method ?? "GET"
  const useAuth = options.auth !== false
  const url = buildApiUrl(path, options.query)

  const headers: Record<string, string> = { Accept: "application/json" }
  let body: string | undefined
  if (options.body !== undefined) {
    headers["Content-Type"] = "application/json"
    body = JSON.stringify(options.body)
  }
  if (useAuth) {
    const token = readToken()
    if (token !== null) headers["Authorization"] = `Bearer ${token}`
  }

  const callerSignal = options.signal
  if (callerSignal?.aborted) throw new NetworkError("aborted")

  const controller = new AbortController()
  let timedOut = false
  let callerAborted = false
  const handleCallerAbort = () => {
    callerAborted = true
    controller.abort()
  }
  callerSignal?.addEventListener("abort", handleCallerAbort, { once: true })

  const timeoutMs = resolveTimeoutMs(options.timeoutMs)
  const timer =
    timeoutMs > 0
      ? setTimeout(() => {
          timedOut = true
          controller.abort()
        }, timeoutMs)
      : undefined

  const init: RequestInit = { method, headers, signal: controller.signal }
  if (body !== undefined) init.body = body

  try {
    const response = await fetch(url, init)
    captureServerDate(response)

    if (!response.ok) {
      const rawBody = await response.text()
      const parsed = parseApiError(response.status, rawBody)
      if (
        response.status === 401 &&
        useAuth &&
        options.skipAuthRedirect !== true
      ) {
        notifyUnauthorized()
      }
      throw new ApiError(
        response.status,
        parsed.code,
        parsed.message,
        parsed.details
      )
    }

    if (response.status === 204 || response.status === 205) {
      return undefined as T
    }
    const rawBody = await response.text()
    if (rawBody.trim() === "") return undefined as T
    try {
      return JSON.parse(rawBody) as T
    } catch {
      throw new ApiError(
        response.status,
        INVALID_RESPONSE_CODE,
        "The server returned an unexpected response."
      )
    }
  } catch (error) {
    throw classifyFailure(
      error,
      timedOut,
      callerAborted || callerSignal?.aborted === true
    )
  } finally {
    if (timer !== undefined) clearTimeout(timer)
    callerSignal?.removeEventListener("abort", handleCallerAbort)
  }
}
