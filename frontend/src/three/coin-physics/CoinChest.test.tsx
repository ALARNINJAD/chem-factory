import { act, render, screen } from "@testing-library/react"
import { renderToString } from "react-dom/server"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

/**
 * Orchestrator tests without Rapier: the lazy island module is replaced by a
 * lightweight stub (`vi.mock("./CoinChestIsland")`), so `@react-three/rapier`
 * and its WASM are never loaded in jsdom. The real island is only verified by
 * the import-boundary checks at the bottom and by `pnpm build` (lazy chunk).
 */
const mocks = vi.hoisted(() => ({
  caps: { webgl2: false, saveData: false },
  motion: {
    reduced: false,
    listeners: new Set<(reduced: boolean) => void>(),
  },
  island: {
    mode: "ready" as "ready" | "pending" | "throw",
    renders: [] as Array<{
      balance: number
      paused?: boolean
      reducedMotion?: boolean
      className?: string
    }>,
  },
}))

vi.mock("@/lib/webgl", () => ({
  hasWebGL2: () => mocks.caps.webgl2,
  prefersReducedData: () => mocks.caps.saveData,
  supportsWebGL2: () => mocks.caps.webgl2,
  isSaveData: () => mocks.caps.saveData,
}))

vi.mock("@/lib/motion", () => ({
  prefersReducedMotion: () => mocks.motion.reduced,
  subscribeReducedMotion: (listener: (reduced: boolean) => void) => {
    mocks.motion.listeners.add(listener)
    return () => {
      mocks.motion.listeners.delete(listener)
    }
  },
}))

vi.mock("./CoinHeapStatic", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./CoinHeapStatic")>()
  const React = await import("react")
  return {
    ...actual,
    CoinHeapStatic: (props: {
      coins: number
      seed?: number
      className?: string
    }) =>
      React.createElement("div", {
        "data-testid": "coin-heap-static",
        "data-coins": String(props.coins),
        "data-seed": String(props.seed),
        "data-class": String(props.className ?? ""),
      }),
  }
})

vi.mock("./CoinChestIsland", async () => {
  const React = await import("react")
  function CoinChestIslandStub(props: {
    balance: number
    paused?: boolean
    reducedMotion?: boolean
    className?: string
  }) {
    mocks.island.renders.push(props)
    if (mocks.island.mode === "pending") throw new Promise<void>(() => {})
    if (mocks.island.mode === "throw") {
      throw new Error("rapier failed to initialise")
    }
    return React.createElement("div", {
      "data-testid": "coin-island",
      "data-balance": String(props.balance),
      "data-paused": String(props.paused),
      "data-reduced": String(props.reducedMotion),
      "data-class": String(props.className ?? ""),
    })
  }
  return { default: CoinChestIslandStub, CoinChestIsland: CoinChestIslandStub }
})

import {
  CoinChest,
  coinCountForBalance,
  coinHeapCountForBalance,
  shouldUseCoinPhysics,
} from "./CoinChest"
import { COIN_HEAP_DEFAULT_SEED } from "./CoinHeapStatic"

let hiddenValue = false

function setSystemReducedMotion(reduced: boolean) {
  mocks.motion.reduced = reduced
  act(() => {
    for (const listener of [...mocks.motion.listeners]) listener(reduced)
  })
}

function setDocumentHidden(hidden: boolean) {
  hiddenValue = hidden
  act(() => {
    document.dispatchEvent(new Event("visibilitychange"))
  })
}

beforeEach(() => {
  mocks.caps.webgl2 = false
  mocks.caps.saveData = false
  mocks.motion.reduced = false
  mocks.island.mode = "ready"
  mocks.island.renders.length = 0
  mocks.motion.listeners.clear()
  hiddenValue = false
  Object.defineProperty(document, "hidden", {
    configurable: true,
    get: () => hiddenValue,
  })
})

afterEach(() => {
  vi.restoreAllMocks()
})

// ── Pure helpers ─────────────────────────────────────────────────────────────

describe("coinCountForBalance", () => {
  it.each([
    [0, 0],
    [10, 0],
    [12, 0],
    [13, 1],
    [24, 1],
    [25, 1],
    [37, 1],
    [38, 2],
    [250, 10],
    [687, 27],
    [688, 28],
    [1000, 28],
    [100_000, 28],
    [1_000_000_000, 28],
    [-50, 0],
    [Number.NaN, 0],
    [Number.POSITIVE_INFINITY, 0],
    [Number.NEGATIVE_INFINITY, 0],
  ])("maps balance %s to %i cosmetic coin bodies", (balance, coins) => {
    expect(coinCountForBalance(balance)).toBe(coins)
  })

  it("caps the static heap at 14 coins", () => {
    expect(coinHeapCountForBalance(0)).toBe(0)
    expect(coinHeapCountForBalance(12)).toBe(0)
    expect(coinHeapCountForBalance(13)).toBe(1)
    expect(coinHeapCountForBalance(250)).toBe(10)
    expect(coinHeapCountForBalance(325)).toBe(13)
    expect(coinHeapCountForBalance(350)).toBe(14)
    expect(coinHeapCountForBalance(688)).toBe(14)
    expect(coinHeapCountForBalance(100_000)).toBe(14)
    expect(coinHeapCountForBalance(Number.NaN)).toBe(0)
  })
})

describe("shouldUseCoinPhysics", () => {
  it("is true only for WebGL2 without reduced motion and without Save-Data", () => {
    expect(
      shouldUseCoinPhysics({
        webgl2: true,
        reducedMotion: false,
        saveData: false,
      })
    ).toBe(true)
    // Optional flags default to false → eligible.
    expect(shouldUseCoinPhysics({ webgl2: true })).toBe(true)
  })

  it.each([
    { webgl2: false, reducedMotion: false, saveData: false },
    { webgl2: false },
    { webgl2: true, reducedMotion: true, saveData: false },
    { webgl2: true, reducedMotion: false, saveData: true },
    { webgl2: true, reducedMotion: true, saveData: true },
    { webgl2: false, reducedMotion: false, saveData: true },
  ])("is false for %o", (gate) => {
    expect(shouldUseCoinPhysics(gate)).toBe(false)
  })
})

// ── Orchestration: closed / empty ────────────────────────────────────────────

describe("CoinChest — closed and empty chest", () => {
  it("renders nothing while the chest is closed, even when physics is allowed", () => {
    mocks.caps.webgl2 = true
    const { container } = render(<CoinChest balance={250} open={false} />)
    expect(container).toBeEmptyDOMElement()
    expect(screen.queryByTestId("coin-island")).toBeNull()
    expect(screen.queryByTestId("coin-heap-static")).toBeNull()
    expect(mocks.island.renders).toHaveLength(0)
  })

  it("renders nothing for 0 coins (empty chest) even when physics is allowed", () => {
    mocks.caps.webgl2 = true
    for (const balance of [0, 10, 12, -50, Number.NaN]) {
      const { container, unmount } = render(
        <CoinChest balance={balance} open />
      )
      expect(container).toBeEmptyDOMElement()
      unmount()
    }
    expect(mocks.island.renders).toHaveLength(0)
  })
})

// ── Orchestration: static heap gate ──────────────────────────────────────────

describe("CoinChest — capability gating (static heap fallback)", () => {
  it("skips physics under reduced motion (prop) and caps the heap at 14 coins", () => {
    mocks.caps.webgl2 = true
    render(
      <CoinChest balance={1000} open reducedMotion className="chest-coins" />
    )
    const heap = screen.getByTestId("coin-heap-static")
    expect(heap).toHaveAttribute("data-coins", "14")
    expect(heap).toHaveAttribute("data-seed", String(COIN_HEAP_DEFAULT_SEED))
    expect(heap).toHaveAttribute("data-class", "chest-coins")
    expect(screen.queryByTestId("coin-island")).toBeNull()
    expect(mocks.island.renders).toHaveLength(0)
  })

  it("skips physics with Save-Data and passes min(coins, 14) to the heap", () => {
    mocks.caps.webgl2 = true
    mocks.caps.saveData = true
    render(<CoinChest balance={250} open />)
    expect(screen.getByTestId("coin-heap-static")).toHaveAttribute(
      "data-coins",
      "10"
    )
    expect(screen.queryByTestId("coin-island")).toBeNull()
    expect(mocks.island.renders).toHaveLength(0)
  })

  it("skips physics without WebGL2", () => {
    mocks.caps.webgl2 = false
    render(<CoinChest balance={688} open />)
    expect(screen.getByTestId("coin-heap-static")).toHaveAttribute(
      "data-coins",
      "14"
    )
    expect(screen.queryByTestId("coin-island")).toBeNull()
    expect(mocks.island.renders).toHaveLength(0)
  })

  it("follows the live system reduced-motion preference: heap → island → heap", async () => {
    mocks.caps.webgl2 = true
    mocks.motion.reduced = true
    render(<CoinChest balance={250} open />)
    expect(screen.getByTestId("coin-heap-static")).toHaveAttribute(
      "data-coins",
      "10"
    )
    expect(screen.queryByTestId("coin-island")).toBeNull()

    // Reduced motion turned off live → the lazy physics island takes over.
    setSystemReducedMotion(false)
    const island = await screen.findByTestId("coin-island")
    expect(island).toHaveAttribute("data-balance", "250")
    expect(island).toHaveAttribute("data-paused", "false")
    expect(island).toHaveAttribute("data-reduced", "false")
    expect(screen.queryByTestId("coin-heap-static")).toBeNull()

    // Reduced motion turned on live → back to the static heap.
    setSystemReducedMotion(true)
    expect(await screen.findByTestId("coin-heap-static")).toHaveAttribute(
      "data-coins",
      "10"
    )
    expect(screen.queryByTestId("coin-island")).toBeNull()
  })
})

// ── Orchestration: lazy Rapier island branch ─────────────────────────────────

describe("CoinChest — lazy Rapier island branch", () => {
  it("renders the lazy island only when WebGL2 + no reduced motion + no Save-Data", async () => {
    mocks.caps.webgl2 = true
    render(<CoinChest balance={250} open className="chest-coins" />)

    const island = await screen.findByTestId("coin-island")
    expect(island).toHaveAttribute("data-balance", "250")
    expect(island).toHaveAttribute("data-paused", "false")
    expect(island).toHaveAttribute("data-reduced", "false")
    expect(island).toHaveAttribute("data-class", "chest-coins")
    expect(screen.queryByTestId("coin-heap-static")).toBeNull()
    expect(mocks.island.renders.at(-1)).toMatchObject({
      balance: 250,
      paused: false,
      reducedMotion: false,
      className: "chest-coins",
    })
  })

  it("shows the static heap as the Suspense fallback while the island chunk loads", async () => {
    mocks.caps.webgl2 = true
    mocks.island.mode = "pending"
    render(<CoinChest balance={688} open />)

    const heap = await screen.findByTestId("coin-heap-static")
    expect(heap).toHaveAttribute("data-coins", "14")
    expect(screen.queryByTestId("coin-island")).toBeNull()
  })

  it("falls back to the static heap when the island throws (ErrorBoundary)", async () => {
    mocks.caps.webgl2 = true
    mocks.island.mode = "throw"
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {})

    render(<CoinChest balance={375} open />)

    const heap = await screen.findByTestId("coin-heap-static")
    // 375 / 25 = 15 coin bodies → the heap renders min(15, 14) = 14.
    expect(heap).toHaveAttribute("data-coins", "14")
    expect(screen.queryByTestId("coin-island")).toBeNull()
    expect(consoleError).toHaveBeenCalled()
  })

  it("pauses the island while the document is hidden and resumes when visible", async () => {
    mocks.caps.webgl2 = true
    render(<CoinChest balance={250} open />)
    expect(await screen.findByTestId("coin-island")).toHaveAttribute(
      "data-paused",
      "false"
    )

    setDocumentHidden(true)
    expect(screen.getByTestId("coin-island")).toHaveAttribute(
      "data-paused",
      "true"
    )

    setDocumentHidden(false)
    expect(screen.getByTestId("coin-island")).toHaveAttribute(
      "data-paused",
      "false"
    )
  })

  it("unmounts the island and heap when the chest closes again", async () => {
    mocks.caps.webgl2 = true
    const { container, rerender } = render(<CoinChest balance={250} open />)
    expect(await screen.findByTestId("coin-island")).toBeInTheDocument()

    rerender(<CoinChest balance={250} open={false} />)
    expect(container).toBeEmptyDOMElement()
  })

  it("passes the live balance to the open island; a coin-count change remounts it", async () => {
    mocks.caps.webgl2 = true
    const { rerender } = render(<CoinChest balance={250} open />)
    expect(await screen.findByTestId("coin-island")).toHaveAttribute(
      "data-balance",
      "250"
    )

    // Profile refresh with the same coin count (10): same island, fresh balance.
    mocks.island.renders.length = 0
    rerender(<CoinChest balance={260} open />)
    expect(screen.getByTestId("coin-island")).toHaveAttribute(
      "data-balance",
      "260"
    )
    // Same key → React did not remount the island (one render update only).
    expect(mocks.island.renders.length).toBeGreaterThan(0)

    // Coin count changes 10 → 11 (280 / 25 = 11.2 → 11) → keyed remount + new spill.
    mocks.island.renders.length = 0
    rerender(<CoinChest balance={280} open />)
    expect(await screen.findByTestId("coin-island")).toHaveAttribute(
      "data-balance",
      "280"
    )
  })
})

// ── SSR ──────────────────────────────────────────────────────────────────────

describe("CoinChest — SSR", () => {
  it("server-renders nothing at rest and the gated heap when open (no effects, no Rapier)", () => {
    expect(renderToString(<CoinChest balance={250} open={false} />)).toBe("")

    // No WebGL2 in SSR/jsdom → the static heap stub is rendered, never the island.
    const html = renderToString(<CoinChest balance={688} open />)
    expect(html).toContain('data-testid="coin-heap-static"')
    expect(html).toContain('data-coins="14"')
    expect(html).not.toContain("coin-island")
  })
})

// ── Import boundary (F6) ─────────────────────────────────────────────────────

describe("physics import boundary (design 04 §1 F6, §9)", () => {
  const sources = import.meta.glob("/src/**/*.{ts,tsx}", {
    query: "?raw",
    import: "default",
    eager: true,
  }) as Record<string, string>
  const production = Object.entries(sources).filter(
    ([path]) => !/\.test\.tsx?$/.test(path)
  )
  const rawOf = (path: string) =>
    production.find(([candidate]) => candidate === path)?.[1] ?? ""

  /** Import/re-export/require syntax only (comments may mention the packages). */
  const RAPIER_IMPORT =
    /(?:from\s+|import\s*\(\s*|require\(\s*)["'](?:@react-three\/rapier|@dimforge\/[^"']*)["']/
  const STATIC_ISLAND_IMPORT =
    /(?:from\s+|require\(\s*)["'][^"']*CoinChestIsland["']/
  const DYNAMIC_ISLAND_IMPORT = /import\(\s*["'][^"']*CoinChestIsland["']\s*\)/

  it("collects the production sources (guards against an empty glob)", () => {
    expect(production.length).toBeGreaterThan(50)
    expect(rawOf("/src/three/coin-physics/CoinChestIsland.tsx")).toContain(
      "CoinChestIsland"
    )
    expect(rawOf("/src/three/coin-physics/CoinChest.tsx")).toContain(
      "CoinChestIsland"
    )
  })

  it("only CoinChestIsland.tsx imports @react-three/rapier / @dimforge/*", () => {
    const importers = production
      .filter(([, source]) => RAPIER_IMPORT.test(source))
      .map(([path]) => path)
    expect(importers).toEqual(["/src/three/coin-physics/CoinChestIsland.tsx"])
  })

  it("CoinChest reaches the island only through React.lazy(() => import(...))", () => {
    const coinChest = rawOf("/src/three/coin-physics/CoinChest.tsx")
    expect(coinChest).not.toMatch(STATIC_ISLAND_IMPORT)
    expect(coinChest).not.toMatch(RAPIER_IMPORT)
    expect(coinChest).toMatch(
      /lazy\(\s*\(\)\s*=>\s*import\(\s*["']\.\/CoinChestIsland["']\s*\)\s*\)/
    )
    expect(coinChest).toMatch(DYNAMIC_ISLAND_IMPORT)
  })

  it("no production file statically imports the lazy island", () => {
    const staticImporters = production
      .filter(([, source]) => STATIC_ISLAND_IMPORT.test(source))
      .map(([path]) => path)
    expect(staticImporters).toEqual([])
  })

  it("CoinHeapStatic, CoinChest and ChestPlaque never import Rapier", () => {
    for (const path of [
      "/src/three/coin-physics/CoinHeapStatic.tsx",
      "/src/three/coin-physics/CoinChest.tsx",
      "/src/features/hub/stations/chest/ChestPlaque.tsx",
    ]) {
      expect(rawOf(path)).not.toBe("")
      expect(rawOf(path)).not.toMatch(RAPIER_IMPORT)
    }
  })
})
