import { describe, expect, it } from "vitest"

import type { InventoryExport, MarketExport, MixerState } from "@/api/types"
import {
  anEmptySlotItem,
  makeActiveMix,
  makeInventoryExport,
  makeLockedMixerState,
  makeMarketExport,
  makeMix,
  makeMixersResponse,
  makeOwnedMixerState,
  makeSlotItem,
  makeUnnamedMix,
} from "@/test/factories"
import { mixerResultAnchor } from "@/three/hearthLayout"
import { slotWorldPosition } from "@/three/interaction/dragGeometry"
import { canDrop, type DropSnapshot } from "@/three/interaction/dropRules"

import {
  EMPTY_MARKET,
  buildDragChips,
  buildDropSnapshot,
  clampMixerSlot,
  clickLayerForSource,
  describeDragSource,
  dragStartAnnouncement,
  ghostFromChip,
  resultChipId,
  slotChipId,
  sourceSpokenLabel,
  type ResultDragChip,
  type SlotDragChip,
} from "./dragModel"

function slot(
  slotIndex: number,
  materialId: number | null,
  extra: Partial<ReturnType<typeof makeSlotItem>> = {}
) {
  if (materialId === null) return anEmptySlotItem({ slot_index: slotIndex })
  return makeSlotItem({
    slot_index: slotIndex,
    material_id: materialId,
    material_name: `Mat ${materialId}`,
    amount: 3,
    capacity: 10,
    material_type: "solid",
    material_logo: null,
    ...extra,
  })
}

function inventory(
  slots: ReturnType<typeof slot>[],
  slotsTotal = 10,
  nextShelfCost: number | null = slotsTotal === 10
    ? 300
    : slotsTotal === 20
      ? 600
      : null
): InventoryExport {
  return makeInventoryExport({
    slots,
    slots_total: slotsTotal,
    next_shelf_cost: nextShelfCost,
  })
}

function mixersWith(
  overrides: Partial<Record<1 | 2 | 3 | 4, Partial<MixerState>>> = {}
) {
  const base: MixerState[] = [
    makeOwnedMixerState(1, overrides[1]),
    makeLockedMixerState(2, overrides[2]),
    makeLockedMixerState(3, overrides[3]),
    makeLockedMixerState(4, overrides[4]),
  ]
  return makeMixersResponse({ mixers: base })
}

const market: MarketExport = makeMarketExport()

describe("dragModel — chips", () => {
  it("creates slot chips only for filled slots in owned shelf sections", () => {
    const inv = inventory(
      [
        slot(1, 101, {
          material_name: "Glowmoss",
          amount: 4,
          material_type: "solid",
        }),
        slot(2, null),
        slot(3, 102, {
          material_name: "Dewroot",
          amount: 2,
          material_type: "",
        }),
        slot(11, 103), // Shelf 2 is locked in a 10-slot inventory → not rendered
        slot(0, 104), // invalid slot index
      ],
      10
    )
    const chips = buildDragChips({ inventory: inv, mixers: null, mixes: null })
    expect(chips.map((chip) => chip.id)).toEqual(["slot-1", "slot-3"])
    const first = chips[0] as SlotDragChip
    expect(first.kind).toBe("slot")
    expect(first.section).toBe(1)
    expect(first.source).toEqual({
      kind: "slot",
      slotIndex: 1,
      materialId: 101,
    })
    expect(first.ariaLabel).toBe("Drag Glowmoss from slot 1")
    expect(first.name).toBe("Glowmoss")
    expect(first.amount).toBe(4)
    expect(first.materialId).toBe(101)
    expect(first.type).toBe("solid")
    expect(first.unnamed).toBe(false)
    expect(first.world).toEqual(slotWorldPosition(1))
    const second = chips[1] as SlotDragChip
    expect(second.ariaLabel).toBe("Drag Dewroot from slot 3")
    expect(second.type).toBeNull()
    expect(second.world).toEqual(slotWorldPosition(3))
  })

  it("includes owned S2/S3 bays and legacy sections ≥ 4 once owned", () => {
    const inv = inventory(
      [slot(1, 101), slot(11, 102), slot(21, 103), slot(31, 104)],
      40,
      null
    )
    const chips = buildDragChips({ inventory: inv })
    expect(chips.map((chip) => chip.id)).toEqual([
      slotChipId(1),
      slotChipId(11),
      slotChipId(21),
      slotChipId(31),
    ])
    expect(chips.map((chip) => (chip as SlotDragChip).section)).toEqual([
      1, 2, 3, 4,
    ])
    expect(chips[3].world).toEqual(slotWorldPosition(31))
  })

  it("skips empty, zero-amount, malformed and missing inventories", () => {
    const inv = inventory([
      anEmptySlotItem({ slot_index: 1 }),
      slot(2, 101, { amount: 0 }),
      slot(3, null, { amount: 5 }), // no material id
      slot(4, 102, { amount: 0 }),
    ])
    expect(buildDragChips({ inventory: inv })).toEqual([])
    expect(buildDragChips({ inventory: null })).toEqual([])
    expect(buildDragChips({ inventory: undefined })).toEqual([])
  })

  it("creates result chips for server-ready owned mixers only (named + unnamed)", () => {
    const mixers = mixersWith({
      1: { active_mix: makeActiveMix({ mix_id: 501, status: "ready" }) },
      2: {
        owned: true,
        purchase_cost: null,
        active_mix: makeActiveMix({ mix_id: 502, status: "ready" }),
      },
      3: { active_mix: makeActiveMix({ mix_id: 503, status: "mixing" }) }, // locked anyway
    })
    const named = makeMix({
      id: 501,
      mixer_id: 1,
      material_id: 201,
      material_name: "Sunlit Tonic",
      amount: 2,
      material_type: "liquid",
    })
    const unnamed = makeUnnamedMix({ id: 502, mixer_id: 2, amount: 3 })
    const chips = buildDragChips({
      inventory: null,
      mixers,
      mixes: { mixes: [named, unnamed, makeMix({ id: 503, mixer_id: 3 })] },
    })
    expect(chips.map((chip) => chip.id)).toEqual([
      resultChipId(1, 501),
      resultChipId(2, 502),
    ])
    const first = chips[0] as ResultDragChip
    expect(first.kind).toBe("result")
    expect(first.mixerSlot).toBe(1)
    expect(first.source).toEqual({
      kind: "result",
      mixerId: 1,
      mixId: 501,
      materialId: 201,
      isNew: false,
    })
    expect(first.ariaLabel).toBe("Drag ready Sunlit Tonic from Mixer 1")
    expect(first.world).toEqual(mixerResultAnchor(1))
    expect(first.amount).toBe(2)
    expect(first.unnamed).toBe(false)
    expect(first.type).toBe("liquid")
    const second = chips[1] as ResultDragChip
    expect(second.source).toEqual({
      kind: "result",
      mixerId: 2,
      mixId: 502,
      materialId: null,
      isNew: true,
    })
    expect(second.ariaLabel).toBe("Drag ready unnamed brew from Mixer 2")
    expect(second.unnamed).toBe(true)
    expect(second.materialId).toBeNull()
    expect(second.type).toBeNull()
    expect(second.logo).toBeNull()
    expect(second.amount).toBe(3)
    expect(second.world).toEqual(mixerResultAnchor(2))
  })

  it("omits locked, mixing, unresolved and missing-mix results", () => {
    const lockedReady = mixersWith({
      2: { active_mix: makeActiveMix({ mix_id: 601, status: "ready" }) },
    })
    expect(
      buildDragChips({
        mixers: lockedReady,
        mixes: { mixes: [makeMix({ id: 601 })] },
      })
    ).toEqual([])

    const unresolved = mixersWith({
      1: { active_mix: makeActiveMix({ mix_id: 777, status: "ready" }) },
    })
    expect(
      buildDragChips({ mixers: unresolved, mixes: { mixes: [] } })
    ).toEqual([])

    const mixing = mixersWith({
      1: { active_mix: makeActiveMix({ mix_id: 501, status: "mixing" }) },
    })
    expect(
      buildDragChips({ mixers: mixing, mixes: { mixes: [makeMix()] } })
    ).toEqual([])

    expect(
      buildDragChips({ mixers: null, mixes: { mixes: [makeMix()] } })
    ).toEqual([])
  })

  it("sources produced by chips match the FE-3a drop matrix", () => {
    const inv = inventory(
      [slot(1, 101, { amount: 4 }), slot(2, null), slot(3, null)],
      10
    )
    const mixers = mixersWith({
      1: {
        active_mix: makeActiveMix({ mix_id: 501, status: "ready" }),
        // ready on mixer 1 → slots cannot be dropped on mixer 1 until collected
      },
      2: { owned: true, purchase_cost: null, active_mix: null },
    })
    const mixes = { mixes: [makeMix({ id: 501, mixer_id: 1 })] }
    const snapshot = buildDropSnapshot({
      inventory: inv,
      mixers,
      mixes,
      market,
    })
    const chips = buildDragChips({ inventory: inv, mixers, mixes })
    const slotChip = chips.find((chip) => chip.kind === "slot")!
    const resultChip = chips.find((chip) => chip.kind === "result")!

    const fill = canDrop(slotChip.source, "mixer-2", snapshot)
    expect(fill).toMatchObject({
      ok: true,
      intent: { kind: "fillDraft", mixerId: 2, materialId: 101, well: "a" },
    })
    expect(canDrop(slotChip.source, "stall", snapshot)).toMatchObject({
      ok: true,
      intent: {
        kind: "openSell",
        materialId: 101,
        slotIndex: 1,
        invoker: "shelf-1",
      },
    })
    expect(canDrop(slotChip.source, "mixer-1", snapshot)).toMatchObject({
      ok: false,
      code: "mixer_ready",
    })
    expect(canDrop(slotChip.source, "shelves", snapshot)).toMatchObject({
      ok: false,
    })

    expect(canDrop(resultChip.source, "shelves", snapshot)).toMatchObject({
      ok: true,
      intent: { kind: "pickResult", mixId: 501, mixerId: 1, materialId: 201 },
    })
    expect(canDrop(resultChip.source, "stall", snapshot)).toMatchObject({
      ok: false,
    })
  })
})

describe("dragModel — snapshot, ghost and spoken labels", () => {
  it("builds a fail-closed DropSnapshot from query payloads and drafts", () => {
    const empty = buildDropSnapshot({ now: 1234 })
    expect(empty.slots).toEqual([])
    expect(empty.mixers).toEqual([])
    expect(empty.mixes).toEqual([])
    expect(empty.market).toEqual(EMPTY_MARKET)
    expect(empty.drafts).toEqual({})
    expect(empty.selection).toBeNull()
    expect(empty.now).toBe(1234)
    expect(Number.isFinite(buildDropSnapshot({}).now)).toBe(true)

    const inv = inventory([slot(1, 101)])
    const mixers = mixersWith()
    const mixes = { mixes: [makeMix()] }
    const drafts = { 1: { a: 101, b: null, amount: 2 } }
    const built = buildDropSnapshot({
      inventory: inv,
      mixers,
      mixes,
      market,
      drafts,
      now: 99,
    })
    expect(built).toMatchObject({ market, drafts, now: 99 })
    expect(built.slots).toBe(inv.slots)
    expect(built.mixers).toBe(mixers.mixers)
    expect(built.mixes).toBe(mixes.mixes)
  })

  it("describes ghosts from a chip and from a live source (even when stale)", () => {
    const inv = inventory([
      slot(1, 101, {
        material_name: "Glowmoss",
        amount: 4,
        material_type: "solid",
      }),
    ])
    const snapshot = buildDropSnapshot({ inventory: inv, market, now: 1 })
    const chip = buildDragChips({ inventory: inv })[0]
    expect(ghostFromChip(chip)).toMatchObject({
      kind: "slot",
      name: "Glowmoss",
      amount: 4,
      materialId: 101,
      unnamed: false,
    })

    const namedMix = makeMix({
      id: 501,
      material_id: 201,
      material_name: "Sunlit Tonic",
      amount: 2,
      material_type: "liquid",
    })
    const namedSnapshot: DropSnapshot = { ...snapshot, mixes: [namedMix] }
    expect(
      describeDragSource(
        {
          kind: "result",
          mixerId: 1,
          mixId: 501,
          materialId: 201,
          isNew: false,
        },
        namedSnapshot
      )
    ).toMatchObject({
      kind: "result",
      name: "Sunlit Tonic",
      amount: 2,
      materialId: 201,
      type: "liquid",
      unnamed: false,
    })

    // isNew forces the mystery ghost even if the mix row is named.
    expect(
      describeDragSource(
        {
          kind: "result",
          mixerId: 1,
          mixId: 501,
          materialId: 201,
          isNew: true,
        },
        namedSnapshot
      )
    ).toMatchObject({
      unnamed: true,
      materialId: null,
      name: "unnamed brew",
      amount: 2,
    })

    const unnamedSnapshot: DropSnapshot = {
      ...snapshot,
      mixes: [makeUnnamedMix({ id: 502, amount: 3 })],
    }
    expect(
      describeDragSource(
        {
          kind: "result",
          mixerId: 1,
          mixId: 502,
          materialId: null,
          isNew: true,
        },
        unnamedSnapshot
      )
    ).toMatchObject({
      unnamed: true,
      name: "unnamed brew",
      amount: 3,
      logo: null,
      type: null,
    })

    // Stale slot source (slot vanished after an inventory refetch).
    expect(
      describeDragSource(
        { kind: "slot", slotIndex: 7, materialId: 999 },
        snapshot
      )
    ).toMatchObject({
      kind: "slot",
      name: "Ingredient",
      amount: 0,
      materialId: 999,
    })
    // Stale result source (mix row vanished).
    expect(
      describeDragSource(
        {
          kind: "result",
          mixerId: 2,
          mixId: 404,
          materialId: 201,
          isNew: false,
        },
        snapshot
      )
    ).toMatchObject({ unnamed: true, name: "unnamed brew", amount: 0 })
  })

  it("announces the dragged thing with its currently valid targets", () => {
    const inv = inventory([
      slot(1, 101, { material_name: "Glowmoss", amount: 4 }),
      slot(2, null),
      slot(3, null),
    ])
    const snapshot = buildDropSnapshot({
      inventory: inv,
      mixers: mixersWith(),
      market,
      now: 1,
    })
    const slotSource = { kind: "slot" as const, slotIndex: 1, materialId: 101 }
    expect(sourceSpokenLabel(slotSource, snapshot)).toBe("Glowmoss ×4")
    expect(dragStartAnnouncement(slotSource, snapshot)).toBe(
      "Moving Glowmoss ×4. Valid targets: Market stall, Mixer 1."
    )

    const resultSnapshot: DropSnapshot = {
      ...snapshot,
      mixers: mixersWith({
        1: { active_mix: makeActiveMix({ mix_id: 501, status: "ready" }) },
      }).mixers,
      mixes: [
        makeMix({
          id: 501,
          mixer_id: 1,
          material_name: "Sunlit Tonic",
          amount: 2,
        }),
      ],
    }
    const resultSource = {
      kind: "result" as const,
      mixerId: 1,
      mixId: 501,
      materialId: 201,
      isNew: false,
    }
    expect(sourceSpokenLabel(resultSource, resultSnapshot)).toBe(
      "ready Sunlit Tonic ×2"
    )
    expect(dragStartAnnouncement(resultSource, resultSnapshot)).toBe(
      "Moving ready Sunlit Tonic ×2. Valid targets: Shelves."
    )

    // Stale source: nothing accepts it.
    expect(
      dragStartAnnouncement(
        { kind: "slot", slotIndex: 9, materialId: 1 },
        snapshot
      )
    ).toBe("Moving Ingredient. No drop targets are available right now.")
  })
})

describe("dragModel — click fallback and helpers", () => {
  it("maps a tap on a shelf slot to Inventory focused on its section", () => {
    expect(
      clickLayerForSource({ kind: "slot", slotIndex: 1, materialId: 101 }, [])
    ).toEqual({
      kind: "inventory",
      section: 1,
      invoker: "shelf-1",
    })
    expect(
      clickLayerForSource({ kind: "slot", slotIndex: 14, materialId: 101 }, [])
    ).toEqual({
      kind: "inventory",
      section: 2,
      invoker: "shelf-2",
    })
    expect(
      clickLayerForSource({ kind: "slot", slotIndex: 23, materialId: 101 }, [])
    ).toEqual({
      kind: "inventory",
      section: 3,
      invoker: "shelf-3",
    })
    expect(
      clickLayerForSource({ kind: "slot", slotIndex: 35, materialId: 101 }, [])
    ).toEqual({
      kind: "inventory",
      section: 4,
      invoker: "shelf-4",
    })
    // Legacy sections ≥ 5 collapse onto the shelf-4 invoker.
    expect(
      clickLayerForSource({ kind: "slot", slotIndex: 45, materialId: 101 }, [])
    ).toEqual({
      kind: "inventory",
      section: 5,
      invoker: "shelf-4",
    })
  })

  it("maps a tap on a ready result to Naming (unnamed) or the Mixer card", () => {
    const named = makeMix({ id: 501, mixer_id: 2 })
    const unnamed = makeUnnamedMix({ id: 502, mixer_id: 3 })
    const mixes = [named, unnamed]
    expect(
      clickLayerForSource(
        {
          kind: "result",
          mixerId: 2,
          mixId: 501,
          materialId: 201,
          isNew: false,
        },
        mixes
      )
    ).toEqual({ kind: "mixer", slot: 2, invoker: "mixer-2" })
    expect(
      clickLayerForSource(
        {
          kind: "result",
          mixerId: 3,
          mixId: 502,
          materialId: null,
          isNew: true,
        },
        mixes
      )
    ).toEqual({ kind: "name", mixId: 502, mode: "pick", invoker: "mixer-3" })
    // Unresolved mix → Mixer card (never a naming dialog without a row).
    expect(
      clickLayerForSource(
        {
          kind: "result",
          mixerId: 9,
          mixId: 404,
          materialId: null,
          isNew: true,
        },
        mixes
      )
    ).toEqual({ kind: "mixer", slot: 1, invoker: "mixer-1" })
  })

  it("clamps mixer slots and builds stable chip ids", () => {
    expect(clampMixerSlot(1)).toBe(1)
    expect(clampMixerSlot(4)).toBe(4)
    expect(clampMixerSlot(0)).toBe(1)
    expect(clampMixerSlot(7)).toBe(1)
    expect(clampMixerSlot(Number.NaN)).toBe(1)
    expect(slotChipId(3)).toBe("slot-3")
    expect(resultChipId(2, 77)).toBe("result-2-77")
  })
})
