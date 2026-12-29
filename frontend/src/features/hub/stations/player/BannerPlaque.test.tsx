import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { truncateMiddle } from "@/lib/format"
import { qk } from "@/queries/keys"
import { useAuthStore } from "@/stores/auth.store"
import { resetGameStore, useGameStore } from "@/stores/game.store"
import { makeProfile } from "@/test/factories"
import { installFetchStub } from "@/test/fetchStub"
import type { InstalledFetchStub } from "@/test/fetchStub"
import { BannerPlaque, bannerPlaqueLabel } from "./BannerPlaque"

let http: InstalledFetchStub

function base64Url(value: object): string {
  return btoa(JSON.stringify(value))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "")
}

function tokenFor(username: string): string {
  const exp = Math.floor((Date.now() + 3_600_000) / 1000)
  return `${base64Url({ alg: "HS256", typ: "JWT" })}.${base64Url({ username, user_id: 7, exp })}.sig`
}

beforeEach(() => {
  http = installFetchStub()
  localStorage.clear()
  resetGameStore()
})

afterEach(() => {
  http.restore()
  useAuthStore.getState().logout()
  resetGameStore()
  vi.restoreAllMocks()
})

describe("BannerPlaque", () => {
  it("shows username, LEVEL, XP bar and numeric XP — never coins", () => {
    // nextXp = level * 1000 (C14/C21): level 7 → 7,000 XP.
    const profile = makeProfile({
      username: "Wren",
      level: 7,
      xp: 3_500,
      balance: 987_654,
    })
    render(<BannerPlaque profile={profile} />)

    const button = screen.getByRole("button", {
      name: "Workshop banner — Wren, Level 7, 3,500 of 7,000 XP. Open player menu.",
    })
    expect(button).toHaveAttribute("title", "Wren")
    expect(button).toHaveClass("min-h-11")
    expect(screen.getByText("Wren")).toBeInTheDocument()
    expect(screen.getByText("LEVEL 7")).toBeInTheDocument()
    expect(screen.getByText("3,500 / 7,000 XP")).toBeInTheDocument()

    const bar = screen.getByRole("progressbar", { name: "XP progress" })
    expect(bar).toHaveAttribute("aria-valuenow", "3500")
    expect(bar).toHaveAttribute("aria-valuemax", "7000")
    expect(bar).toHaveAttribute("aria-valuetext", "3,500 / 7,000 XP")
    expect(
      button.querySelector('[data-slot="banner-xp-fill"]')
    ).toHaveStyle({ width: "50%" })
    expect(button.textContent).not.toMatch(/987|coin/i)
    expect(screen.queryByText(/coin/i)).toBeNull()
  })

  it("middle-ellipsizes long usernames after 16 code points and keeps the full name in title/label", () => {
    const longName = "alchemist_of_the_long_workshop_name"
    render(
      <BannerPlaque profile={makeProfile({ username: longName, level: 3, xp: 120 })} />
    )

    const expected = truncateMiddle(longName, 16)
    expect([...expected]).toHaveLength(16)
    expect(expected).toBe("alchemis…op_name")
    expect(screen.getByText(expected)).toBeInTheDocument()
    expect(screen.getByText("120 / 3,000 XP")).toBeInTheDocument()
    expect(
      bannerPlaqueLabel(makeProfile({ username: longName, level: 3, xp: 120 }))
    ).toBe(
      `Workshop banner — ${longName}, Level 3, 120 of 3,000 XP. Open player menu.`
    )
    const button = screen.getByRole("button", {
      name: new RegExp(`Workshop banner — ${longName}, Level 3`),
    })
    expect(button).toHaveAttribute("title", longName)
  })

  it("clamps the bar, formats thousands and opens via onOpen or the player layer", async () => {
    const user = userEvent.setup()
    const onOpen = vi.fn()
    const { rerender } = render(
      <BannerPlaque
        profile={makeProfile({ username: "Wren", level: 2, xp: 1_250, balance: 42 })}
        onOpen={onOpen}
      />
    )
    expect(screen.getByText("1,250 / 2,000 XP")).toBeInTheDocument()
    expect(
      screen
        .getByRole("progressbar")
        .querySelector('[data-slot="banner-xp-fill"]')
    ).toHaveStyle({ width: "62.5%" })

    await user.click(screen.getByRole("button", { name: /Workshop banner/ }))
    expect(onOpen).toHaveBeenCalledTimes(1)
    expect(useGameStore.getState().layer).toEqual({ kind: "none" })

    rerender(
      <BannerPlaque profile={makeProfile({ level: 2, xp: 4000 })} />
    )
    expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "2000")
    expect(
      screen
        .getByRole("progressbar")
        .querySelector('[data-slot="banner-xp-fill"]')
    ).toHaveStyle({ width: "100%" })
    await user.click(screen.getByRole("button", { name: /Workshop banner/ }))
    expect(useGameStore.getState().layer).toEqual({
      kind: "player",
      invoker: "banner",
    })
  })

  it("keeps values while updating/offline, shows the level-up badge and supports compact mode", () => {
    const profile = makeProfile({ username: "Wren", level: 4, xp: 250, balance: 500 })
    const { rerender } = render(
      <BannerPlaque profile={profile} updating offline levelUpLevel={4} />
    )
    expect(screen.getByText("Updating…")).toBeInTheDocument()
    expect(screen.getByText("OFFLINE")).toBeInTheDocument()
    expect(screen.getByText("Level 4!")).toBeInTheDocument()
    expect(screen.getByText("Wren")).toBeInTheDocument()
    expect(screen.getByText("250 / 4,000 XP")).toBeInTheDocument()
    expect(screen.queryByText(/coin/i)).toBeNull()
    expect(
      document.querySelector('[data-slot="banner-level-up"]')
    ).toHaveClass("animate-cf-pop")
    const fill = document.querySelector('[data-slot="banner-xp-fill"]')
    expect(fill).toHaveClass("ease-[var(--cf-ease-out)]")
    expect(fill).toHaveClass("duration-[var(--cf-dur-slow)]")

    rerender(<BannerPlaque profile={profile} compact />)
    const compact = screen.getByRole("button", { name: /Workshop banner/ })
    expect(compact).toHaveAttribute("data-compact", "true")
    expect(compact).toHaveClass("w-full", "min-h-11")
    expect(screen.getByText("LEVEL 4")).toBeInTheDocument()
    expect(screen.getByText("250 / 4,000 XP")).toBeInTheDocument()
    expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "250")
    expect(screen.queryByText("Updating…")).toBeNull()
    expect(screen.queryByText("OFFLINE")).toBeNull()
  })

  it("renders the placeholder plaque when the profile is missing", () => {
    render(<BannerPlaque profile={null} />)
    const button = screen.getByRole("button", {
      name: "Workshop banner — profile unavailable. Open player menu.",
    })
    expect(button).toBeEnabled()
    expect(screen.getByText("—")).toBeInTheDocument()
    expect(screen.getByText("LEVEL —")).toBeInTheDocument()
    expect(screen.getByText("— / — XP")).toBeInTheDocument()
    expect(screen.queryByText(/coin/i)).toBeNull()
  })

  it("reads the live profile, shows Updating… while pending/refetching and keeps the last value", async () => {
    let releaseFirst!: () => void
    const firstGate = new Promise<void>((resolve) => {
      releaseFirst = resolve
    })
    let calls = 0
    http.stub.on("GET", "/user/profile", async () => {
      calls += 1
      if (calls === 1) await firstGate
      return {
        json: makeProfile({ username: "Live Wren", level: 5, xp: 300, balance: 12345 }),
      }
    })
    useAuthStore
      .getState()
      .setSession({ token: tokenFor("live_wren"), userId: 7 })
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: 0 } },
    })
    render(
      <QueryClientProvider client={client}>
        <BannerPlaque />
      </QueryClientProvider>
    )

    expect(screen.getByText("Updating…")).toBeInTheDocument()
    expect(screen.getByText("—")).toBeInTheDocument()

    await act(async () => {
      releaseFirst()
      await firstGate
    })
    expect(await screen.findByText("Live Wren")).toBeInTheDocument()
    expect(screen.getByText("300 / 5,000 XP")).toBeInTheDocument()
    expect(screen.queryByText("Updating…")).toBeNull()
    expect(screen.queryByText(/12,345|coin/i)).toBeNull()

    let releaseSecond!: () => void
    const secondGate = new Promise<void>((resolve) => {
      releaseSecond = resolve
    })
    http.stub.reset()
    http.stub.on("GET", "/user/profile", async () => {
      await secondGate
      return {
        json: makeProfile({ username: "Live Wren", level: 5, xp: 900, balance: 12345 }),
      }
    })
    void client.invalidateQueries({ queryKey: qk.profile })
    expect(await screen.findByText("Updating…")).toBeInTheDocument()
    expect(screen.getByText("300 / 5,000 XP")).toBeInTheDocument()

    await act(async () => {
      releaseSecond()
      await secondGate
    })
    expect(await screen.findByText("900 / 5,000 XP")).toBeInTheDocument()
    expect(screen.queryByText("Updating…")).toBeNull()
    client.clear()
  })
})
