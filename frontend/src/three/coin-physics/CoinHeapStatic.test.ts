import { describe, expect, it } from "vitest"

import { CHEST_TRAY_SIZE } from "../props/Chest"
import { COIN_CYLINDER } from "../materials/geometries"
import { PALETTE } from "../materials/palette"
import {
  COIN_HEAP_DEFAULT_SEED,
  COIN_HEAP_MAX_COINS,
  COIN_MATERIAL_NAME,
  createCoinMaterial,
  staticHeapCount,
  staticHeapLayout,
} from "./CoinHeapStatic"

describe("staticHeapCount", () => {
  it("clamps to the 14-coin static heap capacity", () => {
    expect(COIN_HEAP_MAX_COINS).toBe(14)
    expect(staticHeapCount(0)).toBe(0)
    expect(staticHeapCount(1)).toBe(1)
    expect(staticHeapCount(7)).toBe(7)
    expect(staticHeapCount(14)).toBe(14)
    expect(staticHeapCount(15)).toBe(14)
    expect(staticHeapCount(28)).toBe(14)
    expect(staticHeapCount(10_000)).toBe(14)
  })

  it("floors fractional counts and maps invalid values to 0", () => {
    expect(staticHeapCount(5.9)).toBe(5)
    expect(staticHeapCount(0.9)).toBe(0)
    expect(staticHeapCount(-3)).toBe(0)
    expect(staticHeapCount(Number.NaN)).toBe(0)
    expect(staticHeapCount(Number.POSITIVE_INFINITY)).toBe(0)
    expect(staticHeapCount(Number.NEGATIVE_INFINITY)).toBe(0)
  })
})

describe("staticHeapLayout", () => {
  it("returns one pose per coin, clamped to 0..14", () => {
    expect(staticHeapLayout(0)).toEqual([])
    expect(staticHeapLayout(-4)).toEqual([])
    expect(staticHeapLayout(Number.NaN)).toEqual([])
    expect(staticHeapLayout(Number.POSITIVE_INFINITY)).toEqual([])
    for (const coins of [1, 2, 5, 7, 10, 13, 14]) {
      expect(staticHeapLayout(coins)).toHaveLength(coins)
    }
    expect(staticHeapLayout(28)).toHaveLength(COIN_HEAP_MAX_COINS)
    expect(staticHeapLayout(14)).toHaveLength(COIN_HEAP_MAX_COINS)
  })

  it("is deterministic per (coins, seed) and jitters with a different seed", () => {
    expect(staticHeapLayout(14, 7)).toEqual(staticHeapLayout(14, 7))
    expect(staticHeapLayout(14, COIN_HEAP_DEFAULT_SEED)).toEqual(
      staticHeapLayout(14)
    )
    expect(staticHeapLayout(14, 7)).not.toEqual(staticHeapLayout(14, 8))
    expect(staticHeapLayout(14)).not.toEqual(staticHeapLayout(14, 12345))
  })

  it("coin i is identical for every count > i (prefix-stable, no reshuffle)", () => {
    const full = staticHeapLayout(14, 42)
    for (const coins of [1, 4, 7, 11, 13]) {
      expect(staticHeapLayout(coins, 42)).toEqual(full.slice(0, coins))
    }
  })

  it("keeps every coin inside the chest-mouth tray bounds (local origin, floor y = 0)", () => {
    const halfW = CHEST_TRAY_SIZE.width / 2
    const halfD = CHEST_TRAY_SIZE.depth / 2
    const radius = COIN_CYLINDER.radius
    const poses = staticHeapLayout(14)

    for (const pose of poses) {
      const [x, y, z] = pose.position
      const [rx, ry, rz] = pose.rotation
      expect(Number.isFinite(x)).toBe(true)
      expect(Number.isFinite(y)).toBe(true)
      expect(Number.isFinite(z)).toBe(true)
      expect(Number.isFinite(rx)).toBe(true)
      expect(Number.isFinite(ry)).toBe(true)
      expect(Number.isFinite(rz)).toBe(true)

      // Whole coin (radius margin) inside the tray footprint and above its floor.
      expect(Math.abs(x) + radius).toBeLessThan(halfW)
      expect(Math.abs(z) + radius).toBeLessThan(halfD)
      expect(y - COIN_CYLINDER.height / 2).toBeGreaterThan(0)
      expect(y + radius).toBeLessThan(CHEST_TRAY_SIZE.height)
    }
  })

  it("builds a pile: the centre coin sits first, upper layers stack on top", () => {
    const one = staticHeapLayout(1)
    expect(one).toHaveLength(1)
    expect(Math.abs(one[0].position[0])).toBeLessThan(0.03)
    expect(Math.abs(one[0].position[2])).toBeLessThan(0.03)

    const seven = staticHeapLayout(7)
    const fourteen = staticHeapLayout(14)
    const maxY = (poses: typeof fourteen) =>
      Math.max(...poses.map((pose) => pose.position[1]))

    // 7 coins fill the base layer only; 14 add 3 more layers on top.
    expect(maxY(seven)).toBeLessThan(0.05)
    expect(maxY(fourteen)).toBeGreaterThan(maxY(seven) + 0.1)
    expect(maxY(fourteen)).toBeLessThan(0.25)
    // The crown coin (index 13) is the top of the pile.
    expect(fourteen[13].position[1]).toBe(
      Math.max(...fourteen.map((p) => p.position[1]))
    )
  })

  it("spreads the base ring wider than the top so the heap reads as a mound", () => {
    const poses = staticHeapLayout(14)
    const horizontalRadius = (i: number) =>
      Math.hypot(poses[i].position[0], poses[i].position[2])
    // Ring coins 1..6 surround the centre coin (index 0).
    for (let i = 1; i <= 6; i++) {
      expect(horizontalRadius(i)).toBeGreaterThan(0.2)
      expect(horizontalRadius(i)).toBeGreaterThan(horizontalRadius(0) + 0.15)
    }
    // Crown coin returns to the centre.
    expect(horizontalRadius(13)).toBeLessThan(0.05)
    // Seeded yaw: coins are not all identically oriented.
    const yaws = new Set(poses.map((pose) => pose.rotation[1].toFixed(3)))
    expect(yaws.size).toBeGreaterThan(10)
  })
})

describe("createCoinMaterial", () => {
  it("creates the shared low-poly brass coin look (HVR §6 palette, flat Canvas)", () => {
    const material = createCoinMaterial()
    expect(material.name).toBe(COIN_MATERIAL_NAME)
    expect(material.color.getHexString()).toBe(
      PALETTE.brassGold.slice(1).toLowerCase()
    )
    expect(material.emissive.getHexString()).toBe(
      PALETTE.amber.slice(1).toLowerCase()
    )
    expect(material.flatShading).toBe(true)
    expect(material.toneMapped).toBe(false)
    expect(material.transparent).toBe(false)
    expect(() => material.dispose()).not.toThrow()
  })
})
