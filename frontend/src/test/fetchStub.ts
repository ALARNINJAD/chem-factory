/**
 * Typed `fetch` stub for Vitest (design `04` §14, FE-0e).
 *
 * Routes are matched by method + path and answered with explicit JSON, raw
 * text, error-envelope, network-error or abort replies. Every request is
 * captured (url, method, headers, body, parsed JSON, query). Nothing touches
 * global state until `installFetchStub()` (or your own `vi.stubGlobal`) puts
 * `stub.fetch` on `globalThis.fetch`, which is what `api()` calls.
 *
 * Path matching:
 * - `path` is normalized by removing a leading `/api` (so `/api/mixer`,
 *   `/mixer` and a full `http://host/api/mixer` URL all match the pattern
 *   `/mixer`), dropping the query string and trailing slashes.
 * - `:name` segments match one non-empty segment and land in
 *   `request.params.name` (e.g. `/mixers/:id/upgrade`).
 * - The first registered route whose method, path, `query` expectation and
 *   `when` predicate all match wins.
 *
 * Replies:
 * - A single reply/handler is reused for every match.
 * - An array of replies/handlers is a FIFO sequence: each match consumes the
 *   next entry and the route removes itself once the sequence is exhausted
 *   (the next call falls through to later routes or the 404 fallback).
 * - `once()` registers a one-shot route with a single reply.
 *
 * Unmatched requests (including a path registered for another method) are
 * captured and answered by the fallback: by default a `404` JSON envelope
 * `{ error: "not found", message }`.
 */

import { vi } from "vitest"
import type { ErrorEnvelope } from "../api/types"

// ---------------------------------------------------------------------------
// Public types
// ---------------------------------------------------------------------------

export type StubMethod =
  "GET" | "POST" | "PATCH" | "PUT" | "DELETE" | "HEAD" | "OPTIONS"

/** One captured fetch call. `headers` keys are lowercased. */
export interface CapturedRequest {
  /** URL exactly as passed to `fetch` (relative URLs stay relative). */
  readonly url: string
  /** Normalized path without `/api`, query or trailing slash (e.g. `/mixer`). */
  readonly path: string
  /** Uppercased HTTP method. */
  readonly method: string
  /** Request headers with lowercased names. */
  readonly headers: Record<string, string>
  /** Raw body text, or `null` when the request had no body. */
  readonly body: string | null
  /** `JSON.parse(body)` when the body was JSON, otherwise `undefined`. */
  readonly json: unknown
  /** Parsed query string (empty when there was none). */
  readonly query: URLSearchParams
  /** Values captured from `:name` segments of the matched route pattern. */
  params: Record<string, string>
  readonly signal: AbortSignal | null
}

/**
 * Expected query subset: every listed key must match. A `null`/`undefined`
 * expectation means the key must be absent; other values compare against
 * `String(value)`.
 */
export type QueryExpectation = Record<
  string,
  string | number | boolean | null | undefined
>

export interface RouteOptions {
  query?: QueryExpectation
  /** Extra predicate; receives the captured request with `params` filled. */
  when?: (request: CapturedRequest) => boolean
}

/** JSON/raw response. `status` defaults to 200; a body is omitted for 204/205/304. */
export interface StubBodyReply {
  status?: number
  headers?: Record<string, string>
  json?: unknown
  body?: string | null
  /** Wait this long before answering; an aborted signal rejects meanwhile. */
  delayMs?: number
}

/** `fetch` rejects like an offline/DNS failure (`TypeError`). */
export interface StubNetworkReply {
  networkError: true | string | Error
  delayMs?: number
}

/** `fetch` rejects with a DOMException named `AbortError`. */
export interface StubAbortReply {
  abort: true | string
  delayMs?: number
}

export type StubReply = StubBodyReply | StubNetworkReply | StubAbortReply

export type StubHandler = (
  request: CapturedRequest
) => StubReply | Promise<StubReply>

export type StubReplyInput = StubReply | StubHandler

export interface FetchStubOptions {
  /** Called for requests no route matches. `null`/omitted = default 404. */
  fallback?: StubHandler | null
}

export interface InstalledFetchStub {
  stub: FetchStub
  /** Live array of captured requests (same reference as `stub.requests`). */
  requests: CapturedRequest[]
  /** Puts the previous `globalThis.fetch` back (idempotent, safe no-op if replaced). */
  restore: () => void
  /** Clears routes and captured requests; keeps `fetch` installed. */
  reset: () => void
}

// ---------------------------------------------------------------------------
// Reply builders
// ---------------------------------------------------------------------------

function jsonReply(
  json: unknown,
  init: { status?: number; headers?: Record<string, string> } = {}
): StubBodyReply {
  return { json, status: init.status, headers: init.headers }
}

/** `{ status, json: { error, message? } }` — the backend error envelope. */
function errorReply(
  status: number,
  error: string,
  message?: string,
  headers?: Record<string, string>
): StubBodyReply {
  const envelope: ErrorEnvelope =
    message === undefined ? { error } : { error, message }
  return { status, headers, json: envelope }
}

function textReply(
  body: string,
  init: { status?: number; headers?: Record<string, string> } = {}
): StubBodyReply {
  return { body, status: init.status, headers: init.headers }
}

function emptyReply(status = 204): StubBodyReply {
  return { status }
}

function networkErrorReply(message?: string): StubNetworkReply {
  return { networkError: message ?? true }
}

function abortReply(reason?: string): StubAbortReply {
  return { abort: reason ?? true }
}

function withDelay<T extends StubReply>(stubReply: T, delayMs: number): T {
  return { ...stubReply, delayMs } as T
}

/** Concise builders for the reply shapes above. */
export const reply = {
  json: jsonReply,
  error: errorReply,
  text: textReply,
  empty: emptyReply,
  networkError: networkErrorReply,
  abort: abortReply,
  withDelay,
}

// ---------------------------------------------------------------------------
// Path / query helpers
// ---------------------------------------------------------------------------

/** Drops `/api`, trailing slashes and any query/hash. `"/api"` becomes `"/"`. */
export function normalizeStubPath(path: string): string {
  let value = path.trim()
  const hashIndex = value.indexOf("#")
  if (hashIndex !== -1) value = value.slice(0, hashIndex)
  const queryIndex = value.indexOf("?")
  if (queryIndex !== -1) value = value.slice(0, queryIndex)
  value = value.replace(/\/+$/, "")
  if (value === "/api") return "/"
  if (value.startsWith("/api/")) value = value.slice("/api".length)
  if (value === "") return "/"
  return value.startsWith("/") ? value : `/${value}`
}

function splitSegments(path: string): string[] {
  return path === "/" ? [] : path.slice(1).split("/")
}

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}

function matchPath(
  pattern: string,
  path: string
): Record<string, string> | null {
  const patternSegments = splitSegments(pattern)
  const pathSegments = splitSegments(path)
  if (patternSegments.length !== pathSegments.length) return null
  const params: Record<string, string> = {}
  for (let i = 0; i < patternSegments.length; i++) {
    const expected = patternSegments[i]
    const actual = pathSegments[i]
    if (expected.startsWith(":")) {
      if (actual === "") return null
      params[expected.slice(1)] = safeDecode(actual)
    } else if (expected !== actual) {
      return null
    }
  }
  return params
}

function matchQuery(
  expected: QueryExpectation | undefined,
  query: URLSearchParams
): boolean {
  if (!expected) return true
  for (const [key, value] of Object.entries(expected)) {
    const actual = query.get(key)
    if (value === null || value === undefined) {
      if (actual !== null) return false
    } else if (actual !== String(value)) {
      return false
    }
  }
  return true
}

// ---------------------------------------------------------------------------
// Request reading & response building
// ---------------------------------------------------------------------------

function isRequestLike(input: RequestInfo | URL): input is Request {
  return (
    typeof input === "object" &&
    input !== null &&
    "url" in input &&
    typeof (input as Request).clone === "function"
  )
}

function resolveUrl(input: RequestInfo | URL): string {
  if (typeof input === "string") return input
  if (isRequestLike(input)) return input.url
  return input.href
}

function readHeaders(source: HeadersInit | undefined): Record<string, string> {
  const record: Record<string, string> = {}
  if (!source) return record
  new Headers(source).forEach((value, key) => {
    record[key.toLowerCase()] = value
  })
  return record
}

async function readBody(
  input: RequestInfo | URL,
  init: RequestInit | undefined,
  method: string
): Promise<string | null> {
  const raw = init?.body
  if (raw !== undefined && raw !== null) {
    if (typeof raw === "string") return raw
    if (raw instanceof URLSearchParams) return raw.toString()
    if (raw instanceof ArrayBuffer) return new TextDecoder().decode(raw)
    if (ArrayBuffer.isView(raw)) return new TextDecoder().decode(raw)
    if (typeof Blob !== "undefined" && raw instanceof Blob) return raw.text()
    return String(raw)
  }
  if (isRequestLike(input) && method !== "GET" && method !== "HEAD") {
    const text = await input.clone().text()
    return text === "" ? null : text
  }
  return null
}

function parseJsonBody(body: string | null): unknown {
  if (body === null || body.trim() === "") return undefined
  try {
    return JSON.parse(body) as unknown
  } catch {
    return undefined
  }
}

function parseUrl(url: string): URL {
  try {
    return new URL(url, "http://stub.local")
  } catch {
    return new URL("http://stub.local/")
  }
}

function hasHeader(headers: Record<string, string>, name: string): boolean {
  const wanted = name.toLowerCase()
  return Object.keys(headers).some((key) => key.toLowerCase() === wanted)
}

function buildResponse(stubReply: StubBodyReply): Response {
  const status = stubReply.status ?? 200
  const headers: Record<string, string> = { ...stubReply.headers }
  const bodyless = status === 204 || status === 205 || status === 304
  let body: string | null = null
  if (!bodyless) {
    if (stubReply.body !== undefined) {
      body = stubReply.body
    } else if ("json" in stubReply && stubReply.json !== undefined) {
      body = JSON.stringify(stubReply.json)
      if (!hasHeader(headers, "content-type")) {
        headers["Content-Type"] = "application/json"
      }
    }
  }
  return new Response(body, { status, headers })
}

function createAbortError(reason?: string | Error): Error {
  if (reason instanceof Error) return reason
  return new DOMException(reason ?? "The operation was aborted.", "AbortError")
}

function abortErrorForSignal(signal: AbortSignal | null | undefined): Error {
  const reason: unknown = signal?.reason
  if (reason instanceof Error) return reason
  if (typeof reason === "string" && reason !== "") {
    return new DOMException(reason, "AbortError")
  }
  return new DOMException("The operation was aborted.", "AbortError")
}

function sleep(ms: number, signal: AbortSignal | null): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(abortErrorForSignal(signal))
      return
    }
    const onAbort = () => {
      clearTimeout(timer)
      reject(abortErrorForSignal(signal))
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort)
      resolve()
    }, ms)
    signal?.addEventListener("abort", onAbort, { once: true })
  })
}

// ---------------------------------------------------------------------------
// Stub
// ---------------------------------------------------------------------------

interface StubRoute {
  method: string
  pattern: string
  options: RouteOptions
  queue: StubReplyInput[]
  sequence: boolean
}

function assertStubMethod(method: string): string {
  return method.trim().toUpperCase()
}

function registerRoute(
  routes: StubRoute[],
  method: string,
  path: string,
  input: StubReplyInput | readonly StubReplyInput[],
  options: RouteOptions = {}
): void {
  const sequence = Array.isArray(input)
  const queue: StubReplyInput[] = sequence
    ? [...(input as readonly StubReplyInput[])]
    : [input as StubReplyInput]
  if (queue.length === 0) {
    throw new Error(`Empty reply sequence for ${method} ${path}`)
  }
  routes.push({
    method: assertStubMethod(method),
    pattern: normalizeStubPath(path),
    options,
    queue,
    sequence,
  })
}

export class FetchStub {
  /** Every fetch call in order, matched or not. */
  readonly requests: CapturedRequest[] = []
  /** Pass to `vi.stubGlobal("fetch", stub.fetch)` or assign to `globalThis.fetch`. */
  readonly fetch: typeof fetch

  private routes: StubRoute[] = []
  private fallbackHandler: StubHandler | null
  private readonly defaultFallback: StubHandler | null

  constructor(options: FetchStubOptions = {}) {
    this.fallbackHandler = options.fallback ?? null
    this.defaultFallback = this.fallbackHandler
    this.fetch = (input, init) => this.handle(input, init)
  }

  /** Registers a route answered by a single (repeating) reply or handler. */
  on(
    method: StubMethod,
    path: string,
    replyInput: StubReplyInput,
    options?: RouteOptions
  ): this
  /** Registers a FIFO sequence; the route is removed once it is consumed. */
  on(
    method: StubMethod,
    path: string,
    sequence: readonly StubReplyInput[],
    options?: RouteOptions
  ): this
  on(
    method: StubMethod,
    path: string,
    input: StubReplyInput | readonly StubReplyInput[],
    options: RouteOptions = {}
  ): this {
    registerRoute(this.routes, method, path, input, options)
    return this
  }

  /** Registers a route that matches exactly once, then removes itself. */
  once(
    method: StubMethod,
    path: string,
    replyInput: StubReplyInput,
    options?: RouteOptions
  ): this {
    registerRoute(this.routes, method, path, [replyInput], options)
    return this
  }

  /** Replaces the handler for unmatched requests (`null` = default 404). */
  setFallback(handler: StubHandler | null): this {
    this.fallbackHandler = handler
    return this
  }

  /** Captured requests, optionally filtered by exact method and/or path. */
  calls(method?: StubMethod, path?: string): CapturedRequest[] {
    const wantedMethod =
      method === undefined ? undefined : assertStubMethod(method)
    const wantedPath = path === undefined ? undefined : normalizeStubPath(path)
    return this.requests.filter((request) => {
      if (wantedMethod !== undefined && request.method !== wantedMethod) {
        return false
      }
      if (wantedPath !== undefined && request.path !== wantedPath) return false
      return true
    })
  }

  /** Clears captured requests only. */
  resetRequests(): void {
    this.requests.length = 0
  }

  /** Clears routes and captured requests; restores the constructor fallback. */
  reset(): void {
    this.requests.length = 0
    this.routes = []
    this.fallbackHandler = this.defaultFallback
  }

  private findMatch(
    request: CapturedRequest
  ): { route: StubRoute; params: Record<string, string> } | null {
    for (const route of this.routes) {
      if (route.method !== request.method) continue
      const params = matchPath(route.pattern, request.path)
      if (params === null) continue
      if (!matchQuery(route.options.query, request.query)) continue
      request.params = params
      if (route.options.when && !route.options.when(request)) {
        request.params = {}
        continue
      }
      return { route, params }
    }
    return null
  }

  private unmatchedReply(request: CapturedRequest): StubBodyReply {
    const registered = [
      ...new Set(
        this.routes
          .filter((route) => matchPath(route.pattern, request.path) !== null)
          .map((route) => route.method)
      ),
    ]
    const hint =
      registered.length > 0
        ? ` (path is registered for ${registered.join(", ")})`
        : ""
    return reply.error(
      404,
      "not found",
      `No fetch stub route for ${request.method} ${request.path}${hint}`
    )
  }

  private async handle(
    input: RequestInfo | URL,
    init?: RequestInit
  ): Promise<Response> {
    const requestLike = isRequestLike(input) ? input : null
    const url = resolveUrl(input)
    const method = (init?.method ?? requestLike?.method ?? "GET").toUpperCase()
    const signal = init?.signal ?? requestLike?.signal ?? null
    const headers = readHeaders(init?.headers ?? requestLike?.headers)
    const body = await readBody(input, init, method)
    const parsedUrl = parseUrl(url)

    const request: CapturedRequest = {
      url,
      path: normalizeStubPath(parsedUrl.pathname),
      method,
      headers,
      body,
      json: parseJsonBody(body),
      query: parsedUrl.searchParams,
      params: {},
      signal,
    }
    this.requests.push(request)

    if (signal?.aborted) throw abortErrorForSignal(signal)

    const match = this.findMatch(request)
    let raw: StubReply
    if (match !== null) {
      const { route } = match
      let nextInput: StubReplyInput
      if (route.sequence) {
        nextInput = route.queue.shift() as StubReplyInput
        if (route.queue.length === 0) {
          const index = this.routes.indexOf(route)
          if (index !== -1) this.routes.splice(index, 1)
        }
      } else {
        nextInput = route.queue[0]
      }
      raw =
        typeof nextInput === "function" ? await nextInput(request) : nextInput
    } else if (this.fallbackHandler !== null) {
      raw = await this.fallbackHandler(request)
    } else {
      raw = this.unmatchedReply(request)
    }

    return this.execute(raw, signal)
  }

  private async execute(
    raw: StubReply,
    signal: AbortSignal | null
  ): Promise<Response> {
    if (raw.delayMs !== undefined && raw.delayMs > 0) {
      await sleep(raw.delayMs, signal)
    }
    if (signal?.aborted) throw abortErrorForSignal(signal)

    if ("networkError" in raw) {
      if (raw.networkError instanceof Error) throw raw.networkError
      throw new TypeError(
        raw.networkError === true ? "Failed to fetch" : raw.networkError
      )
    }
    if ("abort" in raw) {
      throw createAbortError(raw.abort === true ? undefined : raw.abort)
    }
    return buildResponse(raw)
  }
}

/** Creates a stub without touching `globalThis.fetch`. */
export function createFetchStub(options: FetchStubOptions = {}): FetchStub {
  return new FetchStub(options)
}

/**
 * Installs a stub as `globalThis.fetch` through `vi.stubGlobal` and returns
 * it with helpers. Call `restore()` in `afterEach`.
 */
export function installFetchStub(
  options: FetchStubOptions = {}
): InstalledFetchStub {
  const stub = new FetchStub(options)
  const originalFetch = globalThis.fetch
  vi.stubGlobal("fetch", stub.fetch)
  let restored = false

  const restore = () => {
    if (restored) return
    restored = true
    if (globalThis.fetch === stub.fetch) {
      vi.stubGlobal("fetch", originalFetch)
    }
  }

  return {
    stub,
    requests: stub.requests,
    restore,
    reset: () => stub.reset(),
  }
}
