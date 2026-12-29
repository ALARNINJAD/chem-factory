import { afterEach, describe, expect, it } from "vitest"
import * as THREE from "three"

import {
  getAlchemyTableGeometry,
  getBarrelGeometries,
  getBookcaseBooks,
  getBookcaseGeometry,
  getCandelabraGeometries,
  getChandelierGeometries,
  getCobwebGeometry,
  getCrystalClusterGeometry,
  getGothicWindowGeometries,
  getSkullGeometries,
  mergeSolidParts,
  resetDressingCaches,
  trs,
} from "./realDressingGeo"

afterEach(() => {
  resetDressingCaches()
})

function finiteGeometry(geometry: THREE.BufferGeometry): boolean {
  const position = geometry.getAttribute("position")
  if (!position || position.count === 0) return false
  for (let i = 0; i < position.count; i++) {
    if (
      !Number.isFinite(position.getX(i)) ||
      !Number.isFinite(position.getY(i)) ||
      !Number.isFinite(position.getZ(i))
    ) {
      return false
    }
  }
  return true
}

describe("mergeSolidParts", () => {
  it("merges boxes with transforms into one position+normal geometry", () => {
    const merged = mergeSolidParts([
      { geometry: new THREE.BoxGeometry(1, 1, 1), matrix: trs(0, 0, 0) },
      { geometry: new THREE.BoxGeometry(2, 2, 2), matrix: trs(3, 0, 0) },
    ])
    expect(finiteGeometry(merged)).toBe(true)
    expect(merged.getAttribute("position").count).toBe(72) // 2 × 36 non-indexed
    expect(merged.getAttribute("normal")).toBeTruthy()
    expect(merged.getAttribute("uv")).toBeUndefined()
    merged.computeBoundingBox()
    expect(merged.boundingBox?.min.x).toBeCloseTo(-0.5)
    expect(merged.boundingBox?.max.x).toBeCloseTo(4)
  })
})

describe("dark-fantasy set dressing geometry (cached, real 3D)", () => {
  it("builds the gothic window (stone arch frame, UV-mapped glass, tracery)", () => {
    const window = getGothicWindowGeometries()
    expect(finiteGeometry(window.frame)).toBe(true)
    expect(finiteGeometry(window.glass)).toBe(true)
    expect(finiteGeometry(window.tracery)).toBe(true)
    expect(finiteGeometry(window.stonework)).toBe(true)
    // Glass UVs are remapped into 0..1 so the stained-glass texture maps once.
    const uv = window.glass.getAttribute("uv")
    for (let i = 0; i < uv.count; i++) {
      expect(uv.getX(i)).toBeGreaterThanOrEqual(-1e-5)
      expect(uv.getX(i)).toBeLessThanOrEqual(1 + 1e-5)
      expect(uv.getY(i)).toBeGreaterThanOrEqual(-1e-5)
      expect(uv.getY(i)).toBeLessThanOrEqual(1 + 1e-5)
    }
    expect(getGothicWindowGeometries()).toBe(window)
  })

  it("builds the chandelier with six candles + flames + herbs + tattered cloth", () => {
    const chandelier = getChandelierGeometries()
    expect(finiteGeometry(chandelier.iron)).toBe(true)
    expect(finiteGeometry(chandelier.wax)).toBe(true)
    expect(finiteGeometry(chandelier.flames)).toBe(true)
    expect(finiteGeometry(chandelier.herbs)).toBe(true)
    expect(finiteGeometry(chandelier.cloth)).toBe(true)
    expect(chandelier.candlePositions).toHaveLength(6)
    for (const [x, y, z] of chandelier.candlePositions) {
      expect(Number.isFinite(x + y + z)).toBe(true)
      expect(y).toBeGreaterThan(0.2)
    }
    expect(getChandelierGeometries()).toBe(chandelier)
  })

  it("builds floor candelabras, barrels, bookcase + grimoires, alchemy table, skull", () => {
    const candelabra = getCandelabraGeometries()
    expect(finiteGeometry(candelabra.iron)).toBe(true)
    expect(finiteGeometry(candelabra.flames)).toBe(true)
    expect(candelabra.flameCentre[1]).toBeGreaterThan(1.3)

    const barrel = getBarrelGeometries()
    expect(finiteGeometry(barrel.wood)).toBe(true)
    expect(finiteGeometry(barrel.hoops)).toBe(true)
    barrel.wood.computeBoundingBox()
    expect(barrel.wood.boundingBox?.max.y).toBeGreaterThan(0.7)

    const bookcase = getBookcaseGeometry()
    expect(finiteGeometry(bookcase)).toBe(true)
    bookcase.computeBoundingBox()
    expect(bookcase.boundingBox?.max.y).toBeGreaterThan(2.5)
    const books = getBookcaseBooks()
    expect(books.length).toBeGreaterThan(30)
    for (const book of books) {
      expect(book.x).toBeGreaterThan(-0.75)
      expect(book.x).toBeLessThan(0.75)
      expect(book.y).toBeGreaterThan(0.1)
      expect(book.y).toBeLessThan(2.4)
      expect(book.color).toMatch(/^#[0-9a-f]{6}$/)
    }

    const table = getAlchemyTableGeometry()
    expect(finiteGeometry(table)).toBe(true)
    table.computeBoundingBox()
    expect(table.boundingBox?.max.y).toBeCloseTo(0.81, 2)

    const skull = getSkullGeometries()
    expect(finiteGeometry(skull.bone)).toBe(true)
    expect(finiteGeometry(skull.sockets)).toBe(true)
  })

  it("builds crystal clusters + cobweb line geometry and resets caches", () => {
    const crystals = getCrystalClusterGeometry(3)
    expect(finiteGeometry(crystals)).toBe(true)
    crystals.computeBoundingBox()
    expect((crystals.boundingBox?.max.y ?? 0) - (crystals.boundingBox?.min.y ?? 0)).toBeGreaterThan(0.3)

    const web = getCobwebGeometry(0.9, 7, 3)
    const position = web.getAttribute("position")
    expect(position.count).toBeGreaterThan(40)
    expect(position.count % 2).toBe(0)
    expect(finiteGeometry(web)).toBe(true)

    const before = getChandelierGeometries()
    resetDressingCaches()
    expect(getChandelierGeometries()).not.toBe(before)
  })
})
