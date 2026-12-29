import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { ApiError, NetworkError, isApiError, isNetworkError } from "./errors"
import {
  DEFAULT_TIMEOUT_MS,
  api,
  buildApiUrl,
  configureHttp,
  resetHttpConfig,
} from "./http"

type FetchImpl = (url: string, init?: RequestInit) => Promise<Response>

function stubFetch(impl: FetchImpl) {
  const mock = vi.fn(impl)
  vi.stubGlobal("fetch", mock)
  return mock
}

function jsonResponse(
  body: unknown,
  init: { status?: number; headers?: Record<string, string> } = {}
): Response {
  return new Response(JSON.stringify(body), {
    status: init.status ?? 200,
    headers: { "Content-Type": "application/json", ...init.headers },
  })
}

function textResponse(
  body: string,
  init: { status?: number; headers?: Record<string, string> } = {}
): Response {
  return new Response(body, {
    status: init.status ?? 200,
    headers: init.headers,
  })
}

function headersOf(init: RequestInit | undefined): Record<string, string> {
  return (init?.headers ?? {}) as Record<string, string>
}

async function captureError(promise: Promise<unknown>): Promise<unknown> {
  let failed = false
  let caught: unknown
  try {
    await promise
  } catch (error) {
    failed = true
    caught = error
  }
  if (!failed) throw new Error("expected the request to fail")
  return caught
}

function asApiError(error: unknown): ApiError {
  if (!isApiError(error)) {
    throw new Error(`expected ApiError, got ${String(error)}`)
  }
  return error
}

function asNetworkError(error: unknown): NetworkError {
  if (!isNetworkError(error)) {
    throw new Error(`expected NetworkError, got ${String(error)}`)
  }
  return error
}

beforeEach(() => {
  vi.stubEnv("VITE_API_BASE_URL", "")
})

afterEach(() => {
  resetHttpConfig()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  vi.useRealTimers()
})

describe("buildApiUrl", () => {
  it("uses same-origin /api when the base URL is empty", () => {
    expect(buildApiUrl("/user/profile")).toBe("/api/user/profile")
  })

  it("prefixes VITE_API_BASE_URL without duplicating slashes", () => {
    vi.stubEnv("VITE_API_BASE_URL", "http://localhost:8090///")
    expect(buildApiUrl("/inventory/export")).toBe(
      "http://localhost:8090/api/inventory/export"
    )
  })

  it("adds the leading slash to relative paths", () => {
    expect(buildApiUrl("mixers")).toBe("/api/mixers")
  })

  it("serializes query values and skips null/undefined", () => {
    expect(
      buildApiUrl("/robot-events", {
        include_acknowledged: true,
        limit: 10,
        cursor: "a b",
        skip: undefined,
        none: null,
      })
    ).toBe("/api/robot-events?include_acknowledged=true&limit=10&cursor=a+b")
  })

  it("keeps query params embedded in the path and lets options override", () => {
    expect(
      buildApiUrl("/robot-events?include_acknowledged=false&page=2", {
        include_acknowledged: true,
      })
    ).toBe("/api/robot-events?include_acknowledged=true&page=2")
  })

  it("omits the question mark when no query value remains", () => {
    expect(buildApiUrl("/mixer", {})).toBe("/api/mixer")
    expect(buildApiUrl("/mixer", { a: null, b: undefined })).toBe("/api/mixer")
  })
})

describe("api — request building", () => {
  it("performs a GET with JSON accept header and no body/auth by default", async () => {
    const fetchMock = stubFetch(() => Promise.resolve(jsonResponse({ id: 1 })))

    await api("/user/profile")

    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe("/api/user/profile")
    expect(init?.method).toBe("GET")
    expect(init?.body).toBeUndefined()
    expect(headersOf(init)).toEqual({ Accept: "application/json" })
    expect(init?.signal).toBeInstanceOf(AbortSignal)
    expect(init?.signal?.aborted).toBe(false)
  })

  it("uses the configured API base URL", async () => {
    vi.stubEnv("VITE_API_BASE_URL", "http://api.test")
    const fetchMock = stubFetch(() => Promise.resolve(jsonResponse({})))

    await api("/user/profile")

    expect(fetchMock.mock.calls[0][0]).toBe("http://api.test/api/user/profile")
  })

  it("appends the query option to the URL", async () => {
    const fetchMock = stubFetch(() => Promise.resolve(jsonResponse({})))

    await api("/robot-events", {
      query: { include_acknowledged: true, ignored: undefined },
    })

    expect(fetchMock.mock.calls[0][0]).toBe(
      "/api/robot-events?include_acknowledged=true"
    )
  })

  it("sends a JSON body with Content-Type for POST", async () => {
    const fetchMock = stubFetch(() =>
      Promise.resolve(jsonResponse({ message: "ok" }))
    )

    await api("/market/buy", {
      method: "POST",
      body: { market_id: 3, amount: 2 },
    })

    const [, init] = fetchMock.mock.calls[0]
    expect(init?.method).toBe("POST")
    expect(init?.body).toBe('{"market_id":3,"amount":2}')
    expect(headersOf(init)).toEqual({
      Accept: "application/json",
      "Content-Type": "application/json",
    })
  })

  it("does not send Content-Type without a body", async () => {
    const fetchMock = stubFetch(() =>
      Promise.resolve(jsonResponse({ message: "ok" }))
    )

    await api("/inventory/shelves", { method: "POST" })

    const [, init] = fetchMock.mock.calls[0]
    expect(init?.method).toBe("POST")
    expect(init?.body).toBeUndefined()
    expect(headersOf(init)["Content-Type"]).toBeUndefined()
  })

  it("serializes a null body as JSON", async () => {
    const fetchMock = stubFetch(() => Promise.resolve(jsonResponse({})))

    await api("/mixer/check", { method: "POST", body: null })

    const [, init] = fetchMock.mock.calls[0]
    expect(init?.body).toBe("null")
    expect(headersOf(init)["Content-Type"]).toBe("application/json")
  })

  it.each(["POST", "PATCH", "PUT", "DELETE"] as const)(
    "passes the %s method through",
    async (method) => {
      const fetchMock = stubFetch(() => Promise.resolve(jsonResponse({})))

      await api("/mixer", { method })

      expect(fetchMock.mock.calls[0][1]?.method).toBe(method)
    }
  )

  it("attaches the bearer token when auth is enabled and never puts it in the URL", async () => {
    configureHttp({ getToken: () => "jwt-token-123" })
    const fetchMock = stubFetch(() => Promise.resolve(jsonResponse({})))

    await api("/user/profile")

    const [url, init] = fetchMock.mock.calls[0]
    expect(headersOf(init)["Authorization"]).toBe("Bearer jwt-token-123")
    expect(url).not.toContain("jwt-token-123")
  })

  it("reads the token on every request", async () => {
    let token: string | null = "first"
    configureHttp({ getToken: () => token })
    const fetchMock = stubFetch(() => Promise.resolve(jsonResponse({})))

    await api("/user/profile")
    token = "second"
    await api("/user/profile")

    expect(headersOf(fetchMock.mock.calls[0][1])["Authorization"]).toBe(
      "Bearer first"
    )
    expect(headersOf(fetchMock.mock.calls[1][1])["Authorization"]).toBe(
      "Bearer second"
    )
  })

  it("sends no Authorization header when the token is missing or blank", async () => {
    const fetchMock = stubFetch(() => Promise.resolve(jsonResponse({})))

    configureHttp({ getToken: () => null })
    await api("/a")
    configureHttp({ getToken: () => undefined })
    await api("/b")
    configureHttp({ getToken: () => "" })
    await api("/c")
    configureHttp({ getToken: () => "   " })
    await api("/d")

    for (const call of fetchMock.mock.calls) {
      expect(headersOf(call[1])["Authorization"]).toBeUndefined()
    }
  })

  it("survives a throwing getToken and sends no token", async () => {
    configureHttp({
      getToken: () => {
        throw new Error("store not ready")
      },
    })
    const fetchMock = stubFetch(() => Promise.resolve(jsonResponse({})))

    await expect(api("/user/profile")).resolves.toEqual({})
    expect(
      headersOf(fetchMock.mock.calls[0][1])["Authorization"]
    ).toBeUndefined()
  })

  it("never reads the token or sends Authorization when auth is false", async () => {
    const getToken = vi.fn(() => "jwt-token-123")
    configureHttp({ getToken })
    const fetchMock = stubFetch(() =>
      Promise.resolve(jsonResponse({ user_id: 1, token: "t", message: "ok" }))
    )

    await api("/auth/login", {
      method: "POST",
      body: { username: "u", password: "p" },
      auth: false,
    })

    expect(getToken).not.toHaveBeenCalled()
    expect(
      headersOf(fetchMock.mock.calls[0][1])["Authorization"]
    ).toBeUndefined()
  })
})

describe("api — responses", () => {
  it("parses a 200 JSON object", async () => {
    stubFetch(() =>
      Promise.resolve(jsonResponse({ id: 2, username: "ada", balance: 500 }))
    )
    await expect(api("/user/profile")).resolves.toEqual({
      id: 2,
      username: "ada",
      balance: 500,
    })
  })

  it("parses JSON arrays, primitives and null", async () => {
    stubFetch(() => Promise.resolve(jsonResponse([1, 2, 3])))
    await expect(api("/a")).resolves.toEqual([1, 2, 3])

    stubFetch(() => Promise.resolve(textResponse("42")))
    await expect(api("/b")).resolves.toBe(42)

    stubFetch(() => Promise.resolve(textResponse("null")))
    await expect(api<null>("/c")).resolves.toBeNull()
  })

  it("parses a 201 JSON body", async () => {
    stubFetch(() =>
      Promise.resolve(
        jsonResponse({ message: "registration successful" }, { status: 201 })
      )
    )
    await expect(
      api("/auth/register", { method: "POST", auth: false })
    ).resolves.toEqual({
      message: "registration successful",
    })
  })

  it("returns undefined for 204 and 205", async () => {
    stubFetch(() => Promise.resolve(new Response(null, { status: 204 })))
    await expect(api("/a")).resolves.toBeUndefined()

    stubFetch(() => Promise.resolve(new Response(null, { status: 205 })))
    await expect(api("/b")).resolves.toBeUndefined()
  })

  it("returns undefined for an empty or whitespace-only 200 body", async () => {
    stubFetch(() => Promise.resolve(textResponse("")))
    await expect(api("/a")).resolves.toBeUndefined()

    stubFetch(() => Promise.resolve(textResponse("  \n\t ")))
    await expect(api("/b")).resolves.toBeUndefined()
  })

  it("throws an ApiError for an unparseable 2xx body", async () => {
    stubFetch(() =>
      Promise.resolve(textResponse("<html>oops</html>", { status: 200 }))
    )
    const error = asApiError(await captureError(api("/a")))

    expect(error.status).toBe(200)
    expect(error.code).toBe("invalid response")
    expect(error.serverMessage).toBe(
      "The server returned an unexpected response."
    )
  })
})

describe("api — error responses", () => {
  it("throws ApiError parsed from a 400 envelope", async () => {
    stubFetch(() =>
      Promise.resolve(
        jsonResponse(
          { error: "invalid request body", message: "invalid request body" },
          { status: 400 }
        )
      )
    )
    const error = asApiError(await captureError(api("/a")))

    expect(error).toBeInstanceOf(ApiError)
    expect(error.name).toBe("ApiError")
    expect(error.status).toBe(400)
    expect(error.code).toBe("invalid request body")
    expect(error.serverMessage).toBe("invalid request body")
    expect(error.message).toBe("invalid request body")
    expect(error.details).toBeUndefined()
  })

  it("parses a 409 envelope with extra details", async () => {
    stubFetch(() =>
      Promise.resolve(
        jsonResponse(
          {
            error: "mixer busy",
            message: "this mixer is already mixing",
            extra: 1,
          },
          { status: 409 }
        )
      )
    )
    const error = asApiError(await captureError(api("/mixers/1/upgrade")))

    expect(error.status).toBe(409)
    expect(error.code).toBe("mixer busy")
    expect(error.serverMessage).toBe("this mixer is already mixing")
    expect(error.details).toEqual({ extra: 1 })
  })

  it("keeps an empty serverMessage when the envelope omits message", async () => {
    stubFetch(() =>
      Promise.resolve(
        jsonResponse({ error: "invalid mix id" }, { status: 400 })
      )
    )
    const error = asApiError(await captureError(api("/mixer/check")))

    expect(error.status).toBe(400)
    expect(error.code).toBe("invalid mix id")
    expect(error.serverMessage).toBe("")
    expect(error.message).toBe("invalid mix id")
  })

  it("parses a 500 envelope without losing the status", async () => {
    stubFetch(() =>
      Promise.resolve(
        jsonResponse(
          { error: "internal error", message: "internal server error" },
          { status: 500 }
        )
      )
    )
    const error = asApiError(await captureError(api("/a")))

    expect(error.status).toBe(500)
    expect(error.code).toBe("internal error")
    expect(error.serverMessage).toBe("internal server error")
  })

  it("falls back to a safe message for non-JSON plain text", async () => {
    stubFetch(() =>
      Promise.resolve(textResponse("  mix   not\nfound ", { status: 404 }))
    )
    const error = asApiError(await captureError(api("/mixer")))

    expect(error.status).toBe(404)
    expect(error.code).toBe("unexpected error")
    expect(error.serverMessage).toBe("mix not found")
  })

  it("never exposes an HTML error page", async () => {
    stubFetch(() =>
      Promise.resolve(
        textResponse("<html><body><h1>502 Bad Gateway</h1></body></html>", {
          status: 502,
        })
      )
    )
    const error = asApiError(await captureError(api("/a")))

    expect(error.status).toBe(502)
    expect(error.code).toBe("unexpected error")
    expect(error.serverMessage).toBe(
      "The server ran into a problem. Please try again."
    )
    expect(error.message).not.toContain("<")
  })

  it("uses a fallback message for an empty error body", async () => {
    stubFetch(() => Promise.resolve(new Response(null, { status: 503 })))
    const error = asApiError(await captureError(api("/a")))

    expect(error.status).toBe(503)
    expect(error.code).toBe("unexpected error")
    expect(error.serverMessage).toBe(
      "The server ran into a problem. Please try again."
    )
  })

  it("treats a JSON array error body as a fallback", async () => {
    stubFetch(() =>
      Promise.resolve(jsonResponse([{ error: "x" }], { status: 422 }))
    )
    const error = asApiError(await captureError(api("/a")))

    expect(error.status).toBe(422)
    expect(error.code).toBe("unexpected error")
    expect(error.serverMessage).toBe("The request failed.")
  })
})

describe("api — 401 hook", () => {
  const unauthorizedBody = {
    error: "unauthorized",
    message: "missing or invalid token",
  }

  it("calls onUnauthorized exactly once for a protected 401 and still throws ApiError", async () => {
    const onUnauthorized = vi.fn()
    configureHttp({ getToken: () => "expired-token", onUnauthorized })
    stubFetch(() =>
      Promise.resolve(jsonResponse(unauthorizedBody, { status: 401 }))
    )

    const error = asApiError(await captureError(api("/user/profile")))

    expect(onUnauthorized).toHaveBeenCalledTimes(1)
    expect(error.status).toBe(401)
    expect(error.code).toBe("unauthorized")
  })

  it("does not fire for login/register calls with auth: false", async () => {
    const onUnauthorized = vi.fn()
    configureHttp({ onUnauthorized })
    stubFetch(() =>
      Promise.resolve(
        jsonResponse(
          { error: "invalid credentials", message: "invalid credentials" },
          { status: 401 }
        )
      )
    )

    const error = asApiError(
      await captureError(
        api("/auth/login", {
          method: "POST",
          body: { username: "u", password: "wrong" },
          auth: false,
          skipAuthRedirect: true,
        })
      )
    )

    expect(onUnauthorized).not.toHaveBeenCalled()
    expect(error.status).toBe(401)
    expect(error.code).toBe("invalid credentials")
  })

  it("does not fire when skipAuthRedirect is true", async () => {
    const onUnauthorized = vi.fn()
    configureHttp({ getToken: () => "tok", onUnauthorized })
    stubFetch(() =>
      Promise.resolve(jsonResponse(unauthorizedBody, { status: 401 }))
    )

    await captureError(api("/user/profile", { skipAuthRedirect: true }))

    expect(onUnauthorized).not.toHaveBeenCalled()
  })

  it("still fires for an authenticated call without a token", async () => {
    const onUnauthorized = vi.fn()
    configureHttp({ onUnauthorized })
    stubFetch(() =>
      Promise.resolve(jsonResponse(unauthorizedBody, { status: 401 }))
    )

    await captureError(api("/user/profile"))

    expect(onUnauthorized).toHaveBeenCalledTimes(1)
  })

  it.each([400, 403, 404, 409, 500])(
    "does not fire for status %i",
    async (status) => {
      const onUnauthorized = vi.fn()
      configureHttp({ getToken: () => "tok", onUnauthorized })
      stubFetch(() =>
        Promise.resolve(jsonResponse({ error: "nope" }, { status }))
      )

      await captureError(api("/user/profile"))

      expect(onUnauthorized).not.toHaveBeenCalled()
    }
  )

  it("keeps the ApiError when the hook throws", async () => {
    const onUnauthorized = vi.fn(() => {
      throw new Error("router not mounted")
    })
    configureHttp({
      getToken: () => "tok",
      onUnauthorized: onUnauthorized as () => void,
    })
    stubFetch(() =>
      Promise.resolve(jsonResponse(unauthorizedBody, { status: 401 }))
    )

    const error = asApiError(await captureError(api("/user/profile")))

    expect(onUnauthorized).toHaveBeenCalledTimes(1)
    expect(error.status).toBe(401)
  })
})

describe("api — Date header capture", () => {
  const dateHeader = "Sat, 26 Dec 2026 10:00:00 GMT"

  it("passes the Date header to onServerDate on success", async () => {
    const onServerDate = vi.fn()
    configureHttp({ onServerDate })
    stubFetch(() =>
      Promise.resolve(
        jsonResponse({ ok: true }, { headers: { Date: dateHeader } })
      )
    )

    await api("/user/profile")

    expect(onServerDate).toHaveBeenCalledTimes(1)
    expect(onServerDate).toHaveBeenCalledWith(dateHeader)
  })

  it("passes the Date header on error responses too", async () => {
    const onServerDate = vi.fn()
    configureHttp({ onServerDate })
    stubFetch(() =>
      Promise.resolve(
        jsonResponse(
          { error: "conflict" },
          { status: 409, headers: { Date: dateHeader } }
        )
      )
    )

    await captureError(api("/a"))

    expect(onServerDate).toHaveBeenCalledTimes(1)
    expect(onServerDate).toHaveBeenCalledWith(dateHeader)
  })

  it("passes the Date header on 204 responses", async () => {
    const onServerDate = vi.fn()
    configureHttp({ onServerDate })
    stubFetch(() =>
      Promise.resolve(
        new Response(null, { status: 204, headers: { Date: dateHeader } })
      )
    )

    await api("/a")

    expect(onServerDate).toHaveBeenCalledWith(dateHeader)
  })

  it("does not call onServerDate when the header is missing", async () => {
    const onServerDate = vi.fn()
    configureHttp({ onServerDate })
    stubFetch(() => Promise.resolve(jsonResponse({ ok: true })))

    await api("/user/profile")

    expect(onServerDate).not.toHaveBeenCalled()
  })

  it("ignores a throwing clock hook", async () => {
    configureHttp({
      onServerDate: () => {
        throw new Error("clock exploded")
      },
    })
    stubFetch(() =>
      Promise.resolve(
        jsonResponse({ ok: true }, { headers: { Date: dateHeader } })
      )
    )

    await expect(api("/user/profile")).resolves.toEqual({ ok: true })
  })
})

describe("configureHttp / resetHttpConfig", () => {
  it("merges hooks registered by separate callers", async () => {
    const onUnauthorized = vi.fn()
    configureHttp({ getToken: () => "merged-token" })
    configureHttp({ onUnauthorized })
    const fetchMock = stubFetch(() =>
      Promise.resolve(jsonResponse({ error: "unauthorized" }, { status: 401 }))
    )

    await captureError(api("/user/profile"))

    expect(headersOf(fetchMock.mock.calls[0][1])["Authorization"]).toBe(
      "Bearer merged-token"
    )
    expect(onUnauthorized).toHaveBeenCalledTimes(1)
  })

  it("clears a single hook when explicitly passed as undefined", async () => {
    configureHttp({ getToken: () => "gone-token" })
    configureHttp({ getToken: undefined })
    const fetchMock = stubFetch(() => Promise.resolve(jsonResponse({})))

    await api("/user/profile")

    expect(
      headersOf(fetchMock.mock.calls[0][1])["Authorization"]
    ).toBeUndefined()
  })

  it("resetHttpConfig removes every hook", async () => {
    const onUnauthorized = vi.fn()
    configureHttp({
      getToken: () => "tok",
      onUnauthorized,
      onServerDate: vi.fn(),
    })
    resetHttpConfig()
    const fetchMock = stubFetch(() =>
      Promise.resolve(jsonResponse({ error: "unauthorized" }, { status: 401 }))
    )

    await captureError(api("/user/profile"))

    expect(
      headersOf(fetchMock.mock.calls[0][1])["Authorization"]
    ).toBeUndefined()
    expect(onUnauthorized).not.toHaveBeenCalled()
  })

  it("picks up hooks registered after earlier requests", async () => {
    const fetchMock = stubFetch(() => Promise.resolve(jsonResponse({})))

    await api("/first")
    configureHttp({ getToken: () => "late-token" })
    await api("/second")

    expect(
      headersOf(fetchMock.mock.calls[0][1])["Authorization"]
    ).toBeUndefined()
    expect(headersOf(fetchMock.mock.calls[1][1])["Authorization"]).toBe(
      "Bearer late-token"
    )
  })
})

describe("api — network failures, abort and timeout", () => {
  it("wraps a fetch TypeError in NetworkError", async () => {
    const cause = new TypeError("Failed to fetch")
    stubFetch(() => Promise.reject(cause))

    const error = asNetworkError(await captureError(api("/user/profile")))

    expect(error).toBeInstanceOf(NetworkError)
    expect(error.name).toBe("NetworkError")
    expect(error.status).toBe(0)
    expect(error.kind).toBe("network")
    expect(error.message).toBe("Network request failed")
    expect(error.cause).toBe(cause)
    expect(isApiError(error)).toBe(false)
  })

  it("wraps a synchronous fetch throw in NetworkError", async () => {
    stubFetch(() => {
      throw new TypeError("fetch exploded")
    })

    const error = asNetworkError(await captureError(api("/user/profile")))
    expect(error.kind).toBe("network")
  })

  it("wraps a network failure while reading the body", async () => {
    const bodyFailure = new TypeError("terminated")
    const broken = {
      ok: true,
      status: 200,
      headers: new Headers(),
      text: () => Promise.reject(bodyFailure),
    } as unknown as Response
    stubFetch(() => Promise.resolve(broken))

    const error = asNetworkError(await captureError(api("/user/profile")))
    expect(error.kind).toBe("network")
    expect(error.cause).toBe(bodyFailure)
  })

  it("rejects with kind 'aborted' without calling fetch when the signal is already aborted", async () => {
    const fetchMock = stubFetch(() => Promise.resolve(jsonResponse({})))
    const controller = new AbortController()
    controller.abort()

    const error = asNetworkError(
      await captureError(api("/user/profile", { signal: controller.signal }))
    )

    expect(fetchMock).not.toHaveBeenCalled()
    expect(error.kind).toBe("aborted")
    expect(error.status).toBe(0)
  })

  it("aborts the underlying request when the caller signal aborts", async () => {
    let seenSignal: AbortSignal | undefined
    stubFetch((_url, init) => {
      seenSignal = init?.signal ?? undefined
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          reject(new DOMException("Aborted", "AbortError"))
        })
      })
    })
    const controller = new AbortController()

    const pending = captureError(api("/slow", { signal: controller.signal }))
    expect(seenSignal?.aborted).toBe(false)
    controller.abort()
    const error = asNetworkError(await pending)

    expect(seenSignal?.aborted).toBe(true)
    expect(error.kind).toBe("aborted")
  })

  it("classifies a fetch AbortError as kind 'aborted'", async () => {
    stubFetch(() => Promise.reject(new DOMException("Aborted", "AbortError")))

    const error = asNetworkError(await captureError(api("/slow")))
    expect(error.kind).toBe("aborted")
  })

  it("rejects with kind 'timeout' when the request exceeds timeoutMs", async () => {
    vi.useFakeTimers()
    let seenSignal: AbortSignal | undefined
    stubFetch((_url, init) => {
      seenSignal = init?.signal ?? undefined
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          reject(new DOMException("Aborted", "AbortError"))
        })
      })
    })

    const pending = captureError(api("/slow", { timeoutMs: 50 }))
    await vi.advanceTimersByTimeAsync(49)
    expect(seenSignal?.aborted).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    const error = asNetworkError(await pending)

    expect(seenSignal?.aborted).toBe(true)
    expect(error.kind).toBe("timeout")
    expect(error.status).toBe(0)
    expect(error.message).toBe("Request timed out")
    expect(error.cause).toBeInstanceOf(DOMException)
  })

  it("uses DEFAULT_TIMEOUT_MS when timeoutMs is omitted", async () => {
    vi.useFakeTimers()
    let seenSignal: AbortSignal | undefined
    stubFetch((_url, init) => {
      seenSignal = init?.signal ?? undefined
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          reject(new DOMException("Aborted", "AbortError"))
        })
      })
    })

    const pending = captureError(api("/slow"))
    await vi.advanceTimersByTimeAsync(DEFAULT_TIMEOUT_MS - 1)
    expect(seenSignal?.aborted).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    const error = asNetworkError(await pending)

    expect(error.kind).toBe("timeout")
  })

  it.each([0, null])(
    "disables the timeout when timeoutMs is %s",
    async (timeoutMs) => {
      vi.useFakeTimers()
      const deferred: { resolve?: (response: Response) => void } = {}
      let seenSignal: AbortSignal | undefined
      stubFetch((_url, init) => {
        seenSignal = init?.signal ?? undefined
        return new Promise<Response>((resolve) => {
          deferred.resolve = resolve
        })
      })

      const pending = api("/slow", { timeoutMs })
      await vi.advanceTimersByTimeAsync(10 * 60_000)
      expect(seenSignal?.aborted).toBe(false)

      deferred.resolve?.(jsonResponse({ ok: true }))
      await expect(pending).resolves.toEqual({ ok: true })
    }
  )

  it("clears the timeout after a successful response", async () => {
    vi.useFakeTimers()
    let seenSignal: AbortSignal | undefined
    stubFetch((_url, init) => {
      seenSignal = init?.signal ?? undefined
      return Promise.resolve(jsonResponse({ ok: true }))
    })

    await expect(api("/fast", { timeoutMs: 1000 })).resolves.toEqual({
      ok: true,
    })
    await vi.advanceTimersByTimeAsync(60_000)

    expect(seenSignal?.aborted).toBe(false)
  })

  it("clears the timeout after an error response", async () => {
    vi.useFakeTimers()
    let seenSignal: AbortSignal | undefined
    stubFetch((_url, init) => {
      seenSignal = init?.signal ?? undefined
      return Promise.resolve(jsonResponse({ error: "nope" }, { status: 400 }))
    })

    await captureError(api("/bad", { timeoutMs: 1000 }))
    await vi.advanceTimersByTimeAsync(60_000)

    expect(seenSignal?.aborted).toBe(false)
  })
})
