import type { ComponentProps } from "react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { MemoryRouter } from "react-router-dom"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { observeHttpDate, resetClock, serverOffsetMs } from "@/lib/clock"
import { nextXpForLevel } from "@/lib/format"
import { qk } from "@/queries/keys"
import { useAuthStore } from "@/stores/auth.store"
import { resetGameStore, useGameStore } from "@/stores/game.store"
import { makeProfile } from "@/test/factories"
import {
  LOGOUT_REDIRECT,
  WorldBannerCloseUp,
  bannerStats,
} from "./WorldBannerCloseUp"
import { WorldCloseUps } from "./WorldCloseUps"

const { navigateMock } = vi.hoisted(() => ({ navigateMock: vi.fn() }))

vi.mock("@/three/useProjectedPoints", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/three/useProjectedPoints")>()
  const { fakeUseProjectedPoints } = await import("./testProjection")
  return { ...actual, useProjectedPoints: fakeUseProjectedPoints }
})

vi.mock("react-router-dom", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react-router-dom")>()
  return { ...actual, useNavigate: () => navigateMock }
})

let client: QueryClient

beforeEach(() => {
  client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: 0 } },
  })
  navigateMock.mockReset()
  resetClock()
  resetGameStore()
})

afterEach(() => {
  useAuthStore.getState().logout()
  resetClock()
  resetGameStore()
  client.clear()
  vi.restoreAllMocks()
})

function renderBanner(
  props: Partial<ComponentProps<typeof WorldBannerCloseUp>> = {}
) {
  const merged = {
    profile: makeProfile({ username: "Wren", level: 3, xp: 120 }),
    onClose: vi.fn(),
    ...props,
  }
  const view = render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={["/play"]}>
        <WorldBannerCloseUp {...merged} />
      </MemoryRouter>
    </QueryClientProvider>
  )
  return { ...view, props: merged }
}

describe("bannerStats", () => {
  it("normalises level / xp like PlayerSummary", () => {
    expect(bannerStats(makeProfile({ level: 3, xp: 120 }))).toEqual({
      level: 3,
      xp: 120,
      nextXp: 3000,
      percent: 4,
      clampedXp: 120,
      remaining: 2880,
    })
    expect(bannerStats(null)).toEqual({
      level: 1,
      xp: 0,
      nextXp: nextXpForLevel(1),
      percent: 0,
      clampedXp: 0,
      remaining: nextXpForLevel(1),
    })
    const weird = bannerStats({
      level: Number.NaN,
      xp: Number.NaN,
    } as unknown as Parameters<typeof bannerStats>[0])
    expect(weird.level).toBe(1)
    expect(weird.xp).toBe(0)
    const over = bannerStats(makeProfile({ level: 2, xp: 99_999 }))
    expect(over.percent).toBe(100)
    expect(over.clampedXp).toBe(over.nextXp)
    expect(over.remaining).toBe(0)
  })
})

describe("WorldBannerCloseUp", () => {
  it("shows the serif player name, level badge, XP progress bar and action row", () => {
    renderBanner()
    expect(
      document.querySelector('[data-slot="world-banner-closeup"]')
    ).not.toBeNull()
    const dialog = screen.getByRole("dialog", { name: "Player: Wren" })
    expect(dialog).toHaveFocus()
    expect(dialog.querySelector('[data-part="player-name"]')).toHaveTextContent(
      "Wren"
    )
    expect(dialog.querySelector('[data-part="player-name"]')?.className).toContain(
      "font-display"
    )
    expect(dialog.querySelector('[data-part="player-level"]')).toHaveTextContent(
      "Level 3"
    )

    const bar = within(dialog).getByRole("progressbar", { name: "XP progress" })
    expect(bar).toHaveAttribute("aria-valuemin", "0")
    expect(bar).toHaveAttribute("aria-valuemax", "3000")
    expect(bar).toHaveAttribute("aria-valuenow", "120")
    expect(bar).toHaveAttribute("aria-valuetext", "120 of 3,000 XP")
    expect(bar.querySelector('[data-part="xp-fill"]')).toHaveStyle({
      width: "4%",
    })
    expect(dialog.querySelector('[data-part="xp-copy"]')).toHaveTextContent(
      "120 / 3,000 XP · 2,880 XP to level 4"
    )

    // Action row: >= 44 px icon + label buttons, no dropdown menus.
    const help = dialog.querySelector<HTMLButtonElement>('[data-part="help"]')!
    const sound = dialog.querySelector<HTMLButtonElement>('[data-part="sound"]')!
    const mode = dialog.querySelector<HTMLButtonElement>('[data-part="mode-2d"]')!
    const logout = dialog.querySelector<HTMLButtonElement>('[data-part="logout"]')!
    expect(help).toHaveTextContent("Help")
    expect(sound).toHaveTextContent("Sound on")
    expect(mode).toHaveTextContent("2D view")
    expect(logout).toHaveTextContent("Log out")
    for (const button of [help, sound, mode, logout]) {
      expect(button).toHaveClass("min-h-11")
    }
    expect(mode).toBeDisabled()
    expect(within(dialog).queryByRole("menu")).toBeNull()

    // Anchored below the banner (spot for the banner popover anchor).
    expect(document.querySelector('[data-world-spot="banner"]')).not.toBeNull()
  })

  it("falls back to 'Alchemist' level 1 while the profile is loading", () => {
    renderBanner({ profile: null })
    const dialog = screen.getByRole("dialog", { name: "Player: Alchemist" })
    expect(dialog.querySelector('[data-part="player-name"]')).toHaveTextContent(
      "Alchemist"
    )
    expect(dialog.querySelector('[data-part="player-level"]')).toHaveTextContent(
      "Level 1"
    )
    const bar = within(dialog).getByRole("progressbar", { name: "XP progress" })
    expect(bar).toHaveAttribute("aria-valuenow", "0")
    expect(bar).toHaveAttribute(
      "aria-valuemax",
      String(nextXpForLevel(1))
    )
  })

  it("opens the host help via onOpenHelp, else falls back to the built-in HelpSheet", async () => {
    const user = userEvent.setup()
    const onOpenHelp = vi.fn()
    const first = renderBanner({ onOpenHelp })
    await user.click(
      document.querySelector<HTMLButtonElement>('[data-part="help"]')!
    )
    expect(onOpenHelp).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole("dialog", { name: "How to play" })).toBeNull()
    first.unmount()

    renderBanner()
    await user.click(
      document.querySelector<HTMLButtonElement>('[data-part="help"]')!
    )
    expect(
      await screen.findByRole("dialog", { name: "How to play" })
    ).toBeInTheDocument()
  })

  it("pressing Escape inside the HelpSheet closes help first and never closes the close-up", async () => {
    const user = userEvent.setup()
    const onClose = vi.fn()
    render(
      <QueryClientProvider client={client}>
        <WorldCloseUps
          layer={{ kind: "player", invoker: "banner" }}
          profile={makeProfile({ username: "Wren" })}
          inventory={null}
          discoveryEntries={[]}
          onClose={onClose}
          onOpenUpgrade={vi.fn()}
        />
      </QueryClientProvider>
    )
    await user.click(
      document.querySelector<HTMLButtonElement>('[data-part="help"]')!
    )
    expect(
      await screen.findByRole("dialog", { name: "How to play" })
    ).toBeInTheDocument()

    await user.keyboard("{Escape}")
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "How to play" })).toBeNull()
    )
    expect(onClose).not.toHaveBeenCalled()

    // With help closed, Escape closes the player close-up layer.
    await user.keyboard("{Escape}")
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it("toggles sound in the game store and reflects On/Off in the button", async () => {
    const user = userEvent.setup()
    renderBanner()
    const sound = () =>
      document.querySelector<HTMLButtonElement>('[data-part="sound"]')!
    expect(sound()).toHaveTextContent("Sound on")
    expect(sound()).toHaveAttribute("aria-pressed", "true")

    await user.click(sound())
    expect(useGameStore.getState().soundOn).toBe(false)
    expect(sound()).toHaveTextContent("Sound off")
    expect(sound()).toHaveAttribute("aria-pressed", "false")

    await user.click(sound())
    expect(useGameStore.getState().soundOn).toBe(true)
    expect(sound()).toHaveTextContent("Sound on")
  })

  it("calls onSwitch2D from the 2D view button", async () => {
    const user = userEvent.setup()
    const onSwitch2D = vi.fn()
    renderBanner({ onSwitch2D })
    const mode = document.querySelector<HTMLButtonElement>('[data-part="mode-2d"]')!
    expect(mode).toBeEnabled()
    await user.click(mode)
    expect(onSwitch2D).toHaveBeenCalledTimes(1)
  })

  it("logs out with the PlayerMenu sequence, navigates to the landing route once and is double-click safe", async () => {
    const user = userEvent.setup()
    const banner = renderBanner()
    // Set up live auth / cache / clock / game state before logging out.
    useAuthStore.getState().setSession({ token: "test-token", userId: 7 })
    client.setQueryData(qk.profile, makeProfile({ username: "Wren" }))
    client.setQueryData(qk.inventory, { slots: [], cached: true })
    observeHttpDate(new Date(Date.now() + 120_000).toUTCString())
    expect(Math.abs(serverOffsetMs())).toBeGreaterThan(60_000)
    const game = useGameStore.getState()
    game.toggleSound()
    game.setMode("2d")
    game.robotPlayStart(701)
    expect(useGameStore.getState().soundOn).toBe(false)

    const logout = document.querySelector<HTMLButtonElement>(
      '[data-part="logout"]'
    )!
    await user.click(logout)
    expect(navigateMock).toHaveBeenCalledTimes(1)
    expect(navigateMock).toHaveBeenCalledWith(LOGOUT_REDIRECT, { replace: true })
    expect(LOGOUT_REDIRECT).toBe("/")

    expect(useAuthStore.getState().token).toBeNull()
    expect(useAuthStore.getState().userId).toBeNull()
    expect(useAuthStore.getState().expired).toBe(false)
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

    // Double-click guard: a second click never runs the sequence again.
    await user.click(logout)
    await user.click(logout)
    expect(navigateMock).toHaveBeenCalledTimes(1)
    banner.unmount()
  })

  it("closes via the X button and the back chip", async () => {
    const user = userEvent.setup()
    const { props } = renderBanner()
    await user.click(screen.getByRole("button", { name: "Close player" }))
    expect(props.onClose).toHaveBeenCalledTimes(1)
    const chip = screen.getByRole("button", { name: "Back to workshop" })
    expect(chip).toHaveTextContent("Player closeup")
    await user.click(chip)
    expect(props.onClose).toHaveBeenCalledTimes(2)
  })
})
