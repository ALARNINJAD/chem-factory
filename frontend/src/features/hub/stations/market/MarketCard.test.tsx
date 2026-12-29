import type { ComponentProps } from "react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { qk } from "@/queries/keys"
import { useAuthStore } from "@/stores/auth.store"
import { resetGameStore, useGameStore } from "@/stores/game.store"
import {
  makeBuyResponse,
  makeInventoryExport,
  makeMarketExport,
  makeMarketListing,
  makeProfile,
  makeSlots,
} from "@/test/factories"
import { installFetchStub, reply } from "@/test/fetchStub"
import type { InstalledFetchStub } from "@/test/fetchStub"
import { MarketCard } from "./MarketCard"

const toastSpy = vi.hoisted(() => vi.fn())
vi.mock("@/components/ui/use-toast", () => ({
  useToast: () => ({ toast: toastSpy, dismiss: vi.fn() }),
}))

const ME = 7

let http: InstalledFetchStub
let client: QueryClient

function marketFixture(
  overrides: Parameters<typeof makeMarketExport>[0] = {}
) {
  return makeMarketExport({
    market_list: [
      makeMarketListing({ id: 601, user_id: 5, material_id: 102, material_name: "Fizzy Tonic", amount: 3, price: 25 }),
    ],
    market_slots_used: 4,
    market_slots_total: 10,
    market_expansion_cost: 500,
    ...overrides,
  })
}

beforeEach(() => {
  toastSpy.mockReset()
  localStorage.clear()
  resetGameStore()
  http = installFetchStub()
  client = new QueryClient({
    defaultOptions: {
      // `retryDelay: 0` keeps the query hooks' built-in single 5xx retry fast.
      queries: { retry: false, retryDelay: 0, gcTime: Number.POSITIVE_INFINITY },
      mutations: { retry: 0 },
    },
  })
  useAuthStore.setState({ token: "test-token", userId: ME })
  http.stub.on("GET", "/user/profile", { json: makeProfile({ id: ME, balance: 500 }) })
  http.stub.on("GET", "/inventory/export", {
    json: makeInventoryExport({ slots: makeSlots(10, 2) }),
  })
})

afterEach(() => {
  vi.restoreAllMocks()
  http.restore()
  client.clear()
  resetGameStore()
  useAuthStore.setState({ token: null, userId: null, username: null, expMs: null })
  localStorage.clear()
})

function renderCard(props: ComponentProps<typeof MarketCard> = {}) {
  return render(
    <QueryClientProvider client={client}>
      <MarketCard {...props} />
    </QueryClientProvider>
  )
}

describe("MarketCard", () => {
  it("shows a loading skeleton, then Market title, tabs, stall spaces and close", async () => {
    http.stub.on(
      "GET",
      "/market/export",
      reply.withDelay({ json: marketFixture() }, 15)
    )
    const onClose = vi.fn()
    renderCard({ onClose })

    expect(screen.getByRole("status")).toHaveTextContent("Opening the market…")
    expect(screen.getByRole("heading", { level: 2, name: "Market" })).toBeInTheDocument()

    const buyTab = await screen.findByRole("tab", { name: "Buy" })
    const sellTab = screen.getByRole("tab", { name: "Sell" })
    expect(buyTab).toHaveAttribute("aria-selected", "true")
    expect(sellTab).toHaveAttribute("aria-selected", "false")
    expect(buyTab).toHaveClass("min-h-11")
    expect(screen.getByText("Stall spaces: 4 of 10")).toBeInTheDocument()
    expect(screen.getByText("(6 free)")).toBeInTheDocument()
    expect(
      screen.getByText("Unsold listings are bought by the Workshop after ~20s.")
    ).toBeInTheDocument()
    expect(screen.getByRole("list", { name: "Market listings" })).toHaveClass(
      "cf-stagger"
    )
    expect(screen.getByText("Pick a listing to buy")).toBeInTheDocument()

    await userEvent.setup().click(screen.getByRole("button", { name: "Close market" }))
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it("opens on the layer's tab with its material preselected and syncs tab changes back", async () => {
    const user = userEvent.setup()
    http.stub.on("GET", "/market/export", { json: marketFixture() })
    useGameStore.getState().openLayer({
      kind: "market",
      tab: "sell",
      materialId: 101,
      invoker: "market",
    })
    renderCard()

    const sellTab = await screen.findByRole("tab", { name: "Sell" })
    expect(sellTab).toHaveAttribute("aria-selected", "true")
    expect(screen.getByRole("tab", { name: "Buy" })).toHaveAttribute("aria-selected", "false")
    expect(await screen.findByRole("region", { name: "Sell Glowing Dust" })).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: /^Glowing Dust, owned 4/ })
    ).toHaveAttribute("aria-pressed", "true")

    await user.click(screen.getByRole("tab", { name: "Buy" }))
    expect(screen.getByRole("tab", { name: "Buy" })).toHaveAttribute("aria-selected", "true")
    expect(await screen.findByRole("list", { name: "Market listings" })).toBeVisible()
    expect(useGameStore.getState().layer).toEqual({
      kind: "market",
      tab: "buy",
      materialId: 101,
      invoker: "market",
    })
  })

  it("shows the empty market copy with Refresh and Go to Sell (only with stock)", async () => {
    const user = userEvent.setup()
    http.stub.on("GET", "/market/export", { json: marketFixture({ market_list: [], market_slots_used: 0 }) })
    renderCard()

    const empty = await screen.findByText("The market is quiet today.")
    const box = empty.closest('[data-slot="market-empty"]') as HTMLElement
    expect(
      within(box).getByText(
        "No crates on the stall yet — check back soon, or list something from your shelves."
      )
    ).toBeInTheDocument()
    expect(screen.getByText("Pick a listing to buy")).toBeInTheDocument()

    const before = http.stub.calls("GET", "/market/export").length
    await user.click(within(box).getByRole("button", { name: "Refresh" }))
    await waitFor(() =>
      expect(http.stub.calls("GET", "/market/export").length).toBeGreaterThan(before)
    )

    await user.click(within(box).getByRole("button", { name: "Go to Sell" }))
    expect(screen.getByRole("tab", { name: "Sell" })).toHaveAttribute("aria-selected", "true")
    expect(await screen.findByRole("region", { name: "Your shelves" })).toBeInTheDocument()
  })

  it("hides Go to Sell on an empty market when the shelves are empty", async () => {
    http.stub.reset()
    http.stub.on("GET", "/user/profile", { json: makeProfile({ id: ME, balance: 500 }) })
    http.stub.on("GET", "/inventory/export", {
      json: makeInventoryExport({ slots: makeSlots(10, 0) }),
    })
    http.stub.on("GET", "/market/export", { json: marketFixture({ market_list: [], market_slots_used: 0 }) })
    renderCard()
    await screen.findByText("The market is quiet today.")
    expect(screen.getByRole("button", { name: "Refresh" })).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Go to Sell" })).toBeNull()
  })

  it("notes an own-only stall with disabled Your listing rows", async () => {
    const own = makeMarketListing({ id: 700, user_id: ME, material_id: 102, amount: 3, price: 25 })
    http.stub.on("GET", "/market/export", {
      json: marketFixture({ market_list: [own], market_slots_used: 1 }),
    })
    renderCard()
    expect(await screen.findByText("No one else has crates up right now.")).toBeInTheDocument()
    const list = screen.getByRole("list", { name: "Market listings" })
    expect(within(list).getByText("Your listing")).toBeInTheDocument()
    expect(
      within(list).getByRole("button", { name: /Fizzy Tonic, your listing/ })
    ).toBeDisabled()
  })

  it("offers the stall expansion CTA only when market_expansion_cost is not null", async () => {
    const user = userEvent.setup()
    const onOpenUpgrade = vi.fn()
    http.stub.on("GET", "/market/export", { json: marketFixture() })
    const { unmount } = renderCard({ onOpenUpgrade })

    const expand = await screen.findByRole("button", {
      name: "Expand stall +10 spaces — 500 coins",
    })
    expect(expand).toHaveTextContent("Expand stall — 500")
    await user.click(expand)
    expect(onOpenUpgrade).toHaveBeenCalledWith({ kind: "market" })
    unmount()
    client.clear()

    http.stub.reset()
    http.stub.on("GET", "/user/profile", { json: makeProfile({ id: ME, balance: 500 }) })
    http.stub.on("GET", "/inventory/export", {
      json: makeInventoryExport({ slots: makeSlots(10, 2) }),
    })
    http.stub.on("GET", "/market/export", {
      json: marketFixture({ market_slots_total: 20, market_slots_used: 5, market_expansion_cost: null }),
    })
    renderCard({ onOpenUpgrade })
    await screen.findByText("Stall spaces: 5 of 20")
    expect(screen.queryByRole("button", { name: /Expand stall/ })).toBeNull()
  })

  it("shows the market load error with Retry and recovers", async () => {
    const user = userEvent.setup()
    // `useMarket` retries a 5xx once, so two failures are needed to surface
    // the error state; the manual Retry then gets the success reply.
    http.stub.on("GET", "/market/export", [
      reply.error(500, "unexpected error"),
      reply.error(500, "unexpected error"),
      { json: marketFixture() },
    ])
    renderCard()
    expect(
      await screen.findByText("The workshop lamp flickered. Nothing was lost — try again.")
    ).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Retry" }))
    expect(await screen.findByText("Stall spaces: 4 of 10")).toBeInTheDocument()
    expect(screen.getByRole("list", { name: "Market listings" })).toBeInTheDocument()
  })

  it("buys an emptied listing: sold-out toast + robot cue, clears selection, refetched list drops the row", async () => {
    const user = userEvent.setup()
    const withRow = marketFixture()
    const afterBuy = marketFixture({ market_list: [], market_slots_used: 0 })
    http.stub.on("GET", "/market/export", [{ json: withRow }, { json: afterBuy }])
    http.stub.on("POST", "/market/buy", reply.json(makeBuyResponse({ material_id: 102, amount: 3 })))
    const cueSpy = vi.spyOn(useGameStore.getState(), "startBuyerRobotCue")
    renderCard()

    const rowButton = await screen.findByRole("button", {
      name: "Fizzy Tonic by cozy_seller: 3 of 10 left at 25 coins each",
    })
    await user.click(rowButton)
    expect(screen.getByRole("region", { name: "Buy Fizzy Tonic" })).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Increase buy amount" }))
    await user.click(screen.getByRole("button", { name: "Increase buy amount" }))
    const buy = screen.getByRole("button", { name: "Buy 3 for 75 coins" })
    await user.click(buy)

    await waitFor(() => expect(toastSpy).toHaveBeenCalledTimes(1))
    expect(toastSpy).toHaveBeenCalledWith({
      title: "Sold out! The robot is hauling the empty crate away.",
      type: "info",
    })
    expect(cueSpy).toHaveBeenCalledTimes(1)
    expect(http.stub.calls("POST", "/market/buy")[0].json).toEqual({ market_id: 601, amount: 3 })
    expect(await screen.findByText("The market is quiet today.")).toBeInTheDocument()
    expect(screen.getByText("Pick a listing to buy")).toBeInTheDocument()
  })

  it("clears the selection and shows a sold-out notice when a selected row vanishes after refetch", async () => {
    const user = userEvent.setup()
    http.stub.on("GET", "/market/export", [
      { json: marketFixture() },
      { json: marketFixture({ market_list: [], market_slots_used: 0 }) },
    ])
    renderCard()
    await user.click(
      await screen.findByRole("button", {
        name: "Fizzy Tonic by cozy_seller: 3 of 10 left at 25 coins each",
      })
    )
    expect(screen.getByRole("region", { name: "Buy Fizzy Tonic" })).toBeInTheDocument()

    await act(async () => {
      await client.invalidateQueries({ queryKey: qk.market })
    })

    expect(await screen.findByText("That crate just sold out.")).toBeInTheDocument()
    expect(screen.getByText("Pick a listing to buy")).toBeInTheDocument()
    expect(screen.queryByRole("region", { name: "Buy Fizzy Tonic" })).toBeNull()
  })
})
