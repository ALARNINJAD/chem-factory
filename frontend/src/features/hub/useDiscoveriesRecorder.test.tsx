import type { ReactNode } from "react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, render } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type {
  NormalizedInventoryExport,
  NormalizedMarketExport,
  NormalizedMixesResponse,
  NormalizedRobotEventsResponse,
} from "@/api/endpoints"
import { clearDiscoveries, readDiscoveries } from "@/lib/discoveries"
import {
  applyFavoriteToInventory,
  applyFavoriteToMarket,
  applyFavoriteToMixes,
} from "@/queries/mutations/social"
import { qk } from "@/queries/keys"
import {
  makeInventoryExport,
  makeInventoryList,
  makeMarketExport,
  makeMarketListing,
  makeMix,
  makeRobotEvent,
  makeSlotItem,
  makeUnnamedMix,
} from "@/test/factories"
import {
  isDiscoveryQueryKey,
  readDiscoverySources,
  useDiscoveriesRecorder,
} from "./useDiscoveriesRecorder"

function Recorder() {
  useDiscoveriesRecorder()
  return null
}

function makeClient(): QueryClient {
  return new QueryClient({
    defaultOptions: { queries: { retry: 0, gcTime: Number.POSITIVE_INFINITY } },
  })
}

function renderRecorder(client: QueryClient) {
  function Wrapper({ children }: { children: ReactNode }) {
    return <QueryClientProvider client={client}>{children}</QueryClientProvider>
  }
  return render(<Recorder />, { wrapper: Wrapper })
}

function ids(): number[] {
  return readDiscoveries().map((entry) => entry.materialId)
}

let client: QueryClient
let fetchSpy: ReturnType<typeof vi.spyOn>

beforeEach(() => {
  localStorage.clear()
  clearDiscoveries()
  client = makeClient()
  fetchSpy = vi.spyOn(globalThis, "fetch")
})

afterEach(() => {
  fetchSpy.mockRestore()
  client.clear()
  localStorage.clear()
  clearDiscoveries()
})

describe("discovery query keys and sources", () => {
  it("watches only the three owned/mix/robot root keys — never market", () => {
    expect(isDiscoveryQueryKey(qk.inventory)).toBe(true)
    expect(isDiscoveryQueryKey(qk.mixes)).toBe(true)
    expect(isDiscoveryQueryKey(qk.robotEvents)).toBe(true)
    expect(isDiscoveryQueryKey(qk.market)).toBe(false)
    expect(isDiscoveryQueryKey(qk.profile)).toBe(false)
    expect(isDiscoveryQueryKey(qk.mixers)).toBe(false)
    expect(isDiscoveryQueryKey(["inventory", 1])).toBe(false)
    expect(isDiscoveryQueryKey(["market", 1])).toBe(false)
    expect(readDiscoverySources(client)).toEqual({
      inventory: undefined,
      mixes: undefined,
      robotEvents: undefined,
    })
  })
})

describe("useDiscoveriesRecorder", () => {
  it("records whatever is already cached on mount without fetching or observing", () => {
    const slots = [
      makeSlotItem({
        slot_index: 1,
        material_id: 101,
        material_name: "Glowing Dust",
      }),
    ]
    const inventory: NormalizedInventoryExport = {
      ...makeInventoryExport({ slots }),
      inventory_list: makeInventoryList(slots),
    }
    const market: NormalizedMarketExport = {
      ...makeMarketExport(),
      market_list: [
        makeMarketListing({
          id: 601,
          material_id: 102,
          material_name: "Fizzy Tonic",
        }),
      ],
    }
    const mixes: NormalizedMixesResponse = {
      mixes: [
        makeMix({ id: 501, material_id: 201, material_name: "Sunlit Tonic" }),
        makeUnnamedMix({ id: 502 }),
      ],
    }
    const robotEvents: NormalizedRobotEventsResponse = {
      events: [
        makeRobotEvent({
          id: 701,
          material_id: 301,
          material_name: "Sold Sap",
        }),
      ],
    }
    client.setQueryData(qk.inventory, inventory)
    client.setQueryData(qk.market, market)
    client.setQueryData(qk.mixes, mixes)
    client.setQueryData(qk.robotEvents, robotEvents)

    renderRecorder(client)

    // Market listing 102 is in the cache but is NOT a discovery (economy v2).
    expect(ids()).toEqual([301, 201, 101])
    expect(readDiscoveries().some((entry) => entry.materialId === 102)).toBe(false)
    expect(readDiscoveries().map((entry) => entry.name)).not.toContain("Fizzy Tonic")
    expect(readDiscoveries().some((entry) => entry.name === "")).toBe(false)
    expect(fetchSpy).not.toHaveBeenCalled()
    for (const query of client.getQueryCache().getAll()) {
      expect(query.getObserversCount()).toBe(0)
    }
  })

  it("never records market listings that land in the cache and ignores market updates", () => {
    renderRecorder(client)
    act(() => {
      client.setQueryData<NormalizedMarketExport>(qk.market, {
        ...makeMarketExport(),
        market_list: [
          makeMarketListing({ id: 601, material_id: 102, material_name: "Fizzy Tonic" }),
          makeMarketListing({ id: 603, material_id: 103, material_name: "Amber Resin" }),
        ],
      })
    })
    expect(ids()).toEqual([])

    act(() => {
      client.setQueryData<NormalizedMarketExport>(qk.market, (old) =>
        applyFavoriteToMarket(old, 102, true)
      )
    })
    expect(ids()).toEqual([])

    // Owned inventory still records normally afterwards.
    act(() => {
      client.setQueryData<NormalizedInventoryExport>(qk.inventory, {
        ...makeInventoryExport({
          slots: [makeSlotItem({ slot_index: 1, material_id: 101 })],
        }),
        inventory_list: [],
      })
    })
    expect(ids()).toEqual([101])
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it("records materials that arrive in the cache after mount", () => {
    renderRecorder(client)
    expect(ids()).toEqual([])

    const slots = [
      makeSlotItem({
        slot_index: 1,
        material_id: 101,
        material_name: "Glowing Dust",
      }),
    ]
    act(() => {
      client.setQueryData<NormalizedInventoryExport>(qk.inventory, {
        ...makeInventoryExport({ slots }),
        inventory_list: makeInventoryList(slots),
      })
    })
    expect(ids()).toEqual([101])

    act(() => {
      client.setQueryData<NormalizedMixesResponse>(qk.mixes, {
        mixes: [
          makeMix({ id: 501, material_id: 201, material_name: "Sunlit Tonic" }),
        ],
      })
    })
    expect(ids()).toEqual([201, 101])
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it("records a naming response written into the mixes cache", () => {
    const unnamed = makeUnnamedMix({ id: 501 })
    client.setQueryData<NormalizedMixesResponse>(qk.mixes, { mixes: [unnamed] })
    renderRecorder(client)
    expect(ids()).toEqual([])

    act(() => {
      client.setQueryData<NormalizedMixesResponse>(qk.mixes, {
        mixes: [
          makeMix({
            id: 501,
            material_id: 201,
            material_name: "Moon Dew",
            material_type: "gas",
            favorite: true,
            sold_count: 1,
          }),
        ],
      })
    })
    expect(readDiscoveries()[0]).toMatchObject({
      materialId: 201,
      name: "Moon Dew",
      type: "gas",
      favorite: true,
      soldCount: 1,
    })
  })

  it("syncs optimistic favorite patches and their rollbacks from the owned caches", () => {
    const slots = [
      makeSlotItem({ slot_index: 1, material_id: 101, favorite: false }),
    ]
    const inventory: NormalizedInventoryExport = {
      ...makeInventoryExport({ slots }),
      inventory_list: makeInventoryList(slots),
    }
    const mixes: NormalizedMixesResponse = {
      mixes: [makeMix({ id: 501, material_id: 101, favorite: false })],
    }
    const events: NormalizedRobotEventsResponse = {
      events: [makeRobotEvent({ id: 701, material_id: 101, favorite: false })],
    }
    client.setQueryData(qk.inventory, inventory)
    client.setQueryData(qk.mixes, mixes)
    client.setQueryData(qk.robotEvents, events)
    renderRecorder(client)
    expect(readDiscoveries()[0].favorite).toBe(false)

    // Optimistic toggle: useToggleFavorite patches inventory/market/mixes;
    // the recorder mirrors the owned inventory + mixes flags (market ignored).
    act(() => {
      client.setQueryData<NormalizedInventoryExport>(qk.inventory, (old) =>
        applyFavoriteToInventory(old, 101, true)
      )
      client.setQueryData<NormalizedMixesResponse>(qk.mixes, (old) =>
        applyFavoriteToMixes(old, 101, true)
      )
    })
    expect(readDiscoveries()[0].favorite).toBe(true)

    // A market-only favorite patch cannot change or add a discovery.
    act(() => {
      client.setQueryData<NormalizedMarketExport>(qk.market, {
        ...makeMarketExport(),
        market_list: [
          makeMarketListing({ id: 601, material_id: 102, favorite: true }),
          makeMarketListing({ id: 603, material_id: 101, favorite: false }),
        ],
      })
    })
    expect(readDiscoveries().map((entry) => entry.materialId)).toEqual([101])
    expect(readDiscoveries()[0].favorite).toBe(true)

    // A stale robot event must not clear the favorite.
    act(() => {
      client.setQueryData<NormalizedRobotEventsResponse>(qk.robotEvents, {
        events: [
          makeRobotEvent({ id: 702, material_id: 101, favorite: false }),
        ],
      })
    })
    expect(readDiscoveries()[0].favorite).toBe(true)

    // Rollback on error restores the caches; the recorder mirrors it.
    act(() => {
      client.setQueryData<NormalizedInventoryExport>(qk.inventory, (old) =>
        applyFavoriteToInventory(old, 101, false)
      )
      client.setQueryData<NormalizedMixesResponse>(qk.mixes, (old) =>
        applyFavoriteToMixes(old, 101, false)
      )
    })
    expect(readDiscoveries()[0].favorite).toBe(false)
  })

  it("ignores unrelated keys and stops recording after unmount", () => {
    const { unmount } = renderRecorder(client)
    act(() => {
      client.setQueryData(qk.profile, {
        id: 7,
        username: "wren",
        balance: 0,
        xp: 0,
        level: 1,
      })
      client.setQueryData(qk.mixers, { mixers: [] })
    })
    expect(ids()).toEqual([])

    unmount()
    act(() => {
      client.setQueryData<NormalizedInventoryExport>(qk.inventory, {
        ...makeInventoryExport({
          slots: [makeSlotItem({ slot_index: 1, material_id: 101 })],
        }),
        inventory_list: [],
      })
    })
    expect(ids()).toEqual([])
  })
})
