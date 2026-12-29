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

/** Unsigned JWT carrying the claims `setSession` decodes (never sent anywhere). */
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

function renderLogin(entry = "/login") {
  const client = makeClient()
  return {
    client,
    ...render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={[entry]}>
          <LocationProbe />
          <Routes>
            <Route path="/login" element={<LoginPage />} />
            <Route path="/play" element={<h1>Your workshop</h1>} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    ),
  }
}

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((res) => {
    resolve = res
  })
  return { promise, resolve }
}

function loginResponse() {
  return reply.json({
    user_id: 7,
    token: tokenFor(),
    message: "login successful",
  })
}

async function fillAndSubmit(username: string, password: string) {
  const user = userEvent.setup()
  await user.type(screen.getByLabelText("Username"), username)
  await user.type(screen.getByLabelText("Password"), password)
  await user.click(screen.getByRole("button", { name: "Enter workshop" }))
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

describe("LoginPage shell and links", () => {
  it("renders the cozy parchment card on the dark stage with one h1 in <main>", () => {
    renderLogin("/login?next=%2Fplay")
    expect(screen.getByRole("main")).toBeInTheDocument()
    const headings = screen.getAllByRole("heading", { level: 1 })
    expect(headings).toHaveLength(1)
    expect(headings[0]).toHaveTextContent(AUTH_COPY.login.title)
    expect(screen.getByTestId("auth-card")).toHaveAttribute(
      "data-tone",
      "parchment"
    )
    expect(screen.getByText(AUTH_COPY.tagline)).toBeInTheDocument()
    expect(screen.getByText("New here?")).toBeInTheDocument()
    expect(
      screen.getByRole("link", { name: AUTH_COPY.homeLabel })
    ).toHaveAttribute("href", "/")
  })

  it("keeps next on the Register link and sanitizes unsafe values", () => {
    const first = renderLogin("/login?next=%2Fplay%3Fmode%3D2d")
    expect(
      screen.getByRole("link", { name: "Create an account" })
    ).toHaveAttribute("href", "/register?next=%2Fplay%3Fmode%3D2d")
    first.unmount()

    renderLogin("/login?next=%2F%2Fevil.example%2Fsteal")
    expect(
      screen.getByRole("link", { name: "Create an account" })
    ).toHaveAttribute("href", "/register?next=%2Fplay")
  })

  it("toggles password visibility with an accessible 44px control", async () => {
    const user = userEvent.setup()
    renderLogin("/login")
    const password = screen.getByLabelText("Password")
    expect(password).toHaveAttribute("type", "password")

    const show = screen.getByRole("button", { name: "Show password" })
    expect(show).toHaveAttribute("aria-pressed", "false")
    expect(show).toHaveClass("min-h-11", "min-w-11")
    await user.click(show)

    expect(password).toHaveAttribute("type", "text")
    const hide = screen.getByRole("button", { name: "Hide password" })
    expect(hide).toHaveAttribute("aria-pressed", "true")
    await user.click(hide)
    expect(password).toHaveAttribute("type", "password")
  })
})

describe("LoginPage notices", () => {
  it("shows the registered=1 success notice until a sign-in is attempted", async () => {
    http.stub.on(
      "POST",
      "/auth/login",
      reply.error(401, "invalid credentials", "invalid credentials")
    )
    renderLogin("/login?next=%2Fplay&registered=1")

    const notice = screen.getByTestId("login-registered")
    expect(notice).toHaveTextContent(AUTH_COPY.alerts.registered)
    expect(notice).toHaveAttribute("role", "status")
    expect(screen.queryByTestId("login-expired")).toBeNull()

    await fillAndSubmit("wren", "wrong")

    expect(await screen.findByTestId("login-error")).toHaveTextContent(
      AUTH_COPY.errors.invalidCredentials
    )
    expect(screen.queryByTestId("login-registered")).toBeNull()
    expect(locationText()).toBe("/login?next=%2Fplay&registered=1")
  })

  it("shows the reason=expired notice persistently, even next to a failed attempt", async () => {
    http.stub.on(
      "POST",
      "/auth/login",
      reply.error(401, "invalid credentials", "invalid credentials")
    )
    renderLogin("/login?next=%2Fplay%3Fmode%3D2d&reason=expired")

    const notice = screen.getByTestId("login-expired")
    expect(notice).toHaveTextContent(AUTH_COPY.alerts.expired)
    expect(screen.queryByTestId("login-registered")).toBeNull()

    await fillAndSubmit("wren", "wrong")
    expect(await screen.findByTestId("login-error")).toBeInTheDocument()
    expect(screen.getByTestId("login-expired")).toHaveTextContent(
      AUTH_COPY.alerts.expired
    )
  })
})

describe("LoginPage submit", () => {
  it("signs in, stores the session and replaces to safeNext(next)", async () => {
    const token = tokenFor("wren")
    http.stub.on(
      "POST",
      "/auth/login",
      reply.json({ user_id: 7, token, message: "login successful" })
    )
    const router = createMemoryRouter(
      [
        { path: "/login", element: <LoginPage /> },
        { path: "/play", element: <h1>Your workshop</h1> },
      ],
      { initialEntries: ["/login?next=%2Fplay%3Fmode%3D2d"] }
    )
    render(
      <QueryClientProvider client={makeClient()}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    )

    await fillAndSubmit("wren", "s3cret")

    expect(
      await screen.findByRole("heading", { name: "Your workshop" })
    ).toBeInTheDocument()
    expect(
      router.state.location.pathname + router.state.location.search
    ).toBe("/play?mode=2d")
    expect(router.state.historyAction).toBe("REPLACE")
    const request = http.stub.calls("POST", "/auth/login")[0]
    expect(request?.json).toEqual({ username: "wren", password: "s3cret" })
    expect(request?.headers.authorization).toBeUndefined()
    expect(useAuthStore.getState().token).toBe(token)
    expect(useAuthStore.getState().username).toBe("wren")
  })

  it("rejects an unsafe next and lands on /play", async () => {
    http.stub.on("POST", "/auth/login", loginResponse())
    renderLogin("/login?next=%2F%2Fevil.example%2Fsteal")

    await fillAndSubmit("wren", "s3cret")

    expect(
      await screen.findByRole("heading", { name: "Your workshop" })
    ).toBeInTheDocument()
    expect(locationText()).toBe("/play")
  })

  it("shows 401 credentials copy inline, keeps the username, clears the password and stays put", async () => {
    http.stub.on(
      "POST",
      "/auth/login",
      reply.error(401, "invalid credentials", "invalid credentials")
    )
    const { client } = renderLogin("/login?next=%2Fplay%3Fmode%3D2d")
    client.setQueryData(["probe"], { value: 1 })

    const user = await fillAndSubmit("wren", "wrong-password")

    const alert = await screen.findByTestId("login-error")
    expect(alert).toHaveAttribute("role", "alert")
    expect(alert).toHaveTextContent(AUTH_COPY.errors.invalidCredentials)
    expect(alert.textContent ?? "").not.toMatch(/invalid credentials|401/i)
    expect(locationText()).toBe("/login?next=%2Fplay%3Fmode%3D2d")

    const username = screen.getByLabelText("Username")
    const password = screen.getByLabelText("Password")
    expect(username).toHaveValue("wren")
    expect(username).toHaveAttribute("aria-invalid", "true")
    expect(password).toHaveValue("")
    expect(password).toHaveAttribute("aria-invalid", "true")
    expect(username).toHaveFocus()
    expect(useAuthStore.getState().token).toBeNull()
    expect(client.getQueryData(["probe"])).toEqual({ value: 1 })
    expect(
      screen.getByRole("button", { name: "Enter workshop" })
    ).toBeEnabled()

    // Typing again clears the stale server error and invalid marks.
    await user.type(password, "n")
    expect(screen.queryByTestId("login-error")).toBeNull()
    expect(username).not.toHaveAttribute("aria-invalid")
    expect(password).not.toHaveAttribute("aria-invalid")
  })

  it("maps network and server failures to human copy without flagging fields", async () => {
    http.stub.on("POST", "/auth/login", [
      reply.networkError(),
      reply.error(500, "unexpected error", "an unexpected error occurred"),
    ])
    renderLogin("/login")

    const user = await fillAndSubmit("wren", "s3cret")

    expect(await screen.findByTestId("login-error")).toHaveTextContent(
      AUTH_COPY.errors.offline
    )
    expect(screen.getByLabelText("Username")).toHaveValue("wren")
    expect(screen.getByLabelText("Username")).not.toHaveAttribute("aria-invalid")
    expect(screen.getByLabelText("Password")).toHaveValue("")
    expect(locationText()).toBe("/login")

    await user.type(screen.getByLabelText("Password"), "s3cret")
    await user.click(screen.getByRole("button", { name: "Enter workshop" }))

    expect(await screen.findByTestId("login-error")).toHaveTextContent(
      AUTH_COPY.errors.flickered
    )
    expect(locationText()).toBe("/login")
    expect(http.stub.calls("POST", "/auth/login")).toHaveLength(2)
  })

  it("validates client-side, clears the password and focuses the first invalid field without calling the API", async () => {
    renderLogin("/login?next=%2Fplay%3Fmode%3D2d")
    const user = userEvent.setup()

    await user.type(screen.getByLabelText("Username"), "   ")
    await user.type(screen.getByLabelText("Password"), "s3cret")
    await user.click(screen.getByRole("button", { name: "Enter workshop" }))

    const username = screen.getByLabelText("Username")
    const password = screen.getByLabelText("Password")
    expect(
      await screen.findByText(AUTH_COPY.errors.usernameEmpty)
    ).toBeInTheDocument()
    expect(username).toHaveAttribute("aria-invalid", "true")
    expect(username).toHaveAttribute("aria-describedby", "login-username-error")
    expect(password).toHaveValue("")
    expect(username).toHaveFocus()
    expect(http.stub.calls("POST", "/auth/login")).toHaveLength(0)
    expect(locationText()).toBe("/login?next=%2Fplay%3Fmode%3D2d")

    await user.clear(username)
    await user.type(username, "wren")
    // Pressing Enter inside a field submits the form too.
    await user.click(password)
    await user.keyboard("{Enter}")

    expect(
      await screen.findByText(AUTH_COPY.errors.passwordEmpty)
    ).toBeInTheDocument()
    expect(password).toHaveAttribute("aria-invalid", "true")
    expect(password).toHaveAttribute("aria-describedby", "login-password-error")
    expect(password).toHaveFocus()
    expect(http.stub.calls("POST", "/auth/login")).toHaveLength(0)
  })

  it("disables submit while pending, ignores a second submit and finishes on next", async () => {
    const gate = deferred<StubReply>()
    http.stub.on("POST", "/auth/login", () => gate.promise)
    renderLogin("/login?next=%2Fplay%3Fmode%3D2d")

    const user = await fillAndSubmit("wren", "s3cret")

    const pendingButton = await screen.findByRole("button", {
      name: AUTH_COPY.login.pending,
    })
    expect(pendingButton).toBeDisabled()
    expect(pendingButton).toHaveAttribute("aria-busy", "true")
    expect(http.stub.calls("POST", "/auth/login")).toHaveLength(1)

    // Enter in a field and a raw form submit both early-return while pending.
    await user.type(screen.getByLabelText("Password"), "{Enter}")
    fireEvent.submit(screen.getByRole("form", { name: "Log in" }))
    expect(http.stub.calls("POST", "/auth/login")).toHaveLength(1)

    await act(async () => {
      gate.resolve(loginResponse())
    })

    expect(
      await screen.findByRole("heading", { name: "Your workshop" })
    ).toBeInTheDocument()
    expect(locationText()).toBe("/play?mode=2d")
    expect(http.stub.calls("POST", "/auth/login")).toHaveLength(1)
  })
})

describe("LoginPage with an active session", () => {
  it("redirects an already signed-in visitor straight to safeNext(next)", async () => {
    signIn("wren")
    const first = renderLogin("/login?next=%2Fplay%3Fmode%3D2d&registered=1")
    expect(
      await screen.findByRole("heading", { name: "Your workshop" })
    ).toBeInTheDocument()
    expect(locationText()).toBe("/play?mode=2d")
    expect(screen.queryByText(AUTH_COPY.login.title)).toBeNull()
    expect(http.stub.requests).toHaveLength(0)
    first.unmount()

    renderLogin("/login?next=%2F%2Fevil.example%2Fsteal")
    expect(
      await screen.findByRole("heading", { name: "Your workshop" })
    ).toBeInTheDocument()
    expect(locationText()).toBe("/play")
  })
})
