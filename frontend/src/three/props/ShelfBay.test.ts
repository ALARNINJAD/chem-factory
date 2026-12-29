import { describe, expect, it } from "vitest"

import {
  SLOTS_PER_SECTION,
  SHELF_BAY_SIZE,
  groovePosition,
} from "@/lib/container"
import {
  BAY_CONTAINER_Z,
  BAY_DECOR_JARS,
  BAY_DIM_OPACITY,
  BAY_DIM_Z,
  BAY_FRAME_BOARDS,
  BAY_GROOVE_SIZE,
  BAY_GROOVE_Z,
  BAY_LOCK_PLAQUE,
  BAY_LOCK_PADLOCK_SIZE,
  BAY_LOCK_Z,
  disposeShelfBayMaterials,
} from "./ShelfBay"
import {
  SHELF_BANK_DEFAULT_ROTATION,
} from "./ShelfBank"

describe("ShelfBay layout constants (bay-local, bay centre = origin)", () => {
  it("keeps containers in front of grooves, which sit in front of the frame", () => {
    expect(BAY_GROOVE_Z).toBeGreaterThan(0)
    expect(BAY_CONTAINER_Z).toBeGreaterThan(BAY_GROOVE_Z)
    expect(BAY_DIM_Z).toBeGreaterThan(BAY_GROOVE_Z)
    expect(BAY_LOCK_Z).toBeGreaterThan(BAY_DIM_Z)
  })

  it("fits all 10 groove quads inside their 0.45 × 0.62 pitch", () => {
    expect(SLOTS_PER_SECTION).toBe(10)
    expect(BAY_GROOVE_SIZE.width).toBeLessThan(0.45)
    expect(BAY_GROOVE_SIZE.height).toBeLessThan(0.62)
    for (let i = 1; i <= SLOTS_PER_SECTION; i++) {
      const g = groovePosition(i)!
      expect(Math.abs(g.x) + BAY_GROOVE_SIZE.width / 2).toBeLessThanOrEqual(
        SHELF_BAY_SIZE.width / 2
      )
      expect(Math.abs(g.y) + BAY_GROOVE_SIZE.height / 2).toBeLessThanOrEqual(
        SHELF_BAY_SIZE.height / 2
      )
    }
  })

  it("pins the lock overlay geometry and dim strengths", () => {
    expect(BAY_LOCK_PADLOCK_SIZE).toBe(0.42)
    expect(BAY_LOCK_PLAQUE).toEqual({ width: 0.96, height: 0.32, y: -0.36 })
    expect(BAY_DIM_OPACITY.locked).toBeLessThan(BAY_DIM_OPACITY.future)
    expect(BAY_DIM_OPACITY.locked).toBeGreaterThan(0)
    expect(BAY_DIM_OPACITY.future).toBeLessThan(1)
    // Padlock and plaque sit above the dim overlay.
    expect(BAY_LOCK_Z).toBeGreaterThan(BAY_DIM_Z)
  })

  it("defines 4 procedural frame boards and 2 pantry jars", () => {
    expect(BAY_FRAME_BOARDS).toHaveLength(4)
    expect(BAY_FRAME_BOARDS.every((b) => Math.abs(b.y) < SHELF_BAY_SIZE.height / 2)).toBe(true)
    expect(BAY_DECOR_JARS).toHaveLength(2)
    expect(BAY_DECOR_JARS.map((j) => j.type)).toEqual(["unknown", "solid"])
    for (const jar of BAY_DECOR_JARS) {
      expect(Math.abs(jar.x) + jar.size / 2).toBeLessThan(SHELF_BAY_SIZE.width / 2)
      expect(Math.abs(jar.y) + jar.size / 2).toBeLessThan(SHELF_BAY_SIZE.height / 2)
    }
  })

  it("disposeShelfBayMaterials is idempotent", () => {
    expect(() => disposeShelfBayMaterials()).not.toThrow()
    expect(() => disposeShelfBayMaterials()).not.toThrow()
  })

})

describe("ShelfBank wall orientation", () => {
  it("faces +X out of the left wall by default (rotation.y = +π/2)", () => {
    expect(SHELF_BANK_DEFAULT_ROTATION).toEqual([0, Math.PI / 2, 0])
  })
})
