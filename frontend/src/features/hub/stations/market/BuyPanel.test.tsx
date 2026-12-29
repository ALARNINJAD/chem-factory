import type { ComponentProps } from "react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import type { MarketListing } from "@/api/types"
import { qk } from "@/queries/keys"
import { resetGameStore, useGameStore } from "@/stores/game.store"
import {
  makeBuyResponse,
  makeMarketExport,
  makeMarketListing,
  makeSlotItem,
  makeSlots,
} from "@/test/factories"
import { installFetchStub, reply } from "@/test/fetchStub"
import type { InstalledFetchStub } from "@/test/fetchStub"
import { BuyPanel } from "./BuyPanel"

const toastSpy = vi.hoisted(() => vi.fn())
vi.mock("@/components/ui/use-toast", () => ({
  useToast: () => ({ toast: toastSpy, dismiss: vi.fn() }),
}))

const ME = 7
const DUST: MarketListing = {
  id: 602,
  user_id: 0,
  material_id: 101,
  username: "",
  material_name: "Glowing Dust",
  amount: 10,
  price: 40,
  date_time: "2026-01-15T12:00:00Z",
  material_type: "solid",
  material_logo: null,
  favorite: false,
  sold_count: 0,
  material_price: 40,
}

let http: InstalledFetchStub
let client: QueryClient

beforeEach(() => {
  toastSpy.mockReset()
  http = installFetchStub()
  client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: Number.POSITIVE_INFINITY },
      mutations: { retry: 0 },
    },
  })
  resetGameStore()
})

afterEach(() => {
  vi.restoreAllMocks()
  http.restore()
  client.clear()
  resetGameStore()
})

function renderPanel(overrides: Partial<ComponentProps<typeof BuyPanel>> = {}) {
  const onOpenChest = vi.fn()
  const onOpenInventory = vi.fn()
  const onBought = vi.fn()
  const props: ComponentProps<typeof BuyPanel> = {
    listing: DUST,
    userId: ME,
    balance: 500,
    inventorySlots: makeSlots(10, 2),
    onOpenChest,
    onOpenInventory,
    onBought,
    ...overrides,
  }
  const view = render(
    <QueryClientProvider client={client}>
      <BuyPanel {...props} />
    </QueryClientProvider>
  )
  return {
    ...view,
    onOpenChest: props.onOpenChest as ReturnType<typeof vi.fn>,
    onOpenInventory: props.onOpenInventory as ReturnType<typeof vi.fn>,
    onBought: props.onBought as ReturnType<typeof vi.fn>,
  }
}

function buyButton(): HTMLElement {
  return screen.getByRole("button", { name: /^Buy \d+ for [\d,]+ coins$/ })
}

function purse(): HTMLElement {
  return screen.getByText(/In your chest:/).closest('[data-slot="buy-purse"]') as HTMLElement
}

describe("BuyPanel", () => {
  it("shows the empty prompt without a selected listing", () => {
    renderPanel({ listing: null })
    expect(screen.getByText("Pick a listing to buy")).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: /^Buy / })).toBeNull()
  })

  it("shows price, total and purse before → after; stepper updates both", async () => {
    const user = userEvent.setup()
    renderPanel()
    expect(screen.getByText("Glowing Dust")).toBeInTheDocument()
    expect(screen.getByText(/Sold by Workshop stall/)).toBeInTheDocument()
    expect(buyButton()).toHaveTextContent("Buy 1 for 40 coins")
    expect(purse()).toHaveTextContent("500")
    expect(purse()).toHaveTextContent("460")

    await user.click(screen.getByRole("button", { name: "Increase buy amount" }))
    expect(buyButton()).toHaveTextContent("Buy 2 for 80 coins")
    expect(purse()).toHaveTextContent("420")
    await user.click(screen.getByRole("button", { name: "Increase buy amount" }))
    expect(buyButton()).toHaveTextContent("Buy 3 for 120 coins")
    // Listing holds 10; the stepper caps at min(10, amount, affordable, fit).
    expect(screen.getByRole("button", { name: "Decrease buy amount" })).toBeEnabled()
  })

  it("blocks on insufficient coins with the shortfall and Open chest recovery", async () => {
    const user = userEvent.setup()
    const { onOpenChest } = renderPanel({ balance: 30 })
    expect(buyButton()).toBeDisabled()
    expect(screen.getByText("Not enough coins in your chest.")).toBeInTheDocument()
    expect(screen.getByText("You need 10 more coins.")).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Increase buy amount" })).toBeDisabled()
    await user.click(screen.getByRole("button", { name: "Open chest" }))
    expect(onOpenChest).toHaveBeenCalledTimes(1)
  })

  it("blocks when the shelves are full and offers Open inventory", async () => {
    const user = userEvent.setup()
    const fullShelves = Array.from({ length: 6 }, (_, i) =>
      makeSlotItem({ slot_index: i + 1, material_id: 102, amount: 10 })
    )
    const { onOpenInventory } = renderPanel({ inventorySlots: fullShelves })
    expect(buyButton()).toBeDisabled()
    expect(
      screen.getByText("Not enough room in your shelves — free a slot or upgrade one.")
    ).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Open inventory" }))
    expect(onOpenInventory).toHaveBeenCalledTimes(1)
  })

  it("caps the amount to the partial-slot fit (AddToSlots mirror)", () => {
    renderPanel({
      inventorySlots: [makeSlotItem({ slot_index: 1, material_id: 101, amount: 8, capacity: 10 })],
    })
    // Only 2 units fit into the partial slot; no empty slots.
    expect(buyButton()).toHaveTextContent("Buy 1 for 40 coins")
    const stepper = screen.getByRole("group", { name: "Buy amount" })
    const input = within(stepper).getByRole("textbox", { name: "Buy amount" })
    expect(input).toHaveValue("1")
    expect(screen.getByText("Only 2 fit in your shelves right now.")).toBeInTheDocument()
  })

  it("caps the stepper to what the purse covers and explains why", async () => {
    const user = userEvent.setup()
    renderPanel({ balance: 100 })
    expect(screen.getByText("Your coins cover up to 2 right now.")).toBeInTheDocument()
    const inc = screen.getByRole("button", { name: "Increase buy amount" })
    await user.click(inc)
    expect(buyButton()).toHaveTextContent("Buy 2 for 80 coins")
    expect(inc).toBeDisabled()
    expect(buyButton()).toBeEnabled()
  })

  it("disables own listings with copy only", () => {
    renderPanel({ listing: makeMarketListing({ ...DUST, user_id: ME, username: "wren" }) as MarketListing })
    expect(buyButton()).toBeDisabled()
    expect(screen.getByText("That's your own crate. You can't buy it back.")).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Open chest" })).toBeNull()
  })

  it("buys successfully: posts {market_id, amount}, toasts, invalidates and reports", async () => {
    const user = userEvent.setup()
    http.stub.on("POST", "/market/buy", reply.json(makeBuyResponse({ material_id: 101, amount: 2 })))
    const invalidateSpy = vi.spyOn(client, "invalidateQueries")
    const cueSpy = vi.spyOn(useGameStore.getState(), "startBuyerRobotCue")
    const { onBought } = renderPanel()
    await user.click(screen.getByRole("button", { name: "Increase buy amount" }))
    await user.click(buyButton())

    await waitFor(() => expect(onBought).toHaveBeenCalledTimes(1))
    const calls = http.stub.calls("POST", "/market/buy")
    expect(calls).toHaveLength(1)
    expect(calls[0].json).toEqual({ market_id: 602, amount: 2 })
    expect(toastSpy).toHaveBeenCalledWith({
      title: "Bought 2 × Glowing Dust for 80 coins.",
      type: "success",
    })
    expect(cueSpy).not.toHaveBeenCalled()
    const keys = invalidateSpy.mock.calls.map(([filters]) => JSON.stringify(filters))
    expect(keys).toContain(JSON.stringify({ queryKey: qk.market }))
    expect(keys).toContain(JSON.stringify({ queryKey: qk.inventory }))
    expect(keys).toContain(JSON.stringify({ queryKey: qk.profile }))
    expect(onBought).toHaveBeenCalledWith(
      expect.objectContaining({ id: 602 }),
      expect.objectContaining({ soldOut: false })
    )
  })

  it("empties the listing: triggers the buyer robot cue and sold-out toast (C9)", async () => {
    const user = userEvent.setup()
    const listing = makeMarketListing({ id: 601, user_id: 5, material_id: 102, material_name: "Fizzy Tonic", amount: 3, price: 25 })
    http.stub.on("POST", "/market/buy", reply.json(makeBuyResponse({ material_id: 102, amount: 3 })))
    const cueSpy = vi.spyOn(useGameStore.getState(), "startBuyerRobotCue")
    const { onBought } = renderPanel({ listing })
    await user.click(screen.getByRole("button", { name: "Increase buy amount" }))
    await user.click(screen.getByRole("button", { name: "Increase buy amount" }))
    expect(buyButton()).toHaveTextContent("Buy 3 for 75 coins")
    await user.click(buyButton())

    await waitFor(() => expect(onBought).toHaveBeenCalledTimes(1))
    expect(cueSpy).toHaveBeenCalledTimes(1)
    expect(toastSpy).toHaveBeenCalledWith({
      title: "Sold out! The robot is hauling the empty crate away.",
      type: "info",
    })
  })

  it("shows Buying… while pending and sends only one request on double click", async () => {
    const user = userEvent.setup()
    http.stub.on("POST", "/market/buy", reply.withDelay(reply.json(makeBuyResponse()), 25))
    const { onBought } = renderPanel()
    const button = buyButton()
    await user.click(button)
    expect(button).toBeDisabled()
    expect(button).toHaveAttribute("aria-busy", "true")
    expect(button).toHaveTextContent("Buying…")
    fireEvent.click(button)
    fireEvent.click(button)
    await waitFor(() => expect(onBought).toHaveBeenCalledTimes(1))
    expect(http.stub.calls("POST", "/market/buy")).toHaveLength(1)
  })

  it("409 insufficient items with fewer left clamps the amount and explains", async () => {
    const user = userEvent.setup()
    http.stub.on("POST", "/market/buy", reply.error(409, "insufficient items"))
    // Fresh market data after the refetch: only 2 units remain.
    client.setQueryData(qk.market, makeMarketExport({ market_list: [{ ...DUST, amount: 2 }] }))
    renderPanel()
    await user.click(screen.getByRole("button", { name: "Increase buy amount" }))
    await user.click(screen.getByRole("button", { name: "Increase buy amount" }))
    await user.click(buyButton())

    const alert = await screen.findByText("Only 2 left — amount adjusted.")
    expect(alert).toBeInTheDocument()
    expect(buyButton()).toHaveTextContent("Buy 2 for 80 coins")
    expect(buyButton()).toBeEnabled()
  })

  it("409 insufficient items with the crate gone shows sold out and cues the robot", async () => {
    const user = userEvent.setup()
    http.stub.on("POST", "/market/buy", reply.error(409, "insufficient items"))
    client.setQueryData(qk.market, makeMarketExport({ market_list: [] }))
    const cueSpy = vi.spyOn(useGameStore.getState(), "startBuyerRobotCue")
    renderPanel()
    await user.click(buyButton())

    expect(await screen.findByText("That crate just sold out.")).toBeInTheDocument()
    expect(cueSpy).toHaveBeenCalledTimes(1)
    expect(buyButton()).toBeDisabled()
  })

  it("maps 409 inventory full and 409 insufficient balance to human alerts", async () => {
    const user = userEvent.setup()
    http.stub.on("POST", "/market/buy", [
      reply.error(409, "inventory full"),
      reply.error(409, "insufficient balance"),
    ])
    const { onOpenInventory, onOpenChest } = renderPanel()
    await user.click(buyButton())
    const full = await screen.findByText("Your shelves are full — make room and try again.")
    expect(full).toBeInTheDocument()
    expect(buyButton()).toBeEnabled()
    await user.click(screen.getByRole("button", { name: "Open inventory" }))
    expect(onOpenInventory).toHaveBeenCalledTimes(1)

    await user.click(buyButton())
    expect(await screen.findByText("Not enough coins in your chest.")).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Open chest" }))
    expect(onOpenChest).toHaveBeenCalledTimes(1)
  })

  it("resolves an unknown (offline) outcome from fresh state instead of blind-retrying", async () => {
    const user = userEvent.setup()
    http.stub.on("POST", "/market/buy", reply.networkError())
    // The purchase actually went through: the fresh market no longer has the row.
    client.setQueryData(qk.market, makeMarketExport({ market_list: [] }))
    const cueSpy = vi.spyOn(useGameStore.getState(), "startBuyerRobotCue")
    const { onBought } = renderPanel()
    await user.click(buyButton())

    await waitFor(() => expect(onBought).toHaveBeenCalledTimes(1))
    expect(cueSpy).toHaveBeenCalledTimes(1)
    expect(toastSpy).toHaveBeenCalledWith({
      title: "Sold out! The robot is hauling the empty crate away.",
      type: "info",
    })
    expect(http.stub.calls("POST", "/market/buy")).toHaveLength(1)
  })

  it("keeps the panel with offline copy when an unknown outcome did not buy", async () => {
    const user = userEvent.setup()
    http.stub.on("POST", "/market/buy", reply.networkError())
    client.setQueryData(qk.market, makeMarketExport({ market_list: [DUST] }))
    renderPanel()
    await user.click(buyButton())
    expect(
      await screen.findByText("The workshop is offline. We'll reconnect when we can.")
    ).toBeInTheDocument()
    expect(buyButton()).toBeEnabled()
    expect(http.stub.calls("POST", "/market/buy")).toHaveLength(1)
  })
})
