import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  ApiError,
  NetworkError,
  isApiError,
  isNetworkError,
} from "../api/errors"
import { api, configureHttp, resetHttpConfig } from "../api/http"
import type { Profile, RobotEventsResponse } from "../api/types"
import {
  makeAckRobotEventResponse,
  makeBuyRequest,
  makeMixList,
  makeMixesResponse,
  makeProfile,
  makeRobotEventsResponse,
} from "./factories"
import type { CapturedRequest, StubReply } from "./fetchStub"
import {
  FetchStub,
  createFetchStub,
  installFetchStub,
  normalizeStubPath,
  reply,
} from "./fetchStub"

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

describe("normalizeStubPath", () => {
  it("strips the /api prefix, query, hash and trailing slashes", () => {
    expect(normalizeStubPath("/api/mixer")).toBe("/mixer")
    expect(normalizeStubPath("/api/mixer/")).toBe("/mixer")
    expect(normalizeStubPath("/api/robot-events?x=1#top")).toBe("/robot-events")
    expect(normalizeStubPath("mixers/slots")).toBe("/mixers/slots")
  })

  it("keeps paths that only look like /api and maps bare /api to /", () => {
    expect(normalizeStubPath("/apiary")).toBe("/apiary")
    expect(normalizeStubPath("/api")).toBe("/")
    expect(normalizeStubPath("/")).toBe("/")
  })
})

describe("FetchStub — routing", () => {
  it("routes by method + path without touching global fetch", async () => {
    const originalFetch = globalThis.fetch
    const stub = createFetchStub()
    const profile = makeProfile()
    stub.on("GET", "/user/profile", { json: profile })

    expect(globalThis.fetch).toBe(originalFetch)
    await expect(stub.fetch("/api/user/profile")).resolves.toBeInstanceOf(
      Response
    )
    const body = await (await stub.fetch("/api/user/profile")).json()
    expect(body).toEqual(profile)
  })

  it("treats /api/user/profile and /user/profile as the same route", async () => {
    const stub = new FetchStub()
    const profile = makeProfile({ username: "routes" })
    stub.on("GET", "/api/user/profile", { json: profile })
    vi.stubGlobal("fetch", stub.fetch)

    await expect(api<Profile>("/user/profile")).resolves.toEqual(profile)
    await expect(
      (await stub.fetch("http://localhost:8090/api/user/profile")).json()
    ).resolves.toEqual(profile)
  })

  it("verifies the HTTP method and answers a mismatch with a 404 envelope", async () => {
    const stub = new FetchStub()
    stub.on("POST", "/market/buy", { json: { message: "bought" } })
    vi.stubGlobal("fetch", stub.fetch)

    const error = asApiError(await captureError(api("/market/buy")))
    expect(error.status).toBe(404)
    expect(error.code).toBe("not found")
    expect(error.serverMessage).toContain("GET /market/buy")
    expect(error.serverMessage).toContain("registered for POST")
    expect(stub.requests).toHaveLength(1)
    expect(stub.requests[0].method).toBe("GET")
  })

  it("answers an unknown path with a 404 envelope", async () => {
    const stub = new FetchStub()
    vi.stubGlobal("fetch", stub.fetch)

    const error = asApiError(await captureError(api("/does/not/exist")))
    expect(error.status).toBe(404)
    expect(error.code).toBe("not found")
    expect(error.serverMessage).toBe(
      "No fetch stub route for GET /does/not/exist"
    )
  })

  it("does not match a path with a different segment count", async () => {
    const stub = new FetchStub()
    stub.on("PATCH", "/mixers/:id/upgrade", { json: { ok: true } })
    vi.stubGlobal("fetch", stub.fetch)

    const error = asApiError(
      await captureError(api("/mixers/upgrade", { method: "PATCH" }))
    )
    expect(error.status).toBe(404)
  })

  it("lets the first registered matching route win", async () => {
    const stub = new FetchStub()
    vi.stubGlobal("fetch", stub.fetch)
    stub.on("GET", "/user/profile", { json: makeProfile({ balance: 1 }) })
    stub.on("GET", "/user/profile", { json: makeProfile({ balance: 2 }) })

    const profile = await api<Profile>("/user/profile")
    expect(profile.balance).toBe(1)
  })

  it("captures :param segments and passes them to the handler", async () => {
    const stub = new FetchStub()
    vi.stubGlobal("fetch", stub.fetch)
    stub.on("PATCH", "/robot-events/:id/ack", (request) =>
      reply.json(makeAckRobotEventResponse({ id: Number(request.params.id) }))
    )

    const ack = await api<{ id: number }>("/robot-events/42/ack", {
      method: "PATCH",
    })
    expect(ack.id).toBe(42)
    expect(stub.requests[0].params).toEqual({ id: "42" })
    expect(stub.requests[0].path).toBe("/robot-events/42/ack")
  })

  it("requires every expected query parameter to match", async () => {
    const stub = new FetchStub()
    vi.stubGlobal("fetch", stub.fetch)
    const included = makeRobotEventsResponse()
    stub.on(
      "GET",
      "/robot-events",
      { json: included },
      {
        query: { include_acknowledged: true },
      }
    )
    stub.on(
      "GET",
      "/robot-events",
      { json: { events: null } },
      {
        query: { include_acknowledged: false },
      }
    )

    const on = await api<RobotEventsResponse>("/robot-events", {
      query: { include_acknowledged: true },
    })
    const off = await api<RobotEventsResponse>("/robot-events", {
      query: { include_acknowledged: false },
    })
    expect(on.events).toHaveLength(1)
    expect(off.events).toBeNull()

    const missing = asApiError(await captureError(api("/robot-events")))
    expect(missing.status).toBe(404)
  })

  it("treats null/undefined query expectations as 'must be absent'", async () => {
    const stub = new FetchStub()
    vi.stubGlobal("fetch", stub.fetch)
    const profile = makeProfile()
    stub.on(
      "GET",
      "/user/profile",
      { json: profile },
      {
        query: { debug: null },
      }
    )

    await expect(api<Profile>("/user/profile")).resolves.toEqual(profile)
    const error = asApiError(
      await captureError(api("/user/profile", { query: { debug: "1" } }))
    )
    expect(error.status).toBe(404)
  })

  it("supports a `when` predicate over the captured request", async () => {
    const stub = new FetchStub()
    vi.stubGlobal("fetch", stub.fetch)
    configureHttp({ getToken: () => "secret-token" })
    stub.on(
      "GET",
      "/user/profile",
      { json: makeProfile({ username: "authorized" }) },
      {
        when: (request) =>
          request.headers["authorization"] === "Bearer secret-token",
      }
    )
    stub.on(
      "GET",
      "/user/profile",
      reply.error(401, "invalid or expired token")
    )

    const authorized = await api<Profile>("/user/profile")
    expect(authorized.username).toBe("authorized")

    configureHttp({ getToken: () => null })
    const error = asApiError(await captureError(api("/user/profile")))
    expect(error.status).toBe(401)
    expect(error.code).toBe("invalid or expired token")
    expect(stub.requests[1].params).toEqual({})
  })

  it("uses a custom fallback for unmatched requests when one is set", async () => {
    const fallback = vi.fn((request: CapturedRequest) =>
      reply.error(418, "teapot", `unexpected ${request.method} ${request.path}`)
    )
    const stub = new FetchStub({ fallback })
    vi.stubGlobal("fetch", stub.fetch)

    const error = asApiError(
      await captureError(api("/nope", { method: "DELETE" }))
    )
    expect(error.status).toBe(418)
    expect(error.code).toBe("teapot")
    expect(error.serverMessage).toBe("unexpected DELETE /nope")
    expect(fallback).toHaveBeenCalledTimes(1)
    expect(fallback.mock.calls[0][0].path).toBe("/nope")
    expect(stub.requests).toHaveLength(1)
  })

  it("setFallback(null) restores the default 404 reply", async () => {
    const stub = new FetchStub()
    vi.stubGlobal("fetch", stub.fetch)
    stub.setFallback(() => reply.json({ ok: false }))
    await expect(stub.fetch("/api/x").then((r) => r.json())).resolves.toEqual({
      ok: false,
    })

    stub.setFallback(null)
    await expect(stub.fetch("/api/x")).resolves.toMatchObject({ status: 404 })
  })
})

describe("FetchStub — sequences", () => {
  it("consumes a FIFO sequence and 404s once it is exhausted", async () => {
    const stub = new FetchStub()
    vi.stubGlobal("fetch", stub.fetch)
    const first = makeMixesResponse({ mixes: makeMixList(1) })
    const second = makeMixesResponse({ mixes: null })
    stub.on("GET", "/mixer", [{ json: first }, { json: second }])

    await expect(api("/mixer")).resolves.toEqual(first)
    await expect(api("/mixer")).resolves.toEqual(second)

    const error = asApiError(await captureError(api("/mixer")))
    expect(error.status).toBe(404)
    expect(stub.requests).toHaveLength(3)
  })

  it("falls through to a later route once the sequence is spent", async () => {
    const stub = new FetchStub()
    vi.stubGlobal("fetch", stub.fetch)
    stub.on("GET", "/user/profile", [
      { json: makeProfile({ balance: 10 }) },
      { json: makeProfile({ balance: 20 }) },
    ])
    stub.on("GET", "/user/profile", { json: makeProfile({ balance: 30 }) })

    const balances: number[] = []
    for (let i = 0; i < 3; i++) {
      balances.push((await api<Profile>("/user/profile")).balance)
    }
    expect(balances).toEqual([10, 20, 30])
  })

  it("calls handler entries of a sequence once each, in order", async () => {
    const stub = new FetchStub()
    const first = vi.fn((request: CapturedRequest): StubReply => ({
      json: { n: 1, path: request.path },
    }))
    const second = vi.fn(() => reply.json({ n: 2 }))
    stub.on("GET", "/counter", [first, second])

    const firstBody = await (await stub.fetch("/api/counter")).json()
    const secondBody = await (await stub.fetch("/api/counter")).json()
    expect(firstBody).toEqual({ n: 1, path: "/counter" })
    expect(secondBody).toEqual({ n: 2 })
    expect(first).toHaveBeenCalledTimes(1)
    expect(second).toHaveBeenCalledTimes(1)
    expect(first.mock.calls[0][0].path).toBe("/counter")
  })

  it("once() matches a single request, then removes itself", async () => {
    const stub = new FetchStub()
    vi.stubGlobal("fetch", stub.fetch)
    stub.once("POST", "/market/buy", { json: { message: "bought" } })

    await expect(
      stub.fetch("/api/market/buy", { method: "POST" })
    ).resolves.toMatchObject({ status: 200 })
    const error = asApiError(
      await captureError(api("/market/buy", { method: "POST" }))
    )
    expect(error.status).toBe(404)
  })

  it("reuses a single reply for every match", async () => {
    const stub = new FetchStub()
    vi.stubGlobal("fetch", stub.fetch)
    const profile = makeProfile()
    stub.on("GET", "/user/profile", { json: profile })

    await expect(api("/user/profile")).resolves.toEqual(profile)
    await expect(api("/user/profile")).resolves.toEqual(profile)
    expect(stub.requests).toHaveLength(2)
  })

  it("awaits async handlers before answering", async () => {
    const stub = new FetchStub()
    vi.stubGlobal("fetch", stub.fetch)
    const profile = makeProfile({ username: "deferred" })
    let resolveReply: ((value: StubReply) => void) | undefined
    stub.on(
      "GET",
      "/user/profile",
      () =>
        new Promise<StubReply>((resolve) => {
          resolveReply = resolve
        })
    )

    let settled = false
    const pending = api<Profile>("/user/profile").then((value) => {
      settled = true
      return value
    })
    await vi.waitFor(() => expect(resolveReply).toBeTypeOf("function"))
    expect(settled).toBe(false)
    expect(stub.requests).toHaveLength(1)

    resolveReply?.(reply.json(profile))
    await expect(pending).resolves.toEqual(profile)
    expect(settled).toBe(true)
  })

  it("rejects an empty reply sequence at registration time", () => {
    const stub = new FetchStub()
    expect(() => stub.on("GET", "/x", [])).toThrow(/Empty reply sequence/)
  })
})

describe("FetchStub — request capture", () => {
  it("captures url, method, headers, raw body, parsed JSON and query", async () => {
    const stub = new FetchStub()
    vi.stubGlobal("fetch", stub.fetch)
    configureHttp({ getToken: () => "tok-123" })
    stub.on("POST", "/market/buy", { json: { message: "ok" } })
    const body = makeBuyRequest({ market_id: 77, amount: 3 })

    await api("/market/buy", {
      method: "POST",
      body,
      query: { dry: true, note: "a b" },
    })

    expect(stub.requests).toHaveLength(1)
    const [request] = stub.requests
    expect(request.url).toBe("/api/market/buy?dry=true&note=a+b")
    expect(request.path).toBe("/market/buy")
    expect(request.method).toBe("POST")
    expect(request.headers["authorization"]).toBe("Bearer tok-123")
    expect(request.headers["content-type"]).toBe("application/json")
    expect(request.headers["accept"]).toBe("application/json")
    expect(request.body).toBe(JSON.stringify(body))
    expect(request.json).toEqual(body)
    expect(request.query.get("dry")).toBe("true")
    expect(request.query.get("note")).toBe("a b")
    expect(request.signal).toBeInstanceOf(AbortSignal)
  })

  it("records GET requests with no body as body: null and json: undefined", async () => {
    const stub = new FetchStub()
    vi.stubGlobal("fetch", stub.fetch)
    stub.on("GET", "/user/profile", { json: makeProfile() })

    await api("/user/profile")

    const [request] = stub.requests
    expect(request.body).toBeNull()
    expect(request.json).toBeUndefined()
    expect(request.query.toString()).toBe("")
    expect(request.headers["content-type"]).toBeUndefined()
  })

  it("captures unmatched requests too", async () => {
    const stub = new FetchStub()
    await expect(stub.fetch("/api/missing")).resolves.toMatchObject({
      status: 404,
    })
    expect(stub.requests).toHaveLength(1)
    expect(stub.requests[0].path).toBe("/missing")
  })

  it("filters calls() by method and normalized path", async () => {
    const stub = new FetchStub()
    stub.on("GET", "/user/profile", { json: makeProfile() })
    stub.on("POST", "/market/buy", { json: { message: "ok" } })

    await stub.fetch("/api/user/profile")
    await stub.fetch("/api/market/buy", { method: "POST" })
    await stub.fetch("/api/market/buy", { method: "POST" })

    expect(stub.calls()).toHaveLength(3)
    expect(stub.calls("GET")).toHaveLength(1)
    expect(stub.calls("POST", "/api/market/buy")).toHaveLength(2)
    expect(stub.calls("POST", "/market/buy")).toHaveLength(2)
    expect(stub.calls("GET", "/market/buy")).toEqual([])
  })

  it("keeps the requests array reference stable across reset", async () => {
    const stub = new FetchStub()
    const requests = stub.requests
    stub.on("GET", "/user/profile", { json: makeProfile() })
    await stub.fetch("/api/user/profile")
    expect(requests).toHaveLength(1)

    stub.reset()
    expect(requests).toHaveLength(0)
    expect(stub.requests).toBe(requests)
    await stub.fetch("/api/user/profile")
    expect(requests).toHaveLength(1)
    expect(requests[0].url).toBe("/api/user/profile")
  })
})

describe("FetchStub — reset", () => {
  it("resetRequests() clears the log but keeps routes", async () => {
    const stub = new FetchStub()
    stub.on("GET", "/user/profile", { json: makeProfile() })
    await stub.fetch("/api/user/profile")
    stub.resetRequests()

    expect(stub.requests).toHaveLength(0)
    await expect(stub.fetch("/api/user/profile")).resolves.toMatchObject({
      status: 200,
    })
    expect(stub.requests).toHaveLength(1)
  })

  it("reset() clears routes, requests and the fallback", async () => {
    const stub = new FetchStub()
    stub.setFallback(() => reply.json({ custom: true }))
    stub.on("GET", "/user/profile", { json: makeProfile() })
    await stub.fetch("/api/user/profile")
    await stub.fetch("/api/unmatched")

    stub.reset()
    expect(stub.requests).toHaveLength(0)
    await expect(stub.fetch("/api/user/profile")).resolves.toMatchObject({
      status: 404,
    })
    await expect(stub.fetch("/api/unmatched")).resolves.toMatchObject({
      status: 404,
    })
    expect(stub.requests).toHaveLength(2)
  })
})

describe("FetchStub — reply kinds through api()", () => {
  it("returns JSON with status, content-type and custom headers (Date capture)", async () => {
    const stub = new FetchStub()
    vi.stubGlobal("fetch", stub.fetch)
    const onServerDate = vi.fn()
    configureHttp({ onServerDate })
    const dateHeader = "Thu, 15 Jan 2026 12:00:00 GMT"
    stub.on("POST", "/auth/register", {
      ...reply.json({ message: "registration successful" }, { status: 201 }),
      headers: { Date: dateHeader, "X-Trace": "abc" },
    })

    const result = await api<{ message: string }>("/auth/register", {
      method: "POST",
      body: { username: "a", password: "b" },
      auth: false,
    })
    expect(result).toEqual({ message: "registration successful" })
    expect(onServerDate).toHaveBeenCalledWith(dateHeader)
  })

  it("maps an error envelope reply to ApiError", async () => {
    const stub = new FetchStub()
    vi.stubGlobal("fetch", stub.fetch)
    stub.on(
      "POST",
      "/market/buy",
      reply.error(409, "insufficient balance", "You do not have enough coins.")
    )

    const error = asApiError(
      await captureError(api("/market/buy", { method: "POST" }))
    )
    expect(error.status).toBe(409)
    expect(error.code).toBe("insufficient balance")
    expect(error.serverMessage).toBe("You do not have enough coins.")
  })

  it("omits the message key from the envelope when none is given", async () => {
    const stub = new FetchStub()
    stub.on("GET", "/x", reply.error(403, "forbidden"))

    const response = await stub.fetch("/api/x")
    expect(response.status).toBe(403)
    await expect(response.json()).resolves.toEqual({ error: "forbidden" })
  })

  it("serves raw text bodies (plain-text errors and non-JSON 2xx)", async () => {
    const stub = new FetchStub()
    vi.stubGlobal("fetch", stub.fetch)
    stub.on("GET", "/down", reply.text("upstream exploded", { status: 502 }))
    stub.on("GET", "/broken", reply.text("<html>not json</html>"))

    const error = asApiError(await captureError(api("/down")))
    expect(error.status).toBe(502)
    expect(error.code).toBe("unexpected error")
    expect(error.serverMessage).toBe("upstream exploded")

    const invalid = asApiError(await captureError(api("/broken")))
    expect(invalid.status).toBe(200)
    expect(invalid.code).toBe("invalid response")
  })

  it("returns an empty body for empty()/204 replies so api() yields undefined", async () => {
    const stub = new FetchStub()
    vi.stubGlobal("fetch", stub.fetch)
    stub.on("DELETE", "/materials/1/favorite", reply.empty())
    stub.on("POST", "/inventory/shelves", reply.empty(200))

    await expect(
      api("/materials/1/favorite", { method: "DELETE" })
    ).resolves.toBeUndefined()
    await expect(
      api("/inventory/shelves", { method: "POST" })
    ).resolves.toBeUndefined()

    const response = await stub.fetch("/api/materials/1/favorite", {
      method: "DELETE",
    })
    expect(response.status).toBe(204)
    expect(response.headers.get("content-type")).toBeNull()
  })

  it("rejects with TypeError on networkError replies", async () => {
    const stub = new FetchStub()
    vi.stubGlobal("fetch", stub.fetch)
    stub.on("GET", "/offline", reply.networkError())
    stub.on("GET", "/offline-custom", reply.networkError("DNS lookup failed"))

    const error = asNetworkError(await captureError(api("/offline")))
    expect(error.status).toBe(0)
    expect(error.kind).toBe("network")

    await expect(stub.fetch("/api/offline-custom")).rejects.toThrow(
      "DNS lookup failed"
    )
    await expect(stub.fetch("/api/offline-custom")).rejects.toBeInstanceOf(
      TypeError
    )
  })

  it("rejects with an AbortError DOMException on abort replies", async () => {
    const stub = new FetchStub()
    vi.stubGlobal("fetch", stub.fetch)
    stub.on("GET", "/aborted", reply.abort())
    stub.on("GET", "/aborted-reason", reply.abort("user cancelled"))

    const error = asNetworkError(await captureError(api("/aborted")))
    expect(error.kind).toBe("aborted")

    await expect(stub.fetch("/api/aborted-reason")).rejects.toMatchObject({
      name: "AbortError",
      message: "user cancelled",
    })
  })

  it("honours a signal that is already aborted without calling a handler", async () => {
    const stub = new FetchStub()
    const handler = vi.fn(() => reply.json(makeProfile()))
    stub.on("GET", "/user/profile", handler)
    const controller = new AbortController()
    controller.abort()

    await expect(
      stub.fetch("/api/user/profile", { signal: controller.signal })
    ).rejects.toMatchObject({ name: "AbortError" })
    expect(handler).not.toHaveBeenCalled()
    expect(stub.requests).toHaveLength(1)
  })

  it("delays replies and keeps pending requests abortable", async () => {
    const stub = new FetchStub()
    vi.stubGlobal("fetch", stub.fetch)
    stub.on(
      "GET",
      "/user/profile",
      reply.withDelay(reply.json(makeProfile()), 5_000)
    )
    const controller = new AbortController()
    const pending = api<Profile>("/user/profile", {
      signal: controller.signal,
    })
    await vi.waitFor(() => expect(stub.requests).toHaveLength(1))

    controller.abort()
    const error = asNetworkError(await captureError(pending))
    expect(error.kind).toBe("aborted")
  })

  it("resolves a delayed reply after the delay with fake timers", async () => {
    vi.useFakeTimers()
    const stub = new FetchStub()
    vi.stubGlobal("fetch", stub.fetch)
    const profile = makeProfile()
    stub.on("GET", "/user/profile", reply.withDelay(reply.json(profile), 250))

    let settled = false
    const pending = api<Profile>("/user/profile").then((value) => {
      settled = true
      return value
    })
    await vi.advanceTimersByTimeAsync(249)
    expect(settled).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    await expect(pending).resolves.toEqual(profile)
  })

  it("passes an Error networkError through unchanged to direct callers", async () => {
    const stub = new FetchStub()
    const failure = new Error("socket hang up")
    stub.on("GET", "/x", { networkError: failure })
    await expect(stub.fetch("/api/x")).rejects.toBe(failure)
  })
})

describe("installFetchStub", () => {
  it("installs via vi.stubGlobal and restore() puts the previous fetch back", async () => {
    const originalFetch = globalThis.fetch
    const installed = installFetchStub()
    installed.stub.on("GET", "/user/profile", { json: makeProfile() })

    expect(globalThis.fetch).toBe(installed.stub.fetch)
    expect(installed.requests).toBe(installed.stub.requests)
    await expect(api<Profile>("/user/profile")).resolves.toEqual(makeProfile())
    expect(installed.requests).toHaveLength(1)

    installed.restore()
    expect(globalThis.fetch).toBe(originalFetch)
  })

  it("restore() is idempotent and never clobbers a later fetch replacement", () => {
    const originalFetch = globalThis.fetch
    const first = installFetchStub()
    expect(globalThis.fetch).toBe(first.stub.fetch)
    first.restore()
    first.restore()
    expect(globalThis.fetch).toBe(originalFetch)

    const second = installFetchStub()
    const replacement = vi.fn()
    vi.stubGlobal("fetch", replacement)
    second.restore()
    expect(globalThis.fetch).toBe(replacement)
  })

  it("reset() clears routes and requests but keeps fetch installed", async () => {
    const installed = installFetchStub()
    installed.stub.on("GET", "/user/profile", { json: makeProfile() })
    await installed.stub.fetch("/api/user/profile")
    expect(installed.requests).toHaveLength(1)

    installed.reset()
    expect(installed.requests).toHaveLength(0)
    expect(globalThis.fetch).toBe(installed.stub.fetch)
    await expect(
      installed.stub.fetch("/api/user/profile")
    ).resolves.toMatchObject({ status: 404 })
  })

  it("accepts a fallback handler at install time", async () => {
    const installed = installFetchStub({
      fallback: () => reply.error(503, "unavailable", "try later"),
    })
    try {
      const error = asApiError(await captureError(api("/anything")))
      expect(error.status).toBe(503)
      expect(error.code).toBe("unavailable")
    } finally {
      installed.restore()
    }
  })
})
