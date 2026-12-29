import type { ReactNode } from "react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, renderHook } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type {
  NormalizedInventoryExport,
  NormalizedMarketExport,
  NormalizedMixesResponse,
} from "@/api/endpoints"
import type {
  AckRobotEventResponse,
  FavoriteResponse,
  RobotEvent,
} from "@/api/types"
import {
  makeAckRobotEventResponse,
  makeAdminMarketListing,
  makeFavoriteResponse,
  makeInventoryExport,
  makeInventoryList,
  makeMarketExport,
  makeMarketListing,
  makeMix,
  makeRobotEventList,
  makeSlotItem,
} from "@/test/factories"
import { installFetchStub, reply } from "@/test/fetchStub"
import type { InstalledFetchStub } from "@/test/fetchStub"
import { qk } from "../keys"
import { useAckRobotEvent, useToggleFavorite } from "./index"

let http: InstalledFetchStub

beforeEach(() => {
  http = installFetchStub()
})

afterEach(() => {
  http.restore()
})

function makeClient(): QueryClient {
  return new QueryClient({
    defaultOptions: { queries: { retry: 0 }, mutations: { retry: 0 } },
  })
}

function wrapperFor(client: QueryClient) {
  return function Wrapper({ children }: { children: ReactNode }) {
    return <QueryClientProvider client={client}>{children}</QueryClientProvider>
  }
}

function required<T>(value: T | undefined, label: string): T {
  if (value === undefined) throw new Error(`missing ${label}`)
  return value
}

function deferred() {
  let resolve!: () => void
  const promise = new Promise<void>((res) => {
    resolve = res
  })
  return { promise, resolve }
}

/** Lets queued microtasks and the mutation's 0 ms notifier timer run. */
async function settle(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
}

/**
 * Seeds inventory (two slots + aggregate for material 101, one for 102),
 * market (one listing each) and mixes (one named mix each) caches. Material
 * 101 starts with `favorite`; material 102 is never a favorite.
 */
function seedFavoriteCaches(client: QueryClient, favorite = false) {
  const slots = [
    makeSlotItem({ slot_index: 1, material_id: 101, favorite }),
    makeSlotItem({ slot_index: 2, material_id: 101, favorite }),
    makeSlotItem({
      slot_index: 3,
      material_id: 102,
      material_name: "Fizzy Tonic",
      material_type: "liquid",
      favorite: false,
    }),
  ]
  const inventory: NormalizedInventoryExport = {
    ...makeInventoryExport({ slots }),
    inventory_list: makeInventoryList(slots),
  }
  const market: NormalizedMarketExport = {
    ...makeMarketExport(),
    market_list: [
      makeMarketListing({ id: 601, material_id: 102, favorite: false }),
      makeAdminMarketListing({ id: 602, material_id: 101, favorite }),
    ],
  }
  const mixes: NormalizedMixesResponse = {
    mixes: [
      makeMix({ id: 501, material_id: 101, favorite }),
      makeMix({ id: 502, material_id: 102, favorite: false }),
    ],
  }
  client.setQueryData(qk.inventory, inventory)
  client.setQueryData(qk.market, market)
  client.setQueryData(qk.mixes, mixes)
  return { inventory, market, mixes }
}

function favoriteFlags(client: QueryClient, materialId: number) {
  const inventory = required(
    client.getQueryData<NormalizedInventoryExport>(qk.inventory),
    "inventory"
  )
  const market = required(
    client.getQueryData<NormalizedMarketExport>(qk.market),
    "market"
  )
  const mixes = required(
    client.getQueryData<NormalizedMixesResponse>(qk.mixes),
    "mixes"
  )
  return {
    slots: inventory.slots
      .filter((slot) => slot.material_id === materialId)
      .map((slot) => slot.favorite),
    list: inventory.inventory_list.find(
      (item) => item.material_id === materialId
    )?.favorite,
    market: market.market_list.find((row) => row.material_id === materialId)
      ?.favorite,
    mixes: mixes.mixes
      .filter((mix) => mix.material_id === materialId)
      .map((mix) => mix.favorite),
  }
}

describe("useToggleFavorite", () => {
  it("optimistically favours across caches after cancelling queries, then invalidates on settle", async () => {
    const gate = deferred()
    const response = makeFavoriteResponse({ material_id: 101, favorite: true })
    http.stub.on("PUT", "/materials/:id/favorite", async () => {
      await gate.promise
      return reply.json(response)
    })
    const client = makeClient()
    seedFavoriteCaches(client)
    const invalidateSpy = vi.spyOn(client, "invalidateQueries")
    const cancelSpy = vi.spyOn(client, "cancelQueries")
    const setQueriesSpy = vi.spyOn(client, "setQueriesData")
    const { result } = renderHook(() => useToggleFavorite(), {
      wrapper: wrapperFor(client),
    })

    let pending!: Promise<FavoriteResponse>
    act(() => {
      pending = result.current.mutateAsync({
        material_id: 101,
        favorite: true,
      })
    })
    await settle()

    // Optimistic flags: every slot/aggregate/listing/named mix of 101 flips;
    // material 102 is untouched.
    expect(favoriteFlags(client, 101)).toEqual({
      slots: [true, true],
      list: true,
      market: true,
      mixes: [true],
    })
    expect(favoriteFlags(client, 102)).toEqual({
      slots: [false],
      list: false,
      market: false,
      mixes: [false],
    })
    expect(http.stub.calls("PUT", "/materials/101/favorite")).toHaveLength(1)
    expect(http.stub.calls("PUT", "/materials/101/favorite")[0].body).toBeNull()
    expect(http.stub.calls("DELETE")).toHaveLength(0)
    expect(cancelSpy.mock.calls.map(([filters]) => filters?.queryKey)).toEqual([
      qk.inventory,
      qk.market,
      qk.mixes,
    ])
    expect(invalidateSpy).not.toHaveBeenCalled()
    // Every cancelQueries call happened before the first optimistic write.
    const lastCancel = Math.max(...cancelSpy.mock.invocationCallOrder)
    const firstWrite = Math.min(...setQueriesSpy.mock.invocationCallOrder)
    expect(lastCancel).toBeLessThan(firstWrite)

    await act(async () => {
      gate.resolve()
      await pending
    })
    await settle()
    expect(result.current.data).toEqual(response)
    expect(
      invalidateSpy.mock.calls.map(([filters]) => filters?.queryKey)
    ).toEqual([qk.inventory, qk.market, qk.mixes])
    expect(client.getQueryState(qk.inventory)?.isInvalidated).toBe(true)
    expect(client.getQueryState(qk.market)?.isInvalidated).toBe(true)
    expect(client.getQueryState(qk.mixes)?.isInvalidated).toBe(true)
    expect(favoriteFlags(client, 101).list).toBe(true)
  })

  it("removes a favorite with DELETE and invalidates inventory, market + mixes", async () => {
    const response = makeFavoriteResponse({ material_id: 101, favorite: false })
    http.stub.on("DELETE", "/materials/:id/favorite", reply.json(response))
    const client = makeClient()
    seedFavoriteCaches(client, true)
    const invalidateSpy = vi.spyOn(client, "invalidateQueries")
    const { result } = renderHook(() => useToggleFavorite(), {
      wrapper: wrapperFor(client),
    })

    let data: unknown
    await act(async () => {
      data = await result.current.mutateAsync({
        material_id: 101,
        favorite: false,
      })
    })

    expect(data).toEqual(response)
    expect(http.stub.calls("DELETE", "/materials/101/favorite")).toHaveLength(1)
    expect(http.stub.calls("PUT")).toHaveLength(0)
    expect(favoriteFlags(client, 101)).toEqual({
      slots: [false, false],
      list: false,
      market: false,
      mixes: [false],
    })
    expect(favoriteFlags(client, 102)).toEqual({
      slots: [false],
      list: false,
      market: false,
      mixes: [false],
    })
    expect(
      invalidateSpy.mock.calls.map(([filters]) => filters?.queryKey)
    ).toEqual([qk.inventory, qk.market, qk.mixes])
  })

  it("rolls back every cache on error, still invalidates on settle and rethrows", async () => {
    const gate = deferred()
    http.stub.on("PUT", "/materials/:id/favorite", async () => {
      await gate.promise
      return reply.error(500, "unexpected error")
    })
    const client = makeClient()
    const original = seedFavoriteCaches(client)
    const invalidateSpy = vi.spyOn(client, "invalidateQueries")
    const { result } = renderHook(() => useToggleFavorite(), {
      wrapper: wrapperFor(client),
    })

    let pending!: Promise<FavoriteResponse>
    act(() => {
      pending = result.current.mutateAsync({
        material_id: 101,
        favorite: true,
      })
    })
    await settle()
    expect(favoriteFlags(client, 101).list).toBe(true)

    await act(async () => {
      gate.resolve()
      await expect(pending).rejects.toMatchObject({
        name: "ApiError",
        status: 500,
        code: "unexpected error",
      })
    })

    await settle()
    expect(result.current.isError).toBe(true)
    // TanStack's structural sharing may clone the restored snapshot, so the
    // rollback is asserted by deep equality plus the flags below.
    expect(client.getQueryData(qk.inventory)).toEqual(original.inventory)
    expect(client.getQueryData(qk.market)).toEqual(original.market)
    expect(client.getQueryData(qk.mixes)).toEqual(original.mixes)
    expect(favoriteFlags(client, 101)).toEqual({
      slots: [false, false],
      list: false,
      market: false,
      mixes: [false],
    })
    expect(
      invalidateSpy.mock.calls.map(([filters]) => filters?.queryKey)
    ).toEqual([qk.inventory, qk.market, qk.mixes])
    expect(client.getQueryState(qk.inventory)?.isInvalidated).toBe(true)
  })

  it("optimistically updates only the caches that exist and still invalidates all three", async () => {
    const response = makeFavoriteResponse({ material_id: 101, favorite: true })
    http.stub.on("PUT", "/materials/:id/favorite", reply.json(response))
    const client = makeClient()
    const { inventory } = seedFavoriteCaches(client)
    client.removeQueries({ queryKey: qk.market })
    client.removeQueries({ queryKey: qk.mixes })
    const invalidateSpy = vi.spyOn(client, "invalidateQueries")
    const { result } = renderHook(() => useToggleFavorite(), {
      wrapper: wrapperFor(client),
    })

    await act(async () => {
      await result.current.mutateAsync({
        material_id: 101,
        favorite: true,
      })
    })

    const updated = required(
      client.getQueryData<NormalizedInventoryExport>(qk.inventory),
      "inventory"
    )
    expect(
      updated.slots.every((slot) => slot.material_id !== 101 || slot.favorite)
    ).toBe(true)
    expect(updated.inventory_list[0].favorite).toBe(true)
    expect(updated.inventory_list).not.toBe(inventory.inventory_list)
    expect(client.getQueryData(qk.market)).toBeUndefined()
    expect(client.getQueryData(qk.mixes)).toBeUndefined()
    expect(
      invalidateSpy.mock.calls.map(([filters]) => filters?.queryKey)
    ).toEqual([qk.inventory, qk.market, qk.mixes])
  })
})

function cachedEventIds(client: QueryClient): number[] {
  const data = required(
    client.getQueryData<{ events: RobotEvent[] }>(qk.robotEvents),
    "robotEvents"
  )
  return data.events.map((event) => event.id)
}

describe("useAckRobotEvent", () => {
  it("removes the acknowledged event from the cache and invalidates robotEvents", async () => {
    const response = makeAckRobotEventResponse({ id: 701 })
    http.stub.on("PATCH", "/robot-events/:id/ack", reply.json(response))
    const client = makeClient()
    client.setQueryData(qk.robotEvents, { events: makeRobotEventList(2) })
    const invalidateSpy = vi.spyOn(client, "invalidateQueries")
    const { result } = renderHook(() => useAckRobotEvent(), {
      wrapper: wrapperFor(client),
    })

    let data: unknown
    await act(async () => {
      data = await result.current.mutateAsync(701)
    })

    expect(data).toEqual(response)
    const [call] = http.stub.calls("PATCH", "/robot-events/701/ack")
    expect(call.body).toBeNull()
    expect(cachedEventIds(client)).toEqual([702])
    expect(
      invalidateSpy.mock.calls.map(([filters]) => filters?.queryKey)
    ).toEqual([qk.robotEvents])
  })

  it("treats a 404 as already acknowledged", async () => {
    http.stub.on(
      "PATCH",
      "/robot-events/:id/ack",
      reply.error(404, "robot event not found")
    )
    const client = makeClient()
    client.setQueryData(qk.robotEvents, { events: makeRobotEventList(2) })
    const invalidateSpy = vi.spyOn(client, "invalidateQueries")
    const { result } = renderHook(() => useAckRobotEvent(), {
      wrapper: wrapperFor(client),
    })

    let data: AckRobotEventResponse | undefined
    await act(async () => {
      data = await result.current.mutateAsync(701)
    })

    await settle()
    expect(data).toMatchObject({ id: 701, message: "" })
    expect(
      Number.isNaN(Date.parse(required(data, "ack").acknowledged_at))
    ).toBe(false)
    expect(result.current.isSuccess).toBe(true)
    expect(cachedEventIds(client)).toEqual([702])
    expect(
      invalidateSpy.mock.calls.map(([filters]) => filters?.queryKey)
    ).toEqual([qk.robotEvents])
  })

  it("keeps the notice on other failures, rethrows and does not invalidate", async () => {
    http.stub.on(
      "PATCH",
      "/robot-events/:id/ack",
      reply.error(500, "unexpected error")
    )
    const client = makeClient()
    const seeded = { events: makeRobotEventList(2) }
    client.setQueryData(qk.robotEvents, seeded)
    const invalidateSpy = vi.spyOn(client, "invalidateQueries")
    const { result } = renderHook(() => useAckRobotEvent(), {
      wrapper: wrapperFor(client),
    })

    await act(async () => {
      await expect(result.current.mutateAsync(701)).rejects.toMatchObject({
        name: "ApiError",
        status: 500,
        code: "unexpected error",
      })
    })

    await settle()
    expect(result.current.isError).toBe(true)
    expect(client.getQueryData(qk.robotEvents)).toBe(seeded)
    expect(invalidateSpy).not.toHaveBeenCalled()
  })
})
