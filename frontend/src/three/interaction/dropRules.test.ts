import { describe, expect, it } from "vitest"

import type { MixerSlot, MixerState, SlotItem } from "@/api/types"
import {
  FIXTURE_READY_AT,
  anEmptySlotItem,
  makeActiveMix,
  makeLockedMixerState,
  makeMarketExport,
  makeMix,
  makeOwnedMixerState,
  makeSlotItem,
  makeSlots,
  makeUnnamedMix,
} from "@/test/factories"

import type { DragSource, DropSnapshot, DropTargetId } from "./dropRules"
import {
  DROP_TARGET_IDS,
  canDrop,
  canFitSlots,
  isDropTargetId,
  isMixerDropTarget,
  mixerDropTarget,
  mixerInvoker,
  mixerSlotOfTarget,
  ownedQuantity,
  resolveDrop,
  shelfInvoker,
  validDropTargets,
} from "./dropRules"

const NOW = Date.parse(FIXTURE_READY_AT)
const WRONG = "That doesn\u2019t go there."

// makeSlots(10, 2): slot 1 = material 101 "Glowing Dust" ×4, slot 2 = material 102 "Fizzy Tonic" ×7, 8 empty.
const BASE_MIXERS: MixerState[] = [
  makeOwnedMixerState(1),
  makeLockedMixerState(2),
  makeLockedMixerState(3),
  makeLockedMixerState(4),
]

function snap(o: Partial<DropSnapshot> = {}): DropSnapshot {
  return {
    slots: makeSlots(10, 2),
    mixers: BASE_MIXERS,
    mixes: [],
    market: makeMarketExport(),
    drafts: {},
    selection: null,
    now: NOW,
    ...o,
  }
}

function withMixer(
  slot: MixerSlot,
  patch: Partial<MixerState>,
  o: Partial<DropSnapshot> = {}
): DropSnapshot {
  return snap({
    mixers: BASE_MIXERS.map((m) => (m.slot === slot ? { ...m, ...patch } : m)),
    ...o,
  })
}

type SlotSrc = Extract<DragSource, { kind: "slot" }>
type ResultSrc = Extract<DragSource, { kind: "result" }>
const slot = (o: Partial<SlotSrc> = {}): DragSource => ({
  kind: "slot",
  slotIndex: 1,
  materialId: 101,
  ...o,
})
const result = (o: Partial<ResultSrc> = {}): DragSource => ({
  kind: "result",
  mixerId: 1,
  mixId: 501,
  materialId: 201,
  isNew: false,
  ...o,
})
const readyActive = (mixId = 501) => ({
  active_mix: makeActiveMix({ mix_id: mixId, status: "ready" as const }),
})
const mixingActive = (mixId = 501) => ({
  active_mix: makeActiveMix({
    mix_id: mixId,
    status: "mixing" as const,
    remaining_seconds: 20,
  }),
})
const namedMix = makeMix({ id: 501, mixer_id: 1, material_id: 201, amount: 2 })
const unnamedMix = makeUnnamedMix({ id: 502, mixer_id: 1, amount: 2 })

describe("dropRules — full source × target matrix (§8.2)", () => {
  it("slot → idle owned mixer-1 fills well A (intent, patch, invoker, copy)", () => {
    expect(canDrop(slot(), "mixer-1", snap())).toEqual({
      ok: true,
      intent: {
        kind: "fillDraft",
        mixerId: 1,
        materialId: 101,
        slotIndex: 1,
        well: "a",
        draftPatch: { a: 101 },
        invoker: "shelf-1",
        announce:
          "Glowing Dust added to Mixer 1 as Ingredient A. Add a second ingredient.",
      },
    })
  })

  it.each([
    ["mixer-2", 2, 800],
    ["mixer-3", 3, 1600],
    ["mixer-4", 4, 3200],
  ] as const)("slot → locked %s rejects with price copy", (target, n, cost) => {
    const reason = `Mixer ${n} is locked \u2014 unlock it for ${cost} coins.`
    expect(canDrop(slot(), target, snap())).toEqual({
      ok: false,
      code: "mixer_locked",
      reason,
      message: reason,
    })
  })

  it("slot → stall always opens Sell prefilled (full stall handled inline)", () => {
    const market = makeMarketExport({
      market_slots_used: 10,
      market_slots_total: 10,
    })
    expect(
      canDrop(
        slot({ slotIndex: 2, materialId: 102 }),
        "stall",
        snap({ market })
      )
    ).toEqual({
      ok: true,
      intent: {
        kind: "openSell",
        materialId: 102,
        slotIndex: 2,
        invoker: "shelf-1",
      },
    })
  })

  it("never-allowed pairs, unknown targets and missing mixer state", () => {
    const pairs: [DragSource, DropTargetId][] = [
      [slot(), "shelves"],
      [result(), "mixer-1"],
      [result(), "mixer-2"],
      [result(), "mixer-3"],
      [result(), "mixer-4"],
      [result(), "stall"],
      [slot(), "chest" as DropTargetId],
      [result(), "inventory" as DropTargetId],
      [{ kind: "ghost" } as unknown as DragSource, "mixer-1"],
    ]
    for (const [source, target] of pairs) {
      expect(canDrop(source, target, snap())).toEqual({
        ok: false,
        code: "invalid_target",
        reason: WRONG,
        message: WRONG,
      })
    }
    expect(DROP_TARGET_IDS.every(isDropTargetId)).toBe(true)
    expect(isDropTargetId("nope")).toBe(false)
    expect(canDrop(slot(), "mixer-1", snap({ mixers: [] }))).toMatchObject({
      ok: false,
      code: "invalid_target",
    })
  })

  it("result → shelves picks a ready named brew", () => {
    expect(
      canDrop(
        result(),
        "shelves",
        withMixer(1, readyActive(), { mixes: [namedMix] })
      )
    ).toEqual({
      ok: true,
      intent: {
        kind: "pickResult",
        mixerId: 1,
        mixId: 501,
        materialId: 201,
        amount: 2,
      },
    })
  })
})

describe("dropRules — mixer state and draft wells", () => {
  it("mixing and locally finishing are busy; ready asks to collect first", () => {
    const busy = withMixer(1, mixingActive())
    expect(canDrop(slot(), "mixer-1", busy)).toMatchObject({
      ok: false,
      code: "mixer_busy",
      reason: "That cauldron is busy.",
    })
    // Past ready_at locally but server still "mixing" (FINISHING…) → still busy.
    expect(
      canDrop(slot(), "mixer-1", { ...busy, now: NOW + 60_000 })
    ).toMatchObject({ ok: false, code: "mixer_busy" })
    const ready = withMixer(1, readyActive(), { mixes: [namedMix, unnamedMix] })
    expect(canDrop(slot(), "mixer-1", ready)).toMatchObject({
      ok: false,
      code: "mixer_ready",
      reason: "Collect the ready brew first.",
    })
  })

  it("fills well B when A is set; rejects when both wells are full", () => {
    const s = snap({ drafts: { 1: { a: 101, b: null, amount: 1 } } })
    expect(
      canDrop(slot({ slotIndex: 2, materialId: 102 }), "mixer-1", s)
    ).toMatchObject({
      ok: true,
      intent: {
        kind: "fillDraft",
        well: "b",
        materialId: 102,
        draftPatch: { b: 102 },
        announce:
          "Fizzy Tonic added to Mixer 1 as Ingredient B. Ready to start mixing.",
      },
    })
    expect(
      canDrop(
        slot(),
        "mixer-1",
        snap({ drafts: { 1: { a: 101, b: 102, amount: 1 } } })
      )
    ).toMatchObject({
      ok: false,
      code: "wells_full",
      reason: "Both wells are full. Remove one first.",
    })
  })

  it("allows the same ingredient twice when 2 × amount is owned", () => {
    const s = snap({ drafts: { 1: { a: 101, b: null, amount: 2 } } })
    expect(canDrop(slot(), "mixer-1", s)).toMatchObject({
      ok: true,
      intent: { kind: "fillDraft", well: "b", draftPatch: { b: 101 } },
    })
  })

  it("rejects the second identical well when stock cannot cover 2 × amount", () => {
    const slots = [
      makeSlotItem({ slot_index: 1, material_id: 101, amount: 1 }),
      ...makeSlots(9, 0),
    ]
    const s = snap({ slots, drafts: { 1: { a: 101, b: null, amount: 1 } } })
    expect(canDrop(slot(), "mixer-1", s)).toEqual({
      ok: false,
      code: "insufficient_stock",
      reason: "Using Glowing Dust twice needs 2 \u2014 you only have 1.",
      message: "Using Glowing Dust twice needs 2 \u2014 you only have 1.",
    })
  })

  it("scales the stock check by draft amount and aggregates across slots", () => {
    const spread: SlotItem[] = [
      makeSlotItem({ slot_index: 1, material_id: 101, amount: 2 }),
      makeSlotItem({ slot_index: 2, material_id: 101, amount: 4 }),
      ...makeSlots(8, 0),
    ]
    // A = 101 @ amount 3 → B = 101 needs 6; two slots hold exactly 6.
    expect(
      canDrop(
        slot(),
        "mixer-1",
        snap({ slots: spread, drafts: { 1: { a: 101, b: null, amount: 3 } } })
      ).ok
    ).toBe(true)
    // A = 102 @ amount 5, drop 101 (owned 4) → single-well shortfall.
    expect(
      canDrop(
        slot(),
        "mixer-1",
        snap({ drafts: { 1: { a: 102, b: null, amount: 5 } } })
      )
    ).toMatchObject({
      ok: false,
      code: "insufficient_stock",
      reason: "You only have 4 of Glowing Dust \u2014 this needs 5.",
    })
  })

  it("fails closed on stale sources (inventory refetched mid-drag)", () => {
    for (const source of [
      slot({ slotIndex: 9 }),
      slot({ materialId: 102 }),
      slot({ slotIndex: 0 }),
    ]) {
      expect(canDrop(source, "mixer-1", snap())).toMatchObject({
        ok: false,
        code: "stale_source",
      })
      expect(canDrop(source, "stall", snap())).toMatchObject({
        ok: false,
        code: "stale_source",
      })
    }
  })

  it("supports unlocked mixers 2–4 and the no-price locked fallback", () => {
    const unlocked = withMixer(3, { owned: true, purchase_cost: null })
    expect(canDrop(slot(), "mixer-3", unlocked)).toMatchObject({
      ok: true,
      intent: { kind: "fillDraft", mixerId: 3, materialId: 101, well: "a" },
    })
    expect(
      canDrop(slot(), "mixer-2", withMixer(2, { purchase_cost: null }))
    ).toMatchObject({
      ok: false,
      code: "mixer_locked",
      reason: "Mixer 2 is locked.",
    })
  })
})

describe("dropRules — result → shelves readiness & capacity", () => {
  it("unnamed results open naming (mode pick) and need an empty slot", () => {
    const ready = withMixer(1, readyActive(502), { mixes: [unnamedMix] })
    const src = result({ mixId: 502, materialId: null, isNew: true })
    expect(canDrop(src, "shelves", ready)).toEqual({
      ok: true,
      intent: {
        kind: "nameResult",
        mixerId: 1,
        mixId: 502,
        mode: "pick",
        invoker: "mixer-1",
      },
    })
    // All 10 slots full (even with partials) → an unnamed result cannot land.
    expect(
      canDrop(src, "shelves", { ...ready, slots: makeSlots(10, 10) })
    ).toMatchObject({
      ok: false,
      code: "shelves_full",
      reason: "Your shelves are full \u2014 sell something or unlock a shelf.",
    })
  })

  it("named results use partial matching slots, then empty slots; overfull never absorbs", () => {
    const ready = withMixer(1, readyActive(), { mixes: [namedMix] })
    const slots = makeSlots(10, 10)
    slots[9] = makeSlotItem({
      slot_index: 10,
      material_id: 201,
      material_name: "Sunlit Tonic",
      amount: 6,
    })
    expect(canDrop(result(), "shelves", { ...ready, slots }).ok).toBe(true)
    slots[9] = makeSlotItem({
      slot_index: 10,
      material_id: 201,
      amount: 12,
      capacity: 10,
      is_legacy_overfull: true,
    })
    expect(canDrop(result(), "shelves", { ...ready, slots })).toMatchObject({
      ok: false,
      code: "shelves_full",
    })
    const withEmpty = [
      ...slots.slice(0, 9),
      anEmptySlotItem({ slot_index: 10 }),
    ]
    expect(
      canDrop(result(), "shelves", { ...ready, slots: withEmpty }).ok
    ).toBe(true)
  })

  it("rejects results that are mixing, mismatched or missing from mixes", () => {
    const mixing = withMixer(1, mixingActive(), { mixes: [namedMix] })
    expect(canDrop(result(), "shelves", mixing)).toMatchObject({
      ok: false,
      code: "mix_not_ready",
      reason: "That brew isn\u2019t ready yet.",
    })
    // Clock past ready_at while the server is still mixing → not ready.
    expect(
      canDrop(result(), "shelves", { ...mixing, now: NOW + 60_000 }).ok
    ).toBe(false)
    // active_mix points at another mix → not ready.
    expect(
      canDrop(
        result(),
        "shelves",
        withMixer(1, readyActive(999), { mixes: [namedMix] })
      )
    ).toMatchObject({
      ok: false,
      code: "mix_not_ready",
    })
    // Mix record missing (mixes query lagging) → fail closed.
    expect(
      canDrop(result(), "shelves", withMixer(1, readyActive()))
    ).toMatchObject({ ok: false, code: "mix_not_ready" })
  })

  it("legacy mixes (mixer_id null) are ready once ready_at has passed", () => {
    const legacy = makeMix({
      id: 503,
      mixer_id: null,
      material_id: 201,
      ready_at: FIXTURE_READY_AT,
    })
    const src = result({ mixId: 503 })
    expect(
      canDrop(src, "shelves", snap({ mixes: [legacy], now: NOW - 1 }))
    ).toMatchObject({ ok: false, code: "mix_not_ready" })
    expect(
      canDrop(src, "shelves", snap({ mixes: [legacy], now: NOW }))
    ).toMatchObject({
      ok: true,
      intent: { kind: "pickResult", mixId: 503 },
    })
    // Unparseable ready_at falls back to remaining_seconds.
    const fallback = makeMix({
      id: 503,
      mixer_id: null,
      ready_at: "not-a-date",
      remaining_seconds: 0,
    })
    expect(canDrop(src, "shelves", snap({ mixes: [fallback] })).ok).toBe(true)
  })

  it("canFitSlots / ownedQuantity mirror the server slot rule", () => {
    const slots = [
      anEmptySlotItem({ slot_index: 1, capacity: 10 }),
      makeSlotItem({
        slot_index: 2,
        material_id: 101,
        amount: 9,
        capacity: 10,
      }),
    ]
    expect(canFitSlots(slots, null, 10)).toBe(true) // NEW → one empty slot
    expect(canFitSlots(slots, null, 11)).toBe(false)
    expect(canFitSlots(slots, 101, 1)).toBe(true) // partial alone
    expect(canFitSlots(slots, 101, 2)).toBe(true) // partial + empty
    expect(canFitSlots(makeSlots(10, 10), null, 1)).toBe(false)
    expect(canFitSlots(slots, 101, 0)).toBe(false)
    expect(canFitSlots(slots, 101, Number.NaN)).toBe(false)
    expect(ownedQuantity(makeSlots(10, 2), 101)).toBe(4)
    expect(ownedQuantity(makeSlots(10, 2), 999)).toBe(0)
  })
})

describe("dropRules — ids, invokers and helpers", () => {
  it("derives mixer targets, invokers and aliases deterministically", () => {
    expect(isMixerDropTarget("mixer-4")).toBe(true)
    expect(isMixerDropTarget("stall")).toBe(false)
    expect(mixerSlotOfTarget("mixer-3")).toBe(3)
    expect(mixerSlotOfTarget("shelves")).toBeNull()
    expect(mixerDropTarget(2)).toBe("mixer-2")
    expect([
      shelfInvoker(1),
      shelfInvoker(11),
      shelfInvoker(25),
      shelfInvoker(31),
      shelfInvoker(40),
    ]).toEqual([
      "shelf-1",
      "shelf-2",
      "shelf-3",
      "shelf-4",
      "shelf-4",
    ])
    // Legacy slots above 40 clamp to the last standard shelf invoker.
    expect(shelfInvoker(45)).toBe("shelf-4")
    expect([mixerInvoker(4), mixerInvoker(0)]).toEqual(["mixer-4", "mixer-1"])
  })

  it("validDropTargets lists allowed targets only; resolveDrop === canDrop", () => {
    const s = snap()
    expect(validDropTargets(slot(), s)).toEqual(["stall", "mixer-1"])
    expect(resolveDrop(slot(), "mixer-1", s)).toEqual(
      canDrop(slot(), "mixer-1", s)
    )
    expect(resolveDrop(slot(), "mixer-1", s)).toEqual(
      resolveDrop(slot(), "mixer-1", s)
    )
    const ready = withMixer(1, readyActive(), { mixes: [namedMix] })
    expect(validDropTargets(result(), ready)).toEqual(["shelves"])
    expect(
      validDropTargets(result(), { ...ready, slots: makeSlots(10, 10) })
    ).toEqual([])
  })
})
