import type { ComponentProps } from "react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, render, screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  clearDiscoveries,
  readDiscoveries,
  recordDiscovery,
} from "@/lib/discoveries"
import type { DiscoveryInput } from "@/lib/discoveries"
import {
  clearDiscoverySeen,
  seedIfUnseeded,
} from "@/lib/discoverySeen"
import { aValidLogo, makeFavoriteResponse } from "@/test/factories"
import { installFetchStub, reply } from "@/test/fetchStub"
import type { InstalledFetchStub } from "@/test/fetchStub"
import { DiscoveriesCard } from "./DiscoveriesCard"

const T0 = Date.UTC(2026, 0, 1, 12, 0, 0)

let client: QueryClient
let http: InstalledFetchStub

function makeClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: { retry: 0, gcTime: Number.POSITIVE_INFINITY },
      mutations: { retry: 0 },
    },
  })
}

function renderCard(props: ComponentProps<typeof DiscoveriesCard> = {}) {
  return render(
    <QueryClientProvider client={client}>
      <DiscoveriesCard {...props} />
    </QueryClientProvider>
  )
}

function seed(
  overrides: Partial<DiscoveryInput> & { materialId: number; name: string },
  now = T0
) {
  return recordDiscovery(
    {
      type: "solid",
      logo: aValidLogo(),
      favorite: false,
      soldCount: 0,
      ...overrides,
    },
    { now }
  )
}

/** Lets the mutation's async onMutate and 0 ms notifier timer run. */
async function settle(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
}

function noteNames(): string[] {
  const list = screen.getByRole("list", { name: "Discovery notes" })
  return within(list)
    .getAllByRole("listitem")
    .map((item) => item.querySelector("p")?.textContent ?? "")
}

function noteFor(name: string): HTMLElement {
  const item = screen.getByText(name).closest("li")
  if (item === null) throw new Error(`no note for ${name}`)
  return item
}

function plate(): HTMLElement {
  return screen.getByRole("heading", { level: 2, name: /^DISCOVERIES \d+$/ })
}

beforeEach(() => {
  localStorage.clear()
  clearDiscoveries()
  client = makeClient()
  http = installFetchStub()
})

afterEach(() => {
  http.restore()
  client.clear()
  vi.restoreAllMocks()
  localStorage.clear()
  clearDiscoveries()
})

describe("DiscoveriesCard empty state", () => {
  it("shows the empty copy, DISCOVERIES 0 plate and an Open mixers action", async () => {
    const user = userEvent.setup()
    const onOpenMixers = vi.fn()
    const { container } = renderCard({ onOpenMixers })

    expect(plate()).toHaveTextContent("DISCOVERIES 0")
    expect(plate().textContent).toBe("DISCOVERIES 0")
    expect(
      screen.getByText(
        "No discoveries yet — your first named brew gets pinned here."
      )
    ).toBeInTheDocument()
    expect(
      screen.getByText("Keep mixing to discover more.")
    ).toBeInTheDocument()
    expect(screen.queryByRole("list", { name: "Discovery notes" })).toBeNull()
    expect(
      container.querySelector('[data-slot="pixel-panel"]')
    ).toHaveAttribute("data-tone", "parchment")

    const button = screen.getByRole("button", { name: "Open mixers" })
    expect(button).toHaveClass("min-h-11")
    await user.click(button)
    expect(onOpenMixers).toHaveBeenCalledTimes(1)
  })

  it("hides Open mixers when no handler is provided and never invents a total", () => {
    renderCard()
    expect(screen.queryByRole("button", { name: "Open mixers" })).toBeNull()
    expect(
      screen.getByText("Keep mixing to discover more.")
    ).toBeInTheDocument()
    expect(screen.queryByText(/\d+\s*\/\s*\d+/)).toBeNull()
    expect(plate().textContent).toBe("DISCOVERIES 0")
  })
})

describe("DiscoveriesCard notes list", () => {
  it("lists notes favorites first then latest with logo, type, container preview and sold count", () => {
    seed({ materialId: 101, name: "Glowing Dust", type: "solid" })
    seed(
      { materialId: 102, name: "Fizzy Tonic", type: "liquid", soldCount: 3 },
      T0 + 1_000
    )
    seed(
      { materialId: 103, name: "Moon Dew", type: "gas", favorite: true },
      T0 + 2_000
    )
    seed(
      {
        materialId: 104,
        name: "Amber Resin",
        type: "solid",
        favorite: true,
        soldCount: 5,
      },
      T0 + 3_000
    )
    const onOpenMixers = vi.fn()
    renderCard({ onOpenMixers })

    expect(plate().textContent).toBe("DISCOVERIES 4")
    expect(noteNames()).toEqual([
      "Amber Resin",
      "Moon Dew",
      "Fizzy Tonic",
      "Glowing Dust",
    ])
    expect(screen.queryByRole("button", { name: "Open mixers" })).toBeNull()
    expect(
      screen.getByText("Keep mixing to discover more.")
    ).toBeInTheDocument()

    const amber = noteFor("Amber Resin")
    expect(amber).toHaveAttribute("data-favorite", "true")
    expect(amber).toHaveAttribute("data-material-id", "104")
    expect(within(amber).getByText("Solid")).toBeInTheDocument()
    expect(within(amber).getByText("Sold 5")).toBeInTheDocument()
    expect(amber.querySelector('[data-slot="brass-pin"]')).not.toBeNull()
    expect(amber.querySelector('[data-slot="logo-badge"]')).not.toBeNull()
    expect(
      amber.querySelector('[data-slot="container-preview"]')
    ).toHaveAttribute("data-container", "solid")
    expect(
      within(amber).getByRole("button", { name: "Favorite: Amber Resin" })
    ).toHaveAttribute("aria-pressed", "true")

    const moon = noteFor("Moon Dew")
    expect(within(moon).getByText("Gas")).toBeInTheDocument()
    expect(within(moon).queryByText(/^Sold /)).toBeNull()
    expect(
      moon.querySelector('[data-slot="container-preview"]')
    ).toHaveAttribute("data-container", "gas")

    const fizzy = noteFor("Fizzy Tonic")
    expect(within(fizzy).getByText("Liquid")).toBeInTheDocument()
    expect(within(fizzy).getByText("Sold 3")).toBeInTheDocument()
    expect(
      fizzy.querySelector('[data-slot="container-preview"]')
    ).toHaveAttribute("data-container", "liquid")
    expect(
      within(fizzy).getByRole("button", { name: "Favorite: Fizzy Tonic" })
    ).toHaveAttribute("aria-pressed", "false")

    expect(within(noteFor("Glowing Dust")).queryByText(/^Sold /)).toBeNull()
  })

  it("lists at most 7 notes by default, keeps the full count on the plate and updates live", () => {
    for (let id = 1; id <= 9; id++) {
      seed(
        { materialId: id, name: `Brew ${id}`, favorite: id === 1 },
        T0 + id * 1_000
      )
    }
    const { rerender } = renderCard()

    expect(plate().textContent).toBe("DISCOVERIES 9")
    expect(noteNames()).toEqual([
      "Brew 1",
      "Brew 9",
      "Brew 8",
      "Brew 7",
      "Brew 6",
      "Brew 5",
      "Brew 4",
    ])
    expect(screen.getByText("Showing 7 of 9 discoveries.")).toBeInTheDocument()

    act(() => {
      seed({ materialId: 10, name: "Brew 10", favorite: true }, T0 + 20_000)
    })
    expect(plate().textContent).toBe("DISCOVERIES 10")
    expect(noteNames()).toEqual([
      "Brew 10",
      "Brew 1",
      "Brew 9",
      "Brew 8",
      "Brew 7",
      "Brew 6",
      "Brew 5",
    ])
    expect(screen.getByText("Showing 7 of 10 discoveries.")).toBeInTheDocument()

    rerender(
      <QueryClientProvider client={client}>
        <DiscoveriesCard maxNotes={3} />
      </QueryClientProvider>
    )
    expect(noteNames()).toEqual(["Brew 10", "Brew 1", "Brew 9"])
    expect(screen.getByText("Showing 3 of 10 discoveries.")).toBeInTheDocument()
  })
})

describe("DiscoveriesCard favorite toggle", () => {
  it("optimistically reorders the note, PUTs the favorite, disables while pending, then DELETEs", async () => {
    const user = userEvent.setup()
    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    http.stub.on("PUT", "/materials/:id/favorite", async () => {
      await gate
      return {
        json: makeFavoriteResponse({ material_id: 101, favorite: true }),
      }
    })
    http.stub.on("DELETE", "/materials/:id/favorite", {
      json: makeFavoriteResponse({ material_id: 101, favorite: false }),
    })
    seed({ materialId: 101, name: "Glowing Dust" })
    seed({ materialId: 102, name: "Fizzy Tonic" }, T0 + 1_000)
    renderCard()
    expect(noteNames()).toEqual(["Fizzy Tonic", "Glowing Dust"])

    const star = within(noteFor("Glowing Dust")).getByRole("button", {
      name: "Favorite: Glowing Dust",
    })
    await user.click(star)

    // Optimistic: pressed, moved to the top of the list, pending + disabled.
    expect(star).toHaveAttribute("aria-pressed", "true")
    expect(star).toHaveAttribute("aria-busy", "true")
    expect(star).toBeDisabled()
    expect(noteNames()).toEqual(["Glowing Dust", "Fizzy Tonic"])
    expect(readDiscoveries()[0]).toMatchObject({
      materialId: 101,
      favorite: true,
    })
    expect(http.stub.calls("PUT", "/materials/101/favorite")).toHaveLength(1)

    release()
    await settle()
    expect(star).not.toBeDisabled()
    expect(star).not.toHaveAttribute("aria-busy")
    expect(star).toHaveAttribute("aria-pressed", "true")
    expect(readDiscoveries()[0].favorite).toBe(true)

    await user.click(star)
    expect(star).toHaveAttribute("aria-pressed", "false")
    expect(noteNames()).toEqual(["Fizzy Tonic", "Glowing Dust"])
    await settle()
    expect(http.stub.calls("DELETE", "/materials/101/favorite")).toHaveLength(1)
    expect(
      readDiscoveries().find((entry) => entry.materialId === 101)?.favorite
    ).toBe(false)
  })

  it("rolls back the favorite and announces an error when the request fails", async () => {
    const user = userEvent.setup()
    let fail!: () => void
    const gate = new Promise<void>((resolve) => {
      fail = resolve
    })
    http.stub.once("PUT", "/materials/101/favorite", async () => {
      await gate
      return reply.error(500, "server error")
    })
    http.stub.on("PUT", "/materials/101/favorite", {
      json: makeFavoriteResponse({ material_id: 101, favorite: true }),
    })
    seed({ materialId: 101, name: "Glowing Dust" })
    seed({ materialId: 102, name: "Fizzy Tonic" }, T0 + 1_000)
    renderCard()

    const star = within(noteFor("Glowing Dust")).getByRole("button", {
      name: "Favorite: Glowing Dust",
    })
    await user.click(star)
    expect(star).toHaveAttribute("aria-pressed", "true")
    expect(noteNames()).toEqual(["Glowing Dust", "Fizzy Tonic"])

    fail()
    await settle()
    expect(star).toHaveAttribute("aria-pressed", "false")
    expect(star).not.toBeDisabled()
    expect(noteNames()).toEqual(["Fizzy Tonic", "Glowing Dust"])
    expect(
      readDiscoveries().find((entry) => entry.materialId === 101)?.favorite
    ).toBe(false)
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Couldn't update that favorite. Try again."
    )

    await user.click(star)
    await settle()
    expect(star).toHaveAttribute("aria-pressed", "true")
    expect(readDiscoveries()[0]).toMatchObject({
      materialId: 101,
      favorite: true,
    })
    expect(screen.queryByRole("alert")).toBeNull()
  })
})

describe("DiscoveriesCard new highlight", () => {
  it("flashes entries discovered after seeding once, then stops", () => {
    clearDiscoverySeen()
    seed({ materialId: 1, name: "Alpha" }, T0)
    seed({ materialId: 2, name: "Beta" }, T0 + 1000)
    seedIfUnseeded([1])

    const first = renderCard()
    expect(
      first.container.querySelector('ul[aria-label="Discovery notes"]')
    ).toHaveClass("cf-stagger")
    const fresh = first.container.querySelector(
      'li[data-slot="discovery-note"][data-material-id="2"]'
    )
    expect(fresh).toHaveAttribute("data-new", "true")
    expect(fresh).toHaveClass("animate-cf-flash")
    const known = first.container.querySelector(
      'li[data-slot="discovery-note"][data-material-id="1"]'
    )
    expect(known).not.toHaveAttribute("data-new")
    first.unmount()

    const second = renderCard()
    expect(
      second.container.querySelector(
        'li[data-slot="discovery-note"][data-material-id="2"]'
      )
    ).not.toHaveAttribute("data-new")
  })
})
