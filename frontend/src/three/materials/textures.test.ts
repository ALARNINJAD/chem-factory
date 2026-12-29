import { describe, expect, it, vi } from "vitest"
import * as THREE from "three"
import {
  PROCEDURAL_SPRITE_IDS,
  PROCEDURAL_SPECS,
  PROCEDURAL_TEXTURE_IDS,
  buildPixelTexture,
  buildSolidPixels,
  getProceduralTexture,
  getSolidTexture,
  hexToRgb,
  isProceduralId,
  mulberry32,
  paintPixelTexture,
  pixelsToCanvasTexture,
  proceduralFallbackFor,
  resetProceduralTextures,
  type CanvasFactory,
  type PixelBuffer,
  type ProceduralId,
} from "./textures"

const ALL_PROCEDURAL_IDS = Object.keys(PROCEDURAL_SPECS) as ProceduralId[]

function px(
  pixels: PixelBuffer,
  x: number,
  y: number
): [number, number, number, number] {
  const i = (y * pixels.width + x) * 4
  return [
    pixels.data[i],
    pixels.data[i + 1],
    pixels.data[i + 2],
    pixels.data[i + 3],
  ]
}

function rgb(hex: string): [number, number, number] {
  const [r, g, b] = hexToRgb(hex)
  return [r, g, b]
}

function maxAlpha(pixels: PixelBuffer): number {
  let max = 0
  for (let i = 3; i < pixels.data.length; i += 4)
    max = Math.max(max, pixels.data[i])
  return max
}

function alphaAt(pixels: PixelBuffer, x: number, y: number): number {
  return px(pixels, x, y)[3]
}

function createFakeCanvas() {
  const fills: { x: number; y: number; style: string }[] = []
  let style = ""
  const ctx = {
    get fillStyle() {
      return style
    },
    set fillStyle(value: string) {
      style = value
    },
    fillRect(x: number, y: number) {
      fills.push({ x, y, style })
    },
  } as unknown as CanvasRenderingContext2D
  const canvas = { width: 0, height: 0 } as unknown as HTMLCanvasElement
  const factory: CanvasFactory = vi.fn((width: number, height: number) => {
    canvas.width = width
    canvas.height = height
    return { canvas, ctx }
  })
  return { factory, fills, canvas }
}

describe("procedural specs & ids", () => {
  it("lists 10 texture fallbacks and 4 FX/shadow sprite fallbacks", () => {
    expect(PROCEDURAL_TEXTURE_IDS).toEqual([
      "woodFloor",
      "woodWall",
      "stoneHearth",
      "shelfWood",
      "awningStripes",
      "fogVignette",
      "woodBeam",
      "recipePaper",
      "bannerCloth",
      "brassTrim",
    ])
    expect(PROCEDURAL_SPRITE_IDS).toEqual([
      "bubble",
      "sparkle",
      "blobShadow",
      "robotShadow",
    ])
    expect(
      new Set([...PROCEDURAL_TEXTURE_IDS, ...PROCEDURAL_SPRITE_IDS]).size
    ).toBe(14)
    expect(ALL_PROCEDURAL_IDS).toHaveLength(14)
  })

  it("pins sizes (≤128 px) and tiling axes", () => {
    expect(PROCEDURAL_SPECS.woodFloor).toEqual({
      width: 64,
      height: 64,
      tileX: true,
      tileY: true,
    })
    expect(PROCEDURAL_SPECS.woodWall).toEqual({
      width: 64,
      height: 64,
      tileX: true,
      tileY: true,
    })
    expect(PROCEDURAL_SPECS.stoneHearth).toEqual({
      width: 64,
      height: 64,
      tileX: true,
      tileY: true,
    })
    expect(PROCEDURAL_SPECS.shelfWood).toEqual({
      width: 64,
      height: 32,
      tileX: true,
      tileY: false,
    })
    expect(PROCEDURAL_SPECS.awningStripes).toEqual({
      width: 64,
      height: 64,
      tileX: true,
      tileY: false,
    })
    expect(PROCEDURAL_SPECS.fogVignette).toEqual({
      width: 64,
      height: 36,
      tileX: false,
      tileY: false,
    })
    expect(PROCEDURAL_SPECS.woodBeam).toEqual({
      width: 32,
      height: 32,
      tileX: true,
      tileY: true,
    })
    expect(PROCEDURAL_SPECS.recipePaper).toEqual({
      width: 64,
      height: 64,
      tileX: false,
      tileY: false,
    })
    expect(PROCEDURAL_SPECS.bannerCloth).toEqual({
      width: 64,
      height: 64,
      tileX: true,
      tileY: true,
    })
    expect(PROCEDURAL_SPECS.brassTrim).toEqual({
      width: 32,
      height: 32,
      tileX: true,
      tileY: true,
    })
    expect(PROCEDURAL_SPECS.bubble).toEqual({
      width: 8,
      height: 8,
      tileX: false,
      tileY: false,
    })
    expect(PROCEDURAL_SPECS.sparkle).toEqual({
      width: 16,
      height: 16,
      tileX: false,
      tileY: false,
    })
    expect(PROCEDURAL_SPECS.blobShadow).toEqual({
      width: 32,
      height: 16,
      tileX: false,
      tileY: false,
    })
    expect(PROCEDURAL_SPECS.robotShadow).toEqual({
      width: 24,
      height: 8,
      tileX: false,
      tileY: false,
    })
    for (const spec of Object.values(PROCEDURAL_SPECS)) {
      expect(spec.width).toBeLessThanOrEqual(128)
      expect(spec.height).toBeLessThanOrEqual(128)
    }
  })

  it("isProceduralId validates safely", () => {
    expect(isProceduralId("woodFloor")).toBe(true)
    expect(isProceduralId("sparkle")).toBe(true)
    expect(isProceduralId("plaque")).toBe(false)
    expect(isProceduralId("toString")).toBe(false)
    expect(isProceduralId(null)).toBe(false)
    expect(isProceduralId(7)).toBe(false)
  })
})

describe("mulberry32 & hexToRgb", () => {
  it("produces a deterministic sequence in [0, 1)", () => {
    const a = mulberry32(12345)
    const b = mulberry32(12345)
    const c = mulberry32(12346)
    const seqA = Array.from({ length: 8 }, () => a())
    const seqB = Array.from({ length: 8 }, () => b())
    const seqC = Array.from({ length: 8 }, () => c())
    expect(seqA).toEqual(seqB)
    expect(seqA).not.toEqual(seqC)
    for (const value of [...seqA, ...seqC]) {
      expect(value).toBeGreaterThanOrEqual(0)
      expect(value).toBeLessThan(1)
    }
    expect(seqA[0]).toBeCloseTo(0.9797283, 6)
  })

  it("parses #rrggbb and rejects malformed hex", () => {
    expect(hexToRgb("#FF8000")).toEqual([255, 128, 0])
    expect(hexToRgb("#000000")).toEqual([0, 0, 0])
    expect(hexToRgb("#ffffff")).toEqual([255, 255, 255])
    expect(() => hexToRgb("FF8000")).toThrow()
    expect(() => hexToRgb("#FFF")).toThrow()
    expect(() => hexToRgb("#GGGGGG")).toThrow()
  })
})

describe("buildPixelTexture", () => {
  it("builds cached buffers with matching dimensions, RGBA length and tiling flags", () => {
    for (const id of ALL_PROCEDURAL_IDS) {
      const pixels = buildPixelTexture(id)
      const spec = PROCEDURAL_SPECS[id]
      expect(pixels.id).toBe(id)
      expect(pixels.width).toBe(spec.width)
      expect(pixels.height).toBe(spec.height)
      expect(pixels.tileX).toBe(spec.tileX)
      expect(pixels.tileY).toBe(spec.tileY)
      expect(pixels.data).toBeInstanceOf(Uint8ClampedArray)
      expect(pixels.data).toHaveLength(spec.width * spec.height * 4)
      expect(buildPixelTexture(id)).toBe(pixels)
    }
  })

  it("generates byte-identical pixels across fresh module instances (deterministic)", async () => {
    const first = ALL_PROCEDURAL_IDS.map((id) =>
      buildPixelTexture(id).data.slice()
    )
    vi.resetModules()
    const fresh = await import("./textures")
    ALL_PROCEDURAL_IDS.forEach((id, index) => {
      expect(fresh.buildPixelTexture(id).data).toEqual(first[index])
    })
  })

  it("throws for unknown ids", () => {
    expect(() => buildPixelTexture("nope" as ProceduralId)).toThrow(
      /Unknown procedural texture/
    )
  })

  it("woodFloor: opaque 64×64 planks with seams, highlights and grain", () => {
    const floor = buildPixelTexture("woodFloor")
    for (let i = 3; i < floor.data.length; i += 4)
      expect(floor.data[i]).toBe(255)
    const colours = new Set<string>()
    for (let i = 0; i < floor.data.length; i += 4) {
      colours.add(`${floor.data[i]},${floor.data[i + 1]},${floor.data[i + 2]}`)
    }
    expect(colours.size).toBeGreaterThanOrEqual(4)
    expect(px(floor, 0, 7).slice(0, 3)).toEqual(rgb("#3A2214")) // plank seam row
    expect(px(floor, 0, 0).slice(0, 3)).toEqual(rgb("#8C6038")) // top highlight
    expect(px(floor, 0, 1).slice(0, 3)).toEqual(rgb("#6B4426"))
    expect(px(floor, 0, 9).slice(0, 3)).toEqual(rgb("#7C5230"))
  })

  it("woodWall / stoneHearth / shelfWood use their AM palettes and are opaque", () => {
    const wall = buildPixelTexture("woodWall")
    expect(px(wall, 0, 0).slice(0, 3)).toEqual(rgb("#9A7A55"))
    expect(px(wall, 1, 5).slice(0, 3)).toEqual(rgb("#D8BC92"))
    expect(maxAlpha(wall)).toBe(255)

    const stone = buildPixelTexture("stoneHearth")
    expect(px(stone, 0, 0).slice(0, 3)).toEqual(rgb("#3D4248")) // mortar
    expect(px(stone, 5, 2).slice(0, 3)).toEqual(rgb("#9AA0A6")) // block highlight
    expect(maxAlpha(stone)).toBe(255)

    const shelf = buildPixelTexture("shelfWood")
    expect(shelf.height).toBe(32)
    expect(px(shelf, 0, 7).slice(0, 3)).toEqual(rgb("#3A2214")) // board seam
    expect(px(shelf, 0, 0).slice(0, 3)).toEqual(rgb("#A97142")) // board highlight
    expect(px(shelf, 0, 31).slice(0, 3)).toEqual(rgb("#3A2214"))
    expect(maxAlpha(shelf)).toBe(255)
  })

  it("awningStripes: 4 vertical stripes (amber, cream, amber, cream) + shaded hem", () => {
    const awning = buildPixelTexture("awningStripes")
    expect(px(awning, 0, 0).slice(0, 3)).toEqual(rgb("#E08A2C"))
    expect(px(awning, 15, 10).slice(0, 3)).toEqual(rgb("#E08A2C"))
    expect(px(awning, 16, 0).slice(0, 3)).toEqual(rgb("#F2DFB8"))
    expect(px(awning, 31, 10).slice(0, 3)).toEqual(rgb("#F2DFB8"))
    expect(px(awning, 32, 0).slice(0, 3)).toEqual(rgb("#E08A2C"))
    expect(px(awning, 48, 0).slice(0, 3)).toEqual(rgb("#F2DFB8"))
    expect(px(awning, 0, 55).slice(0, 3)).toEqual(rgb("#B8661C")) // hem top line
    expect(px(awning, 0, 56).slice(0, 3)).toEqual(rgb("#B8661C")) // hem
    expect(px(awning, 16, 63).slice(0, 3)).toEqual(rgb("#D9C294")) // cream hem
    expect(maxAlpha(awning)).toBe(255)
  })

  it("fogVignette: transparent centre, 85% shadow toward the corners", () => {
    const fog = buildPixelTexture("fogVignette")
    expect(fog.width).toBe(64)
    expect(fog.height).toBe(36)
    expect(alphaAt(fog, 32, 18)).toBe(0)
    expect(alphaAt(fog, 32, 0)).toBeGreaterThan(0)
    expect(alphaAt(fog, 0, 18)).toBeGreaterThan(0)
    expect(alphaAt(fog, 0, 0)).toBeGreaterThan(180)
    expect(alphaAt(fog, 0, 0)).toBeLessThanOrEqual(217)
    expect(alphaAt(fog, 63, 35)).toBe(alphaAt(fog, 0, 0))
    expect(alphaAt(fog, 32, 0)).toBeLessThan(alphaAt(fog, 0, 0))
    expect(alphaAt(fog, 0, 0)).toBeLessThanOrEqual(Math.round(0.85 * 255))
    expect(px(fog, 0, 0).slice(0, 3)).toEqual(rgb("#120B07"))
  })

  it("P1 tiles: woodBeam, recipePaper, bannerCloth, brassTrim", () => {
    const beam = buildPixelTexture("woodBeam")
    expect(px(beam, 5, 0).slice(0, 3)).toEqual(rgb("#2E1B10"))
    expect(px(beam, 5, 31).slice(0, 3)).toEqual(rgb("#2E1B10"))
    expect(maxAlpha(beam)).toBe(255)

    const paper = buildPixelTexture("recipePaper")
    expect(px(paper, 0, 0).slice(0, 3)).toEqual(rgb("#B89B6A")) // border
    expect(px(paper, 63, 63).slice(0, 3)).toEqual(rgb("#B89B6A"))
    expect(px(paper, 3, 3).slice(0, 3)).toEqual(rgb("#3A2214")) // ink corner tick
    expect(maxAlpha(paper)).toBe(255)

    const cloth = buildPixelTexture("bannerCloth")
    expect(px(cloth, 0, 0).slice(0, 3)).toEqual(rgb("#C9AD7C")) // woven thread
    expect(px(cloth, 1, 1).slice(0, 3)).toEqual(rgb("#F2DFB8"))
    expect(px(cloth, 1, 2).slice(0, 3)).toEqual(rgb("#E6CFA3"))
    expect(maxAlpha(cloth)).toBe(255)

    const brass = buildPixelTexture("brassTrim")
    expect(px(brass, 12, 0).slice(0, 3)).toEqual(rgb("#FFE08A"))
    expect(px(brass, 12, 6).slice(0, 3)).toEqual(rgb("#B8791A"))
    expect(px(brass, 12, 7).slice(0, 3)).toEqual(rgb("#B8791A"))
    expect(maxAlpha(brass)).toBe(255)
  })

  it("bubble: transparent corners, grey body, white rim and highlight", () => {
    const bubble = buildPixelTexture("bubble")
    expect(alphaAt(bubble, 0, 0)).toBe(0)
    expect(alphaAt(bubble, 7, 7)).toBe(0)
    expect(alphaAt(bubble, 3, 3)).toBe(255)
    expect(px(bubble, 3, 3).slice(0, 3)).toEqual([224, 224, 224])
    expect(px(bubble, 1, 3).slice(0, 3)).toEqual([255, 255, 255]) // rim
    expect(px(bubble, 2, 2).slice(0, 3)).toEqual([255, 255, 255]) // highlight
  })

  it("sparkle: 4-point star with bright core and transparent background", () => {
    const sparkle = buildPixelTexture("sparkle")
    expect(alphaAt(sparkle, 0, 0)).toBe(0)
    expect(alphaAt(sparkle, 15, 15)).toBe(0)
    expect(alphaAt(sparkle, 2, 8)).toBe(255) // horizontal arm tip
    expect(alphaAt(sparkle, 13, 8)).toBe(255)
    expect(alphaAt(sparkle, 1, 8)).toBe(0)
    expect(px(sparkle, 8, 8).slice(0, 3)).toEqual(rgb("#FFF3B0")) // bright core
    expect(px(sparkle, 7, 2).slice(0, 3)).toEqual(rgb("#FFE08A")) // gold arm
    expect(px(sparkle, 13, 8).slice(0, 3)).toEqual(rgb("#FFE08A"))
  })

  it("blobShadow / robotShadow: soft dark ellipses, transparent corners, alpha caps 40% / 45%", () => {
    const blob = buildPixelTexture("blobShadow")
    expect(alphaAt(blob, 0, 0)).toBe(0)
    expect(alphaAt(blob, 31, 15)).toBe(0)
    expect(alphaAt(blob, 15, 7)).toBeGreaterThan(0)
    expect(maxAlpha(blob)).toBeLessThanOrEqual(Math.round(0.4 * 255))
    expect(maxAlpha(blob)).toBeGreaterThanOrEqual(90)
    expect(px(blob, 15, 7).slice(0, 3)).toEqual(rgb("#120B07"))

    const robot = buildPixelTexture("robotShadow")
    expect(robot.width).toBe(24)
    expect(robot.height).toBe(8)
    expect(alphaAt(robot, 0, 0)).toBe(0)
    expect(alphaAt(robot, 23, 7)).toBe(0)
    expect(maxAlpha(robot)).toBeLessThanOrEqual(Math.round(0.45 * 255))
    expect(maxAlpha(robot)).toBeGreaterThan(maxAlpha(blob))
  })
})

describe("buildSolidPixels", () => {
  it("creates a flat opaque buffer (8×8 default) for sprite fallbacks", () => {
    const solid = buildSolidPixels("#38B6FF")
    expect(solid.width).toBe(8)
    expect(solid.height).toBe(8)
    expect(solid.data).toHaveLength(8 * 8 * 4)
    expect(solid.tileX).toBe(false)
    expect(solid.tileY).toBe(false)
    for (let i = 0; i < solid.data.length; i += 4) {
      expect([
        solid.data[i],
        solid.data[i + 1],
        solid.data[i + 2],
        solid.data[i + 3],
      ]).toEqual([56, 182, 255, 255])
    }
  })

  it("supports custom dimensions and tiling; rejects malformed hex", () => {
    const solid = buildSolidPixels("#FFE08A", 4, 2, true)
    expect(solid.width).toBe(4)
    expect(solid.height).toBe(2)
    expect(solid.tileX).toBe(true)
    expect(solid.tileY).toBe(true)
    expect(solid.data).toHaveLength(4 * 2 * 4)
    expect(() => buildSolidPixels("nope")).toThrow()
  })
})

describe("paintPixelTexture (injectable canvas factory)", () => {
  it("calls the factory with the pixel dimensions and paints opaque pixels 1×1", () => {
    const { factory, fills, canvas } = createFakeCanvas()
    const pixels: PixelBuffer = {
      width: 2,
      height: 2,
      data: new Uint8ClampedArray([
        255, 128, 0, 255, 56, 182, 255, 128, 0, 0, 0, 0, 10, 20, 30, 255,
      ]),
      tileX: false,
      tileY: false,
    }
    const painted = paintPixelTexture(pixels, factory)
    expect(painted).toBe(canvas)
    expect(factory).toHaveBeenCalledWith(2, 2)
    expect(fills).toEqual([
      { x: 0, y: 0, style: "rgb(255,128,0)" },
      { x: 1, y: 0, style: "rgba(56,182,255,0.5020)" },
      { x: 1, y: 1, style: "rgb(10,20,30)" },
    ])
  })

  it("returns null when the factory yields no canvas or throws", () => {
    const pixels = buildSolidPixels("#FFE08A", 2)
    expect(paintPixelTexture(pixels, () => null)).toBeNull()
    expect(
      paintPixelTexture(pixels, () => {
        throw new Error("no canvas")
      })
    ).toBeNull()
  })
})

describe("pixelsToCanvasTexture & getProceduralTexture", () => {
  it("wraps the painted canvas with the pixel pipeline (nearest, no mips, sRGB, wrapping per tile flag)", () => {
    const { factory, canvas } = createFakeCanvas()
    const floor = pixelsToCanvasTexture(buildPixelTexture("woodFloor"), {
      createCanvas: factory,
      name: "procedural:woodFloor",
    })
    expect(floor).toBeInstanceOf(THREE.CanvasTexture)
    expect(floor?.image).toBe(canvas)
    expect(floor?.name).toBe("procedural:woodFloor")
    expect(floor?.magFilter).toBe(THREE.NearestFilter)
    expect(floor?.minFilter).toBe(THREE.NearestFilter)
    expect(floor?.generateMipmaps).toBe(false)
    expect(floor?.colorSpace).toBe(THREE.SRGBColorSpace)
    expect(floor?.wrapS).toBe(THREE.RepeatWrapping)
    expect(floor?.wrapT).toBe(THREE.RepeatWrapping)
    expect(floor?.version).toBeGreaterThan(0)

    const shelf = pixelsToCanvasTexture(buildPixelTexture("shelfWood"), {
      createCanvas: createFakeCanvas().factory,
    })
    expect(shelf?.wrapS).toBe(THREE.RepeatWrapping)
    expect(shelf?.wrapT).toBe(THREE.ClampToEdgeWrapping)

    const paper = pixelsToCanvasTexture(buildPixelTexture("recipePaper"), {
      createCanvas: createFakeCanvas().factory,
    })
    expect(paper?.wrapS).toBe(THREE.ClampToEdgeWrapping)
    expect(paper?.wrapT).toBe(THREE.ClampToEdgeWrapping)
    expect(paper?.name).toBe("procedural")
  })

  it("returns null when no canvas is available", () => {
    expect(
      pixelsToCanvasTexture(buildPixelTexture("bubble"), {
        createCanvas: () => null,
      })
    ).toBeNull()
  })

  it("getProceduralTexture bypasses the cache when a canvas factory is injected and names the texture", () => {
    const first = createFakeCanvas()
    const second = createFakeCanvas()
    const a = getProceduralTexture("sparkle", { createCanvas: first.factory })
    const b = getProceduralTexture("sparkle", { createCanvas: second.factory })
    expect(a).not.toBe(b)
    expect(a?.name).toBe("procedural:sparkle")
    expect(a?.image).toBe(first.canvas)
    expect(first.factory).toHaveBeenCalledWith(16, 16)
    expect(first.canvas.width).toBe(16)
    expect(first.canvas.height).toBe(16)
  })

  it("getSolidTexture builds a cached-style flat texture named by hex and size", () => {
    const { factory, canvas, fills } = createFakeCanvas()
    const texture = getSolidTexture("#38B6FF", 4, { createCanvas: factory })
    expect(texture?.name).toBe("solid:#38B6FF:4")
    expect(texture?.image).toBe(canvas)
    expect(canvas.width).toBe(4)
    expect(canvas.height).toBe(4)
    expect(fills).toHaveLength(16)
    expect(fills[0].style).toBe("rgb(56,182,255)")
    expect(texture?.wrapS).toBe(THREE.ClampToEdgeWrapping)
    expect(texture?.colorSpace).toBe(THREE.SRGBColorSpace)
  })

  it("proceduralFallbackFor returns textures only for procedural asset ids", () => {
    const { factory } = createFakeCanvas()
    expect(
      proceduralFallbackFor("woodFloor", { createCanvas: factory })
    ).toBeInstanceOf(THREE.CanvasTexture)
    expect(
      proceduralFallbackFor("bubble", { createCanvas: factory })
    ).toBeInstanceOf(THREE.CanvasTexture)
    expect(
      proceduralFallbackFor("plaque", { createCanvas: factory })
    ).toBeNull()
    expect(
      proceduralFallbackFor("padlock", { createCanvas: factory })
    ).toBeNull()
    expect(
      proceduralFallbackFor("tierWoody", { createCanvas: factory })
    ).toBeNull()
  })

  it("resetProceduralTextures is safe when no cached textures exist", () => {
    expect(() => resetProceduralTextures()).not.toThrow()
    expect(() => resetProceduralTextures()).not.toThrow()
  })
})
