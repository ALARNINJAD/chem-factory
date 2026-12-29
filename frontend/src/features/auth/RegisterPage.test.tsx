import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, fireEvent, render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import {
  MemoryRouter,
  Route,
  Routes,
  createMemoryRouter,
  RouterProvider,
  useLocation,
} from "react-router-dom"
import { afterEach, beforeEach, describe, expect, it } from "vitest"

import { AUTH_COPY } from "@/features/auth/authCopy"
import { LoginPage } from "@/features/auth/LoginPage"
import { RegisterPage } from "@/features/auth/RegisterPage"
import { useAuthStore } from "@/stores/auth.store"
import { installFetchStub, reply } from "@/test/fetchStub"
import type { InstalledFetchStub, StubReply } from "@/test/fetchStub"

let http: InstalledFetchStub

const SIGNED_OUT = {
  token: null,
  userId: null,
  username: null,
  expMs: null,
  hydrated: true,
  expired: false,
} as const

function base64Url(text: string): string {
  const bytes = new TextEncoder().encode(text)
  let binary = ""
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")
}

function tokenFor(username = "wren", expiresInMs = 3_600_000): string {
  const exp = Math.floor((Date.now() + expiresInMs) / 1000)
  const header = base64Url(JSON.stringify({ alg: "HS256", typ: "JWT" }))
  const payload = base64Url(JSON.stringify({ username, user_id: 7, exp }))
  return `${header}.${payload}.c2ln`
}

function signIn(username = "wren"): void {
  useAuthStore.getState().setSession({ token: tokenFor(username), userId: 7 })
}

function makeClient(): QueryClient {
  return new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: 0 } },
  })
}

function LocationProbe() {
  const location = useLocation()
  return (
    <output data-testid="location">
      {location.pathname + location.search}
    </output>
  )
}

function locationText(): string {
  return screen.getByTestId("location").textContent ?? ""
}

function renderRegister(entry = "/register") {
  return render(
    <QueryClientProvider client={makeClient()}>
      <MemoryRouter initialEntries={[entry]}>
        <LocationProbe />
        <Routes>
          <Route path="/register" element={<RegisterPage />} />
          <Route path="/login" element={<LoginPage />} />
          <Route path="/play" element={<h1>Your workshop</h1>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  )
}

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((res) => {
    resolve = res
  })
  return { promise, resolve }
}

const REGISTERED = reply.json(
  { message: "registration successful" },
  { status: 201 }
)

async function fillAndSubmit(username: string, password: string) {
  const user = userEvent.setup()
  await user.type(screen.getByLabelText("Username"), username)
  await user.type(screen.getByLabelText("Password"), password)
  await user.click(screen.getByRole("button", { name: "Create workshop" }))
  return user
}

beforeEach(() => {
  localStorage.clear()
  useAuthStore.setState({ ...SIGNED_OUT })
  http = installFetchStub()
})

afterEach(() => {
  http.restore()
  useAuthStore.setState({ ...SIGNED_OUT })
  localStorage.clear()
})

describe("RegisterPage shell and links", () => {
  it("renders the cozy card with helpers and a Login link that keeps next", () => {
    const first = renderRegister("/register?next=%2Fplay%3Fmode%3D2d")
    expect(screen.getByRole("main")).toBeInTheDocument()
    expect(
      screen.getByRole("heading", { level: 1, name: AUTH_COPY.register.title })
    ).toBeInTheDocument()
    expect(screen.getByTestId("auth-card")).toHaveAttribute(
      "data-tone",
      "parchment"
    )
    expect(
      screen.getByText(AUTH_COPY.fields.usernameHelper)
    ).toBeInTheDocument()
    expect(
      screen.getByText(AUTH_COPY.fields.passwordHelper)
    ).toBeInTheDocument()
    expect(screen.getByLabelText("Username")).toHaveAttribute(
      "aria-describedby",
      "register-username-helper"
    )
    expect(
      screen.getByRole("link", { name: "Log in" })
    ).toHaveAttribute("href", "/login?next=%2Fplay%3Fmode%3D2d")
    first.unmount()

    renderRegister("/register?next=%2F%2Fevil.example%2Fsteal")
    expect(
      screen.getByRole("link", { name: "Log in" })
    ).toHaveAttribute("href", "/login?next=%2Fplay")
  })

  it("redirects an already signed-in visitor straight to safeNext(next)", async () => {
    signIn()
    renderRegister("/register?next=%2Fplay%3Fmode%3D2d")
    expect(
      await screen.findByRole("heading", { name: "Your workshop" })
    ).toBeInTheDocument()
    expect(locationText()).toBe("/play?mode=2d")
    expect(http.stub.requests).toHaveLength(0)
  })
})

describe("RegisterPage submit", () => {
  it("replaces to /login with registered=1 and the preserved next, without a session", async () => {
    http.stub.on("POST", "/auth/register", REGISTERED)
    const router = createMemoryRouter(
      [
        { path: "/register", element: <RegisterPage /> },
        { path: "/login", element: <LoginPage /> },
        { path: "/play", element: <h1>Your workshop</h1> },
      ],
      { initialEntries: ["/register?next=%2Fplay%3Fmode%3D2d"] }
    )
    render(
      <QueryClientProvider client={makeClient()}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    )

    await fillAndSubmit("wren", "s3cret")

    expect(
      await screen.findByRole("heading", { name: AUTH_COPY.login.title })
    ).toBeInTheDocument()
    expect(
      router.state.location.pathname + router.state.location.search
    ).toBe("/login?next=%2Fplay%3Fmode%3D2d&registered=1")
    expect(router.state.historyAction).toBe("REPLACE")
    expect(screen.getByTestId("login-registered")).toHaveTextContent(
      AUTH_COPY.alerts.registered
    )
    const request = http.stub.calls("POST", "/auth/register")[0]
    expect(request?.json).toEqual({ username: "wren", password: "s3cret" })
    expect(request?.headers.authorization).toBeUndefined()
    expect(useAuthStore.getState().token).toBeNull()
  })

  it("falls back to next=%2Fplay when next is missing or unsafe", async () => {
    for (const [entry, expected] of [
      ["/register", "/login?next=%2Fplay&registered=1"],
      [
        "/register?next=%2F%2Fevil.example%2Fsteal",
        "/login?next=%2Fplay&registered=1",
      ],
    ] as const) {
      http.stub.on("POST", "/auth/register", REGISTERED)
      const view = renderRegister(entry)
      await fillAndSubmit("wren", "s3cret")
      expect(
        await screen.findByRole("heading", { name: AUTH_COPY.login.title })
      ).toBeInTheDocument()
      expect(locationText()).toBe(expected)
      view.unmount()
      http.stub.reset()
    }
  })

  it("validates client-side (whitespace-only name, 72-byte password cap) and never calls the API", async () => {
    renderRegister("/register?next=%2Fplay")
    const user = userEvent.setup()

    await user.type(screen.getByLabelText("Username"), "   ")
    await user.type(screen.getByLabelText("Password"), "s3cret")
    await user.click(screen.getByRole("button", { name: "Create workshop" }))

    const username = screen.getByLabelText("Username")
    const password = screen.getByLabelText("Password")
    expect(
      await screen.findByText(AUTH_COPY.errors.usernameEmpty)
    ).toBeInTheDocument()
    expect(username).toHaveAttribute("aria-invalid", "true")
    expect(password).toHaveValue("")
    expect(username).toHaveFocus()

    await user.clear(username)
    await user.type(username, "wren")
    // 37 runes but 74 UTF-8 bytes: over the 72-byte cap.
    await user.type(password, "é".repeat(37))
    await user.click(screen.getByRole("button", { name: "Create workshop" }))

    expect(
      await screen.findByText(AUTH_COPY.errors.passwordTooLong)
    ).toBeInTheDocument()
    expect(password).toHaveAttribute("aria-invalid", "true")
    expect(password).toHaveValue("")
    expect(password).toHaveFocus()
    expect(username).toHaveValue("wren")
    expect(http.stub.calls("POST", "/auth/register")).toHaveLength(0)
    expect(locationText()).toBe("/register?next=%2Fplay")
  })

  it("shows the 403 taken copy inline, focuses Username and lets a renamed retry succeed", async () => {
    http.stub.on("POST", "/auth/register", [
      reply.error(403, "user already exists", "this username is already taken"),
      REGISTERED,
    ])
    renderRegister("/register?next=%2Fplay%3Fmode%3D2d")

    const user = await fillAndSubmit("wren", "s3cret")

    const alert = await screen.findByTestId("register-error")
    expect(alert).toHaveAttribute("role", "alert")
    expect(alert).toHaveTextContent(AUTH_COPY.errors.userTaken)
    expect(alert.textContent ?? "").not.toMatch(/user already exists|403/i)
    const username = screen.getByLabelText("Username")
    expect(username).toHaveAttribute("aria-invalid", "true")
    expect(username).toHaveFocus()
    expect(username).toHaveValue("wren")
    expect(screen.getByLabelText("Password")).toHaveValue("")
    expect(locationText()).toBe("/register?next=%2Fplay%3Fmode%3D2d")
    expect(useAuthStore.getState().token).toBeNull()

    // Editing the name clears the stale duplicate error and invalid mark.
    await user.type(username, "2")
    expect(screen.queryByTestId("register-error")).toBeNull()
    expect(username).not.toHaveAttribute("aria-invalid")

    await user.type(screen.getByLabelText("Password"), "s3cret")
    await user.click(screen.getByRole("button", { name: "Create workshop" }))

    expect(
      await screen.findByRole("heading", { name: AUTH_COPY.login.title })
    ).toBeInTheDocument()
    expect(locationText()).toBe("/login?next=%2Fplay%3Fmode%3D2d&registered=1")
    expect(http.stub.calls("POST", "/auth/register")[1]?.json).toEqual({
      username: "wren2",
      password: "s3cret",
    })
  })

  it("maps 400 field errors and network failures to human copy, keeping the username", async () => {
    http.stub.on("POST", "/auth/register", [
      reply.error(400, "password is too long", "password must be at most 72 bytes"),
      reply.networkError(),
    ])
    renderRegister("/register")

    const user = await fillAndSubmit("wren", "s3cret")

    expect(await screen.findByTestId("register-error")).toHaveTextContent(
      AUTH_COPY.errors.passwordTooLong
    )
    const password = screen.getByLabelText("Password")
    expect(password).toHaveAttribute("aria-invalid", "true")
    expect(password).toHaveFocus()
    expect(screen.getByLabelText("Username")).toHaveValue("wren")
    expect(screen.getByLabelText("Username")).not.toHaveAttribute("aria-invalid")
    expect(locationText()).toBe("/register")

    await user.type(password, "s3cret")
    await user.click(screen.getByRole("button", { name: "Create workshop" }))

    expect(await screen.findByTestId("register-error")).toHaveTextContent(
      AUTH_COPY.errors.offline
    )
    expect(screen.getByLabelText("Password")).toHaveValue("")
    expect(screen.getByLabelText("Username")).toHaveValue("wren")
    expect(locationText()).toBe("/register")
  })

  it("disables submit while pending, ignores a second submit and then navigates", async () => {
    const gate = deferred<StubReply>()
    http.stub.on("POST", "/auth/register", () => gate.promise)
    renderRegister("/register?next=%2Fplay%3Fmode%3D2d")

    const user = await fillAndSubmit("wren", "s3cret")

    const pendingButton = await screen.findByRole("button", {
      name: AUTH_COPY.register.pending,
    })
    expect(pendingButton).toBeDisabled()
    expect(pendingButton).toHaveAttribute("aria-busy", "true")
    expect(http.stub.calls("POST", "/auth/register")).toHaveLength(1)

    await user.type(screen.getByLabelText("Password"), "{Enter}")
    fireEvent.submit(screen.getByRole("form", { name: "Create account" }))
    expect(http.stub.calls("POST", "/auth/register")).toHaveLength(1)

    await act(async () => {
      gate.resolve(REGISTERED)
    })

    expect(
      await screen.findByRole("heading", { name: AUTH_COPY.login.title })
    ).toBeInTheDocument()
    expect(locationText()).toBe("/login?next=%2Fplay%3Fmode%3D2d&registered=1")
    expect(http.stub.calls("POST", "/auth/register")).toHaveLength(1)
  })
})
