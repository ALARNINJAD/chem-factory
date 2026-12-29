import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { fireEvent, render, screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { MemoryRouter } from "react-router-dom"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import {
  HERO_ALT_TEXT,
  HERO_SMALL_MEDIA,
  heroPosterSources,
} from "@/assets/posterFallback"
import { HeroStage } from "@/features/landing/HeroStage"
import {
  HeroSlot,
  LandingPage,
  LOGIN_HREF,
  PLAY_HREF,
  REGISTER_HREF,
  shouldMountHero,
} from "@/features/landing/LandingPage"
import { observeHttpDate, resetClock, serverOffsetMs } from "@/lib/clock"
import { SESSION_STORAGE_KEY, useAuthStore } from "@/stores/auth.store"

// WebGL2 is never available in jsdom; make it controllable so the hero gate
// wiring in LandingPage can be tested without a real GPU. Everything else in
// `lib/webgl` stays real.
const webglMock = vi.hoisted(() => ({ available: false }))
vi.mock("@/lib/webgl", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/webgl")>()
  return { ...actual, hasWebGL2: () => webglMock.available }
})

// The real `HeroScene` lazily pulls three/R3F into its own chunk; these tests
// only cover the landing-side gate, Suspense caption and failure boundary.
vi.mock("@/features/landing/hero/HeroScene", () => ({
  default: () => <div data-testid="hero-scene-live" />,
}))

const SIGNED_OUT = {
  token: null,
  userId: null,
  username: null,
  expMs: null,
  hydrated: true,
  expired: false,
} as const

const DEFAULT_ASSET_BASE = "http://localhost:9000/chem-factory-assets"

function base64Url(text: string): string {
  const bytes = new TextEncoder().encode(text)
  let binary = ""
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")
}

/** Unsigned JWT carrying the claims `setSession` decodes (never sent anywhere). */
function tokenFor(username: string, expiresInMs = 3_600_000): string {
  const exp = Math.floor((Date.now() + expiresInMs) / 1000)
  const header = base64Url(JSON.stringify({ alg: "HS256", typ: "JWT" }))
  const payload = base64Url(JSON.stringify({ username, user_id: 7, exp }))
  return `${header}.${payload}.c2ln`
}

function signIn(username = "wren"): string {
  const token = tokenFor(username)
  useAuthStore.getState().setSession({ token, userId: 7 })
  return token
}

function renderLanding() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: 0 } },
  })
  return {
    client,
    ...render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={["/"]}>
          <LandingPage />
        </MemoryRouter>
      </QueryClientProvider>
    ),
  }
}

beforeEach(() => {
  localStorage.clear()
  useAuthStore.setState({ ...SIGNED_OUT })
  resetClock()
  webglMock.available = false
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  webglMock.available = false
  resetClock()
  localStorage.clear()
})

/** Stubs `matchMedia` so `prefers-reduced-motion` / its live subscription work. */
function stubMatchMedia(reducedMotion: boolean) {
  vi.stubGlobal(
    "matchMedia",
    vi.fn().mockImplementation((query: string) => ({
      matches: query === "(prefers-reduced-motion: reduce)" && reducedMotion,
      media: query,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    }))
  )
}

describe("posterFallback helper", () => {
  it("resolves the WebP + PNG poster URLs from the default asset base", () => {
    const sources = heroPosterSources()
    expect(sources.webp).toBe(
      `${DEFAULT_ASSET_BASE}/landing/v2/images/landing-hero.webp`
    )
    expect(sources.png).toBe(
      `${DEFAULT_ASSET_BASE}/landing/v2/images/landing-hero.png`
    )
    expect(sources.alt).toBe(HERO_ALT_TEXT)
    expect(sources.media).toBe(HERO_SMALL_MEDIA)
    expect(HERO_SMALL_MEDIA).toBe("(max-width: 900px)")
  })

  it("joins env.assetBaseUrl without double slashes when it has trailing slashes", () => {
    vi.stubEnv("VITE_ASSET_BASE_URL", "https://cdn.example.test/cf-assets///")
    const sources = heroPosterSources()
    expect(sources.webp).toBe(
      "https://cdn.example.test/cf-assets/landing/v2/images/landing-hero.webp"
    )
    expect(sources.png).toBe(
      "https://cdn.example.test/cf-assets/landing/v2/images/landing-hero.png"
    )
    expect(sources.png.slice("https://".length)).not.toContain("//")
  })

  it("falls back to the default asset base for a blank env value", () => {
    vi.stubEnv("VITE_ASSET_BASE_URL", "   ")
    expect(heroPosterSources().png).toBe(
      `${DEFAULT_ASSET_BASE}/landing/v2/images/landing-hero.png`
    )
  })
})

describe("LandingPage — logged out", () => {
  it("renders the Direction A stage, title, eyebrow, subline and helper copy", () => {
    const { container } = renderLanding()

    expect(container.querySelector('[data-slot="landing-page"]')).toHaveClass(
      "bg-cf-stage",
      "text-cf-parchment"
    )
    const title = screen.getByRole("heading", {
      level: 1,
      name: "Chem Factory",
    })
    expect(title).toHaveClass("font-display", "text-cf-brass", "uppercase")
    expect(screen.getByText("A cozy alchemy workshop")).toBeInTheDocument()
    expect(
      screen.getByText(
        "Mix curious ingredients. Name what you discover. Trade with fellow alchemists."
      )
    ).toBeInTheDocument()
    expect(
      screen.getByText("New here? You’ll create an account on the way in.")
    ).toBeInTheDocument()
  })

  it("wires session-aware CTAs and only real link destinations", () => {
    renderLanding()

    const primary = screen.getByRole("link", { name: "Play Chem Factory" })
    expect(primary).toHaveAttribute("href", PLAY_HREF)
    expect(primary).toHaveAttribute("href", "/play")
    expect(primary).toHaveClass("min-h-14", "bg-cf-amber", "font-display")

    const nav = screen.getByRole("navigation", { name: "Primary" })
    expect(within(nav).getByRole("link", { name: "Home" })).toHaveAttribute(
      "href",
      "/"
    )
    expect(within(nav).getByRole("link", { name: "Play" })).toHaveAttribute(
      "href",
      "/play"
    )
    expect(
      screen.getByRole("link", { name: "Chem Factory home" })
    ).toHaveAttribute("href", "/")

    const loginLinks = screen.getAllByRole("link", { name: "Log in" })
    expect(loginLinks.length).toBeGreaterThanOrEqual(2)
    for (const link of loginLinks) {
      expect(link).toHaveAttribute("href", LOGIN_HREF)
      expect(link).toHaveAttribute("href", "/login?next=/play")
    }
    expect(
      screen.getByRole("link", { name: "Create account" })
    ).toHaveAttribute("href", REGISTER_HREF)
    expect(
      screen.getByRole("link", { name: "Create account" })
    ).toHaveAttribute("href", "/register?next=/play")

    expect(screen.queryByRole("button", { name: "Log out" })).toBeNull()
    expect(screen.queryByTestId("welcome-plaque")).toBeNull()
    expect(screen.queryByRole("link", { name: /market/i })).toBeNull()

    // No dead links: every anchor is an internal route with a real destination.
    const allowed = new Set(["/", "/play", LOGIN_HREF, REGISTER_HREF])
    for (const link of screen.getAllByRole("link")) {
      const href = link.getAttribute("href")
      expect(href).not.toBeNull()
      expect(href).not.toBe("#")
      expect(allowed.has(href ?? "")).toBe(true)
    }
  })
})

describe("LandingPage — logged in", () => {
  it("shows the welcome plaque, PLAY → /play and Log out instead of auth links", () => {
    signIn("wren")
    renderLanding()

    const plaque = screen.getByTestId("welcome-plaque")
    expect(plaque).toHaveTextContent("Welcome back, wren")
    expect(plaque).toHaveAttribute("data-tone", "wood")
    expect(
      screen.getByRole("link", { name: "Play Chem Factory" })
    ).toHaveAttribute("href", "/play")

    const logoutButtons = screen.getAllByRole("button", { name: "Log out" })
    expect(logoutButtons).toHaveLength(2)
    expect(logoutButtons[0]).toHaveClass("min-h-11")
    expect(logoutButtons[1]).toHaveClass("min-h-12")
    expect(screen.queryByRole("link", { name: "Log in" })).toBeNull()
    expect(screen.queryByRole("link", { name: "Create account" })).toBeNull()
  })

  it("logs out: clears session, query cache and clock, and never marks the session expired", async () => {
    signIn("wren")
    const { client } = renderLanding()
    client.setQueryData(["profile"], { username: "wren" })
    const clearSpy = vi.spyOn(client, "clear")
    observeHttpDate(new Date(10_000).toUTCString(), 0)
    expect(serverOffsetMs()).toBe(10_000)
    expect(localStorage.getItem(SESSION_STORAGE_KEY)).not.toBeNull()

    await userEvent.click(screen.getAllByRole("button", { name: "Log out" })[0])

    const state = useAuthStore.getState()
    expect(state.token).toBeNull()
    expect(state.userId).toBeNull()
    expect(state.username).toBeNull()
    expect(state.expired).toBe(false)
    expect(localStorage.getItem(SESSION_STORAGE_KEY)).toBeNull()
    expect(clearSpy).toHaveBeenCalledTimes(1)
    expect(client.getQueryCache().getAll()).toHaveLength(0)
    expect(serverOffsetMs()).toBe(0)

    expect(screen.queryByTestId("welcome-plaque")).toBeNull()
    expect(screen.getAllByRole("link", { name: "Log in" })).toHaveLength(2)
    expect(
      screen.getByRole("link", { name: "Play Chem Factory" })
    ).toHaveAttribute("href", "/play")
  })
})

describe("LandingPage — checking session", () => {
  it("keeps PLAY enabled and reserves the secondary slot while hydrating", () => {
    const token = tokenFor("wren")
    useAuthStore.setState({
      hydrated: false,
      token,
      username: "wren",
      userId: 7,
    })
    renderLanding()

    expect(
      screen.getByRole("link", { name: "Play Chem Factory" })
    ).toHaveAttribute("href", "/play")
    expect(screen.queryByRole("link", { name: "Log in" })).toBeNull()
    expect(screen.queryByRole("link", { name: "Create account" })).toBeNull()
    expect(screen.queryByRole("button", { name: "Log out" })).toBeNull()
    expect(screen.queryByTestId("welcome-plaque")).toBeNull()

    const reserve = document.querySelector('[data-slot="secondary-reserve"]')
    expect(reserve).toHaveAttribute("aria-hidden", "true")
    expect(reserve).toHaveClass("invisible", "min-h-12")
  })
})

describe("HeroStage", () => {
  it("renders the poster as <picture> with a WebP source and PNG fallback", () => {
    vi.stubEnv("VITE_ASSET_BASE_URL", "https://cdn.example.test/cf-assets/")
    renderLanding()

    const img = screen.getByRole("img", { name: HERO_ALT_TEXT })
    expect(img.tagName).toBe("IMG")
    expect(img).toHaveAttribute(
      "src",
      "https://cdn.example.test/cf-assets/landing/v2/images/landing-hero.png"
    )
    expect(img).toHaveAttribute("width", "2560")
    expect(img).toHaveAttribute("height", "1440")
    expect(img).toHaveClass("object-cover")
    expect(img).not.toHaveClass("pixelated")

    const picture = img.closest("picture")
    expect(picture).not.toBeNull()
    const source = picture?.querySelector("source")
    expect(source).toHaveAttribute(
      "srcset",
      "https://cdn.example.test/cf-assets/landing/v2/images/landing-hero.webp"
    )
    expect(source).toHaveAttribute("media", "(max-width: 900px)")
    expect(source).toHaveAttribute("type", "image/webp")
    expect(document.querySelector('[data-slot="hero-scene-slot"]')).toBeNull()
  })

  it("swaps in the clean gradient/SVG fallback on error and keeps the CTAs usable", () => {
    const { container } = renderLanding()

    fireEvent.error(screen.getByRole("img", { name: HERO_ALT_TEXT }))

    expect(container.querySelector('[data-slot="hero-picture"]')).toBeNull()
    const fallback = screen.getByRole("img", { name: HERO_ALT_TEXT })
    expect(fallback).toHaveAttribute("data-slot", "poster-fallback")
    const svg = fallback.querySelector("svg")
    expect(svg).toHaveAttribute("aria-hidden", "true")
    // Clean, smoothly anti-aliased vector fallback — no pixel graph paper.
    expect(svg).not.toHaveAttribute("shape-rendering", "crispEdges")
    expect(fallback.querySelectorAll("text")).toHaveLength(0)
    expect(fallback).toHaveTextContent("Chem Factory")
    expect(
      screen.getByRole("link", { name: "Play Chem Factory" })
    ).toHaveAttribute("href", "/play")
    expect(screen.getAllByRole("link", { name: "Log in" })).toHaveLength(2)
  })

  it("layers an optional heroSlot over the poster, which stays as the failure state", () => {
    const { container } = render(
      <HeroStage heroSlot={<div data-testid="hero-scene" />} />
    )

    const slot = container.querySelector('[data-slot="hero-scene-slot"]')
    expect(slot).toHaveAttribute("aria-hidden", "true")
    expect(slot).toHaveClass("absolute", "inset-0")
    expect(
      within(slot as HTMLElement).getByTestId("hero-scene")
    ).toBeInTheDocument()
    expect(screen.getByRole("img", { name: HERO_ALT_TEXT }).tagName).toBe("IMG")

    fireEvent.error(screen.getByRole("img", { name: HERO_ALT_TEXT }))
    expect(screen.getByRole("img", { name: HERO_ALT_TEXT })).toHaveAttribute(
      "data-slot",
      "poster-fallback"
    )
    expect(screen.getByTestId("hero-scene")).toBeInTheDocument()
  })
})

describe("shouldMountHero gate (FE-2g hero gating)", () => {
  it("mounts the hero only when WebGL2 is available and neither reduced motion nor Save-Data is set", () => {
    expect(
      shouldMountHero({ webgl2: true, reducedMotion: false, saveData: false })
    ).toBe(true)
    expect(
      shouldMountHero({ webgl2: true, reducedMotion: true, saveData: false })
    ).toBe(false)
    expect(
      shouldMountHero({ webgl2: true, reducedMotion: false, saveData: true })
    ).toBe(false)
    expect(
      shouldMountHero({ webgl2: true, reducedMotion: true, saveData: true })
    ).toBe(false)
  })

  it("never mounts without WebGL2 regardless of motion / data preferences", () => {
    expect(
      shouldMountHero({ webgl2: false, reducedMotion: false, saveData: false })
    ).toBe(false)
    expect(
      shouldMountHero({ webgl2: false, reducedMotion: true, saveData: false })
    ).toBe(false)
    expect(
      shouldMountHero({ webgl2: false, reducedMotion: false, saveData: true })
    ).toBe(false)
    expect(
      shouldMountHero({ webgl2: false, reducedMotion: true, saveData: true })
    ).toBe(false)
  })
})

describe("LandingPage — lazy hero gating (FE-2g)", () => {
  it("keeps the poster + CTAs only when WebGL2 is unavailable (jsdom default)", () => {
    renderLanding()

    expect(document.querySelector('[data-slot="hero-scene-slot"]')).toBeNull()
    expect(
      document.querySelector('[data-slot="hero-loading-caption"]')
    ).toBeNull()
    expect(screen.queryByTestId("hero-scene-live")).toBeNull()
    expect(screen.getByRole("img", { name: HERO_ALT_TEXT }).tagName).toBe("IMG")
    expect(
      screen.getByRole("link", { name: "Play Chem Factory" })
    ).toHaveAttribute("href", "/play")
  })

  it("layers the lazy hero over the poster when WebGL2 is available and motion is allowed", async () => {
    webglMock.available = true
    const { container } = renderLanding()

    const scene = await screen.findByTestId("hero-scene-live")
    const slot = scene.closest('[data-slot="hero-scene-slot"]')
    expect(slot).not.toBeNull()
    expect(slot).toHaveAttribute("aria-hidden", "true")
    expect(slot).toContainElement(scene)

    // Poster stays underneath as the loading / failure state; CTAs work.
    expect(screen.getByRole("img", { name: HERO_ALT_TEXT }).tagName).toBe("IMG")
    expect(container.querySelector('[data-slot="hero-picture"]')).not.toBeNull()
    expect(
      screen.getByRole("link", { name: "Play Chem Factory" })
    ).toHaveAttribute("href", "/play")
    expect(screen.getAllByRole("link", { name: "Log in" })).toHaveLength(2)
    expect(screen.queryByText("Lighting the lanterns…")).toBeNull()
  })

  it("shows only the static poster under prefers-reduced-motion even with WebGL2", () => {
    webglMock.available = true
    stubMatchMedia(true)
    renderLanding()

    expect(document.querySelector('[data-slot="hero-scene-slot"]')).toBeNull()
    expect(screen.queryByTestId("hero-scene-live")).toBeNull()
    expect(screen.getByRole("img", { name: HERO_ALT_TEXT }).tagName).toBe("IMG")
    expect(
      screen.getByRole("link", { name: "Play Chem Factory" })
    ).toHaveAttribute("href", "/play")
  })

  it("shows only the poster when Save-Data is on even with WebGL2", () => {
    webglMock.available = true
    Object.defineProperty(navigator, "connection", {
      configurable: true,
      value: { saveData: true },
    })
    try {
      renderLanding()
      expect(document.querySelector('[data-slot="hero-scene-slot"]')).toBeNull()
      expect(screen.queryByTestId("hero-scene-live")).toBeNull()
      expect(screen.getByRole("img", { name: HERO_ALT_TEXT }).tagName).toBe(
        "IMG"
      )
    } finally {
      Reflect.deleteProperty(navigator, "connection")
    }
  })
})

describe("HeroSlot — loading caption and failure fallback (FE-2g)", () => {
  it("shows 'Lighting the lanterns…' over the poster while the lazy scene loads", () => {
    function PendingScene(): never {
      // Suspends forever: the Suspense fallback (caption) stays visible.
      throw new Promise<void>(() => {})
    }
    const { container } = render(
      <HeroStage heroSlot={<HeroSlot scene={PendingScene} />} />
    )

    const caption = screen.getByText("Lighting the lanterns…")
    expect(caption).toBeInTheDocument()
    const wrapper = container.querySelector(
      '[data-slot="hero-loading-caption"]'
    )
    expect(wrapper).toHaveClass("pointer-events-none", "absolute")
    expect(screen.getByRole("img", { name: HERO_ALT_TEXT }).tagName).toBe("IMG")
  })

  it("keeps the poster and CTAs when the hero scene fails to load or render", () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {})
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {})
    function BrokenScene(): never {
      throw new Error("hero chunk failed to load")
    }
    const { container } = render(
      <HeroStage heroSlot={<HeroSlot scene={BrokenScene} />} />
    )

    expect(
      container.querySelector('[data-slot="hero-loading-caption"]')
    ).toBeNull()
    expect(container.querySelector('[data-testid="broken"]')).toBeNull()
    const poster = screen.getByRole("img", { name: HERO_ALT_TEXT })
    expect(poster.tagName).toBe("IMG")
    expect(poster).toHaveAttribute("data-slot", "hero-poster")
    expect(errorSpy).toHaveBeenCalled()
    expect(warnSpy).toHaveBeenCalled()
  })
})

describe("LandingPage accessibility", () => {
  it("has one h1, labelled nav/main landmarks, named controls and 44px targets", () => {
    renderLanding()

    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1)
    expect(
      screen.getByRole("navigation", { name: "Primary" })
    ).toBeInTheDocument()
    expect(screen.getByRole("main")).toBeInTheDocument()

    const links = screen.getAllByRole("link")
    expect(links).toHaveLength(7)
    for (const control of [...links, ...screen.queryAllByRole("button")]) {
      expect(control).toHaveAccessibleName()
      expect(control.className).toMatch(/\bmin-h-(11|12|14)\b/)
    }
  })
})
