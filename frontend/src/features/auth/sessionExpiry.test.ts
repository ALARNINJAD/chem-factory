import { act, renderHook } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { MAX_TIMEOUT_MS } from "@/lib/jwt"
import { safeNext } from "@/lib/safeNext"
import { onUnauthorized, useAuthStore } from "@/stores/auth.store"
import type { AuthState } from "@/stores/auth.store"
import {
  handleUnauthorized,
  isAuthPath,
  loginRedirectUrl,
  returnPath,
  startSessionExpiryTimer,
  useSessionExpiryTimer,
  type LocationLike,
} from "./sessionExpiry"

const NOW_MS = Date.UTC(2026, 0, 1, 0, 0, 0)

function base64Url(text: string): string {
  const bytes = new TextEncoder().encode(text)
  let binary = ""
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")
}

/** Unsigned JWT carrying the claims `setSession` decodes (never sent anywhere). */
function tokenWithExp(expSeconds: number): string {
  const header = base64Url(JSON.stringify({ alg: "HS256", typ: "JWT" }))
  const payload = base64Url(
    JSON.stringify({ username: "alice", user_id: 7, exp: expSeconds })
  )
  return `${header}.${payload}.c2ln`
}

const SIGNED_OUT: Pick<
  AuthState,
  "token" | "userId" | "username" | "expMs" | "hydrated" | "expired"
> = {
  token: null,
  userId: null,
  username: null,
  expMs: null,
  hydrated: true,
  expired: false,
}

function nextParam(target: string): string | null {
  return new URL(target, "http://localhost").searchParams.get("next")
}

describe("loginRedirectUrl", () => {
  it("encodes the current path and query as next; appends reason=expired last", () => {
    expect(loginRedirectUrl({ pathname: "/play", search: "" })).toBe(
      "/login?next=%2Fplay"
    )
    expect(
      loginRedirectUrl(
        { pathname: "/play", search: "?mode=2d" },
        { expired: true }
      )
    ).toBe("/login?next=%2Fplay%3Fmode%3D2d&reason=expired")
  })

  it("never attaches next on /login or /register (loop prevention)", () => {
    expect(
      loginRedirectUrl({ pathname: "/login", search: "?next=%2Fplay" })
    ).toBe("/login")
    expect(
      loginRedirectUrl({ pathname: "/login/", search: "" }, { expired: true })
    ).toBe("/login?reason=expired")
    expect(
      loginRedirectUrl(
        { pathname: "/register", search: "?x=1" },
        { expired: true }
      )
    ).toBe("/login?reason=expired")
    expect(isAuthPath("/login")).toBe(true)
    expect(isAuthPath("/register/")).toBe(true)
    expect(isAuthPath("/play")).toBe(false)
  })

  it("drops external and protocol-relative paths (no open redirect)", () => {
    expect(
      returnPath({ pathname: "//evil.example/play", search: "" })
    ).toBeNull()
    expect(returnPath({ pathname: "play", search: "" })).toBeNull()
    expect(
      returnPath({ pathname: "https://evil.example", search: "" })
    ).toBeNull()
    for (const pathname of [
      "//evil.example/play",
      "https://evil.example",
      "play",
    ]) {
      const url = loginRedirectUrl({ pathname, search: "" }, { expired: true })
      expect(url).toBe("/login?reason=expired")
    }
  })

  it("round-trips through safeNext when next is consumed; others fall back to /play", () => {
    for (const [pathname, search, expected] of [
      ["/play", "", "/play"],
      ["/play", "?mode=2d", "/play?mode=2d"],
    ] as const) {
      const target = loginRedirectUrl({ pathname, search }, { expired: true })
      expect(nextParam(target)).toBe(expected)
      expect(safeNext(nextParam(target))).toBe(expected)
    }
    expect(
      safeNext(nextParam(loginRedirectUrl({ pathname: "/", search: "" })))
    ).toBe("/play")
    expect(safeNext(null)).toBe("/play")
  })
})

describe("startSessionExpiryTimer", () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(NOW_MS)
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it("calls onExpire once when expMs is reached, not before", () => {
    const onExpire = vi.fn()
    startSessionExpiryTimer(NOW_MS + 1_000, onExpire)
    vi.advanceTimersByTime(999)
    expect(onExpire).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(onExpire).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(60_000)
    expect(onExpire).toHaveBeenCalledTimes(1)
  })

  it("fires immediately for an already-elapsed expiry and schedules nothing", () => {
    const onExpire = vi.fn()
    startSessionExpiryTimer(NOW_MS - 1, onExpire)
    expect(onExpire).toHaveBeenCalledTimes(1)
    expect(vi.getTimerCount()).toBe(0)
  })

  it("cleanup cancels a pending expiry", () => {
    const onExpire = vi.fn()
    const cancel = startSessionExpiryTimer(NOW_MS + 1_000, onExpire)
    vi.advanceTimersByTime(500)
    cancel()
    vi.advanceTimersByTime(10_000)
    expect(onExpire).not.toHaveBeenCalled()
    expect(vi.getTimerCount()).toBe(0)
  })

  it("chunks expiries beyond the setTimeout limit", () => {
    const onExpire = vi.fn()
    startSessionExpiryTimer(NOW_MS + MAX_TIMEOUT_MS + 5_000, onExpire)
    vi.advanceTimersByTime(MAX_TIMEOUT_MS - 1)
    expect(onExpire).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(onExpire).not.toHaveBeenCalled() // re-armed for the remaining 5 s
    expect(vi.getTimerCount()).toBe(1)
    vi.advanceTimersByTime(4_999)
    expect(onExpire).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(onExpire).toHaveBeenCalledTimes(1)
  })

  it("re-reads the injected clock on wake-up (sleep/clock jump past expMs)", () => {
    let now = 0
    const onExpire = vi.fn()
    startSessionExpiryTimer(1_000, onExpire, () => now)
    now = 2_500
    vi.advanceTimersByTime(1_000)
    expect(onExpire).toHaveBeenCalledTimes(1)
  })

  it("re-arms for the remainder when the timer fires before expMs", () => {
    let now = 0
    const onExpire = vi.fn()
    startSessionExpiryTimer(1_000, onExpire, () => now)
    now = 400
    vi.advanceTimersByTime(1_000)
    expect(onExpire).not.toHaveBeenCalled()
    now = 1_000
    vi.advanceTimersByTime(600)
    expect(onExpire).toHaveBeenCalledTimes(1)
  })
})

describe("useSessionExpiryTimer", () => {
  const notify = vi.fn()
  let unsubscribe: () => void = () => {}

  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(NOW_MS)
    useAuthStore.setState({ ...SIGNED_OUT })
    notify.mockClear()
    unsubscribe = onUnauthorized(notify)
  })
  afterEach(() => {
    unsubscribe()
    resetStore()
    vi.restoreAllMocks()
    vi.useRealTimers()
  })

  /** Signs in until at least `targetExpMs`; returns the real `expMs` (whole seconds). */
  function signInUntil(targetExpMs: number): number {
    const expSeconds = Math.ceil(targetExpMs / 1000)
    act(() => {
      useAuthStore.getState().setSession({
        token: tokenWithExp(expSeconds),
        userId: 7,
      })
    })
    return expSeconds * 1000
  }

  it("expires the session via expireSession() when expMs is reached", () => {
    const { unmount } = renderHook(() => useSessionExpiryTimer())
    signInUntil(NOW_MS + 10_000)
    act(() => {
      vi.advanceTimersByTime(9_999)
    })
    expect(useAuthStore.getState().token).not.toBeNull()
    expect(useAuthStore.getState().expired).toBe(false)
    act(() => {
      vi.advanceTimersByTime(1)
    })
    expect(useAuthStore.getState().token).toBeNull()
    expect(useAuthStore.getState().expired).toBe(true)
    expect(notify).toHaveBeenCalledTimes(1)
    unmount()
  })

  it("cleans up on unmount and re-arms for a new session", () => {
    const { unmount } = renderHook(() => useSessionExpiryTimer())
    signInUntil(NOW_MS + 60_000)
    unmount()
    act(() => {
      vi.advanceTimersByTime(120_000)
    })
    expect(useAuthStore.getState().token).not.toBeNull()
    expect(notify).not.toHaveBeenCalled()
    expect(vi.getTimerCount()).toBe(0)

    vi.setSystemTime(NOW_MS) // rewind the fake clock: no timers are pending
    const second = renderHook(() => useSessionExpiryTimer())
    act(() => {
      useAuthStore.getState().logout()
    })
    signInUntil(NOW_MS + 5_000)
    act(() => {
      vi.advanceTimersByTime(5_000)
    })
    expect(useAuthStore.getState().expired).toBe(true)
    expect(notify).toHaveBeenCalledTimes(1)
    second.unmount()
  })

  it("a 401 expiry disarms the timer; manual logout never notifies", () => {
    const { unmount } = renderHook(() => useSessionExpiryTimer())
    signInUntil(NOW_MS + 60_000)
    act(() => {
      useAuthStore.getState().expireSession()
    })
    expect(notify).toHaveBeenCalledTimes(1)
    expect(vi.getTimerCount()).toBe(0)
    act(() => {
      vi.advanceTimersByTime(120_000)
    })
    expect(notify).toHaveBeenCalledTimes(1)
    unmount()

    vi.setSystemTime(NOW_MS) // rewind the fake clock: no timers are pending
    const manual = renderHook(() => useSessionExpiryTimer())
    signInUntil(NOW_MS + 10_000)
    act(() => {
      useAuthStore.getState().logout()
    })
    act(() => {
      vi.advanceTimersByTime(60_000)
    })
    expect(useAuthStore.getState().expired).toBe(false)
    expect(notify).toHaveBeenCalledTimes(1)
    manual.unmount()
  })

  it("keeps long sessions (> MAX_TIMEOUT_MS) alive until the real expiry", () => {
    const { unmount } = renderHook(() => useSessionExpiryTimer())
    const expMs = signInUntil(NOW_MS + MAX_TIMEOUT_MS + 5_000)
    act(() => {
      vi.advanceTimersByTime(MAX_TIMEOUT_MS)
    })
    expect(useAuthStore.getState().token).not.toBeNull()
    expect(notify).not.toHaveBeenCalled()
    act(() => {
      vi.advanceTimersByTime(expMs - NOW_MS - MAX_TIMEOUT_MS)
    })
    expect(useAuthStore.getState().token).toBeNull()
    expect(useAuthStore.getState().expired).toBe(true)
    expect(notify).toHaveBeenCalledTimes(1)
    unmount()
  })
})

function resetStore(): void {
  useAuthStore.setState({ ...SIGNED_OUT })
}

describe("handleUnauthorized", () => {
  function makeDeps(location: LocationLike) {
    return {
      cancelQueries: vi.fn(() => Promise.resolve()),
      clear: vi.fn(),
      navigate: vi.fn(),
      location,
    }
  }

  it("cancels queries, clears the cache, then navigates to login with next + reason=expired", () => {
    const deps = makeDeps({ pathname: "/play", search: "?mode=2d" })
    handleUnauthorized(deps)
    expect(deps.cancelQueries).toHaveBeenCalledTimes(1)
    expect(deps.clear).toHaveBeenCalledTimes(1)
    expect(deps.cancelQueries.mock.invocationCallOrder[0]).toBeLessThan(
      deps.clear.mock.invocationCallOrder[0]
    )
    expect(deps.navigate).toHaveBeenCalledWith(
      "/login?next=%2Fplay%3Fmode%3D2d&reason=expired",
      { replace: true }
    )
  })

  it("still clears the cache but does not navigate on /login or /register", () => {
    for (const pathname of ["/login", "/register"]) {
      const deps = makeDeps({ pathname, search: "" })
      handleUnauthorized(deps)
      expect(deps.cancelQueries).toHaveBeenCalledTimes(1)
      expect(deps.clear).toHaveBeenCalledTimes(1)
      expect(deps.navigate).not.toHaveBeenCalled()
    }
  })
})
