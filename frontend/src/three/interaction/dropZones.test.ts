import { describe, expect, it } from "vitest"

import type { MixerState } from "@/api/types"
import { DROP_ZONE_ANCHORS } from "@/three/anchors"
import {
  FIXTURE_READY_AT,
  makeActiveMix,
  makeLockedMixerState,
  makeMarketExport,
  makeMix,
  makeOwnedMixerState,
  makeSlots,
} from "@/test/factories"

import type { DragSource, DropSnapshot } from "./dropRules"
import {
  DROP_RADIUS_PX,
  DROP_ZONE_IDS,
  DROP_ZONE_META,
  createDropZones,
  dropRadius,
  hoverDropZone,
  nearestDropZone,
  resolvePointerDrop,
  type DropZone,
  type DropZoneAnchorMap,
} from "./dropZones"

const NOW = Date.parse(FIXTURE_READY_AT)
const WRONG = "That doesn\u2019t go there."

/** Projected anchors of a 640×480 stage in CSS px. */
const ANCHORS: DropZoneAnchorMap = {
  shelves: { x: 100, y: 200, visible: true, onScreen: true },
  stall: { x: 500, y: 200, visible: true, onScreen: true },
  "mixer-1": { x: 250, y: 350, visible: true, onScreen: true },
  "mixer-2": { x: 350, y: 350, visible: true, onScreen: true },
  "mixer-3": { x: 200, y: 450, visible: true, onScreen: true },
  "mixer-4": { x: 400, y: 450, visible: true, onScreen: true },
}

const zoneAt = (id: string, x: number, y: number): DropZone[] =>
  createDropZones({
    [id]: { x, y, visible: true, onScreen: true },
  } as DropZoneAnchorMap)

const slotSrc: DragSource = { kind: "slot", slotIndex: 1, materialId: 101 }
const resultSrc: DragSource = {
  kind: "result",
  mixerId: 1,
  mixId: 501,
  materialId: 201,
  isNew: false,
}
const BASE_MIXERS: MixerState[] = [
  makeOwnedMixerState(1),
  makeLockedMixerState(2),
  makeLockedMixerState(3),
  makeLockedMixerState(4),
]

function snapshot(o: Partial<DropSnapshot> = {}): DropSnapshot {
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

/** Snapshot where mixer 1 holds ready mix 501 (named, material 201 ×2). */
function readySnapshot(o: Partial<DropSnapshot> = {}): DropSnapshot {
  return snapshot({
    mixers: [
      makeOwnedMixerState(1, {
        active_mix: makeActiveMix({ mix_id: 501, status: "ready" }),
      }),
      ...BASE_MIXERS.slice(1),
    ],
    mixes: [makeMix({ id: 501, mixer_id: 1, material_id: 201, amount: 2 })],
    ...o,
  })
}

describe("dropZones — definitions, radii and creation", () => {
  it("matches the anchors module; radii 88/96; §8.2 labels", () => {
    expect(DROP_ZONE_IDS).toEqual([
      "shelves",
      "stall",
      "mixer-1",
      "mixer-2",
      "mixer-3",
      "mixer-4",
    ])
    expect([...DROP_ZONE_IDS].sort()).toEqual(
      Object.keys(DROP_ZONE_ANCHORS).sort()
    )
    expect(DROP_RADIUS_PX).toEqual({ mouse: 88, touch: 96 })
    expect([dropRadius(false), dropRadius(true)]).toEqual([88, 96])
    expect(DROP_ZONE_META.shelves.label).toBe("STORE ON SHELVES")
    expect(DROP_ZONE_META.stall).toMatchObject({
      name: "Market stall",
      label: "SELL AT STALL",
    })
    expect(DROP_ZONE_META["mixer-3"]).toMatchObject({
      mixerSlot: 3,
      label: "ADD TO MIXER 3",
    })
  })

  it("builds zones in canonical order regardless of anchor insertion order", () => {
    const reversed = Object.fromEntries(
      Object.entries(ANCHORS).reverse()
    ) as DropZoneAnchorMap
    const zones = createDropZones(reversed)
    expect(zones.map((z) => z.id)).toEqual([...DROP_ZONE_IDS])
    expect(zones[2]).toEqual({
      id: "mixer-1",
      kind: "mixer",
      mixerSlot: 1,
      name: "Mixer 1",
      label: "ADD TO MIXER 1",
      x: 250,
      y: 350,
    })
  })

  it("omits missing, hidden, non-finite and off-viewport anchors (boundary inclusive)", () => {
    const zones = createDropZones(
      {
        shelves: { x: 10, y: 10 },
        stall: { x: 10, y: 10, visible: false },
        "mixer-1": { x: 10, y: 10, onScreen: false },
        "mixer-2": { x: Number.NaN, y: 10 },
        "mixer-3": { x: 500, y: 10 }, // outside a 400×300 viewport
        "mixer-4": { x: 400, y: 300 }, // boundary is inclusive
      },
      { viewport: { width: 400, height: 300 } }
    )
    expect(zones.map((z) => z.id)).toEqual(["shelves", "mixer-4"])
    // Explicit onScreen: true is trusted even outside the viewport; no viewport → kept as projected.
    const vp = { viewport: { width: 400, height: 300 } }
    expect(
      createDropZones(
        { "mixer-1": { x: 900, y: 900, onScreen: true } },
        vp
      ).map((z) => z.id)
    ).toEqual(["mixer-1"])
    expect(
      createDropZones({ stall: { x: 900, y: 900 } }).map((z) => z.id)
    ).toEqual(["stall"])
  })
})

describe("dropZones — nearestDropZone", () => {
  const zones = createDropZones(ANCHORS)

  it("finds the nearest zone within radius (boundary inclusive) and null outside", () => {
    expect(nearestDropZone(zones, { x: 250, y: 350 })).toMatchObject({
      zoneId: "mixer-1",
      screenDistance: 0,
    })
    // Straight up from mixer-1: no other anchor is closer than 88/−92 px.
    expect(nearestDropZone(zones, { x: 250, y: 350 - 88 })).toMatchObject({
      zoneId: "mixer-1",
      screenDistance: 88,
    })
    expect(nearestDropZone(zones, { x: 250, y: 350 - 88.01 })).toBeNull()
    expect(
      nearestDropZone(zones, { x: 250, y: 350 - 92 }, DROP_RADIUS_PX.touch)
    ).toMatchObject({
      zoneId: "mixer-1",
      screenDistance: 92,
    })
    expect(nearestDropZone(zones, { x: 250, y: 350 }, -1)).toBeNull()
    expect(nearestDropZone(zones, { x: Number.NaN, y: 1 })).toBeNull()
  })

  it("breaks equidistant ties by canonical order (shelves → stall → mixer-1..4)", () => {
    const tied = createDropZones({
      "mixer-1": { x: 0, y: 0 },
      stall: { x: 100, y: 0 },
      shelves: { x: 100, y: 0 },
    })
    expect(nearestDropZone(tied, { x: 50, y: 0 })?.zoneId).toBe("shelves")
    const two = createDropZones({
      "mixer-1": { x: 0, y: 0 },
      stall: { x: 100, y: 0 },
    })
    expect(nearestDropZone(two, { x: 50, y: 0 })?.zoneId).toBe("stall")
  })
})

describe("dropZones — hoverDropZone", () => {
  const zones = createDropZones(ANCHORS)

  it("reports validity and the rejection reason for the hovered zone", () => {
    expect(
      hoverDropZone(zones, { x: 250, y: 350 }, slotSrc, snapshot())
    ).toEqual({
      zoneId: "mixer-1",
      screenDistance: 0,
      valid: true,
      reason: null,
    })
    expect(
      hoverDropZone(zones, { x: 350, y: 350 }, slotSrc, snapshot())
    ).toEqual({
      zoneId: "mixer-2",
      screenDistance: 0,
      valid: false,
      reason: "Mixer 2 is locked \u2014 unlock it for 800 coins.",
    })
    expect(
      hoverDropZone(zones, { x: 10, y: 10 }, slotSrc, snapshot())
    ).toBeNull()
  })

  it("uses the touch radius when asked (92 px misses mouse, hits touch)", () => {
    const pointer = { x: 250, y: 350 - 92 }
    expect(hoverDropZone(zones, pointer, slotSrc, snapshot())).toBeNull()
    expect(
      hoverDropZone(zones, pointer, slotSrc, snapshot(), { touch: true })
    ).toMatchObject({
      zoneId: "mixer-1",
      valid: true,
    })
  })
})

describe("dropZones — resolvePointerDrop", () => {
  it("drops on a valid zone and returns its intent", () => {
    expect(
      resolvePointerDrop(
        createDropZones(ANCHORS),
        { x: 250, y: 360 },
        slotSrc,
        snapshot()
      )
    ).toMatchObject({
      zoneId: "mixer-1",
      screenDistance: 10,
      valid: true,
      reason: null,
      intent: { kind: "fillDraft", mixerId: 1, well: "a", materialId: 101 },
    })
  })

  it("prefers the nearest VALID zone even when an invalid zone is closer", () => {
    const zones = createDropZones({
      "mixer-2": { x: 100, y: 100 }, // locked → invalid, 10 px away
      stall: { x: 160, y: 100 }, // valid, 50 px away
    })
    expect(
      resolvePointerDrop(zones, { x: 110, y: 100 }, slotSrc, snapshot())
    ).toMatchObject({
      zoneId: "stall",
      screenDistance: 50,
      valid: true,
      intent: { kind: "openSell", materialId: 101 },
    })
  })

  it("picks the nearest among several valid zones", () => {
    const zones = createDropZones({
      stall: { x: 400, y: 100 },
      "mixer-1": { x: 200, y: 100 },
    })
    expect(
      resolvePointerDrop(zones, { x: 230, y: 100 }, slotSrc, snapshot())
    ).toMatchObject({
      zoneId: "mixer-1",
      screenDistance: 30,
      valid: true,
    })
  })

  it("returns the nearest invalid zone's reason when nothing is valid in radius", () => {
    const zones = createDropZones({
      shelves: { x: 100, y: 100 }, // slot → shelves is never valid
      "mixer-3": { x: 160, y: 100 }, // locked, 60 px away
    })
    expect(
      resolvePointerDrop(zones, { x: 110, y: 100 }, slotSrc, snapshot())
    ).toMatchObject({
      zoneId: "shelves",
      screenDistance: 10,
      valid: false,
      reason: WRONG,
      intent: null,
      result: { ok: false, code: "invalid_target" },
    })
  })

  it("cancels silently outside every radius (and for non-finite pointers)", () => {
    const zones = createDropZones(ANCHORS)
    const none = {
      zoneId: null,
      screenDistance: null,
      valid: false,
      reason: null,
      result: null,
      intent: null,
    }
    expect(
      resolvePointerDrop(zones, { x: 10, y: 10 }, slotSrc, snapshot())
    ).toEqual(none)
    expect(
      resolvePointerDrop(
        zones,
        { x: Number.POSITIVE_INFINITY, y: 0 },
        slotSrc,
        snapshot()
      )
    ).toEqual(none)
  })

  it("applies the 96 px touch radius and an explicit radius override", () => {
    const zones = zoneAt("mixer-1", 100, 100)
    const pointer = { x: 192, y: 100 } // 92 px away
    expect(
      resolvePointerDrop(zones, pointer, slotSrc, snapshot()).zoneId
    ).toBeNull()
    expect(
      resolvePointerDrop(zones, pointer, slotSrc, snapshot(), { touch: true })
    ).toMatchObject({
      zoneId: "mixer-1",
      valid: true,
    })
    expect(
      resolvePointerDrop(zones, pointer, slotSrc, snapshot(), { radius: 100 })
        .zoneId
    ).toBe("mixer-1")
  })

  it("resolves ready results on shelves and reports full shelves", () => {
    const zones = zoneAt("shelves", 50, 50)
    expect(
      resolvePointerDrop(zones, { x: 60, y: 50 }, resultSrc, readySnapshot())
    ).toMatchObject({
      zoneId: "shelves",
      valid: true,
      intent: {
        kind: "pickResult",
        mixerId: 1,
        mixId: 501,
        materialId: 201,
        amount: 2,
      },
    })
    const full = readySnapshot({ slots: makeSlots(10, 10) })
    expect(
      resolvePointerDrop(zones, { x: 60, y: 50 }, resultSrc, full)
    ).toMatchObject({
      zoneId: "shelves",
      valid: false,
      intent: null,
      reason: "Your shelves are full \u2014 sell something or unlock a shelf.",
    })
  })

  it("is deterministic for identical inputs", () => {
    const zones = createDropZones(ANCHORS)
    const a = resolvePointerDrop(zones, { x: 350, y: 350 }, slotSrc, snapshot())
    expect(a).toEqual(
      resolvePointerDrop(zones, { x: 350, y: 350 }, slotSrc, snapshot())
    )
    expect(a).toMatchObject({ zoneId: "mixer-2", valid: false })
  })
})
