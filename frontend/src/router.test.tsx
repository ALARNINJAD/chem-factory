import { act, render, screen, waitFor } from "@testing-library/react"
import { QueryClientProvider } from "@tanstack/react-query"
import { MemoryRouter, useLocation } from "react-router-dom"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { api } from "@/api/http"
import App, { createQueryClient, queryClient } from "@/App"
import { resetClock, serverOffsetMs } from "@/lib/clock"
import { AppRoutes, SessionExpiryListener } from "@/router"
import { useAuthStore } from "@/stores/auth.store"
import type { AuthState } from "@/stores/auth.store"

// Routing tests stay focused on guards/redirects: the real PlayPage (boot
// gate, queries, 3D/2D hub) is covered by its own tests in features/hub.
vi.mock("@/features/hub/PlayPage", () => ({
  PlayPage: () => (
    <main>
      <h1>Your workshop</h1>
    </main>
  ),
}))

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

function signIn(expiresInMs = 3_600_000): string {
  const expSeconds = Math.floor((Date.now() + expiresInMs) / 1000)
  const token = tokenWithExp(expSeconds)
  useAuthStore.getState().setSession({ token, userId: 7 })
  return token
}

function currentLocation(): string {
  return screen.getByTestId("location").textContent ?? ""
}

function LocationProbe() {
  const location = useLocation()
  return (
    <output data-testid="location">
      {location.pathname + location.search}
    </output>
  )
}

function renderRoutes(entry: string) {
  const client = createQueryClient()
  return {
    client,
    ...render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={[entry]}>
          <LocationProbe />
          <SessionExpiryListener />
          <AppRoutes />
        </MemoryRouter>
      </QueryClientProvider>
    ),
  }
}

beforeEach(() => {
  localStorage.clear()
  useAuthStore.setState({ ...SIGNED_OUT })
  queryClient.clear()
  window.history.replaceState({}, "", "/")
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  resetClock()
  window.history.replaceState({}, "", "/")
})

describe("QueryClient defaults", () => {
  it("never retries mutations, retries queries via shouldRetryQuery, no background polling", () => {
    const defaults = createQueryClient().getDefaultOptions()
    expect(defaults.mutations?.retry).toBe(0)
    expect(typeof defaults.queries?.retry).toBe("function")
    expect(defaults.queries?.refetchOnWindowFocus).toBe(true)
    expect(defaults.queries?.refetchIntervalInBackground).toBe(false)
  })
})

describe("AppRoutes", () => {
  it("renders the landing page at / and redirects * → /", () => {
    renderRoutes("/")
    expect(
      screen.getByRole("heading", { name: "Chem Factory" })
    ).toBeInTheDocument()
    expect(currentLocation()).toBe("/")
  })

  it("renders the real login and register pages (both public)", () => {
    const login = renderRoutes("/login")
    expect(
      screen.getByRole("heading", { name: "Welcome back, alchemist" })
    ).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Enter workshop" })).toBeInTheDocument()
    login.unmount()
    renderRoutes("/register")
    expect(
      screen.getByRole("heading", { name: "Open your workshop" })
    ).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Create workshop" })).toBeInTheDocument()
  })

  it("redirects unknown paths and unknown /play sub-paths to /", () => {
    signIn()
    const first = renderRoutes("/nowhere?x=1")
    expect(currentLocation()).toBe("/")
    first.unmount()
    renderRoutes("/play/unknown")
    expect(currentLocation()).toBe("/")
    expect(
      screen.getByRole("heading", { name: "Chem Factory" })
    ).toBeInTheDocument()
  })

  it("guards /play: signed out → /login?next=…, signed in → play placeholder", () => {
    const signedOut = renderRoutes("/play?mode=2d")
    expect(currentLocation()).toBe("/login?next=%2Fplay%3Fmode%3D2d")
    expect(
      screen.getByRole("heading", { name: "Welcome back, alchemist" })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("link", { name: "Create an account" })
    ).toHaveAttribute("href", "/register?next=%2Fplay%3Fmode%3D2d")
    expect(
      screen.queryByRole("heading", { name: "Your workshop" })
    ).not.toBeInTheDocument()
    signedOut.unmount()

    signIn()
    renderRoutes("/play?mode=2d")
    expect(currentLocation()).toBe("/play?mode=2d")
    expect(
      screen.getByRole("heading", { name: "Your workshop" })
    ).toBeInTheDocument()
  })
})

describe("SessionExpiryListener", () => {
  it("on expiry: cancels queries, clears the cache and redirects with next + reason=expired", () => {
    signIn()
    const { client } = renderRoutes("/play?mode=2d")
    client.setQueryData(["probe"], { value: 1 })
    const cancelSpy = vi.spyOn(client, "cancelQueries")

    act(() => {
      useAuthStore.getState().expireSession()
    })

    expect(cancelSpy).toHaveBeenCalledTimes(1)
    expect(client.getQueryCache().getAll()).toHaveLength(0)
    expect(currentLocation()).toBe(
      "/login?next=%2Fplay%3Fmode%3D2d&reason=expired"
    )
    expect(
      screen.getByRole("heading", { name: "Welcome back, alchemist" })
    ).toBeInTheDocument()
    expect(
      screen.getByText("Your session expired. Sign in again to continue.")
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("heading", { name: "Your workshop" })
    ).not.toBeInTheDocument()
  })

  it("manual logout() does not trigger the expired redirect", () => {
    signIn()
    const { client } = renderRoutes("/play?mode=2d")
    client.setQueryData(["probe"], { value: 1 })

    act(() => {
      useAuthStore.getState().logout()
    })

    expect(currentLocation()).toBe("/login?next=%2Fplay%3Fmode%3D2d")
    expect(currentLocation()).not.toContain("reason=expired")
  })

  it("sends a signed-in visitor on /login or /register to next, where expiry clears the cache and returns to login", () => {
    // Real auth pages redirect active sessions to safeNext(next); expiring
    // there lands back on /login with reason=expired (the auth-path guard
    // itself — no navigation when already on /login or /register — is unit
    // tested in features/auth/sessionExpiry.test.ts).
    for (const entry of [
      "/login?next=%2Fplay%3Fmode%3D2d",
      "/register?next=%2Fplay%3Fmode%3D2d",
    ]) {
      signIn()
      const { client, unmount } = renderRoutes(entry)
      expect(currentLocation()).toBe("/play?mode=2d")
      client.setQueryData(["probe"], { value: 1 })
      act(() => {
        useAuthStore.getState().expireSession()
      })
      expect(client.getQueryCache().getAll()).toHaveLength(0)
      expect(currentLocation()).toBe(
        "/login?next=%2Fplay%3Fmode%3D2d&reason=expired"
      )
      expect(useAuthStore.getState().expired).toBe(true)
      expect(
        screen.getByText("Your session expired. Sign in again to continue.")
      ).toBeInTheDocument()
      unmount()
    }
  })

  it("expires the session when the JWT expiry is reached", () => {
    vi.useFakeTimers()
    vi.setSystemTime(Date.UTC(2026, 0, 1))
    const expSeconds = Math.floor(Date.now() / 1000) + 30
    useAuthStore
      .getState()
      .setSession({ token: tokenWithExp(expSeconds), userId: 7 })
    renderRoutes("/play?mode=2d")

    act(() => {
      vi.advanceTimersByTime(29_999)
    })
    expect(currentLocation()).toBe("/play?mode=2d")

    act(() => {
      vi.advanceTimersByTime(1)
    })
    expect(currentLocation()).toBe(
      "/login?next=%2Fplay%3Fmode%3D2d&reason=expired"
    )
    expect(useAuthStore.getState().token).toBeNull()
    expect(useAuthStore.getState().expired).toBe(true)
  })
})

describe("App wiring (BrowserRouter + HTTP)", () => {
  it("sends the bearer token and routes a protected 401 through expireSession to login", async () => {
    const token = signIn()
    window.history.replaceState({}, "", "/play?mode=2d")
    render(<App />)
    expect(
      screen.getByRole("heading", { name: "Your workshop" })
    ).toBeInTheDocument()
    queryClient.setQueryData(["probe"], { value: 1 })
    const cancelSpy = vi.spyOn(queryClient, "cancelQueries")

    const fetchMock = vi.fn<
      (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>
    >(
      async () =>
        new Response(JSON.stringify({ error: "invalid token", message: "" }), {
          status: 401,
          headers: { "Content-Type": "application/json" },
        })
    )
    vi.stubGlobal("fetch", fetchMock)

    await act(async () => {
      await expect(api("/user/profile")).rejects.toMatchObject({ status: 401 })
    })

    const init = fetchMock.mock.calls[0]?.[1]
    expect((init?.headers as Record<string, string>).Authorization).toBe(
      `Bearer ${token}`
    )
    expect(cancelSpy).toHaveBeenCalled()
    expect(queryClient.getQueryCache().getAll()).toHaveLength(0)
    await waitFor(() => expect(window.location.pathname).toBe("/login"))
    expect(window.location.search).toBe(
      "?next=%2Fplay%3Fmode%3D2d&reason=expired"
    )
    expect(
      screen.getByRole("heading", { name: "Welcome back, alchemist" })
    ).toBeInTheDocument()
    expect(
      screen.getByText("Your session expired. Sign in again to continue.")
    ).toBeInTheDocument()
    expect(useAuthStore.getState().token).toBeNull()
    expect(useAuthStore.getState().expired).toBe(true)
  })

  it("feeds response Date headers into the server clock", async () => {
    const dateMs = Math.floor(Date.now() / 1000) * 1000 + 60_000
    vi.stubGlobal(
      "fetch",
      vi.fn<
        (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>
      >(
        async () =>
          new Response(JSON.stringify({ ok: true }), {
            status: 200,
            headers: { Date: new Date(dateMs).toUTCString() },
          })
      )
    )

    await api<{ ok: boolean }>("/ping")

    expect(Math.abs(serverOffsetMs() - 60_000)).toBeLessThan(2_000)
  })
})
