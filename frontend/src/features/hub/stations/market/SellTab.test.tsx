import type { ComponentProps } from "react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import {
  makeAdminMarketListing,
  makeInventoryExport,
  makeMarketExport,
  makeMarketListing,
  makeSetForSellResponse,
  makeSlotItem,
  makeSlots,
} from "@/test/factories"
import type { NormalizedInventoryExport, NormalizedMarketExport } from "@/api/endpoints"
import { qk } from "@/queries/keys"
import { installFetchStub, reply } from "@/test/fetchStub"
import type { InstalledFetchStub } from "@/test/fetchStub"
import { SellTab } from "./SellTab"

const toastSpy = vi.hoisted(() => vi.fn())
vi.mock("@/components/ui/use-toast", () => ({
  useToast: () => ({ toast: toastSpy, dismiss: vi.fn() }),
}))

const ME = 7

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
})

afterEach(() => {
  vi.restoreAllMocks()
  http.restore()
  client.clear()
})

function baseMarket(
  overrides: Parameters<typeof makeMarketExport>[0] = {}
): NormalizedMarketExport {
  const market = makeMarketExport({
    // Seller Fizzy Tonic @25 + admin Glowing Dust @40, 4 of 10 spaces used.
    market_list: [makeMarketListing(), makeAdminMarketListing()],
    market_slots_used: 4,
    market_slots_total: 10,
    market_expansion_cost: 500,
    ...overrides,
  })
  return { ...market, market_list: market.market_list ?? [] }
}

function inventoryFixture(
  overrides: Parameters<typeof makeInventoryExport>[0] = {}
): NormalizedInventoryExport {
  const inventory = makeInventoryExport(overrides)
  return { ...inventory, inventory_list: inventory.inventory_list ?? [] }
}

function renderTab(overrides: Partial<ComponentProps<typeof SellTab>> = {}) {
  const onOpenUpgrade = vi.fn()
  const onOpenInventory = vi.fn()
  const props: ComponentProps<typeof SellTab> = {
    market: baseMarket(),
    inventory: inventoryFixture({ slots: makeSlots(10, 2) }),
    userId: ME,
    onOpenUpgrade,
    onOpenInventory,
    ...overrides,
  }
  const view = render(
    <QueryClientProvider client={client}>
      <SellTab {...props} />
    </QueryClientProvider>
  )
  return {
    ...view,
    onOpenUpgrade: props.onOpenUpgrade as ReturnType<typeof vi.fn>,
    onOpenInventory: props.onOpenInventory as ReturnType<typeof vi.fn>,
  }
}

function pickerButton(name: RegExp): HTMLElement {
  return screen.getByRole("button", { name })
}

function listButton(): HTMLElement {
  return screen.getByRole("button", { name: "List for sale" })
}

function amountInput(): HTMLElement {
  return within(screen.getByRole("group", { name: "Sell amount" })).getByRole("textbox", {
    name: "Sell amount",
  })
}

describe("SellTab", () => {
  it("shows the empty-shelves copy and Open inventory CTA", async () => {
    const user = userEvent.setup()
    const { onOpenInventory } = renderTab({
      inventory: inventoryFixture({ slots: makeSlots(10, 0) }),
    })
    expect(
      screen.getByText("You have nothing to sell — mix or buy something first.")
    ).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: /Glowing Dust/ })).toBeNull()
    await user.click(screen.getByRole("button", { name: "Open inventory" }))
    expect(onOpenInventory).toHaveBeenCalledTimes(1)
  })

  it("lists owned materials favorites first, then name, with owned qty and listing qty", () => {
    const slots = makeSlots(10, 2)
    slots[0] = makeSlotItem({ ...slots[0], favorite: true }) // Glowing Dust
    const market = baseMarket({
      market_list: [
        makeMarketListing(),
        makeMarketListing({ id: 700, user_id: ME, material_id: 102, material_name: "Fizzy Tonic", amount: 3 }),
      ],
      market_slots_used: 5,
    })
    renderTab({ market, inventory: inventoryFixture({ slots }) })
    const picker = screen.getByRole("region", { name: "Your shelves" })
    const items = within(picker).getAllByRole("button")
    expect(items.map((item) => item.getAttribute("aria-label"))).toEqual([
      "Glowing Dust, owned 4",
      "Fizzy Tonic, owned 7, listed 3 of 10",
    ])
    expect(within(items[1]).getByText(/Listed 3\/10/)).toBeInTheDocument()
  })

  it("new listing: helper, known unit price and total, POST body, success toast", async () => {
    const user = userEvent.setup()
    http.stub.on("POST", "/market/set-for-sell", reply.json(makeSetForSellResponse()))
    renderTab()
    expect(
      screen.getByText("Pick a material from your shelves to list it at the stall.")
    ).toBeInTheDocument()

    await user.click(pickerButton(/^Glowing Dust, owned 4/))
    expect(screen.getByRole("region", { name: "Sell Glowing Dust" })).toBeInTheDocument()
    expect(screen.getByText("Uses 1 of 6 free stall spaces.")).toBeInTheDocument()
    expect(
      screen.getByText("Unit price: 40 coins · You'll receive 40 coins when sold.")
    ).toBeInTheDocument()
    expect(
      screen.getByText("The Workshop buyer collects unsold listings after about 20 seconds.")
    ).toBeInTheDocument()
    expect(screen.getByText("Your shelves", { selector: "h3" })).toBeInTheDocument()

    // Owned 4 → max 4: + three times, then increment disables.
    const inc = screen.getByRole("button", { name: "Increase sell amount" })
    await user.click(inc)
    await user.click(inc)
    await user.click(inc)
    expect(amountInput()).toHaveValue("4")
    expect(inc).toBeDisabled()
    expect(
      screen.getByText("Unit price: 40 coins · You'll receive 160 coins when sold.")
    ).toBeInTheDocument()
    expect(listButton()).toBeEnabled()

    await user.click(listButton())
    await waitFor(() => expect(toastSpy).toHaveBeenCalledTimes(1))
    const calls = http.stub.calls("POST", "/market/set-for-sell")
    expect(calls).toHaveLength(1)
    expect(calls[0].json).toEqual({ material_id: 101, amount: 4 })
    expect(toastSpy).toHaveBeenCalledWith({
      title: "Listed for sale!",
      description: "Listed 4 × Glowing Dust at 40 coins each.",
      type: "success",
    })
    // Draft amount resets to 1, material stays selected.
    expect(amountInput()).toHaveValue("1")
    expect(screen.getByRole("region", { name: "Sell Glowing Dust" })).toBeInTheDocument()
  })

  it("shows the unit price from the selected material's material_price, even without a listing row", async () => {
    const user = userEvent.setup()
    // No 101 row on the stall at all; Glowing Dust still has material_price 77.
    const slots = makeSlots(10, 2)
    slots[0] = makeSlotItem({ ...slots[0], material_price: 77 })
    const market = baseMarket({
      market_list: [
        makeMarketListing({ material_id: 102, material_name: "Fizzy Tonic", price: 25 }),
        // A different stall row price must not override the material's own price.
        makeAdminMarketListing({ material_id: 101, material_name: "Glowing Dust", price: 999 }),
      ],
    })
    renderTab({ market, inventory: inventoryFixture({ slots }) })

    await user.click(pickerButton(/^Glowing Dust, owned 4/))
    expect(
      screen.getByText("Unit price: 77 coins · You'll receive 77 coins when sold.")
    ).toBeInTheDocument()
    expect(
      screen.getByText("The Workshop buyer collects unsold listings after about 20 seconds.")
    ).toBeInTheDocument()

    await user.click(screen.getByRole("button", { name: "Increase sell amount" }))
    expect(
      screen.getByText("Unit price: 77 coins · You'll receive 154 coins when sold.")
    ).toBeInTheDocument()

    // Per selected material: Fizzy Tonic comes from its own slot (25).
    await user.click(pickerButton(/^Fizzy Tonic, owned 7/))
    expect(
      screen.getByText("Unit price: 25 coins · You'll receive 25 coins when sold.")
    ).toBeInTheDocument()
  })

  it("never invents a price for legacy slots without material_price or a market row (C7)", async () => {
    const user = userEvent.setup()
    const slots = makeSlots(10, 2)
    slots[0] = makeSlotItem({ ...slots[0], material_price: 0 }) // legacy 101
    slots[1] = makeSlotItem({ ...slots[1], material_price: 0 }) // legacy 102
    const market = baseMarket({
      market_list: [makeMarketListing({ material_id: 102, material_name: "Fizzy Tonic", price: 25 })],
    })
    renderTab({ market, inventory: inventoryFixture({ slots }) })

    // 101: legacy slot and no market row → unknown, no invented price.
    await user.click(pickerButton(/^Glowing Dust, owned 4/))
    expect(
      screen.getByText("Sells at the stall's going price when a buyer purchases.")
    ).toBeInTheDocument()
    expect(screen.queryByText(/Unit price:/)).toBeNull()
    expect(
      screen.getByText("The Workshop buyer collects unsold listings after about 20 seconds.")
    ).toBeInTheDocument()

    // 102: legacy slot but a market row exists → falls back to the row price.
    await user.click(pickerButton(/^Fizzy Tonic, owned 7/))
    expect(
      screen.getByText("Unit price: 25 coins · You'll receive 25 coins when sold.")
    ).toBeInTheDocument()
  })

  it("keeps Your listings visible when the shelves are empty (after listing the last stack)", () => {
    const mine = makeMarketListing({
      id: 700,
      user_id: ME,
      material_id: 101,
      material_name: "Glowing Dust",
      amount: 4,
      price: 40,
    })
    const market = baseMarket({
      market_list: [makeMarketListing(), mine],
      market_slots_used: 2,
    })
    const { container } = renderTab({
      market,
      inventory: inventoryFixture({ slots: makeSlots(10, 0) }),
    })

    // Empty-shelves note stays, and the own listing row remains visible below it.
    const tab = container.querySelector('[data-slot="sell-tab"]')
    expect(tab).toHaveAttribute("data-empty", "true")
    expect(
      container.querySelector('[data-slot="sell-my-listings"] ul')
    ).toHaveClass("cf-stagger")
    expect(
      screen.getByText("You have nothing to sell — mix or buy something first.")
    ).toBeInTheDocument()
    const mineSection = screen.getByRole("region", { name: "Your listings" })
    const ownRow = within(mineSection).getByRole("button", {
      name: /Glowing Dust, your listing: 4 of 10 left at 40 coins each/,
    })
    expect(ownRow).toBeDisabled()
    expect(screen.queryByRole("region", { name: "Your shelves" })).toBeNull()
    expect(screen.queryByRole("button", { name: "List for sale" })).toBeNull()

    // With no own listings the empty state still has no "Your listings" section.
    const { container: emptyContainer } = renderTab({
      market: baseMarket({ market_list: [makeMarketListing()], market_slots_used: 1 }),
      inventory: inventoryFixture({ slots: makeSlots(10, 0) }),
    })
    expect(emptyContainer.querySelector('[data-slot="sell-my-listings"]')).toBeNull()
  })

  it("merges into an existing listing: no new space, cap 10 − E, Max jumps to the cap", async () => {
    const user = userEvent.setup()
    const mine = makeMarketListing({ id: 700, user_id: ME, material_id: 102, material_name: "Fizzy Tonic", amount: 4, price: 25 })
    const market = baseMarket({
      market_list: [makeMarketListing(), mine],
      market_slots_used: 4,
    })
    renderTab({ market })
    await user.click(pickerButton(/^Fizzy Tonic, owned 7, listed 4 of 10/))

    expect(screen.getByText("Adds to your listing (4/10).")).toBeInTheDocument()
    expect(screen.queryByText(/Uses 1 of/)).toBeNull()
    expect(screen.getByText("Your listing: 4 / 10")).toBeInTheDocument()
    expect(screen.getByText("You can list up to 6 right now.")).toBeInTheDocument()

    await user.click(screen.getByRole("button", { name: "Max" }))
    expect(amountInput()).toHaveValue("6")
    expect(
      screen.getByText("Unit price: 25 coins · You'll receive 150 coins when sold.")
    ).toBeInTheDocument()

    // Own listing row is listed under "Your listings" as a disabled row.
    const mineSection = screen.getByRole("region", { name: "Your listings" })
    const ownSelect = within(mineSection).getByRole("button", {
      name: /Fizzy Tonic, your listing: 4 of 10 left/,
    })
    expect(ownSelect).toBeDisabled()
    expect(within(mineSection).getByText("Your listing")).toBeInTheDocument()
  })

  it("blocks when the existing listing already holds 10 units", async () => {
    const user = userEvent.setup()
    const mine = makeMarketListing({ id: 700, user_id: ME, material_id: 102, material_name: "Fizzy Tonic", amount: 10 })
    renderTab({ market: baseMarket({ market_list: [mine], market_slots_used: 1 }) })
    await user.click(pickerButton(/^Fizzy Tonic, owned 7, listed 10 of 10/))
    expect(
      screen.getByText("Your listing for Fizzy Tonic is full (10/10).")
    ).toBeInTheDocument()
    expect(listButton()).toBeDisabled()
    expect(screen.queryByText(/Adds to your listing/)).toBeNull()
    expect(screen.queryByText(/free stall spaces/)).toBeNull()
  })

  it("stall full blocks a new listing and offers Expand stall → onOpenUpgrade({kind:'market'})", async () => {
    const user = userEvent.setup()
    const others = Array.from({ length: 10 }, (_, i) =>
      makeMarketListing({ id: 800 + i, user_id: 5, material_id: 102, material_name: "Fizzy Tonic" })
    )
    const market = baseMarket({ market_list: others, market_slots_used: 10, market_slots_total: 10, market_expansion_cost: 500 })
    const { onOpenUpgrade } = renderTab({ market })
    await user.click(pickerButton(/^Glowing Dust, owned 4/))

    expect(screen.getByText("Your stall is full (10 of 10).")).toBeInTheDocument()
    expect(listButton()).toBeDisabled()
    expect(screen.queryByText(/free stall spaces/)).toBeNull()
    const expand = screen.getByRole("button", {
      name: "Expand stall +10 spaces — 500 coins",
    })
    expect(expand).toHaveClass("min-h-11")
    await user.click(expand)
    expect(onOpenUpgrade).toHaveBeenCalledWith({ kind: "market" })
  })

  it("hides Expand when the stall is fully expanded and keeps existing listings addable", async () => {
    const user = userEvent.setup()
    const mine = makeMarketListing({ id: 700, user_id: ME, material_id: 102, material_name: "Fizzy Tonic", amount: 4 })
    const others = Array.from({ length: 19 }, (_, i) =>
      makeMarketListing({ id: 800 + i, user_id: 5, material_id: 103, material_name: "Brew" })
    )
    const market = baseMarket({
      market_list: [...others.slice(0, 5), mine],
      market_slots_used: 20,
      market_slots_total: 20,
      market_expansion_cost: null,
    })
    renderTab({ market })

    // New listing for Glowing Dust: blocked, fully expanded copy, no CTA.
    await user.click(pickerButton(/^Glowing Dust, owned 4/))
    expect(screen.getByText("Your stall is full (20 of 20).")).toBeInTheDocument()
    expect(
      screen.getByText(
        "Stall fully expanded — sell out a listing to free a space, or add to an existing listing."
      )
    ).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: /Expand stall/ })).toBeNull()
    expect(listButton()).toBeDisabled()

    // Fizzy Tonic already has an own listing: adding is still allowed.
    await user.click(pickerButton(/^Fizzy Tonic, owned 7, listed 4 of 10/))
    expect(screen.queryByText("Your stall is full (20 of 20).")).toBeNull()
    expect(screen.getByText("Adds to your listing (4/10).")).toBeInTheDocument()
    expect(listButton()).toBeEnabled()
  })

  it("applies the layer materialId prefill and ignores unowned ids", () => {
    const { unmount } = renderTab({ initialMaterialId: 101 })
    expect(screen.getByRole("region", { name: "Sell Glowing Dust" })).toBeInTheDocument()
    expect(pickerButton(/^Glowing Dust, owned 4/)).toHaveAttribute("aria-pressed", "true")
    unmount()

    renderTab({ initialMaterialId: 999 })
    expect(screen.queryByRole("region", { name: /^Sell / })).toBeNull()
    expect(
      screen.getByText("Pick a material from your shelves to list it at the stall.")
    ).toBeInTheDocument()
  })

  it("maps server errors to human copy and re-enables the button", async () => {
    const user = userEvent.setup()
    http.stub.on("POST", "/market/set-for-sell", [
      reply.error(409, "listing limit reached"),
      reply.error(409, "insufficient items"),
      reply.error(409, "insufficient balance"),
    ])
    renderTab({ initialMaterialId: 101 })

    await user.click(listButton())
    expect(
      await screen.findByText("This listing is full — it holds up to 10.")
    ).toBeInTheDocument()
    expect(listButton()).toBeEnabled()

    await user.click(listButton())
    expect(
      await screen.findByText("Your shelves changed — you don't have that many to sell.")
    ).toBeInTheDocument()
    expect(listButton()).toBeEnabled()

    await user.click(listButton())
    expect(await screen.findByText("Not enough coins in your chest.")).toBeInTheDocument()
    expect(listButton()).toBeEnabled()
    expect(http.stub.calls("POST", "/market/set-for-sell")).toHaveLength(3)
  })

  it("409 no free market spaces maps to the refreshed stall-full alert with Expand", async () => {
    const user = userEvent.setup()
    http.stub.on("POST", "/market/set-for-sell", reply.error(409, "no free market spaces"))
    // Local data was stale (4 of 10); the refetched market shows the stall full.
    client.setQueryData<NormalizedMarketExport>(
      qk.market,
      baseMarket({ market_slots_used: 10, market_slots_total: 10, market_expansion_cost: 500 })
    )
    const { onOpenUpgrade } = renderTab({ initialMaterialId: 101 })
    await user.click(listButton())

    expect(await screen.findByText("Your stall is full (10 of 10).")).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Expand stall +10 spaces — 500 coins" }))
    expect(onOpenUpgrade).toHaveBeenCalledWith({ kind: "market" })
  })

  it("resolves an unknown (offline) listing outcome from fresh market state", async () => {
    const user = userEvent.setup()
    http.stub.on("POST", "/market/set-for-sell", reply.networkError())
    // The listing actually went through: fresh market shows own listing +3.
    client.setQueryData<NormalizedMarketExport>(
      qk.market,
      baseMarket({
        market_list: [
          makeMarketListing(),
          makeMarketListing({ id: 700, user_id: ME, material_id: 101, material_name: "Glowing Dust", amount: 3 }),
        ],
        market_slots_used: 5,
      })
    )
    renderTab({ initialMaterialId: 101 })
    await user.click(screen.getByRole("button", { name: "Increase sell amount" }))
    await user.click(screen.getByRole("button", { name: "Increase sell amount" }))
    await user.click(listButton())

    await waitFor(() => expect(toastSpy).toHaveBeenCalledTimes(1))
    expect(toastSpy).toHaveBeenCalledWith(
      expect.objectContaining({ title: "Listed for sale!" })
    )
    expect(http.stub.calls("POST", "/market/set-for-sell")).toHaveLength(1)
    expect(amountInput()).toHaveValue("1")
  })

  it("submits once while pending and shows Listing…", async () => {
    const user = userEvent.setup()
    http.stub.on("POST", "/market/set-for-sell", reply.withDelay(reply.json(makeSetForSellResponse()), 25))
    renderTab({ initialMaterialId: 101 })
    const button = listButton()
    await user.click(button)
    expect(button).toBeDisabled()
    expect(button).toHaveAttribute("aria-busy", "true")
    expect(button).toHaveTextContent("Listing…")
    fireEvent.click(button)
    fireEvent.click(button)
    await waitFor(() => expect(toastSpy).toHaveBeenCalledTimes(1))
    expect(http.stub.calls("POST", "/market/set-for-sell")).toHaveLength(1)
  })
})
