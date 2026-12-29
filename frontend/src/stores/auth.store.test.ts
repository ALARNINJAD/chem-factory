import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  SESSION_STORAGE_KEY,
  getAuthToken,
  onUnauthorized,
  selectAccessToken,
  selectIsAuthenticated,
  useAuthStore,
  type PersistedSession,
} from "./auth.store"

const NOW_MS = Date.UTC(2026, 0, 1, 0, 0, 0)
const NOW_SECONDS = NOW_MS / 1000
const EXP_SECONDS = NOW_SECONDS + 3600
const EXP_MS = EXP_SECONDS * 1000
const USER_ID = 7
const USERNAME = "Ægir 炼金"

function base64Url(text: string): string {
  const bytes = new TextEncoder().encode(text)
  let binary = ""
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")
}

const HEADER = base64Url(JSON.stringify({ alg: "HS256", typ: "JWT" }))
const SIGNATURE = "c2lnbmF0dXJl"

function tokenFor(
  payload: Record<string, unknown> = {
    username: USERNAME,
    user_id: USER_ID,
    exp: EXP_SECONDS,
  }
): string {
  return `${HEADER}.${base64Url(JSON.stringify(payload))}.${SIGNATURE}`
}

function storedRaw(): string | null {
  return localStorage.getItem(SESSION_STORAGE_KEY)
}

function storedSession(): PersistedSession | null {
  const raw = storedRaw()
  return raw === null ? null : (JSON.parse(raw) as PersistedSession)
}

function seedStorage(value: unknown): void {
  localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(value))
}

function seedValidSession(overrides: Partial<PersistedSession> = {}): void {
  seedStorage({
    token: tokenFor(),
    userId: USER_ID,
    expMs: EXP_MS,
    ...overrides,
  })
}

function resetStore(): void {
  useAuthStore.setState({
    token: null,
    userId: null,
    username: null,
    expMs: null,
    hydrated: true,
    expired: false,
  })
}

const unsubscribers: Array<() => void> = []

function subscribe(handler: () => void): () => void {
  const unsubscribe = onUnauthorized(handler)
  unsubscribers.push(unsubscribe)
  return unsubscribe
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(NOW_MS)
  localStorage.clear()
  resetStore()
})

afterEach(() => {
  for (const unsubscribe of unsubscribers.splice(0)) unsubscribe()
  vi.restoreAllMocks()
  vi.useRealTimers()
  localStorage.clear()
})

describe("session persistence key", () => {
  it("uses chem-factory.session.v1", () => {
    expect(SESSION_STORAGE_KEY).toBe("chem-factory.session.v1")
  })
})

describe("initial unauthenticated state", () => {
  it("starts signed out and hydrated", () => {
    const state = useAuthStore.getState()

    expect(state.token).toBeNull()
    expect(state.userId).toBeNull()
    expect(state.username).toBeNull()
    expect(state.expMs).toBeNull()
    expect(state.hydrated).toBe(true)
    expect(state.expired).toBe(false)
    expect(state.isExpired()).toBe(false)
    expect(selectIsAuthenticated(state)).toBe(false)
    expect(selectAccessToken(state)).toBeNull()
    expect(getAuthToken()).toBeNull()
  })
})

describe("setSession", () => {
  it("stores the token, caller userId, decoded username and expMs", () => {
    const token = tokenFor()

    useAuthStore.getState().setSession({ token, userId: USER_ID })

    const state = useAuthStore.getState()
    expect(state.token).toBe(token)
    expect(state.userId).toBe(USER_ID)
    expect(state.username).toBe(USERNAME)
    expect(state.expMs).toBe(EXP_MS)
    expect(state.expired).toBe(false)
    expect(state.hydrated).toBe(true)
    expect(state.isExpired()).toBe(false)
    expect(selectIsAuthenticated(state)).toBe(true)
    expect(selectAccessToken(state)).toBe(token)
    expect(getAuthToken()).toBe(token)
  })

  it("persists only token, userId and expMs under the session key", () => {
    const token = tokenFor()

    useAuthStore.getState().setSession({ token, userId: USER_ID })

    expect(storedSession()).toEqual({ token, userId: USER_ID, expMs: EXP_MS })
    expect(Object.keys(storedSession() ?? {}).sort()).toEqual([
      "expMs",
      "token",
      "userId",
    ])
    expect(storedRaw()).not.toContain("password")
    expect(storedRaw()).not.toContain("username")
  })

  it("does not alter the URL", () => {
    const href = window.location.href

    useAuthStore.getState().setSession({ token: tokenFor(), userId: USER_ID })

    expect(window.location.href).toBe(href)
  })

  it("clears a previous session when the new token is malformed", () => {
    useAuthStore.getState().setSession({ token: tokenFor(), userId: USER_ID })

    useAuthStore.getState().setSession({ token: "not-a-jwt", userId: USER_ID })

    const state = useAuthStore.getState()
    expect(state.token).toBeNull()
    expect(state.userId).toBeNull()
    expect(state.username).toBeNull()
    expect(state.expMs).toBeNull()
    expect(state.expired).toBe(false)
    expect(storedRaw()).toBeNull()
  })

  it.each([
    ["empty token", ""],
    [
      "two segments",
      `${HEADER}.${base64Url(JSON.stringify({ username: "a", user_id: 1, exp: EXP_SECONDS }))}`,
    ],
    ["token without exp", tokenFor({ username: "alice", user_id: USER_ID })],
    [
      "token without username",
      tokenFor({ user_id: USER_ID, exp: EXP_SECONDS }),
    ],
  ])("rejects %s without writing storage", (_label, token) => {
    useAuthStore.getState().setSession({ token, userId: USER_ID })

    expect(useAuthStore.getState().token).toBeNull()
    expect(useAuthStore.getState().expired).toBe(false)
    expect(storedRaw()).toBeNull()
  })

  it("rejects a token that is already expired at the boundary", () => {
    const token = tokenFor({
      username: USERNAME,
      user_id: USER_ID,
      exp: NOW_SECONDS,
    })

    useAuthStore.getState().setSession({ token, userId: USER_ID })

    expect(useAuthStore.getState().token).toBeNull()
    expect(useAuthStore.getState().expired).toBe(false)
    expect(storedRaw()).toBeNull()
  })

  it("accepts a token that expires one second from now", () => {
    const token = tokenFor({
      username: USERNAME,
      user_id: USER_ID,
      exp: NOW_SECONDS + 1,
    })

    useAuthStore.getState().setSession({ token, userId: USER_ID })

    expect(useAuthStore.getState().expMs).toBe(NOW_MS + 1000)
    expect(useAuthStore.getState().isExpired()).toBe(false)

    vi.setSystemTime(NOW_MS + 1000)
    expect(useAuthStore.getState().isExpired()).toBe(true)
  })

  it.each([
    ["zero", 0],
    ["negative", -1],
    ["fractional", 7.5],
    ["NaN", Number.NaN],
    ["Infinity", Number.POSITIVE_INFINITY],
  ])("rejects an invalid userId (%s)", (_label, userId) => {
    useAuthStore.getState().setSession({ token: tokenFor(), userId })

    expect(useAuthStore.getState().token).toBeNull()
    expect(storedRaw()).toBeNull()
  })

  it("keeps the in-memory session when localStorage rejects the write", () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("quota", "QuotaExceededError")
    })
    const token = tokenFor()

    useAuthStore.getState().setSession({ token, userId: USER_ID })

    expect(useAuthStore.getState().token).toBe(token)
    expect(useAuthStore.getState().username).toBe(USERNAME)
    expect(storedRaw()).toBeNull()
  })
})

describe("logout", () => {
  it("clears state and persisted session without marking it expired", () => {
    useAuthStore.getState().setSession({ token: tokenFor(), userId: USER_ID })
    localStorage.setItem("chem-factory.discoveries.v1", "[]")

    useAuthStore.getState().logout()

    const state = useAuthStore.getState()
    expect(state.token).toBeNull()
    expect(state.userId).toBeNull()
    expect(state.username).toBeNull()
    expect(state.expMs).toBeNull()
    expect(state.expired).toBe(false)
    expect(state.isExpired()).toBe(false)
    expect(storedRaw()).toBeNull()
    expect(localStorage.getItem("chem-factory.discoveries.v1")).toBe("[]")
  })

  it("does not notify onUnauthorized listeners", () => {
    const listener = vi.fn()
    subscribe(listener)
    useAuthStore.getState().setSession({ token: tokenFor(), userId: USER_ID })

    useAuthStore.getState().logout()

    expect(listener).not.toHaveBeenCalled()
  })

  it("is safe when already signed out", () => {
    expect(() => useAuthStore.getState().logout()).not.toThrow()
    expect(storedRaw()).toBeNull()
    expect(useAuthStore.getState().expired).toBe(false)
  })
})

describe("expireSession", () => {
  it("clears the session, marks it expired and notifies listeners once", () => {
    const first = vi.fn()
    const second = vi.fn()
    subscribe(first)
    subscribe(second)
    useAuthStore.getState().setSession({ token: tokenFor(), userId: USER_ID })

    useAuthStore.getState().expireSession()

    const state = useAuthStore.getState()
    expect(state.token).toBeNull()
    expect(state.userId).toBeNull()
    expect(state.username).toBeNull()
    expect(state.expMs).toBeNull()
    expect(state.expired).toBe(true)
    expect(state.hydrated).toBe(true)
    expect(state.isExpired()).toBe(false)
    expect(selectIsAuthenticated(state)).toBe(false)
    expect(getAuthToken()).toBeNull()
    expect(storedRaw()).toBeNull()
    expect(first).toHaveBeenCalledTimes(1)
    expect(second).toHaveBeenCalledTimes(1)
  })

  it("does not notify again for repeated calls (concurrent 401s)", () => {
    const listener = vi.fn()
    subscribe(listener)
    useAuthStore.getState().setSession({ token: tokenFor(), userId: USER_ID })

    useAuthStore.getState().expireSession()
    useAuthStore.getState().expireSession()

    expect(listener).toHaveBeenCalledTimes(1)
    expect(useAuthStore.getState().expired).toBe(true)
    expect(storedRaw()).toBeNull()
  })

  it("does nothing when there is no active session", () => {
    const listener = vi.fn()
    subscribe(listener)

    useAuthStore.getState().expireSession()

    expect(listener).not.toHaveBeenCalled()
    expect(useAuthStore.getState().expired).toBe(false)
    expect(useAuthStore.getState().token).toBeNull()
  })

  it("honours unsubscribed listeners", () => {
    const removed = vi.fn()
    const kept = vi.fn()
    const unsubscribe = subscribe(removed)
    subscribe(kept)
    unsubscribe()
    useAuthStore.getState().setSession({ token: tokenFor(), userId: USER_ID })

    useAuthStore.getState().expireSession()

    expect(removed).not.toHaveBeenCalled()
    expect(kept).toHaveBeenCalledTimes(1)
  })

  it("isolates a throwing listener", () => {
    const consoleError = vi
      .spyOn(console, "error")
      .mockImplementation(() => undefined)
    const healthy = vi.fn()
    subscribe(() => {
      throw new Error("navigation failed")
    })
    subscribe(healthy)
    useAuthStore.getState().setSession({ token: tokenFor(), userId: USER_ID })

    expect(() => useAuthStore.getState().expireSession()).not.toThrow()

    expect(healthy).toHaveBeenCalledTimes(1)
    expect(consoleError).toHaveBeenCalledTimes(1)
    expect(useAuthStore.getState().expired).toBe(true)
    expect(storedRaw()).toBeNull()
  })
})

describe("hydrate", () => {
  it("restores a valid persisted session and decodes the username", () => {
    const token = tokenFor()
    seedStorage({
      token,
      userId: USER_ID,
      expMs: EXP_MS,
      username: "stale-name",
      password: "never-stored",
    })

    useAuthStore.getState().hydrate()

    const state = useAuthStore.getState()
    expect(state.token).toBe(token)
    expect(state.userId).toBe(USER_ID)
    expect(state.username).toBe(USERNAME)
    expect(state.expMs).toBe(EXP_MS)
    expect(state.expired).toBe(false)
    expect(state.hydrated).toBe(true)
    expect(state.isExpired()).toBe(false)
    expect(getAuthToken()).toBe(token)
    expect(storedSession()).toMatchObject({
      token,
      userId: USER_ID,
      expMs: EXP_MS,
    })
  })

  it("restores a session that expires one millisecond in the future", () => {
    const token = tokenFor({
      username: USERNAME,
      user_id: USER_ID,
      exp: NOW_SECONDS + 0.001,
    })
    seedStorage({ token, userId: USER_ID, expMs: NOW_MS + 1 })

    useAuthStore.getState().hydrate()

    expect(useAuthStore.getState().token).not.toBeNull()
    expect(useAuthStore.getState().expired).toBe(false)
  })

  it("clears an expired persisted session and sets expired", () => {
    const listener = vi.fn()
    subscribe(listener)
    seedValidSession()

    vi.setSystemTime(EXP_MS)
    useAuthStore.getState().hydrate()

    const state = useAuthStore.getState()
    expect(state.token).toBeNull()
    expect(state.userId).toBeNull()
    expect(state.username).toBeNull()
    expect(state.expMs).toBeNull()
    expect(state.expired).toBe(true)
    expect(state.hydrated).toBe(true)
    expect(storedRaw()).toBeNull()
    expect(listener).not.toHaveBeenCalled()
  })

  it("clears a persisted session that expired in the past", () => {
    seedValidSession()

    vi.setSystemTime(EXP_MS + 24 * 3600 * 1000)
    useAuthStore.getState().hydrate()

    expect(useAuthStore.getState().token).toBeNull()
    expect(useAuthStore.getState().expired).toBe(true)
    expect(storedRaw()).toBeNull()
  })

  it.each([
    ["corrupt JSON", "{not valid json"],
    ["JSON null", "null"],
    ["a JSON array", "[]"],
    ["a JSON string", '"token"'],
    ["a JSON number", "42"],
    ["an empty object", "{}"],
    ["missing token", JSON.stringify({ userId: USER_ID, expMs: EXP_MS })],
    [
      "empty token",
      JSON.stringify({ token: "", userId: USER_ID, expMs: EXP_MS }),
    ],
    [
      "non-string token",
      JSON.stringify({ token: 123, userId: USER_ID, expMs: EXP_MS }),
    ],
    ["missing userId", JSON.stringify({ token: tokenFor(), expMs: EXP_MS })],
    [
      "zero userId",
      JSON.stringify({ token: tokenFor(), userId: 0, expMs: EXP_MS }),
    ],
    [
      "string userId",
      JSON.stringify({ token: tokenFor(), userId: "7", expMs: EXP_MS }),
    ],
    ["missing expMs", JSON.stringify({ token: tokenFor(), userId: USER_ID })],
    [
      "zero expMs",
      JSON.stringify({ token: tokenFor(), userId: USER_ID, expMs: 0 }),
    ],
    [
      "string expMs",
      JSON.stringify({
        token: tokenFor(),
        userId: USER_ID,
        expMs: "1800000000000",
      }),
    ],
    [
      "expMs that does not match the token",
      JSON.stringify({ token: tokenFor(), userId: USER_ID, expMs: EXP_MS + 1 }),
    ],
    [
      "a malformed token",
      JSON.stringify({ token: "not-a-jwt", userId: USER_ID, expMs: EXP_MS }),
    ],
    [
      "a token without exp",
      JSON.stringify({
        token: tokenFor({ username: USERNAME, user_id: USER_ID }),
        userId: USER_ID,
        expMs: EXP_MS,
      }),
    ],
    [
      "a token without username",
      JSON.stringify({
        token: tokenFor({ user_id: USER_ID, exp: EXP_SECONDS }),
        userId: USER_ID,
        expMs: EXP_MS,
      }),
    ],
  ])("ignores and removes malformed storage: %s", (_label, raw) => {
    useAuthStore.getState().setSession({ token: tokenFor(), userId: USER_ID })
    localStorage.setItem(SESSION_STORAGE_KEY, raw)

    useAuthStore.getState().hydrate()

    const state = useAuthStore.getState()
    expect(state.token).toBeNull()
    expect(state.userId).toBeNull()
    expect(state.username).toBeNull()
    expect(state.expMs).toBeNull()
    expect(state.expired).toBe(false)
    expect(state.hydrated).toBe(true)
    expect(storedRaw()).toBeNull()
  })

  it("signs out when storage is empty", () => {
    useAuthStore.getState().setSession({ token: tokenFor(), userId: USER_ID })
    localStorage.removeItem(SESSION_STORAGE_KEY)

    useAuthStore.getState().hydrate()

    expect(useAuthStore.getState().token).toBeNull()
    expect(useAuthStore.getState().expired).toBe(false)
    expect(useAuthStore.getState().hydrated).toBe(true)
  })

  it("re-syncs after a persisted session is written outside the store", () => {
    useAuthStore.getState().logout()
    seedValidSession()

    useAuthStore.getState().hydrate()

    expect(useAuthStore.getState().token).toBe(tokenFor())
    expect(useAuthStore.getState().username).toBe(USERNAME)
    expect(useAuthStore.getState().expired).toBe(false)
  })
})

describe("boot hydration at store creation", () => {
  it("reads a valid persisted session synchronously on import", async () => {
    vi.resetModules()
    const token = tokenFor()
    seedStorage({ token, userId: USER_ID, expMs: EXP_MS })

    const fresh = await import("./auth.store")
    const state = fresh.useAuthStore.getState()

    expect(state.token).toBe(token)
    expect(state.userId).toBe(USER_ID)
    expect(state.username).toBe(USERNAME)
    expect(state.expMs).toBe(EXP_MS)
    expect(state.hydrated).toBe(true)
    expect(state.expired).toBe(false)
  })

  it("clears an expired persisted session on import and sets expired", async () => {
    vi.resetModules()
    seedValidSession()

    vi.setSystemTime(EXP_MS + 1)
    const fresh = await import("./auth.store")
    const state = fresh.useAuthStore.getState()

    expect(state.token).toBeNull()
    expect(state.userId).toBeNull()
    expect(state.username).toBeNull()
    expect(state.expMs).toBeNull()
    expect(state.hydrated).toBe(true)
    expect(state.expired).toBe(true)
    expect(localStorage.getItem(fresh.SESSION_STORAGE_KEY)).toBeNull()
  })

  it("starts signed out and hydrated when nothing is persisted", async () => {
    vi.resetModules()

    const fresh = await import("./auth.store")
    const state = fresh.useAuthStore.getState()

    expect(state.token).toBeNull()
    expect(state.hydrated).toBe(true)
    expect(state.expired).toBe(false)
  })
})
