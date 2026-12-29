import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { fireEvent, render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { MemoryRouter } from "react-router-dom"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import type { DiscoveryEntry } from "@/lib/discoveries"
import { qk } from "@/queries/keys"
import { resetGameStore } from "@/stores/game.store"
import type { Layer } from "@/stores/game.store"
import {
  makeInventoryExport,
  makeMarketExport,
  makeMixersResponse,
  makeProfile,
  makeSlots,
} from "@/test/factories"
import { WorldCloseUps, type WorldCloseUpProps } from "./WorldCloseUps"

vi.mock("@/three/useProjectedPoints", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/three/useProjectedPoints")>()
  const { fakeUseProjectedPoints } = await import("./testProjection")
  return { ...actual, useProjectedPoints: fakeUseProjectedPoints }
})

let client: QueryClient

beforeEach(() => {
  client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: Number.POSITIVE_INFINITY },
      mutations: { retry: 0 },
    },
  })
  resetGameStore()
})

afterEach(() => {
  client.clear()
  resetGameStore()
  vi.restoreAllMocks()
})

const ENTRIES: DiscoveryEntry[] = [
  {
    materialId: 201,
    name: "Sunlit Tonic",
    type: "liquid",
    logo: null,
    favorite: false,
    soldCount: 0,
    seenAt: 1000,
    lastSeenAt: 1000,
    order: 1,
  },
]

function seedInventory(balance = 500) {
  const inventory = makeInventoryExport({ slots: makeSlots(10, 2) })
  client.setQueryData(qk.profile, makeProfile({ balance }))
  client.setQueryData(qk.inventory, { ...inventory, inventory_list: [] })
  client.setQueryData(qk.market, {
    ...makeMarketExport({ market_list: [] }),
    market_list: [],
  })
  client.setQueryData(qk.mixers, makeMixersResponse())
  return inventory
}

function renderRoot(
  overrides: Partial<WorldCloseUpProps> = {},
  options: { balance?: number } = {}
) {
  const inventory = seedInventory(options.balance ?? 500)
  const props: WorldCloseUpProps = {
    layer: { kind: "none" },
    profile: makeProfile({ username: "Wren", balance: 480 }),
    inventory,
    mixers: makeMixersResponse(),
    mixes: { mixes: [] },
    market: makeMarketExport({ market_list: [] }),
    discoveryEntries: ENTRIES,
    onClose: vi.fn(),
    onOpenUpgrade: vi.fn(),
    onOpenMarket: vi.fn(),
    onGoMixer: vi.fn(),
    onOpenHelp: vi.fn(),
    onSwitch2D: vi.fn(),
    onOpenChest: vi.fn(),
    onOpenInventory: vi.fn(),
    ...overrides,
  }
  const view = render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={["/play"]}>
        <WorldCloseUps {...props} />
      </MemoryRouter>
    </QueryClientProvider>
  )
  return { ...view, props }
}

describe("WorldCloseUps — layer switch", () => {
  it.each<Layer>([
    { kind: "none" },
    { kind: "name", mixId: 501, mode: "nameOnly", invoker: "discoveries" },
    { kind: "notices", invoker: "notices" },
  ])("renders nothing for layer %o and leaves Escape alone", (layer) => {
    const { container, props } = renderRoot({ layer })
    expect(container).toBeEmptyDOMElement()
    expect(document.querySelector('[data-slot="world-closeups"]')).toBeNull()
    fireEvent.keyDown(window, { key: "Escape" })
    expect(props.onClose).not.toHaveBeenCalled()
  })

  it("renders the mixer close-up for a mixer layer and forwards callbacks", async () => {
    const user = userEvent.setup()
    const { props } = renderRoot({
      layer: { kind: "mixer", slot: 2, invoker: "mixer-2" },
    })
    const root = document.querySelector('[data-slot="world-closeups"]')
    expect(root).toHaveAttribute("data-layer", "mixer")
    const mixer = document.querySelector('[data-slot="world-mixer-closeup"]')
    expect(mixer).not.toBeNull()
    expect(mixer).toHaveAttribute("data-slot-number", "2")

    await user.click(screen.getByRole("button", { name: "Back to workshop" }))
    expect(props.onClose).toHaveBeenCalledTimes(1)
  })

  it("renders the market close-up for buy / sell layers and forwards Open shelves", async () => {
    const user = userEvent.setup()
    const emptyInventory = makeInventoryExport({ slots: makeSlots(10, 0) })
    const { props } = renderRoot({
      layer: { kind: "market", tab: "buy", invoker: "market" },
      inventory: emptyInventory,
    })
    const root = document.querySelector('[data-slot="world-closeups"]')
    expect(root).toHaveAttribute("data-layer", "market")
    const market = document.querySelector('[data-slot="world-market-closeup"]')
    expect(market).not.toBeNull()
    expect(market).toHaveAttribute("data-focus", "buy")

    // Empty SELL table → "Open shelves" recovery calls onOpenInventory.
    await user.click(screen.getByRole("button", { name: "Open shelves" }))
    expect(props.onOpenInventory).toHaveBeenCalledTimes(1)

    await user.click(screen.getByRole("button", { name: "Back to workshop" }))
    expect(props.onClose).toHaveBeenCalledTimes(1)
  })

  it("renders the market close-up on the sell table for a sell layer", () => {
    renderRoot({
      layer: {
        kind: "market",
        tab: "sell",
        materialId: 101,
        invoker: "market",
      },
    })
    const market = document.querySelector('[data-slot="world-market-closeup"]')
    expect(market).toHaveAttribute("data-focus", "sell")
  })

  it("renders the inventory close-up for an inventory layer and forwards callbacks", async () => {
    const user = userEvent.setup()
    const { props } = renderRoot({
      layer: { kind: "inventory", section: 1, invoker: "shelf-1" },
    })
    const root = document.querySelector('[data-slot="world-closeups"]')
    expect(root).toHaveAttribute("data-layer", "inventory")
    expect(root?.className).toContain("pointer-events-none")
    expect(root?.className).toContain("absolute")
    expect(root?.className).toContain("inset-0")
    expect(root?.className).toContain("z-40")
    expect(
      document.querySelector('[data-slot="world-inventory-closeup"]')
    ).not.toBeNull()

    await user.click(
      document.querySelector<HTMLButtonElement>(
        '[data-part="slot-tag"][data-slot-index="1"]'
      )!
    )
    // "Sell at market" → onOpenMarket(materialId).
    await user.click(document.querySelector<HTMLButtonElement>('[data-part="sell"]')!)
    expect(props.onOpenMarket).toHaveBeenCalledWith(101)
    // "Upgrade slot" → onOpenUpgrade({kind:'slot', slotIndex}).
    await user.click(
      document.querySelector<HTMLButtonElement>('[data-part="upgrade"]')!
    )
    expect(props.onOpenUpgrade).toHaveBeenCalledWith({
      kind: "slot",
      slotIndex: 1,
    })
    // Back chip → onClose.
    await user.click(screen.getByRole("button", { name: "Back to workshop" }))
    expect(props.onClose).toHaveBeenCalledTimes(1)
  })

  it("forwards the 'Open chest' recovery when coins are short of the slot upgrade", async () => {
    const user = userEvent.setup()
    const { props } = renderRoot(
      { layer: { kind: "inventory", section: 1, invoker: "shelf-1" } },
      { balance: 5 }
    )
    await user.click(
      document.querySelector<HTMLButtonElement>(
        '[data-part="slot-tag"][data-slot-index="1"]'
      )!
    )
    const openChest = document.querySelector<HTMLButtonElement>(
      '[data-part="open-chest"]'
    )!
    expect(openChest).toHaveTextContent("Open chest")
    await user.click(openChest)
    expect(props.onOpenChest).toHaveBeenCalledTimes(1)
  })

  it("renders the chest close-up with the profile balance", () => {
    renderRoot({ layer: { kind: "chest", invoker: "chest" } })
    expect(document.querySelector('[data-slot="world-closeups"]')).toHaveAttribute(
      "data-layer",
      "chest"
    )
    const dialog = screen.getByRole("dialog", { name: "Chest: 480 coins" })
    expect(dialog).toHaveTextContent("480")
    expect(dialog.querySelector('[data-part="chest-copy"]')).toBeInTheDocument()
  })

  it("renders the discoveries close-up and wires 'Go to a cauldron' to onGoMixer", async () => {
    const user = userEvent.setup()
    const { props } = renderRoot({
      layer: { kind: "discoveries", invoker: "discoveries" },
      discoveryEntries: [],
    })
    expect(document.querySelector('[data-slot="world-closeups"]')).toHaveAttribute(
      "data-layer",
      "discoveries"
    )
    await user.click(screen.getByRole("button", { name: "Go to a cauldron" }))
    expect(props.onGoMixer).toHaveBeenCalledTimes(1)
    expect(props.onGoMixer).toHaveBeenCalledWith()
  })

  it("renders the banner close-up and forwards Help / 2D handlers", async () => {
    const user = userEvent.setup()
    const { props } = renderRoot({
      layer: { kind: "player", invoker: "banner" },
    })
    expect(document.querySelector('[data-slot="world-closeups"]')).toHaveAttribute(
      "data-layer",
      "player"
    )
    const dialog = screen.getByRole("dialog", { name: "Player: Wren" })
    await user.click(dialog.querySelector<HTMLButtonElement>('[data-part="help"]')!)
    expect(props.onOpenHelp).toHaveBeenCalledTimes(1)
    await user.click(
      dialog.querySelector<HTMLButtonElement>('[data-part="mode-2d"]')!
    )
    expect(props.onSwitch2D).toHaveBeenCalledTimes(1)
  })

  it.each<Layer>([
    { kind: "inventory", section: 1, invoker: "shelf-1" },
    { kind: "chest", invoker: "chest" },
    { kind: "discoveries", invoker: "discoveries" },
    { kind: "player", invoker: "banner" },
  ])("closes on Escape for layer %o", (layer) => {
    const { props } = renderRoot({ layer })
    fireEvent.keyDown(window, { key: "Escape" })
    expect(props.onClose).toHaveBeenCalledTimes(1)
  })

  // Mixer / market close-ups own their own Escape listener too, so both the
  // child and the root notify `onClose` (hosts pass the idempotent closeLayer).
  it.each<Layer>([
    { kind: "mixer", slot: 1, invoker: "mixer-1" },
    { kind: "market", tab: "buy", invoker: "market" },
  ])("closes on Escape for layer %o", (layer) => {
    const { props } = renderRoot({ layer })
    fireEvent.keyDown(window, { key: "Escape" })
    expect(props.onClose).toHaveBeenCalled()
  })
})
