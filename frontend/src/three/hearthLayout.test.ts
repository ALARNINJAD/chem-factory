import { describe, expect, it } from "vitest"

import type { MixerSlot } from "@/api/types"
import {
  CAULDRON,
  HUB_NEIGHBORS,
  HUB_ROOM,
  MIXER_DROP_ANCHORS,
  MIXER_DROP_ANCHOR_Y,
  MIXER_DROP_PX_RADIUS,
  MIXER_DROP_RADIUS,
  MIXER_FOOTPRINT_RADIUS,
  MIXER_FX,
  MIXER_LOCK,
  MIXER_PLAQUE,
  MIXER_RING_Y,
  MIXER_SLOTS,
  MIXER_STATIONS,
  PEDESTAL,
  ROBOT_TRACK_XZ,
  isMixerSlot,
  mixerAnchorIds,
  mixerBubbleAnchor,
  mixerClearances,
  mixerDropAnchor,
  mixerLockAnchor,
  mixerPlaqueAnchor,
  mixerResultAnchor,
  mixerRingAnchor,
  mixerSmokeAnchor,
  mixerStation,
  mixerStationPosition,
  type Vec3,
} from "./hearthLayout"

const SLOTS: readonly MixerSlot[] = [1, 2, 3, 4]
const DESIGN_DIAMOND: Record<MixerSlot, readonly [number, number]> = {
  1: [-1.4, 0.2],
  2: [1.0, 0.2],
  3: [-1.9, 1.9],
  4: [0.5, 1.9],
}

function expectFiniteVec(v: Vec3) {
  expect(v).toHaveLength(3)
  for (const n of v) expect(Number.isFinite(n)).toBe(true)
}

function xzDistance(a: Vec3, b: Vec3) {
  return Math.hypot(a[0] - b[0], a[2] - b[2])
}

describe("hearthLayout — slots & positions", () => {
  it("exposes exactly the four mixer slots in unlock order", () => {
    expect(MIXER_SLOTS).toEqual([1, 2, 3, 4])
    expect(Object.keys(MIXER_STATIONS)).toEqual(["1", "2", "3", "4"])
  })

  it("places each station on the design diamond (design 04 §7.2, UX §3.1)", () => {
    for (const slot of SLOTS) {
      const [x, z] = DESIGN_DIAMOND[slot]
      const pos = mixerStationPosition(slot)
      expect(pos).toEqual([x, 0, z])
      expectFiniteVec(pos)
      expect(MIXER_STATIONS[slot].position).toBe(pos)
      expect(mixerStation(slot).slot).toBe(slot)
    }
  })

  it("keeps slot 1..4 distinct and pairwise non-overlapping", () => {
    const positions = SLOTS.map((s) => mixerStationPosition(s))
    const keys = new Set(positions.map((p) => p.join(",")))
    expect(keys.size).toBe(4)
    for (let i = 0; i < positions.length; i++) {
      for (let j = i + 1; j < positions.length; j++) {
        const gap = xzDistance(positions[i], positions[j])
        // Closest pair is M2–M4 (~1.77 u); footprints are 2 × 0.66 u.
        expect(gap).toBeGreaterThan(2 * MIXER_FOOTPRINT_RADIUS + 0.3)
      }
    }
  })

  it("keeps every station inside the 10 × 8 room floor", () => {
    for (const slot of SLOTS) {
      const [x, y, z] = mixerStationPosition(slot)
      expect(y).toBe(0)
      expect(Math.abs(x) + MIXER_FOOTPRINT_RADIUS).toBeLessThan(
        HUB_ROOM.halfWidth
      )
      expect(Math.abs(z) + MIXER_FOOTPRINT_RADIUS).toBeLessThan(
        HUB_ROOM.halfDepth
      )
    }
  })

  it("validates slots with isMixerSlot", () => {
    for (const slot of SLOTS) expect(isMixerSlot(slot)).toBe(true)
    for (const bad of [0, 5, -1, 1.5, NaN, "1", null, undefined, {}]) {
      expect(isMixerSlot(bad)).toBe(false)
    }
  })
})

describe("hearthLayout — anchors & heights", () => {
  it("defines a finite, consistent anchor set for every slot", () => {
    for (const slot of SLOTS) {
      const layout = MIXER_STATIONS[slot]
      const anchors: Vec3[] = [
        layout.position,
        layout.dropAnchor,
        layout.ringAnchor,
        layout.plaqueAnchor,
        layout.lockAnchor,
        layout.bubbleAnchor,
        layout.smokeAnchor,
        layout.resultAnchor,
      ]
      for (const a of anchors) expectFiniteVec(a)

      const [x, , z] = layout.position
      // Floor-centred animation anchors share the station's x/z.
      expect(layout.dropAnchor).toEqual([x, MIXER_DROP_ANCHOR_Y, z])
      expect(layout.ringAnchor).toEqual([x, MIXER_RING_Y, z])
      expect(layout.bubbleAnchor).toEqual([x, MIXER_FX.bubbleSpawnY, z])
      expect(layout.smokeAnchor).toEqual([x, MIXER_FX.smokeAnchorY, z])
      expect(layout.resultAnchor).toEqual([x, MIXER_FX.resultFloatY, z])
    }
  })

  it("stacks pedestal < cauldron base < mouth < smoke < result", () => {
    expect(PEDESTAL.height).toBe(CAULDRON.baseY)
    expect(CAULDRON.baseY).toBeLessThan(CAULDRON.centerY)
    expect(CAULDRON.centerY).toBeLessThan(CAULDRON.mouthY)
    expect(CAULDRON.mouthY).toBeLessThan(CAULDRON.topY)
    expect(CAULDRON.topY).toBeCloseTo(CAULDRON.baseY + CAULDRON.height, 5)
    expect(CAULDRON.height).toBe(1.2) // HVR §7 reference height
    expect(MIXER_FX.bubbleSpawnY).toBe(CAULDRON.mouthY)
    expect(MIXER_FX.smokeAnchorY).toBe(CAULDRON.topY)
    expect(MIXER_FX.resultFloatY).toBeGreaterThan(CAULDRON.topY)
    expect(MIXER_FX.bubbleRise).toBeGreaterThan(0)
    expect(MIXER_FX.bubbleSpread).toBeGreaterThan(0)
    expect(MIXER_FX.bubbleSpread).toBeLessThan(PEDESTAL.topRadius)
  })

  it("aligns sprite planes with the real 64×64 / 128×128 art bounds", () => {
    // Pedestal sprite alpha rows 12..55 of 64: art bottom (row 56) on y = 0,
    // top-face centre (row 22.5) meets the cauldron base.
    const pedestalBottom =
      PEDESTAL.spriteCenterY + (0.5 - 56 / 64) * PEDESTAL.spriteSize
    const pedestalTopFace =
      PEDESTAL.spriteCenterY + (0.5 - 22.5 / 64) * PEDESTAL.spriteSize
    expect(Math.abs(pedestalBottom)).toBeLessThan(0.02)
    expect(Math.abs(pedestalTopFace - PEDESTAL.height)).toBeLessThan(0.05)

    // Tier sprite alpha rows 6..116 of 128, brew surface ≈ row 40.
    const cauldronBottom =
      CAULDRON.spriteCenterY + (0.5 - 116.5 / 128) * CAULDRON.spriteSize
    const cauldronMouth =
      CAULDRON.spriteCenterY + (0.5 - 40 / 128) * CAULDRON.spriteSize
    expect(Math.abs(cauldronBottom - CAULDRON.baseY)).toBeLessThan(0.02)
    expect(Math.abs(cauldronMouth - CAULDRON.mouthY)).toBeLessThan(0.03)
  })

  it("puts the price plaque front-centre and the padlock bottom-right", () => {
    expect(MIXER_PLAQUE.width).toBeCloseTo(MIXER_PLAQUE.height * 3, 5) // 48×16 art
    expect(MIXER_PLAQUE.zOffset).toBeGreaterThan(PEDESTAL.baseRadius)
    expect(MIXER_LOCK.offsetX).toBeGreaterThan(MIXER_PLAQUE.width / 2)
    for (const slot of SLOTS) {
      const [x, , z] = mixerStationPosition(slot)
      const plaque = mixerPlaqueAnchor(slot)
      const lock = mixerLockAnchor(slot)
      expect(plaque[0]).toBe(x)
      expect(plaque[1]).toBe(MIXER_PLAQUE.centerY)
      expect(plaque[2]).toBeGreaterThan(z)
      expect(lock[0]).toBeGreaterThan(x)
      expect(lock[2]).toBeGreaterThan(z)
      // Padlock stays within the pedestal's horizontal silhouette.
      expect(Math.hypot(lock[0] - x, lock[2] - z)).toBeLessThan(
        PEDESTAL.spriteSize * 0.5
      )
    }
  })

  it("returns helper anchors identical to the station layout", () => {
    for (const slot of SLOTS) {
      const layout = MIXER_STATIONS[slot]
      expect(mixerRingAnchor(slot)).toBe(layout.ringAnchor)
      expect(mixerPlaqueAnchor(slot)).toBe(layout.plaqueAnchor)
      expect(mixerLockAnchor(slot)).toBe(layout.lockAnchor)
      expect(mixerBubbleAnchor(slot)).toBe(layout.bubbleAnchor)
      expect(mixerSmokeAnchor(slot)).toBe(layout.smokeAnchor)
      expect(mixerResultAnchor(slot)).toBe(layout.resultAnchor)
    }
  })
})

describe("hearthLayout — drop anchors", () => {
  it("exports mixer-1..4 world anchors at [x, 1.0, z]", () => {
    expect(Object.keys(MIXER_DROP_ANCHORS)).toEqual([
      "mixer-1",
      "mixer-2",
      "mixer-3",
      "mixer-4",
    ])
    expect(MIXER_DROP_ANCHOR_Y).toBe(1.0)
    for (const slot of SLOTS) {
      const id = `mixer-${slot}` as const
      const anchor = MIXER_DROP_ANCHORS[id]
      expectFiniteVec(anchor)
      const [x, y, z] = mixerStationPosition(slot)
      expect(y).toBe(0)
      expect(anchor).toEqual([x, 1.0, z])
      expect(mixerDropAnchor(id)).toBe(anchor)
      expect(mixerStation(slot).anchors.drop).toBe(id)
    }
    const unique = new Set(
      Object.values(MIXER_DROP_ANCHORS).map((p) => p.join(","))
    )
    expect(unique.size).toBe(4)
  })

  it("exposes the drop radius contract from design §8.1–8.2", () => {
    expect(MIXER_DROP_RADIUS).toBeGreaterThan(PEDESTAL.baseRadius)
    // Rings of neighbouring stations (closest pair 1.77 u) never overlap.
    const nearestPair = xzDistance(
      mixerStationPosition(2),
      mixerStationPosition(4)
    )
    expect(MIXER_DROP_RADIUS * 2).toBeLessThan(nearestPair)
    expect(MIXER_DROP_PX_RADIUS).toEqual({ fine: 88, touch: 96 })
    expect(MIXER_DROP_PX_RADIUS.touch).toBeGreaterThan(
      MIXER_DROP_PX_RADIUS.fine
    )
  })

  it("names every DOM projection anchor id per station", () => {
    expect(mixerAnchorIds(1)).toEqual({
      drop: "mixer-1",
      plaque: "mixer-1-plaque",
      lock: "mixer-1-lock",
      result: "mixer-1-result",
      ring: "mixer-1-ring",
    })
    expect(mixerAnchorIds(4)).toEqual({
      drop: "mixer-4",
      plaque: "mixer-4-plaque",
      lock: "mixer-4-lock",
      result: "mixer-4-result",
      ring: "mixer-4-ring",
    })
  })
})

describe("hearthLayout — clearance against the rest of the hub", () => {
  it("transcribes finite neighbour footprints and robot waypoints", () => {
    expect(HUB_NEIGHBORS.map((n) => n.id)).toEqual([
      "shelves",
      "market",
      "chest",
    ])
    for (const n of HUB_NEIGHBORS) {
      expect(Number.isFinite(n.x)).toBe(true)
      expect(Number.isFinite(n.z)).toBe(true)
      if (n.shape === "circle") expect(n.radius).toBeGreaterThan(0)
      else {
        expect(n.halfX).toBeGreaterThan(0)
        expect(n.halfZ).toBeGreaterThan(0)
      }
    }
    expect(ROBOT_TRACK_XZ.length).toBeGreaterThanOrEqual(2)
    for (const [x, z] of ROBOT_TRACK_XZ) {
      expect(Number.isFinite(x)).toBe(true)
      expect(Number.isFinite(z)).toBe(true)
    }
  })

  it("keeps every mixer station clear of shelves, stall, chest, robot lane and walls", () => {
    const report = mixerClearances()
    expect(report.map((r) => r.slot)).toEqual([1, 2, 3, 4])
    for (const row of report) {
      // Closest pair is M2–M4 (1.768 u centre distance − 1.32 u footprints).
      expect(row.nearestMixer).toBeGreaterThan(0.4)
      // Neighbours from the design stay > 1 u clear of every station.
      expect(row.shelves).toBeGreaterThan(1.0)
      expect(row.market).toBeGreaterThan(1.0)
      expect(row.chest).toBeGreaterThan(1.0)
      expect(row.robotTrack).toBeGreaterThan(1.0)
      expect(row.wall).toBeGreaterThan(1.0)
    }
  })

  it("pins the tightest clearances so layout drift is caught", () => {
    const bySlot = Object.fromEntries(
      mixerClearances().map((r) => [r.slot, r])
    ) as Record<MixerSlot, ReturnType<typeof mixerClearances>[number]>
    // M4 (front-right pedestal) is nearest to the chest and robot lane.
    expect(bySlot[4].chest).toBeCloseTo(2.983 - 0.65 - 0.66, 2)
    expect(bySlot[4].robotTrack).toBeCloseTo(2.85 - 0.66, 2)
    // M3 (front-left pedestal) is nearest to the left-wall shelf bank.
    expect(bySlot[3].shelves).toBeCloseTo(
      Math.hypot(2.2, 0.7) - MIXER_FOOTPRINT_RADIUS,
      2
    )
    // M2–M4 are the closest mixer pair.
    expect(bySlot[2].nearestMixer).toBeCloseTo(
      xzDistance(mixerStationPosition(2), mixerStationPosition(4)) -
        2 * MIXER_FOOTPRINT_RADIUS,
      5
    )
  })
})
