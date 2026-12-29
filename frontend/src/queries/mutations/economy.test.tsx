import type { ReactNode } from "react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, renderHook } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  makeBuyMixerResponse,
  makeBuyResponse,
  makeBuyShelfResponse,
  makeExpandMarketResponse,
  makeSetForSellResponse,
  makeSlotItem,
  makeUpgradeMixerResponse,
  makeUpgradeSlotResponse,
} from "@/test/factories"
import { installFetchStub, reply } from "@/test/fetchStub"
import type { InstalledFetchStub } from "@/test/fetchStub"
import { qk } from "../keys"
import {
  useBuyMarket,
  useBuyMixer,
  useBuyMixerSlot,
  useBuyShelf,
  useExpandMarket,
  useSetForSell,
  useUpgradeMixer,
  useUpgradeSlot,
} from "./index"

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

/** Lets the mutation notifier's 0 ms flush run inside `act`. */
async function settle(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
}

const ROW = { id: 601, amount: 3, material_name: "Fizzy Tonic", price: 25 }

describe("inventory mutations", () => {
  it("useBuyShelf and useUpgradeSlot call their endpoints and invalidate inventory + profile", async () => {
    const shelfResponse = makeBuyShelfResponse()
    const slotResponse = makeUpgradeSlotResponse({
      slot: makeSlotItem({ slot_index: 3, capacity: 20 }),
    })
    http.stub.on("POST", "/inventory/shelves", reply.json(shelfResponse))
    http.stub.on(
      "POST",
      "/inventory/slots/:slot/upgrade",
      reply.json(slotResponse)
    )
    const client = makeClient()
    const wrapper = wrapperFor(client)
    const spy = vi.spyOn(client, "invalidateQueries")

    const shelf = renderHook(() => useBuyShelf(), { wrapper })
    let shelfData: unknown
    await act(async () => {
      shelfData = await shelf.result.current.mutateAsync()
    })
    expect(shelfData).toEqual(shelfResponse)
    expect(http.stub.calls("POST", "/inventory/shelves")[0].body).toBeNull()

    const slot = renderHook(() => useUpgradeSlot(3), { wrapper })
    let slotData: unknown
    await act(async () => {
      slotData = await slot.result.current.mutateAsync()
    })
    expect(slotData).toEqual(slotResponse)
    expect(http.stub.calls("POST", "/inventory/slots/3/upgrade")).toHaveLength(
      1
    )

    expect(spy.mock.calls.map(([filters]) => filters?.queryKey)).toEqual([
      qk.inventory,
      qk.profile,
      qk.inventory,
      qk.profile,
    ])
  })
})

describe("market mutations", () => {
  it("useExpandMarket and useSetForSell call their endpoints and invalidate per the table", async () => {
    const expandResponse = makeExpandMarketResponse()
    const sellResponse = makeSetForSellResponse()
    http.stub.on("POST", "/market/expand", reply.json(expandResponse))
    http.stub.on("POST", "/market/set-for-sell", reply.json(sellResponse))
    const client = makeClient()
    const wrapper = wrapperFor(client)
    const spy = vi.spyOn(client, "invalidateQueries")

    const expand = renderHook(() => useExpandMarket(), { wrapper })
    let expandData: unknown
    await act(async () => {
      expandData = await expand.result.current.mutateAsync()
    })
    expect(expandData).toEqual(expandResponse)
    expect(http.stub.calls("POST", "/market/expand")[0].body).toBeNull()

    const sell = renderHook(() => useSetForSell(), { wrapper })
    let sellData: unknown
    await act(async () => {
      sellData = await sell.result.current.mutateAsync({
        material_id: 101,
        amount: 2,
      })
    })
    expect(sellData).toEqual(sellResponse)
    expect(http.stub.calls("POST", "/market/set-for-sell")[0].json).toEqual({
      material_id: 101,
      amount: 2,
    })

    expect(spy.mock.calls.map(([filters]) => filters?.queryKey)).toEqual([
      qk.market,
      qk.profile,
      qk.market,
      qk.inventory,
    ])
  })

  it("useBuyMarket sends only {market_id, amount}, flags soldOut and invalidates four keys", async () => {
    http.stub.on("POST", "/market/buy", [
      reply.json(makeBuyResponse({ amount: 3 })),
      reply.json(makeBuyResponse({ amount: 1 })),
    ])
    const client = makeClient()
    const spy = vi.spyOn(client, "invalidateQueries")
    const { result } = renderHook(() => useBuyMarket(), {
      wrapper: wrapperFor(client),
    })

    let soldOutResult: unknown
    let partialResult: unknown
    await act(async () => {
      soldOutResult = await result.current.mutateAsync({
        market_id: 601,
        amount: 3,
        row: ROW,
      })
      partialResult = await result.current.mutateAsync({
        market_id: 601,
        amount: 1,
        row: ROW,
      })
    })

    expect(soldOutResult).toEqual({
      ...makeBuyResponse({ amount: 3 }),
      soldOut: true,
    })
    expect(partialResult).toEqual({
      ...makeBuyResponse({ amount: 1 }),
      soldOut: false,
    })
    expect(
      http.stub.calls("POST", "/market/buy").map((call) => call.json)
    ).toEqual([
      { market_id: 601, amount: 3 },
      { market_id: 601, amount: 1 },
    ])
    expect(spy.mock.calls.map(([filters]) => filters?.queryKey)).toEqual([
      qk.market,
      qk.inventory,
      qk.profile,
      qk.robotEvents,
      qk.market,
      qk.inventory,
      qk.profile,
      qk.robotEvents,
    ])
  })
})

describe("mixer-slot mutations", () => {
  it("useBuyMixer (alias useBuyMixerSlot) and useUpgradeMixer invalidate mixers + profile", async () => {
    expect(useBuyMixerSlot).toBe(useBuyMixer)
    const buyResponse = makeBuyMixerResponse()
    const upgradeResponse = makeUpgradeMixerResponse()
    http.stub.on("POST", "/mixers/slots", reply.json(buyResponse))
    http.stub.on(
      "POST",
      "/mixers/:mixerId/upgrade",
      reply.json(upgradeResponse)
    )
    const client = makeClient()
    const wrapper = wrapperFor(client)
    const spy = vi.spyOn(client, "invalidateQueries")

    const buy = renderHook(() => useBuyMixer(), { wrapper })
    let buyData: unknown
    await act(async () => {
      buyData = await buy.result.current.mutateAsync()
    })
    expect(buyData).toEqual(buyResponse)

    const upgrade = renderHook(() => useUpgradeMixer(), { wrapper })
    let upgradeData: unknown
    await act(async () => {
      upgradeData = await upgrade.result.current.mutateAsync(1)
    })
    expect(upgradeData).toEqual(upgradeResponse)
    const [upgradeCall] = http.stub.calls("POST", "/mixers/1/upgrade")
    expect(upgradeCall.params).toEqual({ mixerId: "1" })
    expect(upgradeCall.body).toBeNull()

    expect(spy.mock.calls.map(([filters]) => filters?.queryKey)).toEqual([
      qk.mixers,
      qk.profile,
      qk.mixers,
      qk.profile,
    ])
  })

  it("propagates 409 errors from every economy mutation without invalidating any query", async () => {
    const client = makeClient()
    const wrapper = wrapperFor(client)
    const spy = vi.spyOn(client, "invalidateQueries")
    async function rejects(run: () => Promise<unknown>, code: string) {
      await act(async () => {
        await expect(run()).rejects.toMatchObject({
          name: "ApiError",
          status: 409,
          code,
        })
      })
    }

    http.stub.on(
      "POST",
      "/inventory/shelves",
      reply.error(409, "insufficient balance")
    )
    const shelf = renderHook(() => useBuyShelf(), { wrapper })
    await rejects(shelf.result.current.mutateAsync, "insufficient balance")

    http.stub.on(
      "POST",
      "/inventory/slots/:slot/upgrade",
      reply.error(409, "slot already upgraded")
    )
    const slot = renderHook(() => useUpgradeSlot(1), { wrapper })
    await rejects(slot.result.current.mutateAsync, "slot already upgraded")

    http.stub.on(
      "POST",
      "/market/expand",
      reply.error(409, "market already expanded")
    )
    const expand = renderHook(() => useExpandMarket(), { wrapper })
    await rejects(expand.result.current.mutateAsync, "market already expanded")

    http.stub.on(
      "POST",
      "/market/set-for-sell",
      reply.error(409, "listing limit reached")
    )
    const sell = renderHook(() => useSetForSell(), { wrapper })
    await rejects(
      () => sell.result.current.mutateAsync({ material_id: 101, amount: 2 }),
      "listing limit reached"
    )

    http.stub.on("POST", "/market/buy", reply.error(409, "insufficient items"))
    const buy = renderHook(() => useBuyMarket(), { wrapper })
    await rejects(
      () =>
        buy.result.current.mutateAsync({
          market_id: 601,
          amount: 3,
          row: ROW,
        }),
      "insufficient items"
    )

    http.stub.on(
      "POST",
      "/mixers/slots",
      reply.error(409, "max mixers reached")
    )
    const mixer = renderHook(() => useBuyMixer(), { wrapper })
    await rejects(mixer.result.current.mutateAsync, "max mixers reached")

    http.stub.on(
      "POST",
      "/mixers/:mixerId/upgrade",
      reply.error(409, "mixer busy")
    )
    const upgrade = renderHook(() => useUpgradeMixer(), { wrapper })
    await rejects(() => upgrade.result.current.mutateAsync(1), "mixer busy")

    await settle()
    expect(shelf.result.current.isError).toBe(true)
    expect(upgrade.result.current.isError).toBe(true)
    expect(spy).not.toHaveBeenCalled()
  })
})
