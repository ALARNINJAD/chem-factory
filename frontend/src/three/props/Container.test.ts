import { afterEach, describe, expect, it, vi } from "vitest"
import * as THREE from "three"

import {
  containerSpriteMaterialCount,
  clearQtyChipTextureCache,
  disposeContainerSpriteMaterials,
  getContainerSpriteMaterial,
  getQtyChipTexture,
  qtyChipCacheSize,
  resolveContainerKind,
  unitDecalPlacement,
} from "./Container"
import { clearLogoTextureCache, createLogoDataTexture } from "@/three/logos/LogoTextureCache"
import { LOGO_SIZE, type LogoGrid } from "@/lib/logo"

function gridOf(hex: string): LogoGrid {
  return Array.from({ length: LOGO_SIZE }, () => Array<string>(LOGO_SIZE).fill(hex))
}

function fakeTexture(name: string): THREE.Texture {
  const texture = new THREE.Texture()
  texture.name = name
  return texture
}

interface FakeCtx {
  fillStyle: string
  font: string
  textAlign: string
  textBaseline: string
  fillRect: ReturnType<typeof vi.fn>
  fillText: ReturnType<typeof vi.fn>
  measureText: ReturnType<typeof vi.fn>
}

function installFakeCanvas() {
  const ctx: FakeCtx = {
    fillStyle: "",
    font: "",
    textAlign: "",
    textBaseline: "",
    fillRect: vi.fn(),
    fillText: vi.fn(),
    // Rough proportional width: 5 px per character at 8 px, scale with font size.
    measureText: vi.fn((text: string) => {
      const match = /(\d+(?:\.\d+)?)px/.exec(ctx.font)
      const px = match ? Number(match[1]) : 8
      return { width: text.length * px * 0.7 }
    }),
  }
  const spy = vi
    .spyOn(HTMLCanvasElement.prototype, "getContext")
    .mockImplementation((() => ctx) as never)
  return { ctx, spy }
}

afterEach(() => {
  disposeContainerSpriteMaterials()
  clearQtyChipTextureCache()
  clearLogoTextureCache()
  vi.restoreAllMocks()
})

describe("resolveContainerKind (C27 in Container props)", () => {
  it("prefers an explicit resolved kind, even unknown", () => {
    expect(
      resolveContainerKind({ type: "gas", meta: { material_type: "solid" }, materialName: "water" })
    ).toBe("gas")
    expect(resolveContainerKind({ type: "unknown", materialName: "water" })).toBe("unknown")
  })

  it("treats other type strings as raw material_type with seeded-name fallback", () => {
    expect(resolveContainerKind({ type: "", materialName: "warm_air" })).toBe("gas")
    expect(resolveContainerKind({ type: "plasma", meta: { material_name: "Water" } })).toBe("liquid")
    expect(resolveContainerKind({ type: "", materialName: "water", meta: { material_type: "solid" } })).toBe("liquid")
    expect(resolveContainerKind({ type: "", materialName: "mystery" })).toBe("unknown")
  })

  it("resolves from meta/materialName when no type is given", () => {
    expect(resolveContainerKind({ meta: { material_type: "solid" }, materialName: "water" })).toBe("solid")
    expect(resolveContainerKind({ meta: { material_type: "" }, materialName: "Water" })).toBe("liquid")
    expect(resolveContainerKind({ materialName: "dirt" })).toBe("solid")
    expect(resolveContainerKind({})).toBe("unknown")
  })
})

describe("unit decal placement", () => {
  it("pins the logo quad in unit-container coordinates", () => {
    expect(unitDecalPlacement("solid")).toEqual({
      x: 0,
      y: -0.09375,
      z: 0.0078125,
      width: 0.3125,
      height: 0.3125,
    })
    expect(unitDecalPlacement("gas")).toEqual({
      x: 0,
      y: -0.125,
      z: 0.0078125,
      width: 0.3125,
      height: 0.3125,
    })
    expect(unitDecalPlacement("liquid")).toEqual(unitDecalPlacement("gas"))
    expect(unitDecalPlacement("unknown")).toEqual(unitDecalPlacement("gas"))
  })
})

describe("container sprite / overlay materials", () => {
  it("shares one opaque-pass sprite material per texture (no z-fight, exact colours)", () => {
    const texture = fakeTexture("container-solid")
    const material = getContainerSpriteMaterial(texture)
    expect(getContainerSpriteMaterial(texture)).toBe(material)
    expect(getContainerSpriteMaterial(texture, "sprite")).toBe(material)
    expect(material.map).toBe(texture)
    expect(material.transparent).toBe(false)
    expect(material.alphaTest).toBe(0.5)
    expect(material.toneMapped).toBe(false)
    expect(material.depthWrite).toBe(true)
    expect(material.polygonOffset).toBe(false)
    expect(material.name).toBe("container-sprite")
    // The texture's pair (opaque sprite + transparent overlay) is built lazily together.
    expect(containerSpriteMaterialCount()).toBe(2)
  })

  it("uses a separate transparent overlay material for chips/stars", () => {
    const texture = fakeTexture("star")
    const overlay = getContainerSpriteMaterial(texture, "overlay")
    const sprite = getContainerSpriteMaterial(texture, "sprite")
    expect(overlay).not.toBe(sprite)
    expect(overlay.map).toBe(texture)
    expect(overlay.transparent).toBe(true)
    expect(overlay.alphaTest).toBe(0.5)
    expect(overlay.toneMapped).toBe(false)
    expect(overlay.depthWrite).toBe(false)
    expect(overlay.polygonOffset).toBe(true)
    expect(overlay.polygonOffsetFactor).toBeLessThan(0)
    expect(overlay.polygonOffsetUnits).toBeLessThan(0)
    expect(overlay.name).toBe("container-overlay")
    expect(containerSpriteMaterialCount()).toBe(2)
  })

  it("creates distinct materials per texture and disposes them on reset", () => {
    const a = fakeTexture("a")
    const b = fakeTexture("b")
    const ma = getContainerSpriteMaterial(a)
    const mb = getContainerSpriteMaterial(b)
    expect(ma).not.toBe(mb)
    const spyA = vi.spyOn(ma, "dispose")
    const spyB = vi.spyOn(mb, "dispose")
    disposeContainerSpriteMaterials()
    expect(spyA).toHaveBeenCalledTimes(1)
    expect(spyB).toHaveBeenCalledTimes(1)
    expect(containerSpriteMaterialCount()).toBe(0)
    const fresh = getContainerSpriteMaterial(a)
    expect(fresh).not.toBe(ma)
    expect(containerSpriteMaterialCount()).toBe(2)
    expect(() => disposeContainerSpriteMaterials()).not.toThrow()
  })
})

describe("qty chip texture cache", () => {
  it("returns null and caches the miss when no 2D canvas is available", () => {
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(
      (() => null) as never
    )
    expect(getQtyChipTexture("×3")).toBeNull()
    expect(qtyChipCacheSize()).toBe(1)
    expect(getQtyChipTexture("×3")).toBeNull()
    expect(qtyChipCacheSize()).toBe(1)
    expect(getQtyChipTexture("×4")).toBeNull()
    expect(qtyChipCacheSize()).toBe(2)
    clearQtyChipTextureCache()
    expect(qtyChipCacheSize()).toBe(0)
  })

  it("paints a 32×16 Deep Wood / Parchment chip and configures a pixel CanvasTexture", () => {
    const { ctx } = installFakeCanvas()
    const texture = getQtyChipTexture("×3")
    expect(texture).toBeInstanceOf(THREE.CanvasTexture)
    if (!texture) return
    const canvas = texture.image as HTMLCanvasElement
    expect(canvas.width).toBe(32)
    expect(canvas.height).toBe(16)
    expect(texture.magFilter).toBe(THREE.NearestFilter)
    expect(texture.minFilter).toBe(THREE.NearestFilter)
    expect(texture.generateMipmaps).toBe(false)
    expect(texture.colorSpace).toBe(THREE.SRGBColorSpace)
    expect(texture.name).toBe("qty-chip:×3")
    // Plaque fill, 4 border strips, then the label text.
    expect(ctx.fillRect).toHaveBeenCalledWith(0, 0, 32, 16)
    expect(ctx.fillText).toHaveBeenCalledWith("×3", 16, 8.5)
    expect(ctx.font).toContain("8px")
    expect(ctx.font).toContain("Pixelify Sans")
    // Cached per label: no repaint, same texture instance.
    ctx.fillRect.mockClear()
    expect(getQtyChipTexture("×3")).toBe(texture)
    expect(ctx.fillRect).not.toHaveBeenCalled()
    expect(qtyChipCacheSize()).toBe(1)
    // A different label paints a new texture.
    const other = getQtyChipTexture("12/10")
    expect(other).not.toBe(texture)
    expect(qtyChipCacheSize()).toBe(2)
  })

  it("shrinks the font to fit long overfull labels and disposes on clear", () => {
    const { ctx } = installFakeCanvas()
    const texture = getQtyChipTexture("9999/20")
    expect(texture).not.toBeNull()
    if (!texture) return
    const match = /(\d+)px/.exec(ctx.font)
    const px = match ? Number(match[1]) : 99
    expect(px).toBeLessThan(8)
    expect(px).toBeGreaterThanOrEqual(5)
    const dispose = vi.spyOn(texture, "dispose")
    clearQtyChipTextureCache()
    expect(dispose).toHaveBeenCalledTimes(1)
    expect(qtyChipCacheSize()).toBe(0)
  })
})

describe("logo texture interop with container sizes", () => {
  it("keeps decal texel size at 10/32 of the container plane", () => {
    const texture = createLogoDataTexture(gridOf("#38b6ff"))
    expect(texture.image.width).toBe(10)
    // 0.3125 unit quad = 10/32 of the 1×1 container plane → 1 texel = 1/32 edge.
    expect(unitDecalPlacement("liquid").width).toBeCloseTo(10 / 32, 10)
    expect(unitDecalPlacement("liquid").width / texture.image.width).toBeCloseTo(
      1 / 32,
      10
    )
  })
})
