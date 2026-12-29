import { describe, expect, it } from "vitest"

import * as anchors from "./anchors"
import {
  ANCHORS,
  CAULDRON,
  CHEST,
  DISCOVERY_BOARD,
  DROP_RING_Y,
  DROP_ZONE_ANCHORS,
  HANGING_NOTES,
  HEARTH_SLAB,
  HOTSPOT_IDS,
  LANTERNS,
  MARKET_STALL,
  MIXER_SLOTS,
  NOTES_STRING,
  PIPE_RUNS,
  PLANTS,
  ROBOT,
  ROBOT_PATH,
  ROBOT_TRACK_POINTS,
  ROOM,
  ROOM_TRIM,
  RUG,
  SHELF_BANK,
  SHELF_BAYS,
  WALL_BANNER,
  getMixerSlot,
  isHotspotId,
  sampleRobotPath,
  visibleHotspotIds,
  type HotspotId,
  type Vec3,
} from "./anchors"

const finiteVec = (v: Vec3) => v.every((n) => Number.isFinite(n))
const inside = (v: Vec3, margin = 0) =>
  v[0] >= ROOM.minX - margin &&
  v[0] <= ROOM.maxX + margin &&
  v[2] >= ROOM.minZ - margin &&
  v[2] <= ROOM.maxZ + margin &&
  v[1] >= 0

function inSlab(x: number, z: number): boolean {
  const [cx, , cz] = HEARTH_SLAB.center
  return (
    Math.abs(x - cx) <= HEARTH_SLAB.width / 2 &&
    Math.abs(z - cz) <= HEARTH_SLAB.depth / 2
  )
}

describe("ROOM & shell constants", () => {
  it("defines the 10 × 8 floor, back wall z=−4 and left wall x=−5", () => {
    expect(ROOM.width).toBe(10)
    expect(ROOM.depth).toBe(8)
    expect(ROOM.maxX - ROOM.minX).toBe(ROOM.width)
    expect(ROOM.maxZ - ROOM.minZ).toBe(ROOM.depth)
    expect(ROOM.backWallZ).toBe(-4)
    expect(ROOM.leftWallX).toBe(-5)
    expect(ROOM.floorY).toBe(0)
    expect(ROOM.woodFloorRepeat).toEqual([6, 5])
    expect(ROOM.wallHeight).toBeGreaterThan(4.7) // sign top ≈ 4.61 + pipes
  })

  it("keeps the hearth inlay inside the floor, below rings and above the floor", () => {
    expect(finiteVec(HEARTH_SLAB.center)).toBe(true)
    expect(HEARTH_SLAB.topY).toBeGreaterThan(ROOM.floorY)
    expect(HEARTH_SLAB.topY).toBeLessThan(DROP_RING_Y)
    expect(HEARTH_SLAB.center[1] + HEARTH_SLAB.thickness / 2).toBeCloseTo(
      HEARTH_SLAB.topY
    )
    const [cx, , cz] = HEARTH_SLAB.center
    expect(cx - HEARTH_SLAB.width / 2).toBeGreaterThan(ROOM.minX)
    expect(cx + HEARTH_SLAB.width / 2).toBeLessThan(ROOM.maxX)
    expect(cz - HEARTH_SLAB.depth / 2).toBeGreaterThan(ROOM.minZ)
    expect(cz + HEARTH_SLAB.depth / 2).toBeLessThan(ROOM.maxZ)
    for (const slot of MIXER_SLOTS) {
      expect(inSlab(slot.ground[0], slot.ground[2])).toBe(true)
    }
  })

  it("keeps the corner post at the back-left corner", () => {
    expect(ROOM_TRIM.cornerPost.x).toBeCloseTo(ROOM.leftWallX, 0)
    expect(ROOM_TRIM.cornerPost.z).toBeCloseTo(ROOM.backWallZ, 0)
  })
})

describe("shelf bank", () => {
  it("has 4 functional bays in hotspot order: S1, S2, S3, S4", () => {
    expect(SHELF_BAYS.map((bay) => bay.id)).toEqual([
      "shelf-1",
      "shelf-2",
      "shelf-3",
      "shelf-4",
    ])
    expect(SHELF_BAYS.map((bay) => bay.section)).toEqual([1, 2, 3, 4])
    // Shelf 4 is a first-class hotspot bay, not a decorative nook.
    expect(SHELF_BAYS.map((bay) => bay.hotspot)).toEqual([
      true,
      true,
      true,
      true,
    ])
    expect(SHELF_BAYS.map((bay) => bay.firstSlot)).toEqual([1, 11, 21, 31])
  })

  it("layers bottom/top rows and near/far columns geometrically", () => {
    const [s1, s2, s3, s4] = SHELF_BAYS
    expect(SHELF_BANK.x).toBe(-4.6)
    expect(s1.center[0]).toBe(SHELF_BANK.x)
    expect(s1.center[2]).toBeGreaterThan(s2.center[2]) // near > far
    expect(s1.center[1]).toBe(s2.center[1]) // same bottom row
    expect(s3.center[2]).toBe(s2.center[2]) // far column
    expect(s3.center[1] - s2.center[1]).toBeCloseTo(
      SHELF_BANK.bayHeight + SHELF_BANK.gapY
    )
    expect(s3.center[1]).toBeCloseTo(SHELF_BANK.topY)
    // S4 fills the top-near slot of the 2×2 bank (formerly the decor nook).
    expect(s4.center).toEqual([SHELF_BANK.x, SHELF_BANK.topY, SHELF_BANK.nearZ])
    expect(s4.center[2]).toBe(s1.center[2])
    expect(s4.center[1]).toBe(s3.center[1])
    // Columns average to the shelves drop-zone z (−0.6).
    expect((SHELF_BANK.nearZ + SHELF_BANK.farZ) / 2).toBeCloseTo(-0.6)
    expect(SHELF_BANK.rows * SHELF_BANK.cols).toBe(SHELF_BANK.slotsPerSection)
  })

  it("matches FE-2d's bay geometry (2.4 × 1.8, gap 0.12, pitch 2.52 × 1.92)", () => {
    expect(SHELF_BANK.bayWidth).toBe(2.4)
    expect(SHELF_BANK.bayHeight).toBe(1.8)
    expect(SHELF_BANK.gapZ).toBe(0.12)
    expect(SHELF_BANK.gapY).toBe(0.12)
    expect(SHELF_BANK.nearZ - SHELF_BANK.farZ).toBeCloseTo(2.4 + 0.12) // 2.52 pitch
    expect(SHELF_BANK.topY - SHELF_BANK.bottomY).toBeCloseTo(1.8 + 0.12) // 1.92 pitch
    // Group origin such that `bankBayPosition` lands on SHELF_BAYS[].center:
    // world = [groupX, groupY + (row − 0.5)·pitchY, groupZ − (col − 0.5)·pitchX].
    const [gx, gy, gz] = SHELF_BANK.groupPosition
    const pitchZ = SHELF_BANK.bayWidth + SHELF_BANK.gapZ
    const pitchY = SHELF_BANK.bayHeight + SHELF_BANK.gapY
    const cols = [0, 1, 1, 0]
    const rows = [0, 0, 1, 1]
    SHELF_BAYS.forEach((bay, index) => {
      expect(bay.center[0]).toBeCloseTo(gx)
      expect(bay.center[1]).toBeCloseTo(gy + (rows[index] - 0.5) * pitchY)
      expect(bay.center[2]).toBeCloseTo(gz - (cols[index] - 0.5) * pitchZ)
    })
  })
})

describe("hotspot ids & order (§8.4)", () => {
  it("lists the 12 station hotspots in read order (10 visible without shelf-3/shelf-4)", () => {
    expect(HOTSPOT_IDS).toEqual([
      "banner",
      "shelf-1",
      "shelf-2",
      "shelf-3",
      "shelf-4",
      "mixer-1",
      "mixer-2",
      "mixer-3",
      "mixer-4",
      "chest",
      "market",
      "discoveries",
    ])
    // 12 enumerated ids; 10 are visible before Shelf 3 / Shelf 4 exist.
    expect(new Set(HOTSPOT_IDS).size).toBe(12)
    expect(new Set(visibleHotspotIds(false)).size).toBe(10)
  })

  it("hides shelf-3 until Shelf 3 exists (10 → 11) and adds shelf-4 once Shelf 4 exists (→ 12)", () => {
    const without = visibleHotspotIds(false)
    expect(without).toHaveLength(10)
    expect(without).not.toContain("shelf-3")
    expect(without).not.toContain("shelf-4")
    expect(without).toEqual(
      HOTSPOT_IDS.filter((id) => id !== "shelf-3" && id !== "shelf-4")
    )

    const withShelf3 = visibleHotspotIds(true)
    expect(withShelf3).toHaveLength(11)
    expect(withShelf3).not.toContain("shelf-4")
    expect(withShelf3).toEqual(HOTSPOT_IDS.filter((id) => id !== "shelf-4"))
    expect(withShelf3.indexOf("shelf-3")).toBe(withShelf3.indexOf("shelf-2") + 1)
    expect(withShelf3.indexOf("mixer-1")).toBe(withShelf3.indexOf("shelf-3") + 1)

    const withShelf4 = visibleHotspotIds(true, true)
    expect(withShelf4).toEqual(HOTSPOT_IDS)
    expect(withShelf4).toHaveLength(12)
    expect(withShelf4.indexOf("shelf-4")).toBe(withShelf4.indexOf("shelf-3") + 1)
    expect(withShelf4.indexOf("mixer-1")).toBe(withShelf4.indexOf("shelf-4") + 1)

    // Passing only hasShelf4 implies shelf-3 (Shelf 4 needs Shelf 3 owned).
    expect(visibleHotspotIds(false, true)).toEqual(HOTSPOT_IDS)
    expect(visibleHotspotIds(false, false)).toEqual(without)
  })

  it("guards hotspot ids", () => {
    for (const id of HOTSPOT_IDS) expect(isHotspotId(id)).toBe(true)
    expect(isHotspotId("shelf-4")).toBe(true)
    expect(isHotspotId("shelf-decor")).toBe(false)
    expect(isHotspotId("robot")).toBe(false)
    expect(isHotspotId("notices")).toBe(false)
    expect(isHotspotId(null)).toBe(false)
    expect(isHotspotId(3)).toBe(false)
  })
})

describe("ANCHORS", () => {
  it("has a finite in-room anchor for every hotspot", () => {
    for (const id of HOTSPOT_IDS) {
      const anchor = ANCHORS[id]
      expect(anchor, id).toBeDefined()
      expect(finiteVec(anchor), id).toBe(true)
      expect(inside(anchor), id).toBe(true)
      expect(anchor[0], id).toBeGreaterThan(ROOM.minX)
      expect(anchor[2], id).toBeGreaterThan(ROOM.minZ)
    }
    expect(Object.keys(ANCHORS).sort()).toEqual([...HOTSPOT_IDS].sort())
  })

  it("pins the design coordinates from §7.2 / §9 / §10", () => {
    expect(ANCHORS.banner).toEqual([-1.2, 3.0, -3.9])
    expect(ANCHORS["shelf-1"]).toEqual([-4.6, 1.3, 0.66])
    expect(ANCHORS["shelf-2"]).toEqual([-4.6, 1.3, -1.86])
    expect(ANCHORS["shelf-3"]).toEqual([-4.6, 3.22, -1.86])
    expect(ANCHORS["shelf-4"]).toEqual([-4.6, 3.22, 0.66])
    expect(ANCHORS["mixer-1"]).toEqual([-1.4, 1.0, 0.2])
    expect(ANCHORS["mixer-2"]).toEqual([1.0, 1.0, 0.2])
    expect(ANCHORS["mixer-3"]).toEqual([-1.9, 1.0, 1.9])
    expect(ANCHORS["mixer-4"]).toEqual([0.5, 1.0, 1.9])
    expect(ANCHORS.chest).toEqual([3.4, 0.6, 2.6])
    expect(ANCHORS.market[0]).toBe(4.2)
    expect(ANCHORS.market[2]).toBe(-2.4)
    expect(ANCHORS.discoveries).toEqual([1.4, 2.4, -3.9])
    expect(WALL_BANNER.center).toBe(ANCHORS.banner)
    expect(DISCOVERY_BOARD.center).toBe(ANCHORS.discoveries)
    expect(CHEST.ground).toEqual([3.4, 0, 2.6])
    expect(MARKET_STALL.ground).toEqual([4.2, 0, -2.4])
  })

  it("keeps every anchor distinct and wall anchors on their walls", () => {
    const seen = new Set(HOTSPOT_IDS.map((id) => ANCHORS[id].join(",")))
    expect(seen.size).toBe(HOTSPOT_IDS.length)
    expect(ANCHORS.banner[2]).toBeCloseTo(ROOM.backWallZ + 0.1)
    expect(ANCHORS.discoveries[2]).toBeCloseTo(ROOM.backWallZ + 0.1)
    for (const id of ["shelf-1", "shelf-2", "shelf-3", "shelf-4"] as HotspotId[]) {
      expect(ANCHORS[id][0]).toBe(SHELF_BANK.x)
    }
  })

  it("keeps banner cloth, sign and board on the back wall inside the wall height", () => {
    const bannerTop = WALL_BANNER.center[1] + WALL_BANNER.height / 2
    const signBottom = WALL_BANNER.sign.center[1] - WALL_BANNER.sign.height / 2
    const signTop = WALL_BANNER.sign.center[1] + WALL_BANNER.sign.height / 2
    expect(bannerTop).toBeCloseTo(3.95)
    expect(signBottom).toBeGreaterThan(bannerTop)
    expect(signTop).toBeLessThan(ROOM.wallHeight)
    expect(WALL_BANNER.width).toBe(2.2)
    expect(WALL_BANNER.height).toBe(1.9)
    expect(DISCOVERY_BOARD.maxNotes).toBe(7)
    // Board and banner cloth do not overlap on the back wall.
    const bannerRight = WALL_BANNER.center[0] + WALL_BANNER.width / 2
    const boardLeft = DISCOVERY_BOARD.center[0] - DISCOVERY_BOARD.width / 2
    expect(boardLeft).toBeGreaterThan(bannerRight)
  })
})

describe("mixer slots", () => {
  it("places the four pedestals in the §7.2 diamond with [x, 1.0, z] anchors", () => {
    expect(MIXER_SLOTS.map((slot) => slot.slot)).toEqual([1, 2, 3, 4])
    expect(MIXER_SLOTS.map((slot) => slot.ground)).toEqual([
      [-1.4, 0, 0.2],
      [1.0, 0, 0.2],
      [-1.9, 0, 1.9],
      [0.5, 0, 1.9],
    ])
    for (const slot of MIXER_SLOTS) {
      expect(slot.anchor).toEqual([slot.ground[0], 1.0, slot.ground[2]])
      expect(slot.hotspotId).toBe(`mixer-${slot.slot}`)
      expect(ANCHORS[slot.hotspotId]).toBe(slot.anchor)
    }
    // No two pedestal footprints overlap.
    for (let i = 0; i < MIXER_SLOTS.length; i++) {
      for (let j = i + 1; j < MIXER_SLOTS.length; j++) {
        const a = MIXER_SLOTS[i]
        const b = MIXER_SLOTS[j]
        const d = Math.hypot(
          a.ground[0] - b.ground[0],
          a.ground[2] - b.ground[2]
        )
        expect(d).toBeGreaterThan(a.radius + b.radius)
      }
    }
    expect(CAULDRON.height).toBeLessThanOrEqual(1.2)
  })

  it("getMixerSlot clamps invalid slots to slot 1", () => {
    expect(getMixerSlot(3).slot).toBe(3)
    expect(getMixerSlot(0).slot).toBe(1)
    expect(getMixerSlot(9).slot).toBe(1)
    expect(getMixerSlot(2.5).slot).toBe(1)
    expect(getMixerSlot(Number.NaN).slot).toBe(1)
  })
})

describe("drop zone anchors (§8.2)", () => {
  it("matches the §8.2 values and mirrors mixer anchors", () => {
    expect(DROP_ZONE_ANCHORS.shelves).toEqual([-4.6, 1.4, -0.6])
    expect(DROP_ZONE_ANCHORS.stall).toEqual([4.2, 1.0, -1.6])
    expect(MARKET_STALL.dropZone).toEqual([4.2, 1.0, -1.6])
    for (const slot of MIXER_SLOTS) {
      expect(DROP_ZONE_ANCHORS[slot.hotspotId]).toEqual([
        slot.ground[0],
        1.0,
        slot.ground[2],
      ])
    }
    for (const value of Object.values(DROP_ZONE_ANCHORS)) {
      expect(finiteVec(value)).toBe(true)
      expect(inside(value)).toBe(true)
    }
    // Stall drop zone sits in front of the stall body (closer to the viewer).
    expect(DROP_ZONE_ANCHORS.stall[2]).toBeGreaterThan(MARKET_STALL.ground[2])
  })
})

describe("lanterns & decor anchors", () => {
  it("places three warm lanterns inside the §7.2 budget (8–12 intensity, dist 8)", () => {
    expect(LANTERNS.map((lantern) => lantern.id)).toEqual([
      "shelf",
      "hearth",
      "stall",
    ])
    for (const lantern of LANTERNS) {
      expect(finiteVec(lantern.position)).toBe(true)
      expect(finiteVec(lantern.mount)).toBe(true)
      expect(inside(lantern.position)).toBe(true)
      expect(lantern.color).toBe("#FFC66B")
      expect(lantern.intensity).toBeGreaterThanOrEqual(8)
      expect(lantern.intensity).toBeLessThanOrEqual(12)
      expect(lantern.distance).toBe(8)
      // The arm sits just above the lantern body and is non-trivial.
      expect(lantern.mount[1]).toBeGreaterThan(lantern.position[1])
      const arm = Math.hypot(
        lantern.position[0] - lantern.mount[0],
        lantern.position[2] - lantern.mount[2]
      )
      expect(arm).toBeGreaterThan(0.2)
      // Hangs above the shelf bank's top row (lantern bottom ≈ 3.81 > topY 3.22).
      expect(lantern.position[1]).toBeGreaterThan(SHELF_BANK.topY)
    }
    // Lanterns are spread across the room (no two within 2 units).
    for (let i = 0; i < LANTERNS.length; i++) {
      for (let j = i + 1; j < LANTERNS.length; j++) {
        const a = LANTERNS[i].position
        const b = LANTERNS[j].position
        expect(Math.hypot(a[0] - b[0], a[2] - b[2])).toBeGreaterThan(2)
      }
    }
  })

  it("keeps plants, notes, pipes and the rug inside the room", () => {
    expect(PLANTS).toHaveLength(3)
    for (const plant of PLANTS) {
      expect(finiteVec(plant.position)).toBe(true)
      expect(plant.position[1]).toBe(0)
      expect(inside(plant.position, -0.25)).toBe(true)
      expect(plant.scale).toBeGreaterThan(0)
    }
    for (const note of HANGING_NOTES) {
      expect(finiteVec(note.position)).toBe(true)
      expect(note.position[0]).toBeCloseTo(ROOM.leftWallX + 0.07)
      // Notes hang on the free wall strip in front of the shelf bank's near end.
      expect(note.position[1]).toBeGreaterThan(3)
      expect(note.position[1]).toBeLessThan(ROOM.wallHeight)
      expect(note.position[2]).toBeGreaterThan(
        SHELF_BANK.nearZ + SHELF_BANK.bayWidth / 2
      )
    }
    expect(finiteVec(NOTES_STRING.from)).toBe(true)
    expect(finiteVec(NOTES_STRING.to)).toBe(true)
    expect(PIPE_RUNS.length).toBeGreaterThanOrEqual(3)
    for (const pipe of PIPE_RUNS) {
      expect(finiteVec(pipe.from)).toBe(true)
      expect(finiteVec(pipe.to)).toBe(true)
      expect(inside(pipe.from)).toBe(true)
      expect(inside(pipe.to)).toBe(true)
      expect(pipe.from[1]).toBeGreaterThan(WALL_BANNER.sign.center[1])
      expect(pipe.radius).toBeGreaterThan(0)
    }
    expect(finiteVec(RUG.center)).toBe(true)
    expect(RUG.center[1]).toBeGreaterThan(ROOM.floorY)
    expect(RUG.center[1]).toBeLessThan(DROP_RING_Y)
    expect(RUG.center[0] - RUG.width / 2).toBeGreaterThan(ROOM.minX)
  })
})

describe("robot path (C25)", () => {
  it("follows hatch → pickup → lift → lane → turn → exit in 2.8 s", () => {
    expect(ROBOT_PATH.map((p) => p.id)).toEqual([
      "hatch",
      "pickup",
      "lift",
      "lane",
      "turn",
      "exit",
    ])
    expect(ROBOT_PATH[0].position).toEqual([5.7, 0, -1.0])
    expect(ROBOT_PATH[1].position).toEqual([4.0, 0, -0.9])
    expect(ROBOT_PATH[2].position).toEqual([4.0, 0, -0.9])
    expect(ROBOT_PATH[3].position).toEqual([3.2, 0, 1.0])
    expect(ROBOT_PATH[4].position).toEqual([5.0, 0, 2.2])
    expect(ROBOT_PATH[5].position).toEqual([7.5, 0, 2.6])
    expect(ROBOT_PATH[0].atSeconds).toBe(0)
    expect(ROBOT_PATH[5].atSeconds).toBe(ROBOT.totalSeconds)
    expect(ROBOT.totalSeconds).toBe(2.8)
    for (let i = 1; i < ROBOT_PATH.length; i++) {
      expect(ROBOT_PATH[i].atSeconds).toBeGreaterThan(
        ROBOT_PATH[i - 1].atSeconds
      )
    }
    for (const point of ROBOT_PATH) {
      expect(finiteVec(point.position)).toBe(true)
      expect(point.position[1]).toBe(0)
    }
    expect(ROBOT.height).toBeLessThanOrEqual(0.5)
    expect(ROBOT_TRACK_POINTS).toHaveLength(5)
    // The in-place lift bounce is skipped on the dotted track.
    const pickupVisits = ROBOT_TRACK_POINTS.filter(
      (p) => p[0] === 4.0 && p[2] === -0.9
    )
    expect(pickupVisits).toHaveLength(1)
  })

  it("never crosses a mixer slot, the hearth slab or the chest tray", () => {
    for (let t = 0; t <= ROBOT.totalSeconds + 1e-9; t += 0.02) {
      const s = sampleRobotPath(t)
      expect(inSlab(s.x, s.z)).toBe(false)
      for (const slot of MIXER_SLOTS) {
        expect(
          Math.hypot(s.x - slot.ground[0], s.z - slot.ground[2])
        ).toBeGreaterThan(slot.radius)
      }
      expect(
        Math.hypot(s.x - CHEST.ground[0], s.z - CHEST.ground[2])
      ).toBeGreaterThan(0.6)
    }
  })
})

describe("sampleRobotPath", () => {
  it("samples each leg and phase at its boundaries", () => {
    const start = sampleRobotPath(0)
    expect([start.x, start.y, start.z]).toEqual([5.7, 0, -1.0])
    expect(start.phase).toBe("walk-empty")
    expect(start.carrying).toBe(false)
    expect(start.facing).toBe("left")
    expect(start.opacity).toBe(1)
    expect(start.progress).toBe(0)
    expect(start.leg).toBe("hatch")

    const arriving = sampleRobotPath(0.7)
    expect(arriving.x).toBeCloseTo(4.0)
    expect(arriving.z).toBeCloseTo(-0.9)
    expect(arriving.phase).toBe("pickup")
    expect(arriving.carrying).toBe(false)
    expect(arriving.leg).toBe("pickup")

    const midLift = sampleRobotPath(0.84)
    expect(midLift.x).toBeCloseTo(4.0)
    expect(midLift.z).toBeCloseTo(-0.9)
    expect(midLift.y).toBeCloseTo(ROBOT.liftBounce)
    expect(midLift.carrying).toBe(true)
    expect(midLift.phase).toBe("pickup")

    const lifted = sampleRobotPath(0.98)
    expect(lifted.y).toBeCloseTo(0)
    expect(lifted.carrying).toBe(true)
    expect(lifted.phase).toBe("carry")
    expect(lifted.leg).toBe("lift")

    const lane = sampleRobotPath(1.62)
    expect(lane.x).toBeCloseTo(3.2)
    expect(lane.z).toBeCloseTo(1.0)
    expect(lane.leg).toBe("lane")
    expect(lane.facing).toBe("right")
    expect(lane.phase).toBe("carry")
    expect(lane.opacity).toBe(1)

    const turn = sampleRobotPath(2.24)
    expect(turn.x).toBeCloseTo(5.0)
    expect(turn.z).toBeCloseTo(2.2)
    expect(turn.leg).toBe("turn")

    const fading = sampleRobotPath(2.6)
    expect(fading.phase).toBe("exit")
    expect(fading.opacity).toBeCloseTo((2.8 - 2.6) / 0.3)
    expect(fading.x).toBeGreaterThan(5.0)
    expect(fading.x).toBeLessThan(7.5)

    const end = sampleRobotPath(2.8)
    expect([end.x, end.y, end.z]).toEqual([7.5, 0, 2.6])
    expect(end.opacity).toBe(0)
    expect(end.progress).toBe(1)
    expect(end.phase).toBe("exit")
  })

  it("clamps out-of-range and non-finite times", () => {
    expect(sampleRobotPath(-3)).toEqual(sampleRobotPath(0))
    expect(sampleRobotPath(99).opacity).toBe(0)
    expect(sampleRobotPath(99).x).toBe(7.5)
    // Non-finite input is treated like t = 0 (documented clamp).
    expect(sampleRobotPath(Number.NaN)).toEqual(sampleRobotPath(0))
    expect(sampleRobotPath(Number.POSITIVE_INFINITY)).toEqual(
      sampleRobotPath(0)
    )
  })

  it("is finite, continuous and stays on the track for the whole walk", () => {
    const step = 0.005
    let previous = sampleRobotPath(0)
    const legs = new Set<string>()
    for (let t = step; t <= ROBOT.totalSeconds + 1e-9; t += step) {
      const current = sampleRobotPath(t)
      expect(Number.isFinite(current.x)).toBe(true)
      expect(Number.isFinite(current.y)).toBe(true)
      expect(Number.isFinite(current.z)).toBe(true)
      expect(current.y).toBeGreaterThanOrEqual(0)
      expect(current.opacity).toBeGreaterThanOrEqual(0)
      expect(current.opacity).toBeLessThanOrEqual(1)
      expect(current.progress).toBeGreaterThanOrEqual(0)
      expect(current.progress).toBeLessThanOrEqual(1)
      const jump = Math.hypot(
        current.x - previous.x,
        current.y - previous.y,
        current.z - previous.z
      )
      expect(jump).toBeLessThan(0.12)
      legs.add(previous.leg)
      previous = current
    }
    expect([...legs].sort()).toEqual([
      "hatch",
      "lane",
      "lift",
      "pickup",
      "turn",
    ])

    // Walk-empty heads left (−x), the carry walk eventually heads right (+x).
    expect(sampleRobotPath(0.35).x).toBeLessThan(5.7)
    expect(sampleRobotPath(0.35).x).toBeGreaterThan(4.0)
    expect(sampleRobotPath(1.0).x).toBeLessThan(4.0)
    expect(sampleRobotPath(2.0).x).toBeGreaterThan(3.2)
  })

  it("exports the public lookup helpers", () => {
    // Guard against accidental removal of documented helpers.
    expect(typeof anchors.isHotspotId).toBe("function")
    expect(typeof anchors.getMixerSlot).toBe("function")
    expect(typeof anchors.sampleRobotPath).toBe("function")
  })
})
