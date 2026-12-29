import { afterEach, describe, expect, it, vi } from "vitest"

import { CONTAINER_TYPES, type ContainerType } from "@/lib/container"
import {
  FALLBACK_DECAL_ANCHORS,
  FALLBACK_DECAL_SIZE,
  FALLBACK_PARTS,
  containerFallbackMaterialCount,
  disposeContainerFallbackMaterials,
  getFallbackMaterial,
} from "./ContainerFallback"

afterEach(() => {
  disposeContainerFallbackMaterials()
  vi.restoreAllMocks()
})

describe("ContainerFallback procedural silhouettes", () => {
  it("defines parts for all 4 container kinds", () => {
    expect(Object.keys(FALLBACK_PARTS).sort()).toEqual([...CONTAINER_TYPES].sort())
    for (const kind of CONTAINER_TYPES) {
      const parts = FALLBACK_PARTS[kind]
      expect(parts.length).toBeGreaterThanOrEqual(4)
      for (const part of parts) {
        expect(part.height).toBeGreaterThan(0)
        expect(part.radiusTop).toBeGreaterThan(0)
        expect(part.radiusBottom).toBeGreaterThan(0)
        expect(part.segments).toBeGreaterThanOrEqual(3)
        expect(part.color).toMatch(/^#[0-9A-F]{6}$/)
        // Every stacked cylinder stays inside the unit container.
        expect(Math.max(part.radiusTop, part.radiusBottom)).toBeLessThanOrEqual(0.5)
        expect(part.y - part.height / 2).toBeGreaterThanOrEqual(-0.5)
        expect(part.y + part.height / 2).toBeLessThanOrEqual(0.5)
      }
    }
  })

  it("gives every kind a distinguishable silhouette (width vs height)", () => {
    const metrics = (kind: ContainerType) => {
      const parts = FALLBACK_PARTS[kind]
      const width = Math.max(
        ...parts.map((p) => Math.max(p.radiusTop, p.radiusBottom) * 2)
      )
      const bottom = Math.min(...parts.map((p) => p.y - p.height / 2))
      const top = Math.max(...parts.map((p) => p.y + p.height / 2))
      return { width, bottom, height: top - bottom, top }
    }
    const m = Object.fromEntries(
      CONTAINER_TYPES.map((kind) => [kind, metrics(kind)])
    ) as Record<ContainerType, ReturnType<typeof metrics>>

    // Solid = wide wooden bowl: the widest and lowest silhouette.
    expect(m.solid.width).toBeGreaterThan(m.gas.width)
    expect(m.solid.width).toBeGreaterThan(m.liquid.width)
    expect(m.solid.width).toBeGreaterThan(m.unknown.width)
    expect(m.solid.height).toBeLessThan(m.gas.height)
    expect(m.solid.height).toBeLessThan(m.liquid.height)
    // Gas = tall slim bottle: tallest of all.
    expect(m.gas.height).toBeGreaterThan(m.liquid.height)
    expect(m.gas.height).toBeGreaterThan(m.unknown.height)
    expect(m.gas.width).toBeLessThan(m.liquid.width)
    expect(m.gas.width).toBeLessThan(m.unknown.width)
    // Liquid flask is taller than the squat jar, with a narrower footprint.
    expect(m.liquid.height).toBeGreaterThan(m.unknown.height)
    expect(m.liquid.width).toBeLessThan(m.unknown.width)
    // All four sit on a common base line (shelf board).
    for (const kind of CONTAINER_TYPES) {
      expect(m[kind].bottom).toBeCloseTo(-0.42, 2)
    }
  })

  it("places the logo decal on the front, at 10/32 of the container edge", () => {
    expect(FALLBACK_DECAL_SIZE).toBe(0.3125)
    for (const kind of CONTAINER_TYPES) {
      const anchor = FALLBACK_DECAL_ANCHORS[kind]
      expect(anchor.z).toBeGreaterThan(0.15)
      expect(anchor.z).toBeLessThan(0.5)
      expect(anchor.y).toBeLessThan(0)
      expect(anchor.y).toBeGreaterThan(-0.5)
      // Decal quad fits vertically inside the container.
      expect(Math.abs(anchor.y) + FALLBACK_DECAL_SIZE / 2).toBeLessThan(0.5)
    }
  })

  it("uses distinct anchors per kind (bowl tag, gas hanging tag, flask label, jar)", () => {
    const keys = CONTAINER_TYPES.map(
      (kind) => `${FALLBACK_DECAL_ANCHORS[kind].y}:${FALLBACK_DECAL_ANCHORS[kind].z}`
    )
    expect(new Set(keys).size).toBe(CONTAINER_TYPES.length)
  })
})

describe("ContainerFallback shared materials", () => {
  it("shares one lit material per palette hex", () => {
    const a = getFallbackMaterial("#6B4426")
    expect(getFallbackMaterial("#6B4426")).toBe(a)
    const b = getFallbackMaterial("#38B6FF")
    expect(b).not.toBe(a)
    expect(a.color.getHexString()).toBe("6b4426")
    expect(containerFallbackMaterialCount()).toBe(2)
  })

  it("disposes every shared material on reset and recreates lazily", () => {
    const a = getFallbackMaterial("#F2DFB8")
    const spy = vi.spyOn(a, "dispose")
    disposeContainerFallbackMaterials()
    expect(spy).toHaveBeenCalledTimes(1)
    expect(containerFallbackMaterialCount()).toBe(0)
    expect(() => disposeContainerFallbackMaterials()).not.toThrow()
    const fresh = getFallbackMaterial("#F2DFB8")
    expect(fresh).not.toBe(a)
    expect(containerFallbackMaterialCount()).toBe(1)
  })
})
