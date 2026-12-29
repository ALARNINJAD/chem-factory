import { afterEach, describe, expect, it, vi } from "vitest"
import {
  LOGO_DECAL_RENDER_ORDER,
  clearLogoDecalMaterials,
  getLogoDecalMaterial,
  logoDecalMaterialCount,
} from "./LogoDecal"
import {
  clearLogoTextureCache,
  createLogoDataTexture,
  getLogoTexture,
} from "./LogoTextureCache"
import { LOGO_SIZE, type LogoGrid } from "@/lib/logo"

function gridOf(hex: string): LogoGrid {
  return Array.from({ length: LOGO_SIZE }, () => Array<string>(LOGO_SIZE).fill(hex))
}

afterEach(() => {
  clearLogoDecalMaterials()
  clearLogoTextureCache()
  vi.restoreAllMocks()
})

describe("LogoDecal shared materials", () => {
  it("uses renderOrder 2 by default (above container planes at 0)", () => {
    expect(LOGO_DECAL_RENDER_ORDER).toBe(2)
  })

  it("shares one unlit, polygon-offset material per logo texture", () => {
    const texture = getLogoTexture(gridOf("#38b6ff"), 1, "liquid")
    const material = getLogoDecalMaterial(texture)
    expect(getLogoDecalMaterial(texture)).toBe(material)
    expect(material.map).toBe(texture)
    expect(material.toneMapped).toBe(false)
    expect(material.depthWrite).toBe(false)
    expect(material.depthTest).toBe(true)
    expect(material.polygonOffset).toBe(true)
    expect(material.polygonOffsetFactor).toBeLessThan(0)
    expect(material.polygonOffsetUnits).toBeLessThan(0)
    expect(material.name).toBe("logo-decal")
    expect(logoDecalMaterialCount()).toBe(1)
  })

  it("creates distinct materials for distinct logo textures", () => {
    const a = createLogoDataTexture(gridOf("#38b6ff"))
    const b = createLogoDataTexture(gridOf("#e08a2c"))
    const ma = getLogoDecalMaterial(a)
    const mb = getLogoDecalMaterial(b)
    expect(ma).not.toBe(mb)
    expect(ma.map).toBe(a)
    expect(mb.map).toBe(b)
    expect(logoDecalMaterialCount()).toBe(2)
    a.dispose()
    b.dispose()
  })

  it("clearLogoDecalMaterials disposes every material and resets the cache", () => {
    const texture = getLogoTexture(gridOf("#ffe08a"), 2, "solid")
    const material = getLogoDecalMaterial(texture)
    const dispose = vi.spyOn(material, "dispose")
    clearLogoDecalMaterials()
    expect(dispose).toHaveBeenCalledTimes(1)
    expect(logoDecalMaterialCount()).toBe(0)
    const next = getLogoDecalMaterial(texture)
    expect(next).not.toBe(material)
    expect(next.map).toBe(texture)
    // Repeated clear is safe.
    expect(() => clearLogoDecalMaterials()).not.toThrow()
  })
})
