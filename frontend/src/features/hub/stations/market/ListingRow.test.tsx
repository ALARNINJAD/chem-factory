import * as React from "react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { useMarket } from "@/queries/queries"
import { useAuthStore } from "@/stores/auth.store"
import {
  makeAdminMarketListing,
  makeFavoriteResponse,
  makeMarketExport,
  makeMarketListing,
} from "@/test/factories"
import { installFetchStub, reply } from "@/test/fetchStub"
import type { InstalledFetchStub, StubReply } from "@/test/fetchStub"
import { ListingRow } from "./ListingRow"

const ME = 7

let http: InstalledFetchStub
let client: QueryClient

beforeEach(() => {
  localStorage.clear()
  http = installFetchStub()
  client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: Number.POSITIVE_INFINITY },
      mutations: { retry: 0 },
    },
  })
  useAuthStore.setState({ token: "test-token", userId: ME })
})

afterEach(() => {
  http.restore()
  client.clear()
  useAuthStore.setState({ token: null, userId: null, username: null, expMs: null })
  vi.restoreAllMocks()
  localStorage.clear()
})

function renderRow(
  listing = makeMarketListing(),
  props: Partial<React.ComponentProps<typeof ListingRow>> = {}
) {
  const onSelect = vi.fn()
  const view = render(
    <QueryClientProvider client={client}>
      <ul>
        <ListingRow listing={listing} userId={ME} onSelect={onSelect} {...props} />
      </ul>
    </QueryClientProvider>
  )
  return { ...view, onSelect }
}

function MarketHarness({ onSelect }: { onSelect: (id: number) => void }) {
  const market = useMarket()
  const rows = market.data?.market_list ?? []
  return (
    <ul aria-label="Market listings">
      {rows.map((listing) => (
        <ListingRow
          key={listing.id}
          listing={listing}
          userId={ME}
          onSelect={onSelect}
        />
      ))}
    </ul>
  )
}

describe("ListingRow", () => {
  it("shows material, seller, price, amount, type and sold count; selects on click", async () => {
    const user = userEvent.setup()
    const listing = makeMarketListing({
      id: 601,
      username: "cozy_seller",
      material_name: "Fizzy Tonic",
      material_type: "liquid",
      amount: 3,
      price: 25,
      sold_count: 2,
    })
    const { onSelect } = renderRow(listing)

    const row = screen.getByRole("listitem")
    expect(row).toHaveAttribute("data-own", "false")
    expect(within(row).getByText("Fizzy Tonic")).toBeInTheDocument()
    expect(within(row).getByText("cozy_seller")).toBeInTheDocument()
    expect(within(row).getByText("Liquid")).toBeInTheDocument()
    expect(within(row).getByText("Sold 2 times")).toBeInTheDocument()
    expect(within(row).getByText("3 / 10 left")).toBeInTheDocument()
    expect(within(row).getByText(/25/)).toBeInTheDocument()
    expect(within(row).getByText("coins each")).toBeInTheDocument()
    expect(row.querySelector('[data-slot="logo-badge"]')).not.toBeNull()
    expect(row.querySelector('[data-slot="container-preview"]')).not.toBeNull()

    const select = screen.getByRole("button", {
      name: "Fizzy Tonic by cozy_seller: 3 of 10 left at 25 coins each",
    })
    expect(select).toHaveAttribute("aria-pressed", "false")
    expect(select).toHaveClass("min-h-11")
    await user.click(select)
    expect(onSelect).toHaveBeenCalledWith(601)
  })

  it("labels admin rows as Workshop stall", () => {
    renderRow(makeAdminMarketListing({ sold_count: 0 }))
    expect(screen.getByText("Workshop stall")).toBeInTheDocument()
    expect(screen.queryByText(/^Sold /)).toBeNull()
    expect(screen.getByText("10 / 10 left")).toBeInTheDocument()
  })

  it("keeps own rows visible but disabled as Your listing", async () => {
    const user = userEvent.setup()
    const own = makeMarketListing({
      id: 700,
      user_id: ME,
      username: "wren",
      amount: 4,
      price: 30,
    })
    const { onSelect } = renderRow(own, { selected: false })

    expect(screen.getByText("You")).toBeInTheDocument()
    expect(screen.getByText("Your listing")).toBeInTheDocument()
    const select = screen.getByRole("button", {
      name: "Fizzy Tonic, your listing: 4 of 10 left at 30 coins each",
    })
    expect(select).toBeDisabled()
    expect(select).not.toHaveAttribute("aria-pressed")
    await user.click(select)
    expect(onSelect).not.toHaveBeenCalled()
    // The favorite star stays a separate, usable sibling control.
    expect(
      screen.getByRole("button", { name: "Favorite: Fizzy Tonic" })
    ).toBeEnabled()
  })

  it("marks the selected row", () => {
    renderRow(makeMarketListing({ id: 601 }), { selected: true })
    expect(
      screen.getByRole("button", { name: /Fizzy Tonic by cozy_seller/ })
    ).toHaveAttribute("aria-pressed", "true")
    expect(screen.getByRole("listitem")).toHaveAttribute("data-selected", "true")
  })

  it("toggles favorites optimistically and keeps the server result", async () => {
    const user = userEvent.setup()
    let release: () => void = () => {}
    // First load: not a favorite. Refetch after the PUT settles: favorite.
    http.stub.on("GET", "/market/export", [
      { json: makeMarketExport({ market_list: [makeMarketListing({ favorite: false })] }) },
      { json: makeMarketExport({ market_list: [makeMarketListing({ favorite: true })] }) },
    ])
    http.stub.on(
      "PUT",
      "/materials/:id/favorite",
      () =>
        new Promise<StubReply>((resolve) => {
          release = () =>
            resolve(reply.json(makeFavoriteResponse({ material_id: 102, favorite: true })))
        })
    )
    const onSelect = vi.fn()
    render(
      <QueryClientProvider client={client}>
        <MarketHarness onSelect={onSelect} />
      </QueryClientProvider>
    )

    const star = await screen.findByRole("button", { name: "Favorite: Fizzy Tonic" })
    expect(star).toHaveAttribute("aria-pressed", "false")
    await user.click(star)
    // Optimistic: the cache patch flips the star before the PUT resolves.
    await waitFor(() => expect(star).toHaveAttribute("aria-pressed", "true"))
    expect(star).toBeDisabled()
    expect(http.stub.calls("PUT", "/materials/102/favorite")).toHaveLength(1)

    release()
    await waitFor(() => expect(star).toBeEnabled())
    expect(star).toHaveAttribute("aria-pressed", "true")
  })

  it("rolls the star back when the favorite request fails", async () => {
    const user = userEvent.setup()
    http.stub.on("GET", "/market/export", {
      json: makeMarketExport({ market_list: [makeMarketListing({ favorite: false })] }),
    })
    http.stub.on("PUT", "/materials/:id/favorite", reply.error(500, "unexpected error"))
    render(
      <QueryClientProvider client={client}>
        <MarketHarness onSelect={vi.fn()} />
      </QueryClientProvider>
    )

    const star = await screen.findByRole("button", { name: "Favorite: Fizzy Tonic" })
    await user.click(star)
    await waitFor(() => expect(star).toBeEnabled())
    expect(star).toHaveAttribute("aria-pressed", "false")
  })
})
