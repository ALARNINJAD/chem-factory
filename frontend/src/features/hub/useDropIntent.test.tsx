import type { ReactNode } from "react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, renderHook } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import type { NormalizedMixesResponse } from "@/api/endpoints"
import type { ToastOptions } from "@/components/ui/use-toast"
import { qk } from "@/queries/keys"
import { resetGameStore, useGameStore } from "@/stores/game.store"
import { makeMix, makePickResponse, makeUnnamedMix } from "@/test/factories"
import { installFetchStub, reply } from "@/test/fetchStub"
import type { InstalledFetchStub } from "@/test/fetchStub"
import type { DropIntent } from "@/three/interaction/dropRules"
import { resetAnnounceForTests, subscribeAnnounce } from "./a11y/announce"
import {
  SYNC_INTENT_DEDUPE_MS,
  dropIntentKey,
  useDropIntent,
} from "./useDropIntent"

let client: QueryClient
let http: InstalledFetchStub
let toastSpy: ReturnType<typeof vi.fn<(options: ToastOptions) => unknown>>
let announceSpy: ReturnType<typeof vi.fn<(message: string) => void>>

function wrapper({ children }: { children: ReactNode }) {
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>
}

function seedMixes(...mixes: ReturnType<typeof makeMix>[]): void {
  client.setQueryData<NormalizedMixesResponse>(qk.mixes, { mixes })
}

function renderIntent() {
  return renderHook(
    () => useDropIntent({ toast: toastSpy, announce: announceSpy }),
    { wrapper }
  )
}

const fillA: DropIntent = {
  kind: "fillDraft",
  mixerId: 2,
  materialId: 101,
  slotIndex: 11,
  well: "a",
  draftPatch: { a: 101 },
  invoker: "shelf-2",
  announce:
    "Glowmoss added to Mixer 2 as Ingredient A. Add a second ingredient.",
}

const fillB: DropIntent = {
  kind: "fillDraft",
  mixerId: 2,
  materialId: 102,
  slotIndex: 12,
  well: "b",
  draftPatch: { b: 102 },
  invoker: "shelf-2",
  announce: "Dewroot added to Mixer 2 as Ingredient B. Ready to start mixing.",
}

const pickIntent: DropIntent = {
  kind: "pickResult",
  mixerId: 1,
  mixId: 501,
  materialId: 201,
  amount: 2,
}

beforeEach(() => {
  http = installFetchStub()
  resetGameStore()
  resetAnnounceForTests()
  client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: 0 } },
  })
  toastSpy = vi.fn<(options: ToastOptions) => unknown>()
  announceSpy = vi.fn<(message: string) => void>()
})

afterEach(() => {
  http.restore()
  client.clear()
  resetGameStore()
  resetAnnounceForTests()
  vi.restoreAllMocks()
})

describe("useDropIntent — synchronous intents", () => {
  it("fillDraft fills the chosen well, opens the mixer layer with the draft and announces", async () => {
    const { result } = renderIntent()
    await act(async () => {
      await result.current.runDrop(fillA)
    })
    expect(useGameStore.getState().drafts[2]).toEqual({
      a: 101,
      b: null,
      amount: 1,
    })
    expect(useGameStore.getState().layer).toEqual({
      kind: "mixer",
      slot: 2,
      invoker: "shelf-2",
    })
    expect(announceSpy).toHaveBeenCalledTimes(1)
    expect(announceSpy).toHaveBeenCalledWith(
      fillA.kind === "fillDraft" ? fillA.announce : ""
    )
    expect(toastSpy).not.toHaveBeenCalled()
    expect(http.requests).toHaveLength(0)

    // Second drop fills well B of the same draft from the hub again.
    useGameStore.getState().openLayer({ kind: "none" })
    await act(async () => {
      await result.current.runDrop(fillB)
    })
    expect(useGameStore.getState().drafts[2]).toEqual({
      a: 101,
      b: 102,
      amount: 1,
    })
    expect(useGameStore.getState().layer).toEqual({
      kind: "mixer",
      slot: 2,
      invoker: "shelf-2",
    })
    expect(announceSpy).toHaveBeenLastCalledWith(
      fillB.kind === "fillDraft" ? fillB.announce : ""
    )
  })

  it("ignores an identical synchronous intent repeated inside the dedupe window", async () => {
    const { result } = renderIntent()
    const nowSpy = vi.spyOn(Date, "now").mockReturnValue(10_000)
    await act(async () => {
      await result.current.runDrop(fillA)
      await result.current.runDrop(fillA)
    })
    expect(announceSpy).toHaveBeenCalledTimes(1)

    // After the window a fresh identical intent runs again.
    nowSpy.mockReturnValue(10_000 + SYNC_INTENT_DEDUPE_MS + 1)
    useGameStore.getState().openLayer({ kind: "none" })
    await act(async () => {
      await result.current.runDrop(fillA)
    })
    expect(announceSpy).toHaveBeenCalledTimes(2)
  })

  it("openSell opens the market on the Sell tab prefilled with the material", async () => {
    const { result } = renderIntent()
    await act(async () => {
      await result.current.runDrop({
        kind: "openSell",
        materialId: 101,
        slotIndex: 4,
        invoker: "shelf-1",
      })
    })
    expect(useGameStore.getState().layer).toEqual({
      kind: "market",
      tab: "sell",
      materialId: 101,
      invoker: "shelf-1",
    })
    expect(announceSpy).not.toHaveBeenCalled()
    expect(toastSpy).not.toHaveBeenCalled()
  })

  it("nameResult opens the naming layer in pick mode with the mixer invoker", async () => {
    const { result } = renderIntent()
    await act(async () => {
      await result.current.runDrop({
        kind: "nameResult",
        mixerId: 3,
        mixId: 777,
        mode: "pick",
        invoker: "mixer-3",
      })
    })
    expect(useGameStore.getState().layer).toEqual({
      kind: "name",
      mixId: 777,
      mode: "pick",
      invoker: "mixer-3",
    })
    expect(toastSpy).not.toHaveBeenCalled()
    expect(announceSpy).not.toHaveBeenCalled()
  })
})

describe("useDropIntent — pickResult (PATCH /mixer)", () => {
  it("sends PATCH /mixer {id}, toasts 'Picked up n × name.' and leaves the hub clean", async () => {
    seedMixes(makeMix({ id: 501, amount: 2, material_name: "Sunlit Tonic" }))
    http.stub.on("PATCH", "/mixer", () =>
      reply.json(makePickResponse({ is_picked: true }))
    )
    const { result } = renderIntent()
    await act(async () => {
      await result.current.runDrop(pickIntent)
    })
    expect(http.requests).toHaveLength(1)
    expect(http.requests[0]).toMatchObject({
      method: "PATCH",
      path: "/mixer",
      json: { id: 501 },
    })
    expect(toastSpy).toHaveBeenCalledTimes(1)
    expect(toastSpy).toHaveBeenCalledWith({
      title: "Picked up 2 × Sunlit Tonic.",
      type: "success",
    })
    expect(useGameStore.getState().layer).toEqual({ kind: "none" })
    expect(announceSpy).not.toHaveBeenCalled()
  })

  it("falls back to intent amount + 'your brew' when the mix row is not cached", async () => {
    http.stub.on("PATCH", "/mixer", () =>
      reply.json(makePickResponse({ is_picked: true }))
    )
    const { result } = renderIntent()
    await act(async () => {
      await result.current.runDrop({ ...pickIntent, amount: 3 } as DropIntent)
    })
    expect(toastSpy).toHaveBeenCalledWith({
      title: "Picked up 3 × your brew.",
      type: "success",
    })
  })

  it("executes a pick only once while PATCH /mixer is in flight", async () => {
    seedMixes(makeMix({ id: 501 }))
    http.stub.on("PATCH", "/mixer", () =>
      reply.withDelay(reply.json(makePickResponse({ is_picked: true })), 25)
    )
    const { result } = renderIntent()
    await act(async () => {
      await Promise.all([
        result.current.runDrop(pickIntent),
        result.current.runDrop(pickIntent),
        result.current.runDrop(pickIntent),
      ])
    })
    expect(http.requests).toHaveLength(1)
    expect(toastSpy).toHaveBeenCalledTimes(1)
  })

  it("409 inventory full → warning toast with the full-shelf copy; a later retry is allowed", async () => {
    seedMixes(makeMix({ id: 501 }))
    http.stub.on("PATCH", "/mixer", [
      () => reply.error(409, "inventory full"),
      () => reply.json(makePickResponse({ is_picked: true })),
    ])
    const { result } = renderIntent()
    await act(async () => {
      await result.current.runDrop(pickIntent)
    })
    expect(toastSpy).toHaveBeenCalledTimes(1)
    expect(toastSpy).toHaveBeenCalledWith({
      title: "Your shelves are full — sell something or unlock a shelf.",
      description:
        "Nothing was picked up — your brew stays ready in the cauldron.",
      type: "warning",
    })
    // The brew stays ready in the mixer, no layer opens, nothing is announced.
    expect(useGameStore.getState().layer).toEqual({ kind: "none" })
    expect(announceSpy).not.toHaveBeenCalled()

    await act(async () => {
      await result.current.runDrop(pickIntent)
    })
    expect(http.requests).toHaveLength(2)
    expect(toastSpy).toHaveBeenLastCalledWith({
      title: "Picked up 2 × Sunlit Tonic.",
      type: "success",
    })
  })

  it("404 → error toast in human copy and refreshes the pick-related queries", async () => {
    seedMixes(makeMix({ id: 501 }))
    client.setQueryData(qk.mixers, { mixers: [] })
    client.setQueryData(qk.inventory, { slots: [] })
    client.setQueryData(qk.profile, {
      id: 1,
      username: "Wren",
      balance: 0,
      xp: 0,
      level: 1,
    })
    http.stub.on("PATCH", "/mixer", () => reply.error(404, "mix not found"))
    const { result } = renderIntent()
    await act(async () => {
      await result.current.runDrop(pickIntent)
    })
    expect(toastSpy).toHaveBeenCalledWith({
      title: "That brew isn’t on the stove anymore.",
      description: "We refreshed your workshop to show what’s left.",
      type: "error",
    })
    expect(client.getQueryState(qk.mixes)?.isInvalidated).toBe(true)
    expect(client.getQueryState(qk.mixers)?.isInvalidated).toBe(true)
    expect(client.getQueryState(qk.inventory)?.isInvalidated).toBe(true)
    expect(client.getQueryState(qk.profile)?.isInvalidated).toBe(true)
  })

  it("network failure → offline copy with refetch (never a raw error)", async () => {
    seedMixes(makeMix({ id: 501 }))
    http.stub.on("PATCH", "/mixer", () => reply.networkError())
    const { result } = renderIntent()
    await act(async () => {
      await result.current.runDrop(pickIntent)
    })
    expect(toastSpy).toHaveBeenCalledWith({
      title: "The workshop is offline. We’ll reconnect when we can.",
      description:
        "We’re checking whether your brew was picked up before trying again.",
      type: "error",
    })
    expect(client.getQueryState(qk.mixes)?.isInvalidated).toBe(true)
  })

  it("unnamed response answering without a pick opens the naming layer (pick mode)", async () => {
    seedMixes(makeUnnamedMix({ id: 502 }))
    http.stub.on("PATCH", "/mixer", () =>
      reply.json(makePickResponse({ is_picked: false, is_new: true }))
    )
    const { result } = renderIntent()
    await act(async () => {
      await result.current.runDrop({
        ...pickIntent,
        mixId: 502,
        mixerId: 4,
        materialId: 0,
      })
    })
    expect(useGameStore.getState().layer).toEqual({
      kind: "name",
      mixId: 502,
      mode: "pick",
      invoker: "mixer-4",
    })
    expect(toastSpy).not.toHaveBeenCalled()
  })

  it("200 without a pick on a named mix → warning toast + refetch", async () => {
    seedMixes(makeMix({ id: 501 }))
    http.stub.on("PATCH", "/mixer", () =>
      reply.json(makePickResponse({ is_picked: false, is_new: false }))
    )
    const { result } = renderIntent()
    await act(async () => {
      await result.current.runDrop(pickIntent)
    })
    expect(toastSpy).toHaveBeenCalledWith({
      title: "Nothing was picked up yet.",
      description: "Your brew is still ready — try again in a moment.",
      type: "warning",
    })
    expect(client.getQueryState(qk.mixes)?.isInvalidated).toBe(true)
  })
})

describe("useDropIntent — defaults and keys", () => {
  it("uses the hub live region by default for fillDraft announcements", async () => {
    const heard: string[] = []
    const unsubscribe = subscribeAnnounce((message) => heard.push(message))
    const { result } = renderHook(() => useDropIntent(), { wrapper })
    await act(async () => {
      await result.current.runDrop(fillA)
    })
    unsubscribe()
    expect(heard).toEqual([
      "Glowmoss added to Mixer 2 as Ingredient A. Add a second ingredient.",
    ])
  })

  it("dropIntentKey identifies each intent kind stably", () => {
    expect(dropIntentKey(fillA)).toBe("fillDraft:2:101:11")
    expect(dropIntentKey(fillB)).toBe("fillDraft:2:102:12")
    expect(dropIntentKey(pickIntent)).toBe("pickResult:501")
    expect(
      dropIntentKey({
        kind: "nameResult",
        mixerId: 1,
        mixId: 501,
        mode: "pick",
        invoker: "mixer-1",
      })
    ).toBe("nameResult:501")
    expect(
      dropIntentKey({
        kind: "openSell",
        materialId: 101,
        slotIndex: 4,
        invoker: "shelf-1",
      })
    ).toBe("openSell:101:4")
  })
})
