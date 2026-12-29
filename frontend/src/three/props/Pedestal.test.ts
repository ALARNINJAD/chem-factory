import { describe, expect, it } from "vitest"

import type { MixerSlot } from "@/api/types"
import {
  PEDESTAL_LOCKED_TINT,
  PEDESTAL_NUMERALS,
  numeralBlocks,
  stationBasicMaterial,
  stationLambertMaterial,
} from "./Pedestal"

const SLOTS: readonly MixerSlot[] = [1, 2, 3, 4]

describe("Pedestal numerals", () => {
  it("models a 3×5 bitmap numeral for each slot 1..4", () => {
    for (const slot of SLOTS) {
      const rows = PEDESTAL_NUMERALS[slot]
      expect(rows).toHaveLength(5)
      for (const row of rows) {
        expect(row).toHaveLength(3)
        expect(/^[.#]+$/.test(row)).toBe(true)
      }
      expect(rows.join("")).toContain("#")
    }
    // All four numerals are distinct shapes (readable without colour).
    const shapes = SLOTS.map((s) => PEDESTAL_NUMERALS[s].join("/"))
    expect(new Set(shapes).size).toBe(4)
  })

  it("builds one centred pixel block per lit bit", () => {
    const expectedCounts: Record<MixerSlot, number> = {
      1: 8,
      2: 11,
      3: 11,
      4: 9,
    }
    const cell = 0.05
    const origin = [0, 0.4, 0.53] as const
    for (const slot of SLOTS) {
      const blocks = numeralBlocks(slot, origin, cell, 0.04)
      expect(blocks).toHaveLength(expectedCounts[slot])
      for (const b of blocks) {
        expect(Number.isFinite(b.x)).toBe(true)
        expect(Number.isFinite(b.y)).toBe(true)
        expect(Math.abs(b.x - origin[0])).toBeLessThan(1.5 * cell)
        expect(Math.abs(b.y - origin[1])).toBeLessThan(2.5 * cell)
        expect(b.z).toBeCloseTo(origin[2], 6)
        expect(b.w).toBe(cell)
        expect(b.h).toBe(cell)
        expect(b.d).toBe(0.04)
      }
      // No two blocks share a grid cell.
      const cells = new Set(
        blocks.map((b) => `${b.x.toFixed(3)}:${b.y.toFixed(3)}`)
      )
      expect(cells.size).toBe(blocks.length)
    }
  })

  it("keeps the digits inside the glyph box and centred on the origin", () => {
    const cell = 0.045
    for (const slot of SLOTS) {
      const blocks = numeralBlocks(slot, [2, 1, 0], cell)
      const xs = blocks.map((b) => b.x)
      const ys = blocks.map((b) => b.y)
      const midX = (Math.min(...xs) + Math.max(...xs)) / 2
      const midY = (Math.min(...ys) + Math.max(...ys)) / 2
      expect(midX).toBeCloseTo(2, 6)
      expect(midY).toBeCloseTo(1, 6)
      expect(Math.max(...xs) - Math.min(...xs)).toBeLessThanOrEqual(
        2 * cell + 1e-9
      )
      expect(Math.max(...ys) - Math.min(...ys)).toBeLessThanOrEqual(
        4 * cell + 1e-9
      )
    }
  })
})

describe("Pedestal shared station kit", () => {
  it("pins the locked dim tint to ×0.65 (≈ #a6a6a6)", () => {
    expect(PEDESTAL_LOCKED_TINT).toBe("#a6a6a6")
    expect(Number.parseInt("a6", 16) / 255).toBeCloseTo(0.65, 2)
  })

  it("caches basic materials by colour + options and keeps colours exact", () => {
    const a = stationBasicMaterial("#38B6FF")
    const b = stationBasicMaterial("#38B6FF")
    expect(a).toBe(b)
    expect(a.toneMapped).toBe(false)
    expect(a.color.getHexString()).toBe("38b6ff")

    const faded = stationBasicMaterial("#38B6FF", {
      transparent: true,
      opacity: 0.5,
    })
    expect(faded).not.toBe(a)
    expect(faded.transparent).toBe(true)
    expect(faded.opacity).toBe(0.5)

    const other = stationBasicMaterial("#F2B33D")
    expect(other).not.toBe(a)
  })

  it("caches lambert materials and shades them without scene lights", () => {
    const a = stationLambertMaterial("#6B4426")
    const b = stationLambertMaterial("#6B4426")
    expect(a).toBe(b)
    expect(a.emissive.getHexString()).toBe("6b4426")
    expect(a.emissiveIntensity).toBeCloseTo(0.35, 5)

    const stoneA = stationLambertMaterial("#ffffff", {
      emissive: "#8A8F96",
      emissiveIntensity: 0.32,
    })
    const stoneB = stationLambertMaterial("#ffffff", {
      emissive: "#8A8F96",
      emissiveIntensity: 0.32,
    })
    expect(stoneA).toBe(stoneB)
    expect(stoneA.emissive.getHexString()).toBe("8a8f96")
    expect(stoneA.emissiveIntensity).toBeCloseTo(0.32, 5)

    const dimmed = stationLambertMaterial(PEDESTAL_LOCKED_TINT, {
      emissive: "#3D4248",
      emissiveIntensity: 0.32,
    })
    expect(dimmed).not.toBe(stoneA)
  })
})
