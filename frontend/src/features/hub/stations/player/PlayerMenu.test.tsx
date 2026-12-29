import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { MemoryRouter, useLocation } from "react-router-dom"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { observeHttpDate, resetClock, serverOffsetMs } from "@/lib/clock"
import { qk } from "@/queries/keys"
import {
  SESSION_STORAGE_KEY,
  onUnauthorized,
  useAuthStore,
} from "@/stores/auth.store"
import { resetGameStore, useGameStore } from "@/stores/game.store"
import { makeProfile } from "@/test/factories"
import { installFetchStub } from "@/test/fetchStub"
import type { InstalledFetchStub } from "@/test/fetchStub"
import { PlayerMenu } from "./PlayerMenu"
import type { PlayerMenuProps } from "./PlayerMenu"

let http: InstalledFetchStub

function makeClient(): QueryClient {
  return new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: 0 } },
  })
}

function base64Url(value: object): string {
  return btoa(JSON.stringify(value))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "")
}

function signIn(username: string): string {
  const exp = Math.floor((Date.now() + 3_600_000) / 1000)
  const token = `${base64Url({ alg: "HS256", typ: "JWT" })}.${base64Url({ username, user_id: 7, exp })}.sig`
  useAuthStore.getState().setSession({ token, userId: 7 })
  return token
}

function LocationProbe() {
  const location = useLocation()
  return <output data-testid="location">{location.pathname + location.search}</output>
}

function renderMenu(
  props: PlayerMenuProps = {},
  options: { entry?: string; client?: QueryClient } = {}
) {
  const client = options.client ?? makeClient()
  const view = render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[options.entry ?? "/play"]}>
        <PlayerMenu {...props} />
        <LocationProbe />
      </MemoryRouter>
    </QueryClientProvider>
  )
  return { ...view, client }
}

async function openMenu(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole("button", { name: "Player menu" }))
  return screen.findByRole("menu")
}

beforeEach(() => {
  http = installFetchStub()
  localStorage.clear()
  sessionStorage.clear()
  resetClock()
  resetGameStore()
})

afterEach(() => {
  http.restore()
  useAuthStore.getState().logout()
  resetClock()
  resetGameStore()
  vi.restoreAllMocks()
})

describe("PlayerMenu", () => {
  it("opens from a 44 px trigger and shows the full name, level and XP to next — never coins", async () => {
    const user = userEvent.setup()
    http.stub.on("GET", "/user/profile", {
      json: makeProfile({
        username: "Wren the Alchemist of Long Names",
        level: 7,
        xp: 350,
        balance: 987_654,
      }),
    })
    signIn("wren")
    renderMenu()

    const trigger = screen.getByRole("button", { name: "Player menu" })
    expect(trigger).toHaveClass("min-h-11", "min-w-11")
    expect(trigger).toHaveAttribute("aria-haspopup", "menu")
    const menu = await openMenu(user)
    expect(menu).toBeInTheDocument()
    expect(
      await screen.findByText("Wren the Alchemist of Long Names")
    ).toBeInTheDocument()
    expect(screen.getByText("LEVEL 7")).toBeInTheDocument()
    // nextXp = level * 1000 → level 7 needs 7,000 XP.
    expect(screen.getByText("350 / 7,000 XP to next level")).toBeInTheDocument()
    expect(screen.queryByText(/987|coin/i)).toBeNull()

    expect(screen.getByRole("menuitem", { name: "Help" })).toBeInTheDocument()
    expect(
      screen.getByRole("menuitemcheckbox", { name: /Sound/ })
    ).toHaveAttribute("aria-checked", "true")
    expect(
      screen.getByRole("menuitem", { name: "Switch to 2D view" })
    ).toBeInTheDocument()
    expect(screen.getByRole("menuitem", { name: "Log out" })).toBeInTheDocument()

    // Esc closes the popover and restores focus to the trigger.
    await user.keyboard("{Escape}")
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull())
    expect(trigger).toHaveFocus()
  })

  it("toggles sound in the store, stays open and shows text state On/Off", async () => {
    const user = userEvent.setup()
    renderMenu()
    await openMenu(user)
    const sound = await screen.findByRole("menuitemcheckbox", { name: /Sound/ })
    expect(sound).toHaveAttribute("aria-checked", "true")
    expect(sound).toHaveTextContent("On")

    await user.click(sound)
    expect(useGameStore.getState().soundOn).toBe(false)
    expect(sound).toHaveAttribute("aria-checked", "false")
    expect(sound).toHaveTextContent("Off")
    expect(screen.getByRole("menu")).toBeInTheDocument()

    await user.click(sound)
    expect(useGameStore.getState().soundOn).toBe(true)
    expect(sound).toHaveAttribute("aria-checked", "true")
    expect(sound).toHaveTextContent("On")
  })

  it("switches to 2D through the store + URL, disables Try 3D without WebGL2 and honours onToggleMode", async () => {
    const user = userEvent.setup()
    const first = renderMenu()
    await openMenu(user)
    await user.click(
      await screen.findByRole("menuitem", { name: "Switch to 2D view" })
    )
    expect(screen.getByTestId("location")).toHaveTextContent("/play?mode=2d")
    expect(useGameStore.getState().mode).toBe("2d")
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull())

    const menu = await openMenu(user)
    expect(menu).toBeInTheDocument()
    const try3d = await screen.findByRole("menuitem", { name: "Try 3D" })
    expect(try3d).toHaveAttribute("aria-disabled", "true")
    expect(
      screen.getByText("3D isn't available in this browser.")
    ).toBeInTheDocument()
    first.unmount()

    const onToggleMode = vi.fn()
    renderMenu({ onToggleMode }, { entry: "/play?mode=2d" })
    await openMenu(user)
    const enabled = await screen.findByRole("menuitem", { name: "Try 3D" })
    expect(enabled).not.toHaveAttribute("aria-disabled", "true")
    await user.click(enabled)
    expect(onToggleMode).toHaveBeenCalledTimes(1)
    expect(screen.getByTestId("location")).toHaveTextContent("/play?mode=2d")
  })

  it("calls onOpenHelp when provided, else opens the built-in Help sheet", async () => {
    const user = userEvent.setup()
    const onOpenHelp = vi.fn()
    const first = renderMenu({ onOpenHelp })
    await openMenu(user)
    await user.click(await screen.findByRole("menuitem", { name: "Help" }))
    expect(onOpenHelp).toHaveBeenCalledTimes(1)
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull())
    expect(screen.queryByRole("dialog")).toBeNull()
    first.unmount()

    renderMenu()
    await openMenu(user)
    await user.click(await screen.findByRole("menuitem", { name: "Help" }))
    expect(
      await screen.findByRole("dialog", { name: "How to play" })
    ).toBeInTheDocument()
    expect(screen.queryByRole("menu")).toBeNull()
    await user.click(screen.getByRole("button", { name: "Close" }))
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
  })

  it("shows Pickup notices only when pending (or handled) and opens via callback or the notices layer", async () => {
    const user = userEvent.setup()
    const onOpenNotices = vi.fn()
    const first = renderMenu({ onOpenNotices, pendingNotices: 2 })
    await openMenu(user)
    expect(
      await screen.findByRole("menuitem", { name: "Pickup notices · 2" })
    ).toBeInTheDocument()
    await user.click(
      screen.getByRole("menuitem", { name: "Pickup notices · 2" })
    )
    expect(onOpenNotices).toHaveBeenCalledTimes(1)
    first.unmount()

    const second = renderMenu({ pendingNotices: 2 })
    await openMenu(user)
    await user.click(
      await screen.findByRole("menuitem", { name: "Pickup notices · 2" })
    )
    expect(useGameStore.getState().layer).toEqual({
      kind: "notices",
      invoker: "notices",
    })
    second.unmount()

    resetGameStore()
    renderMenu()
    await openMenu(user)
    expect(
      screen.queryByRole("menuitem", { name: /Pickup notices/ })
    ).toBeNull()
  })

  it("logs out: clears session, query cache, clock and game store, then navigates to / without an expiry redirect", async () => {
    const user = userEvent.setup()
    const client = makeClient()
    http.stub.on("GET", "/user/profile", {
      json: makeProfile({ username: "Wren" }),
    })
    const token = signIn("wren")
    client.setQueryData(qk.profile, makeProfile({ username: "Wren" }))
    client.setQueryData(qk.inventory, { slots: [], cached: true })
    observeHttpDate(new Date(Date.now() + 120_000).toUTCString())
    expect(Math.abs(serverOffsetMs())).toBeGreaterThan(60_000)

    const game = useGameStore.getState()
    game.openLayer({ kind: "player", invoker: "banner" })
    game.toggleSound()
    game.setMode("2d")
    game.robotPlayStart(701)
    expect(useGameStore.getState().robot.playingId).toBe(701)

    const unauthorized = vi.fn()
    const unsubscribe = onUnauthorized(unauthorized)
    renderMenu({}, { entry: "/play", client })
    await openMenu(user)
    await user.click(await screen.findByRole("menuitem", { name: "Log out" }))

    expect(token).not.toBeNull()
    expect(useAuthStore.getState().token).toBeNull()
    expect(useAuthStore.getState().userId).toBeNull()
    expect(useAuthStore.getState().expired).toBe(false)
    expect(localStorage.getItem(SESSION_STORAGE_KEY)).toBeNull()
    expect(client.getQueryData(qk.profile)).toBeUndefined()
    expect(client.getQueryData(qk.inventory)).toBeUndefined()
    expect(serverOffsetMs()).toBe(0)

    const after = useGameStore.getState()
    expect(after.layer).toEqual({ kind: "none" })
    expect(after.soundOn).toBe(true)
    expect(after.mode).toBe("3d")
    expect(after.robot.playingId).toBeNull()
    expect(after.robot.playedIds).toEqual([])
    expect(after.pendingFocus).toBeNull()

    expect(screen.getByTestId("location")).toHaveTextContent(/^\/$/)
    expect(screen.getByTestId("location")).not.toHaveTextContent("/login")
    expect(screen.getByTestId("location")).not.toHaveTextContent("expired")
    expect(unauthorized).not.toHaveBeenCalled()
    unsubscribe()
  })
})
