import type { ReactNode } from "react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, renderHook, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { ApiError, NetworkError } from "@/api/errors"
import type { Mix, MixerState, SlotItem } from "@/api/types"
import { useAuthStore } from "@/stores/auth.store"
import { resetGameStore, useGameStore } from "@/stores/game.store"
import {
  anEmptySlotItem,
  makeActiveMix,
  makeInventoryExport,
  makeLockedMixerState,
  makeMix,
  makeOwnedMixerState,
  makeSlotItem,
} from "@/test/factories"
import { installFetchStub, reply } from "@/test/fetchStub"
import type { InstalledFetchStub } from "@/test/fetchStub"
import {
  aggregateMixMaterials,
  computeMixAvailability,
  describeStartMixError,
  useMixDraft,
} from "./useMixDraft"

const toastSpy = vi.hoisted(() => vi.fn())
vi.mock("@/components/ui/use-toast", () => ({
  useToast: () => ({ toast: toastSpy, dismiss: vi.fn() }),
}))

let http: InstalledFetchStub
let client: QueryClient

/** Glowmoss 3 + 4 = 7 across two slots, Dewroot 5, Amber Sand 2 (favorite). */
function fixtureSlots(): SlotItem[] {
  return [
    makeSlotItem({ slot_index: 1, material_id: 101, material_name: "Glowmoss", amount: 3 }),
    makeSlotItem({ slot_index: 2, material_id: 102, material_name: "Dewroot", amount: 5 }),
    makeSlotItem({ slot_index: 3, material_id: 101, material_name: "Glowmoss", amount: 4 }),
    makeSlotItem({ slot_index: 4, material_id: 103, material_name: "Amber Sand", amount: 2, favorite: true }),
    ...Array.from({ length: 6 }, (_, i) => anEmptySlotItem({ slot_index: i + 5 })),
  ]
}

function mixerRows(activeMix: MixerState["active_mix"] = null): MixerState[] {
  return [
    makeOwnedMixerState(1, { mixer_id: 11, active_mix: activeMix }),
    makeLockedMixerState(2),
    makeLockedMixerState(3),
    makeLockedMixerState(4),
  ]
}

function stubCore(mixers: MixerState[] = mixerRows()): void {
  http.stub.on("GET", "/mixers", () => reply.json({ mixers }))
  http.stub.on("GET", "/inventory/export", reply.json(makeInventoryExport({ slots: fixtureSlots() })))
  http.stub.on("GET", "/mixer", reply.json({ mixes: [] }))
}

function wrapperFor(queryClient: QueryClient) {
  return function Wrapper({ children }: { children: ReactNode }) {
    return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  }
}

async function renderReadyDraft(slot: 1 | 2 | 3 | 4 = 1) {
  const view = renderHook(() => useMixDraft(slot), { wrapper: wrapperFor(client) })
  await waitFor(() => {
    expect(view.result.current.materials).toHaveLength(3)
    expect(view.result.current.mixer).not.toBeNull()
  })
  return view
}

/** Seeds the game-store draft directly (the hook's own setters are tested separately). */
function seedDraft(draft: { a: number | null; b: number | null; amount: number }): void {
  act(() => {
    useGameStore.getState().setDraft(1, draft)
  })
}

beforeEach(() => {
  toastSpy.mockReset()
  http = installFetchStub()
  client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { retry: 0 } },
  })
  useAuthStore.setState({ token: "test-token", userId: 7 })
  resetGameStore()
})

afterEach(() => {
  http.restore()
  client.clear()
  useAuthStore.getState().logout()
  resetGameStore()
})

describe("computeMixAvailability", () => {
  const available = new Map<number, number>([
    [101, 7],
    [102, 3],
    [103, 50],
  ])
  const names = new Map<number, string>([
    [101, "Glowmoss"],
    [102, "Dewroot"],
    [103, "Amber Sand"],
  ])
  const nameOf = (id: number) => names.get(id)

  it("asks for both ingredients before allowing a start", () => {
    const empty = computeMixAvailability({ aId: null, bId: null, amount: 1, available, nameOf })
    expect(empty).toMatchObject({
      canStart: false,
      maxMix: 0,
      disabledReason: "Add your first ingredient.",
      usageLine: null,
    })

    const onlyA = computeMixAvailability({ aId: 101, bId: null, amount: 1, available, nameOf })
    expect(onlyA).toMatchObject({
      canStart: false,
      maxMix: 0,
      haveA: 7,
      disabledReason: "Add a second ingredient.",
      usageLine: null,
    })
  })

  it("computes maxMix = min(10, haveA, haveB) and the usage line for two ingredients", () => {
    const result = computeMixAvailability({ aId: 101, bId: 102, amount: 2, available, nameOf })
    expect(result).toMatchObject({
      sameIngredient: false,
      haveA: 7,
      haveB: 3,
      maxMix: 3,
      amount: 2,
      canStart: true,
      disabledReason: null,
      shortfall: null,
      usageLine: "Uses 2 × Glowmoss and 2 × Dewroot",
    })
    expect(result.usage).toEqual([
      { materialId: 101, name: "Glowmoss", qty: 2 },
      { materialId: 102, name: "Dewroot", qty: 2 },
    ])
  })

  it("disables Start with 'You only have N of …' when the amount exceeds maxMix", () => {
    const result = computeMixAvailability({ aId: 101, bId: 102, amount: 4, available, nameOf })
    expect(result.canStart).toBe(false)
    expect(result.maxMix).toBe(3)
    expect(result.disabledReason).toBe("You only have 3 of Dewroot.")
    expect(result.shortfall).toEqual({ materialId: 102, name: "Dewroot", have: 3, need: 4 })
    expect(result.usageLine).toBe("Uses 4 × Glowmoss and 4 × Dewroot")
  })

  it("requires 2 × amount when the same ingredient fills both wells", () => {
    const ok = computeMixAvailability({ aId: 101, bId: 101, amount: 3, available, nameOf })
    expect(ok).toMatchObject({
      sameIngredient: true,
      maxMix: 3,
      canStart: true,
      usageLine: "Uses 6 × Glowmoss",
    })
    expect(ok.usage).toEqual([{ materialId: 101, name: "Glowmoss", qty: 6 }])

    const tooBig = computeMixAvailability({ aId: 101, bId: 101, amount: 4, available, nameOf })
    expect(tooBig).toMatchObject({
      canStart: false,
      maxMix: 3,
      disabledReason: "You only have 7 of Glowmoss.",
      shortfall: { materialId: 101, name: "Glowmoss", have: 7, need: 8 },
    })
  })

  it("caps maxMix at 10, clamps amounts to 1..10 and handles unknown ids", () => {
    const huge = computeMixAvailability({ aId: 103, bId: 103, amount: 99, available, nameOf })
    expect(huge.maxMix).toBe(10)
    expect(huge.amount).toBe(10)
    expect(huge.canStart).toBe(true)

    const clampedLow = computeMixAvailability({ aId: 101, bId: 102, amount: 0, available, nameOf })
    expect(clampedLow.amount).toBe(1)
    expect(clampedLow.canStart).toBe(true)

    const unknown = computeMixAvailability({ aId: 999, bId: 102, amount: 1, available, nameOf })
    expect(unknown).toMatchObject({
      canStart: false,
      maxMix: 0,
      haveA: 0,
      disabledReason: "You only have 0 of that ingredient.",
    })
  })
})

describe("aggregateMixMaterials", () => {
  it("sums matching slots, skips empties and sorts favorites first then name", () => {
    const materials = aggregateMixMaterials(fixtureSlots())
    expect(materials.map((m) => [m.name, m.amount, m.favorite])).toEqual([
      ["Amber Sand", 2, true],
      ["Dewroot", 5, false],
      ["Glowmoss", 7, false],
    ])
    expect(aggregateMixMaterials(null)).toEqual([])
  })

  it("keeps a favorite flag found on any slot of the material", () => {
    const slots = [
      makeSlotItem({ slot_index: 1, material_id: 101, material_name: "Glowmoss", amount: 1, favorite: false }),
      makeSlotItem({ slot_index: 2, material_id: 101, material_name: "Glowmoss", amount: 2, favorite: true }),
    ]
    expect(aggregateMixMaterials(slots)).toEqual([
      expect.objectContaining({ id: 101, amount: 3, favorite: true }),
    ])
  })
})

describe("describeStartMixError", () => {
  it("maps server errors to canonical copy + refetches (never raw codes)", () => {
    expect(describeStartMixError(new ApiError(409, "insufficient items"))).toMatchObject({
      title: "You don't have enough of that ingredient for this mix.",
      refetch: ["inventory"],
      unknown: false,
    })
    expect(describeStartMixError(new ApiError(409, "mixer busy"))).toMatchObject({
      title: "Finish or collect the current brew first.",
      refetch: ["mixers"],
    })
    expect(describeStartMixError(new ApiError(409, "no idle mixer")).title).toBe(
      "That cauldron is busy right now."
    )
    expect(describeStartMixError(new ApiError(404, "mixer not found"))).toMatchObject({
      title: "That cauldron isn't yours anymore.",
      refetch: ["mixers"],
    })
    expect(describeStartMixError(new ApiError(400, "invalid mix amount")).title).toBe(
      "Choose an amount from 1 to 10."
    )
    expect(describeStartMixError(new ApiError(403, "forbidden")).title).toBe(
      "That belongs to another alchemist's workshop."
    )
    expect(describeStartMixError(new ApiError(500, "boom"))).toMatchObject({
      title: "The workshop lamp flickered. Nothing was lost — try again.",
      unknown: false,
      refetch: ["mixers", "mixes", "inventory"],
    })
  })

  it("marks network failures as unknown outcomes", () => {
    expect(describeStartMixError(new NetworkError("network"))).toEqual({
      title: "The workshop is offline. We'll reconnect when we can.",
      unknown: true,
      refetch: ["mixers", "mixes", "inventory"],
    })
  })
})

describe("useMixDraft", () => {
  it("derives materials and availability from the store draft and inventory", async () => {
    stubCore()
    const { result } = await renderReadyDraft()

    expect(result.current.materials.map((m) => [m.name, m.amount])).toEqual([
      ["Amber Sand", 2],
      ["Dewroot", 5],
      ["Glowmoss", 7],
    ])
    expect(result.current).toMatchObject({
      amount: 1,
      maxMix: 0,
      canStart: false,
      disabledReason: "Add your first ingredient.",
      sameIngredient: false,
      pending: false,
      error: null,
    })
    expect(result.current.mixer?.mixer_id).toBe(11)
  })

  it("selects wells (A then B), computes max/usage and clears wells + draft", async () => {
    stubCore()
    const { result } = await renderReadyDraft()

    act(() => {
      expect(result.current.selectIngredient(101)).toBe("a")
    })
    expect(result.current.materialA?.name).toBe("Glowmoss")
    expect(result.current.disabledReason).toBe("Add a second ingredient.")

    act(() => {
      expect(result.current.selectIngredient(102)).toBe("b")
    })
    expect(result.current).toMatchObject({
      maxMix: 5,
      sameIngredient: false,
      canStart: true,
      disabledReason: null,
      usageLine: "Uses 1 × Glowmoss and 1 × Dewroot",
    })
    // Both wells full: an untargeted select is a no-op, an explicit well replaces.
    act(() => {
      expect(result.current.selectIngredient(103)).toBeNull()
      expect(result.current.selectIngredient(103, "b")).toBe("b")
    })
    expect(result.current.materialB?.name).toBe("Amber Sand")
    expect(result.current.maxMix).toBe(2)

    act(() => result.current.setAmount(3))
    expect(result.current).toMatchObject({
      amount: 3,
      canStart: false,
      disabledReason: "You only have 2 of Amber Sand.",
    })
    act(() => result.current.setMax())
    expect(result.current).toMatchObject({ amount: 2, canStart: true })

    act(() => result.current.clearWell("b"))
    expect(result.current.materialB).toBeNull()
    expect(result.current.disabledReason).toBe("Add a second ingredient.")

    act(() => result.current.clearDraft())
    expect(useGameStore.getState().drafts[1]).toBeUndefined()
    expect(result.current).toMatchObject({
      amount: 1,
      canStart: false,
      disabledReason: "Add your first ingredient.",
    })
  })

  it("uses the same-ingredient 2× rule when both wells hold one material", async () => {
    stubCore()
    const { result } = await renderReadyDraft()

    act(() => {
      result.current.selectIngredient(101, "a")
      result.current.selectIngredient(101, "b")
    })
    expect(result.current).toMatchObject({
      sameIngredient: true,
      maxMix: 3,
      canStart: true,
      usageLine: "Uses 2 × Glowmoss",
    })

    act(() => result.current.setAmount(4))
    expect(result.current).toMatchObject({
      canStart: false,
      disabledReason: "You only have 7 of Glowmoss.",
      usageLine: "Uses 8 × Glowmoss",
    })

    act(() => result.current.setMax())
    expect(result.current).toMatchObject({
      amount: 3,
      canStart: true,
      usageLine: "Uses 6 × Glowmoss",
    })
  })

  it("blocks a locked or busy mixer with a visible reason", async () => {
    stubCore(mixerRows(makeActiveMix({ mix_id: 700, status: "mixing", remaining_seconds: 20 })))
    const busy = await renderReadyDraft()
    seedDraft({ a: 101, b: 102, amount: 1 })
    expect(busy.result.current).toMatchObject({
      canStart: false,
      disabledReason: "Finish or collect the current brew first.",
    })
    await act(async () => {
      expect(await busy.result.current.start()).toBeNull()
    })
    expect(http.stub.calls("POST", "/mixer")).toHaveLength(0)
    busy.unmount()

    http.stub.reset()
    stubCore(mixerRows())
    const locked = renderHook(() => useMixDraft(2), { wrapper: wrapperFor(client) })
    await waitFor(() => expect(locked.result.current.mixer).not.toBeNull())
    seedDraft({ a: 101, b: 102, amount: 1 })
    expect(locked.result.current).toMatchObject({
      canStart: false,
      disabledReason: "Mixer 2 is locked — unlock it first.",
    })
  })

  it("starts the mix with a normalized body, clears the draft and toasts", async () => {
    stubCore()
    const started = makeMix({ id: 601, mixer_id: 11, remaining_seconds: 30 })
    http.stub.on("POST", "/mixer", reply.json(started))
    const { result } = await renderReadyDraft()
    seedDraft({ a: 102, b: 101, amount: 2 })

    let mix: Mix | null = null
    await act(async () => {
      mix = await result.current.start()
    })

    expect(mix).toEqual(started)
    const posts = http.stub.calls("POST", "/mixer")
    expect(posts).toHaveLength(1)
    expect(posts[0].json).toEqual({
      first_ingredient_id: 101,
      second_ingredient_id: 102,
      amount: 2,
      mixer_id: 11,
    })
    expect(useGameStore.getState().drafts[1]).toBeUndefined()
    expect(toastSpy).toHaveBeenCalledWith({ title: "Mixer 1 is brewing.", type: "success" })
    expect(result.current.error).toBeNull()
    expect(result.current.pending).toBe(false)
  })

  it("guards against double submits while a start is in flight", async () => {
    stubCore()
    const started = makeMix({ id: 601, mixer_id: 11, remaining_seconds: 30 })
    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    http.stub.on("POST", "/mixer", async () => {
      await gate
      return reply.json(started)
    })
    const { result } = await renderReadyDraft()
    seedDraft({ a: 101, b: 102, amount: 1 })

    let first!: Promise<Mix | null>
    let second!: Promise<Mix | null>
    await act(async () => {
      first = result.current.start()
      second = result.current.start()
      release()
      await Promise.all([first, second])
    })

    expect(await first).toEqual(started)
    expect(await second).toBeNull()
    expect(http.stub.calls("POST", "/mixer")).toHaveLength(1)
    expect(toastSpy).toHaveBeenCalledTimes(1)
  })

  it("keeps the draft, refetches inventory and maps 409 insufficient items", async () => {
    stubCore()
    http.stub.on("POST", "/mixer", reply.error(409, "insufficient items"))
    const { result } = await renderReadyDraft()
    seedDraft({ a: 101, b: 102, amount: 5 })
    const inventoryCallsBefore = http.stub.calls("GET", "/inventory/export").length

    await act(async () => {
      expect(await result.current.start()).toBeNull()
    })

    expect(result.current.error).toMatchObject({
      title: "You don't have enough of that ingredient for this mix.",
      unknown: false,
    })
    expect(http.stub.calls("GET", "/inventory/export").length).toBeGreaterThan(inventoryCallsBefore)
    expect(useGameStore.getState().drafts[1]).toMatchObject({ a: 101, b: 102, amount: 5 })
    expect(result.current.pending).toBe(false)
    expect(result.current.canStart).toBe(true)

    act(() => result.current.setAmount(4))
    expect(result.current.error).toBeNull()
  })

  it("resolves an unknown outcome from fresh server state when the brew did start", async () => {
    let brewing = false
    http.stub.on("GET", "/mixers", () =>
      reply.json({
        mixers: mixerRows(
          brewing
            ? makeActiveMix({ mix_id: 601, status: "mixing", remaining_seconds: 30 })
            : null
        ),
      })
    )
    http.stub.on("GET", "/inventory/export", reply.json(makeInventoryExport({ slots: fixtureSlots() })))
    http.stub.on("GET", "/mixer", reply.json({ mixes: [] }))
    http.stub.on("POST", "/mixer", () => {
      brewing = true
      return reply.networkError()
    })
    const { result } = await renderReadyDraft()
    seedDraft({ a: 101, b: 102, amount: 1 })
    const mixerCallsBefore = http.stub.calls("GET", "/mixers").length

    await act(async () => {
      expect(await result.current.start()).toBeNull()
    })

    expect(http.stub.calls("GET", "/mixers").length).toBeGreaterThan(mixerCallsBefore)
    expect(http.stub.calls("GET", "/inventory/export").length).toBeGreaterThan(1)
    expect(http.stub.calls("POST", "/mixer")).toHaveLength(1)
    expect(useGameStore.getState().drafts[1]).toBeUndefined()
    expect(result.current.error).toBeNull()
    expect(toastSpy).toHaveBeenCalledWith({ title: "Mixer 1 is brewing.", type: "success" })
  })

  it("keeps the draft and shows the offline copy when an unknown outcome did not start", async () => {
    stubCore()
    http.stub.on("POST", "/mixer", reply.networkError())
    const { result } = await renderReadyDraft()
    seedDraft({ a: 101, b: 102, amount: 1 })

    await act(async () => {
      expect(await result.current.start()).toBeNull()
    })

    expect(result.current.error).toEqual({
      title: "The workshop is offline. We'll reconnect when we can.",
      unknown: true,
      refetch: ["mixers", "mixes", "inventory"],
    })
    expect(useGameStore.getState().drafts[1]).toMatchObject({ a: 101, b: 102, amount: 1 })
    expect(http.stub.calls("GET", "/mixers").length).toBeGreaterThanOrEqual(2)
    expect(http.stub.calls("POST", "/mixer")).toHaveLength(1)
    expect(result.current.pending).toBe(false)
  })
})
