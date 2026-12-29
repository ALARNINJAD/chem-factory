import type { ReactNode } from "react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, renderHook } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { NormalizedMixesResponse } from "@/api/endpoints"
import type { Mix } from "@/api/types"
import {
  makeMix,
  makeMixRequest,
  makeNewMaterialRequest,
  makePickResponse,
} from "@/test/factories"
import { installFetchStub, reply } from "@/test/fetchStub"
import type { InstalledFetchStub } from "@/test/fetchStub"
import { qk } from "../keys"
import { useCheckMix, useNameMix, usePickMix, useStartMix } from "./index"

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

function seedMixes(client: QueryClient, mixes: Mix[]): NormalizedMixesResponse {
  const data: NormalizedMixesResponse = { mixes }
  client.setQueryData(qk.mixes, data)
  return data
}

function cachedMixes(client: QueryClient): Mix[] {
  const data = client.getQueryData<NormalizedMixesResponse>(qk.mixes)
  if (data === undefined) throw new Error("mixes cache is empty")
  return data.mixes
}

function deferred() {
  let resolve!: () => void
  const promise = new Promise<void>((res) => {
    resolve = res
  })
  return { promise, resolve }
}

/** Lets queued microtasks and the mutation notifier's 0 ms flush run inside `act`. */
async function settle(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
}

describe("useStartMix", () => {
  it("posts the request, returns the mix and invalidates mixers, mixes + inventory", async () => {
    const started = makeMix({ remaining_seconds: 30 })
    const request = makeMixRequest({ mixer_id: 2 })
    http.stub.on("POST", "/mixer", reply.json(started))
    const client = makeClient()
    const spy = vi.spyOn(client, "invalidateQueries")
    const { result } = renderHook(() => useStartMix(), {
      wrapper: wrapperFor(client),
    })

    let data: Mix | undefined
    await act(async () => {
      data = await result.current.mutateAsync(request)
    })

    expect(data).toEqual(started)
    expect(http.stub.calls("POST", "/mixer")[0].json).toEqual(request)
    expect(spy.mock.calls.map(([filters]) => filters?.queryKey)).toEqual([
      qk.mixers,
      qk.mixes,
      qk.inventory,
    ])
  })

  it("propagates a 409 mixer busy without invalidating", async () => {
    http.stub.on("POST", "/mixer", reply.error(409, "mixer busy"))
    const client = makeClient()
    const spy = vi.spyOn(client, "invalidateQueries")
    const { result } = renderHook(() => useStartMix(), {
      wrapper: wrapperFor(client),
    })

    await act(async () => {
      await expect(
        result.current.mutateAsync(makeMixRequest())
      ).rejects.toMatchObject({ status: 409, code: "mixer busy" })
    })

    await settle()
    expect(result.current.isError).toBe(true)
    expect(spy).not.toHaveBeenCalled()
  })
})

describe("useCheckMix", () => {
  it("replaces the cached row, re-bases ready_at while brewing and does not invalidate", async () => {
    const client = makeClient()
    const original = seedMixes(client, [
      makeMix({
        id: 501,
        remaining_seconds: 5,
        ready_at: "2026-01-15T12:00:05Z",
      }),
      makeMix({ id: 502, material_name: "Other" }),
    ])
    const response = makeMix({
      id: 501,
      material_name: "Sunlit Tonic",
      remaining_seconds: 12,
      ready_at: "2026-01-15T12:00:12Z",
    })
    http.stub.on("POST", "/mixer/check", reply.json(response))
    const spy = vi.spyOn(client, "invalidateQueries")
    const { result } = renderHook(() => useCheckMix(), {
      wrapper: wrapperFor(client),
    })

    let data: Mix | undefined
    let before = 0
    let after = 0
    await act(async () => {
      before = Date.now()
      data = await result.current.mutateAsync({ id: 501 })
      after = Date.now()
    })

    // The mutation result is the untouched server mix; only the cache row is re-based.
    expect(data).toEqual(response)
    expect(http.stub.calls("POST", "/mixer/check")[0].json).toEqual({
      id: 501,
    })
    expect(spy).not.toHaveBeenCalled()

    const cached = cachedMixes(client)
    expect(cached).toHaveLength(2)
    expect(cached[0]).toMatchObject({
      id: 501,
      material_name: "Sunlit Tonic",
      remaining_seconds: 12,
    })
    const readyAt = Date.parse(cached[0].ready_at)
    expect(readyAt).toBeGreaterThanOrEqual(before + 12_000)
    expect(readyAt).toBeLessThanOrEqual(after + 12_000)
    expect(cached[1]).toBe(original.mixes[1])
  })

  it("invalidates mixers + mixes once the mix is confirmed ready", async () => {
    const client = makeClient()
    seedMixes(client, [
      makeMix({ id: 501, remaining_seconds: 3 }),
      makeMix({ id: 502 }),
    ])
    const response = makeMix({
      id: 501,
      remaining_seconds: 0,
      material_name: "Ready Brew",
    })
    http.stub.on("POST", "/mixer/check", reply.json(response))
    const spy = vi.spyOn(client, "invalidateQueries")
    const { result } = renderHook(() => useCheckMix(), {
      wrapper: wrapperFor(client),
    })

    await act(async () => {
      await result.current.mutateAsync({ id: 501 })
    })

    const cached = cachedMixes(client)
    expect(cached[0]).toEqual(response)
    expect(cached[1].id).toBe(502)
    expect(spy.mock.calls.map(([filters]) => filters?.queryKey)).toEqual([
      qk.mixers,
      qk.mixes,
    ])
  })

  it("dedupes concurrent checks per mix id and clears the in-flight entry on settle", async () => {
    const client = makeClient()
    seedMixes(client, [makeMix({ id: 501, remaining_seconds: 5 })])
    const response = makeMix({ id: 501, remaining_seconds: 4 })
    const gate = deferred()
    http.stub.on("POST", "/mixer/check", async () => {
      await gate.promise
      return reply.json(response)
    })
    const wrapper = wrapperFor(client)
    const first = renderHook(() => useCheckMix(), { wrapper })
    const second = renderHook(() => useCheckMix(), { wrapper })

    let a!: Promise<Mix>
    let b!: Promise<Mix>
    act(() => {
      a = first.result.current.mutateAsync({ id: 501 })
      b = second.result.current.mutateAsync({ id: 501 })
    })
    await settle()
    expect(http.stub.calls("POST", "/mixer/check")).toHaveLength(1)

    gate.resolve()
    let results: [Mix, Mix] | undefined
    await act(async () => {
      results = await Promise.all([a, b])
    })
    expect(results?.[0]).toEqual(response)
    expect(results?.[1]).toEqual(response)
    expect(http.stub.calls("POST", "/mixer/check")).toHaveLength(1)

    await act(async () => {
      await first.result.current.mutateAsync({ id: 501 })
    })
    expect(http.stub.calls("POST", "/mixer/check")).toHaveLength(2)
  })

  it("propagates a failure, leaves the cache untouched and does not invalidate", async () => {
    const client = makeClient()
    const original = seedMixes(client, [
      makeMix({ id: 501, remaining_seconds: 5 }),
    ])
    http.stub.on("POST", "/mixer/check", reply.error(500, "unexpected error"))
    const spy = vi.spyOn(client, "invalidateQueries")
    const { result } = renderHook(() => useCheckMix(), {
      wrapper: wrapperFor(client),
    })

    await act(async () => {
      await expect(
        result.current.mutateAsync({ id: 501 })
      ).rejects.toMatchObject({ status: 500, code: "unexpected error" })
    })

    expect(client.getQueryData(qk.mixes)).toBe(original)
    expect(spy).not.toHaveBeenCalled()
  })
})

describe("usePickMix", () => {
  it("patches /mixer with {id} and invalidates mixers, mixes, inventory + profile", async () => {
    const picked = makePickResponse()
    http.stub.on("PATCH", "/mixer", reply.json(picked))
    const client = makeClient()
    const spy = vi.spyOn(client, "invalidateQueries")
    const { result } = renderHook(() => usePickMix(), {
      wrapper: wrapperFor(client),
    })

    let data: unknown
    await act(async () => {
      data = await result.current.mutateAsync({ id: 501 })
    })

    expect(data).toEqual(picked)
    expect(http.stub.calls("PATCH", "/mixer")[0].json).toEqual({ id: 501 })
    expect(spy.mock.calls.map(([filters]) => filters?.queryKey)).toEqual([
      qk.mixers,
      qk.mixes,
      qk.inventory,
      qk.profile,
    ])
  })

  it("propagates a 409 inventory full without invalidating", async () => {
    http.stub.on("PATCH", "/mixer", reply.error(409, "inventory full"))
    const client = makeClient()
    const spy = vi.spyOn(client, "invalidateQueries")
    const { result } = renderHook(() => usePickMix(), {
      wrapper: wrapperFor(client),
    })

    await act(async () => {
      await expect(
        result.current.mutateAsync({ id: 501 })
      ).rejects.toMatchObject({ status: 409, code: "inventory full" })
    })

    await settle()
    expect(result.current.isError).toBe(true)
    expect(spy).not.toHaveBeenCalled()
  })
})

describe("useNameMix", () => {
  it("sends the full naming body, replaces the mix row and invalidates four resources", async () => {
    const client = makeClient()
    seedMixes(client, [
      makeMix({ id: 501, material_id: 0, material_name: "", is_new: true }),
      makeMix({ id: 502 }),
    ])
    const request = makeNewMaterialRequest()
    const named = makeMix({
      id: 501,
      material_id: 201,
      material_name: "Sunlit Tonic",
      favorite: true,
    })
    http.stub.on("PATCH", "/mixer/new", reply.json(named))
    const spy = vi.spyOn(client, "invalidateQueries")
    const { result } = renderHook(() => useNameMix(), {
      wrapper: wrapperFor(client),
    })

    let data: Mix | undefined
    await act(async () => {
      data = await result.current.mutateAsync(request)
    })

    expect(data).toEqual(named)
    expect(http.stub.calls("PATCH", "/mixer/new")[0].json).toEqual(request)
    const cached = cachedMixes(client)
    expect(cached[0]).toEqual(named)
    expect(cached[1].id).toBe(502)
    expect(spy.mock.calls.map(([filters]) => filters?.queryKey)).toEqual([
      qk.mixes,
      qk.mixers,
      qk.inventory,
      qk.profile,
    ])
  })

  it("propagates a 409 name-taken error, keeps the cache and does not invalidate", async () => {
    const client = makeClient()
    const original = seedMixes(client, [
      makeMix({ id: 501, material_id: 0, material_name: "", is_new: true }),
    ])
    http.stub.on(
      "PATCH",
      "/mixer/new",
      reply.error(409, "material name already taken")
    )
    const spy = vi.spyOn(client, "invalidateQueries")
    const { result } = renderHook(() => useNameMix(), {
      wrapper: wrapperFor(client),
    })

    await act(async () => {
      await expect(
        result.current.mutateAsync(makeNewMaterialRequest())
      ).rejects.toMatchObject({
        status: 409,
        code: "material name already taken",
      })
    })

    expect(client.getQueryData(qk.mixes)).toBe(original)
    expect(spy).not.toHaveBeenCalled()
  })
})
