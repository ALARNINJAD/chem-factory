import { afterEach, describe, expect, it, vi } from "vitest"
import * as THREE from "three"
import {
  COIN_CYLINDER,
  GEOMETRY_SEGMENTS,
  disposeGeometryCache,
  geometryCacheSize,
  getBoxGeometry,
  getCoinGeometry,
  getCylinderGeometry,
  getPlaneGeometry,
} from "./geometries"

afterEach(() => {
  disposeGeometryCache()
  vi.restoreAllMocks()
})

describe("getPlaneGeometry", () => {
  it("memoizes unit and sized planes", () => {
    const unit = getPlaneGeometry()
    expect(unit).toBeInstanceOf(THREE.PlaneGeometry)
    expect(unit.name).toBe("plane:1x1")
    expect(getPlaneGeometry(1, 1)).toBe(unit)
    expect(getPlaneGeometry()).toBe(unit)
    const wide = getPlaneGeometry(2.2, 1.9)
    expect(wide).not.toBe(unit)
    expect(wide.parameters.width).toBe(2.2)
    expect(wide.parameters.height).toBe(1.9)
    expect(geometryCacheSize()).toBe(2)
  })

  it("quantizes float noise and falls back for invalid sizes", () => {
    const one = getPlaneGeometry(1, 1)
    expect(getPlaneGeometry(1.0004, 0.9996)).toBe(one)
    expect(getPlaneGeometry(0, -5)).toBe(one)
    expect(getPlaneGeometry(Number.NaN, Number.POSITIVE_INFINITY)).toBe(one)
  })
})

describe("getBoxGeometry", () => {
  it("memoizes low-poly boxes per quantized size", () => {
    const box = getBoxGeometry(1, 0.5, 0.25)
    expect(box).toBeInstanceOf(THREE.BoxGeometry)
    expect(box.name).toBe("box:1x0.5x0.25")
    expect(box.parameters.width).toBe(1)
    expect(box.parameters.height).toBe(0.5)
    expect(box.parameters.depth).toBe(0.25)
    expect(box.parameters.widthSegments).toBe(1)
    expect(box.parameters.heightSegments).toBe(1)
    expect(box.parameters.depthSegments).toBe(1)
    // 12 triangles (2 per face) — low-poly budget.
    expect(box.index?.count).toBe(36)
    expect(getBoxGeometry(1, 0.5, 0.25)).toBe(box)
    expect(getBoxGeometry(2, 0.5, 0.25)).not.toBe(box)
  })
})

describe("getCylinderGeometry", () => {
  it("memoizes cylinders with the pedestal segment default (12) and low-poly tris", () => {
    const cylinder = getCylinderGeometry(0.55, 0.65, 1)
    expect(cylinder).toBeInstanceOf(THREE.CylinderGeometry)
    expect(cylinder.parameters.radialSegments).toBe(GEOMETRY_SEGMENTS.pedestal)
    expect(cylinder.parameters.heightSegments).toBe(1)
    expect(cylinder.parameters.openEnded).toBe(false)
    // 12 side quads (24 tris) + 2 caps (12 tris each) = 48 tris.
    expect(cylinder.index?.count).toBe(48 * 3)
    expect(getCylinderGeometry(0.55, 0.65, 1)).toBe(cylinder)
    expect(getCylinderGeometry(0.55, 0.65, 1, 8)).not.toBe(cylinder)
    expect(
      getCylinderGeometry(0.55, 0.65, 1, GEOMETRY_SEGMENTS.pedestal, 1, true)
    ).not.toBe(cylinder)
  })

  it("clamps radial/height segments and falls back for invalid values", () => {
    expect(getCylinderGeometry(1, 1, 1, 1).parameters.radialSegments).toBe(3)
    expect(getCylinderGeometry(1, 1, 1, 999).parameters.radialSegments).toBe(64)
    expect(
      getCylinderGeometry(1, 1, 1, Number.NaN).parameters.radialSegments
    ).toBe(12)
    expect(getCylinderGeometry(1, 1, 1, 8, 0).parameters.heightSegments).toBe(1)
    expect(getCylinderGeometry(1, 1, 1, 8, 1.9).parameters.heightSegments).toBe(
      1
    )
    expect(getCylinderGeometry(1, 1, 1, 8.9).parameters.radialSegments).toBe(8)
  })

  it("open-ended cylinders drop the caps (2 tris per radial segment)", () => {
    const open = getCylinderGeometry(1, 1, 1, 8, 1, true)
    expect(open.parameters.openEnded).toBe(true)
    expect(open.index?.count).toBe(8 * 2 * 3)
  })
})

describe("getCoinGeometry", () => {
  it("uses the §9 coin spec (r 0.1, h 0.03, 8 segments)", () => {
    expect(COIN_CYLINDER).toEqual({
      radius: 0.1,
      height: 0.03,
      radialSegments: 8,
    })
    const coin = getCoinGeometry()
    expect(coin).toBe(getCylinderGeometry(0.1, 0.1, 0.03, 8))
    expect(coin.parameters.radiusTop).toBe(0.1)
    expect(coin.parameters.radiusBottom).toBe(0.1)
    expect(coin.parameters.height).toBe(0.03)
    expect(coin.parameters.radialSegments).toBe(8)
    // 8 side quads (16 tris) + 2 octagon caps (8 tris each) = 32 tris.
    expect(coin.index?.count).toBe(32 * 3)
    coin.computeBoundingBox()
    expect(coin.boundingBox?.min.y).toBeCloseTo(-0.015)
    expect(coin.boundingBox?.max.y).toBeCloseTo(0.015)
  })
})

describe("cache lifecycle", () => {
  it("disposeGeometryCache disposes every geometry and empties the cache", () => {
    const plane = getPlaneGeometry(1.5, 1.5)
    const box = getBoxGeometry(2, 2, 2)
    const cylinder = getCoinGeometry()
    const disposeSpies = [plane, box, cylinder].map((geometry) =>
      vi.spyOn(geometry, "dispose")
    )
    expect(geometryCacheSize()).toBe(3)

    disposeGeometryCache()
    for (const spy of disposeSpies) expect(spy).toHaveBeenCalledTimes(1)
    expect(geometryCacheSize()).toBe(0)

    // After disposal a fresh instance is created on demand.
    expect(getPlaneGeometry(1.5, 1.5)).not.toBe(plane)
    expect(geometryCacheSize()).toBe(1)
    expect(() => disposeGeometryCache()).not.toThrow()
  })
})
