import { act, render, screen } from "@testing-library/react"
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom"
import { afterEach, beforeEach, describe, expect, it } from "vitest"

import { safeNext } from "@/lib/safeNext"
import { useAuthStore } from "@/stores/auth.store"
import type { AuthState } from "@/stores/auth.store"
import { RequireAuth } from "./RequireAuth"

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

/** Marks the session as signed in with `expMs` relative to the real clock. */
function signIn(expiresInMs = 3_600_000): void {
  useAuthStore.setState({
    ...SIGNED_OUT,
    token: "session-token",
    userId: 7,
    username: "alice",
    expMs: Date.now() + expiresInMs,
  })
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

function renderGuard(entry: string) {
  return render(
    <MemoryRouter initialEntries={[entry]}>
      <LocationProbe />
      <Routes>
        <Route path="/play" element={<RequireAuth />}>
          <Route index element={<h1>Protected workshop</h1>} />
        </Route>
        <Route path="/login" element={<h1>Login page</h1>} />
        <Route path="/register" element={<h1>Register page</h1>} />
      </Routes>
    </MemoryRouter>
  )
}

beforeEach(() => {
  useAuthStore.setState({ ...SIGNED_OUT })
})

afterEach(() => {
  useAuthStore.setState({ ...SIGNED_OUT })
})

describe("RequireAuth", () => {
  it("redirects unauthenticated visitors to /login?next=… and renders no protected content", () => {
    renderGuard("/play")
    expect(screen.queryByText("Protected workshop")).not.toBeInTheDocument()
    expect(
      screen.getByRole("heading", { name: "Login page" })
    ).toBeInTheDocument()
    expect(currentLocation()).toBe("/login?next=%2Fplay")
  })

  it("preserves the query string in next and survives safeNext() when consumed", () => {
    renderGuard("/play?mode=2d")
    expect(currentLocation()).toBe("/login?next=%2Fplay%3Fmode%3D2d")
    const next = new URLSearchParams(currentLocation().split("?")[1]).get(
      "next"
    )
    expect(next).toBe("/play?mode=2d")
    expect(safeNext(next)).toBe("/play?mode=2d")
    expect(
      new URLSearchParams(currentLocation().split("?")[1]).get("reason")
    ).toBeNull()
  })

  it("adds reason=expired when the store flags an expired session", () => {
    useAuthStore.setState({ ...SIGNED_OUT, expired: true })
    renderGuard("/play")
    expect(currentLocation()).toBe("/login?next=%2Fplay&reason=expired")
    expect(screen.queryByText("Protected workshop")).not.toBeInTheDocument()
  })

  it("renders the protected child for a valid session and keeps the URL", () => {
    signIn()
    renderGuard("/play?mode=2d")
    expect(
      screen.getByRole("heading", { name: "Protected workshop" })
    ).toBeInTheDocument()
    expect(currentLocation()).toBe("/play?mode=2d")
    expect(
      screen.queryByRole("heading", { name: "Login page" })
    ).not.toBeInTheDocument()
  })

  it("expires a token already past expMs, then redirects with reason=expired (no flash)", () => {
    signIn(-1_000) // expMs in the past, store.expired still false
    renderGuard("/play?mode=2d")
    expect(screen.queryByText("Protected workshop")).not.toBeInTheDocument()
    expect(currentLocation()).toBe(
      "/login?next=%2Fplay%3Fmode%3D2d&reason=expired"
    )
    expect(useAuthStore.getState().token).toBeNull()
    expect(useAuthStore.getState().expired).toBe(true)
  })

  it("renders neither content nor a redirect until the store is hydrated", () => {
    useAuthStore.setState({ ...SIGNED_OUT, hydrated: false })
    renderGuard("/play?mode=2d")
    expect(screen.queryByText("Protected workshop")).not.toBeInTheDocument()
    expect(currentLocation()).toBe("/play?mode=2d")
    act(() => {
      useAuthStore.setState({ hydrated: true })
    })
    // Still signed out after hydration → guard redirects with the same next.
    expect(currentLocation()).toBe("/login?next=%2Fplay%3Fmode%3D2d")
  })

  it("sends a manually logged-out user to login without reason=expired", () => {
    signIn()
    renderGuard("/play?mode=2d")
    expect(
      screen.getByRole("heading", { name: "Protected workshop" })
    ).toBeInTheDocument()
    act(() => {
      useAuthStore.getState().logout()
    })
    expect(screen.queryByText("Protected workshop")).not.toBeInTheDocument()
    expect(currentLocation()).toBe("/login?next=%2Fplay%3Fmode%3D2d")
    expect(useAuthStore.getState().expired).toBe(false)
  })
})
