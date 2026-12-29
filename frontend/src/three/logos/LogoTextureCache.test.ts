import { afterEach, describe, expect, it, vi } from "vitest"
import * as THREE from "three"
import {
  ERASER_HEX,
  LOGO_SIZE,
  isValidLogoGrid,
  sigilColors,
  type LogoGrid,
} from "@/lib/logo"
import {
  LOGO_TEXTURE_BYTES,
  LOGO_TEXTURE_LRU_MAX,
  LOGO_TEXTURE_SIZE,
  LogoTextureCache,
  clearLogoTextureCache,
  createLogoDataTexture,
  encodeLogoBytes,
  getLogoTexture,
  getLogoTextureCache,
  logoCacheKey,
  logoKeyHash,
  logoTextureCacheSize,
  parseHexBytes,
  resolveLogo,
} from "./LogoTextureCache"

function gridOf(hex: string): LogoGrid {
  return Array.from({ length: LOGO_SIZE }, () => Array<string>(LOGO_SIZE).fill(hex))
}

/** Grid where cell (row, col) has a unique colour: R=row*10+col, G=0xA0, B=0x50. */
function uniqueGrid(): LogoGrid {
  return Array.from({ length: LOGO_SIZE }, (_, row) =>
    Array.from({ length: LOGO_SIZE }, (_, col) => {
      const r = (row * 10 + col).toString(16).padStart(2, "0")
      return `#${r}a050`
    })
  )
}

afterEach(() => {
  clearLogoTextureCache()
  vi.restoreAllMocks()
})

describe("parseHexBytes", () => {
  it("parses #rrggbb in either case", () => {
    expect(parseHexBytes("#38b6ff")).toEqual([0x38, 0xb6, 0xff])
    expect(parseHexBytes("#FFE08A")).toEqual([0xff, 0xe0, 0x8a])
    expect(parseHexBytes("#000000")).toEqual([0, 0, 0])
  })

  it("rejects malformed values", () => {
    for (const bad of ["", "#fff", "38b6ff", "#38b6fg", "#38b6ff00", null, 12, undefined]) {
      expect(parseHexBytes(bad)).toBeNull()
    }
  })
})

describe("resolveLogo (C26: valid grid wins, else sigil)", () => {
  it("normalizes valid server grids (lowercase) and keys them by content", () => {
    const upper = gridOf("#FFE08A")
    const lower = gridOf("#ffe08a")
    const a = resolveLogo(upper, 7, "solid")
    const b = resolveLogo(lower, 99, "gas")
    expect(a.fallback).toBe(false)
    expect(a.grid).toEqual(lower)
    expect(a.key).toBe(`grid:${lower.map((r) => r.join("")).join("/")}`)
    expect(a.key).toBe(b.key)
    expect(isValidLogoGrid(a.grid)).toBe(true)
  })

  it("falls back to the deterministic sigil for missing/malformed logos", () => {
    const malformed = [null, undefined, [], [["#ffffff"]], gridOf("nope"), "logo", 5]
    for (const logo of malformed) {
      const resolved = resolveLogo(logo, 42, "liquid")
      expect(resolved.fallback).toBe(true)
      expect(resolved.grid).toEqual(sigilColors(42, "liquid"))
      expect(resolved.key).toBe("sigil:42:liquid")
    }
  })

  it("distinguishes sigils by material id and type; unknown types collapse", () => {
    expect(logoCacheKey(null, 1, "solid")).toBe("sigil:1:solid")
    expect(logoCacheKey(null, 2, "solid")).toBe("sigil:2:solid")
    expect(logoCacheKey(null, 1, "gas")).toBe("sigil:1:gas")
    expect(logoCacheKey(null, 1, "unknown")).toBe("sigil:1:unknown")
    expect(logoCacheKey(null, 1, "")).toBe("sigil:1:unknown")
    expect(logoCacheKey(null, 1, null)).toBe("sigil:1:unknown")
    expect(logoCacheKey(null, 1, "plasma")).toBe("sigil:1:unknown")
    expect(logoCacheKey(undefined, null, undefined)).toBe("sigil::unknown")
    expect(logoCacheKey(gridOf("#38b6ff"), 1)).not.toBe(logoCacheKey(null, 1))
  })

  it("a grid with a wrong shape or bad hex never wins over the sigil", () => {
    const bad = gridOf("#38b6ff")
    bad[4][4] = "red"
    expect(resolveLogo(bad, 3, "gas").fallback).toBe(true)
    const short = gridOf("#38b6ff").slice(0, 9)
    expect(resolveLogo(short, 3, "gas").fallback).toBe(true)
  })
})

describe("encodeLogoBytes (DataTexture RGBA, flipY=false)", () => {
  it("produces 10×10×4 bytes with opaque alpha", () => {
    const bytes = encodeLogoBytes(gridOf("#38b6ff"))
    expect(LOGO_TEXTURE_BYTES).toBe(400)
    expect(LOGO_TEXTURE_SIZE).toBe(10)
    expect(bytes).toBeInstanceOf(Uint8Array)
    expect(bytes).toHaveLength(400)
    for (let i = 0; i < bytes.length; i += 4) {
      expect([bytes[i], bytes[i + 1], bytes[i + 2], bytes[i + 3]]).toEqual([
        0x38, 0xb6, 0xff, 255,
      ])
    }
  })

  it("writes grid row 0 (top) into buffer row 9 so it renders at the top with flipY=false", () => {
    const bytes = encodeLogoBytes(uniqueGrid())
    const redAt = (bufferRow: number, col: number) =>
      bytes[(bufferRow * 10 + col) * 4]
    // Grid (row 0, col 0) = #00a050 → buffer row 9, col 0.
    expect(redAt(9, 0)).toBe(0)
    expect(bytes[(9 * 10 + 0) * 4 + 1]).toBe(0xa0)
    expect(bytes[(9 * 10 + 0) * 4 + 2]).toBe(0x50)
    // Grid (row 0, col 1) = #01a050 → buffer row 9, col 1.
    expect(redAt(9, 1)).toBe(1)
    // Grid (row 1, col 0) = #0aa050 → buffer row 8, col 0.
    expect(redAt(8, 0)).toBe(10)
    // Grid (row 9, col 9) = #63a050 → buffer row 0, col 9.
    expect(redAt(0, 9)).toBe(99)
    expect(redAt(0, 0)).toBe(90)
  })

  it("is case-insensitive and deterministic", () => {
    const a = encodeLogoBytes(gridOf("#AbCdEf"))
    const b = encodeLogoBytes(gridOf("#abcdef"))
    expect(Array.from(a)).toEqual(Array.from(b))
    expect(Array.from(encodeLogoBytes(uniqueGrid()))).toEqual(
      Array.from(encodeLogoBytes(uniqueGrid()))
    )
  })

  it("replaces malformed cells with Night Walnut", () => {
    const grid = gridOf("#ffffff")
    grid[0][0] = "oops"
    const bytes = encodeLogoBytes(grid)
    const offset = (9 * 10 + 0) * 4 // grid row 0 → buffer row 9
    expect(Array.from(bytes.slice(offset, offset + 4))).toEqual([
      0x24, 0x1a, 0x14, 255,
    ])
    expect(ERASER_HEX).toBe("#241a14")
  })
})

describe("createLogoDataTexture", () => {
  it("builds a nearest-filtered, no-mipmap, sRGB, flipY=false 10×10 DataTexture", () => {
    const grid = uniqueGrid()
    const texture = createLogoDataTexture(grid)
    expect(texture).toBeInstanceOf(THREE.DataTexture)
    expect(texture.image.width).toBe(10)
    expect(texture.image.height).toBe(10)
    expect(Array.from(texture.image.data as Uint8Array)).toEqual(
      Array.from(encodeLogoBytes(grid))
    )
    expect(texture.format).toBe(THREE.RGBAFormat)
    expect(texture.type).toBe(THREE.UnsignedByteType)
    expect(texture.magFilter).toBe(THREE.NearestFilter)
    expect(texture.minFilter).toBe(THREE.NearestFilter)
    expect(texture.generateMipmaps).toBe(false)
    expect(texture.colorSpace).toBe(THREE.SRGBColorSpace)
    expect(texture.flipY).toBe(false)
    expect(texture.wrapS).toBe(THREE.ClampToEdgeWrapping)
    expect(texture.wrapT).toBe(THREE.ClampToEdgeWrapping)
    expect(texture.unpackAlignment).toBe(1)
    expect(texture.version).toBeGreaterThan(0)
    texture.dispose()
  })
})

describe("LogoTextureCache (LRU ≤ 48)", () => {
  it("defaults to max 48 and exposes it", () => {
    expect(LOGO_TEXTURE_LRU_MAX).toBe(48)
    const cache = new LogoTextureCache()
    expect(cache.max).toBe(48)
    expect(cache.stats()).toEqual({ size: 0, max: 48, hits: 0, misses: 0, evictions: 0 })
    for (const bad of [0, -3, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(new LogoTextureCache({ max: bad }).max).toBe(48)
    }
  })

  it("returns the same texture instance on a cache hit (grid content equality)", () => {
    const cache = new LogoTextureCache()
    const first = cache.get(gridOf("#FFE08A"), 1, "solid")
    const second = cache.get(gridOf("#ffe08a"), 2, "liquid")
    expect(second).toBe(first)
    expect(second.texture).toBe(first.texture)
    expect(cache.size).toBe(1)
    expect(cache.stats()).toMatchObject({ hits: 1, misses: 1, evictions: 0 })
    expect(cache.peek(first.key)?.texture).toBe(first.texture)
  })

  it("caches sigil fallbacks per material id + type", () => {
    const cache = new LogoTextureCache()
    const a = cache.get(null, 10, "solid")
    const again = cache.get(undefined, 10, "solid")
    const b = cache.get(null, 11, "solid")
    const g = cache.get(null, 10, "gas")
    expect(a.fallback).toBe(true)
    expect(again).toBe(a)
    expect(b.texture).not.toBe(a.texture)
    expect(g.texture).not.toBe(a.texture)
    expect(a.grid).toEqual(sigilColors(10, "solid"))
    expect(cache.size).toBe(3)
    expect(cache.stats()).toMatchObject({ hits: 1, misses: 3 })
  })

  it("evicts and disposes the least-recently-used entry when full", () => {
    const cache = new LogoTextureCache({ max: 3 })
    const a = cache.get(gridOf("#000001"), "a")
    const b = cache.get(gridOf("#000002"), "b")
    const c = cache.get(gridOf("#000003"), "c")
    // Touch A so B becomes the least-recently-used entry.
    expect(cache.get(gridOf("#000001"), "a")).toBe(a)
    expect(cache.keys()).toEqual([b.key, c.key, a.key])

    const disposeB = vi.spyOn(b.texture, "dispose")
    const disposeA = vi.spyOn(a.texture, "dispose")
    const d = cache.get(gridOf("#000004"), "d")

    expect(disposeB).toHaveBeenCalledTimes(1)
    expect(disposeA).not.toHaveBeenCalled()
    expect(cache.size).toBe(3)
    expect(cache.has(b.key)).toBe(false)
    expect(cache.has(a.key)).toBe(true)
    expect(cache.has(c.key)).toBe(true)
    expect(cache.peek(d.key)?.texture).toBe(d.texture)
    expect(cache.keys()).toEqual([c.key, a.key, d.key])
    expect(cache.stats()).toMatchObject({ size: 3, max: 3, misses: 4, evictions: 1 })
  })

  it("does not evict on hits and never exceeds 48 entries (shared cache)", () => {
    for (let i = 0; i < 60; i++) {
      getLogoTexture(null, i, "solid")
      if (i % 3 === 0) getLogoTexture(null, i, "solid")
      expect(logoTextureCacheSize()).toBeLessThanOrEqual(48)
    }
    const cache = getLogoTextureCache()
    expect(cache.size).toBe(48)
    expect(cache.stats().evictions).toBe(12)
    expect(cache.keys()).toHaveLength(48)
    // The 12 oldest material ids were evicted; the newest 48 remain.
    expect(cache.has("sigil:0:solid")).toBe(false)
    expect(cache.has("sigil:11:solid")).toBe(false)
    expect(cache.has("sigil:12:solid")).toBe(true)
    expect(cache.has("sigil:59:solid")).toBe(true)
  })

  it("supports injected texture factories", () => {
    const created: LogoGrid[] = []
    const cache = new LogoTextureCache({
      max: 2,
      createTexture: (grid) => {
        created.push(grid)
        const texture = createLogoDataTexture(grid)
        texture.name = `injected-${created.length}`
        return texture
      },
    })
    const entry = cache.get(gridOf("#38b6ff"), 1)
    expect(created).toHaveLength(1)
    expect(entry.texture.name).toBe("injected-1")
  })

  it("delete() disposes one entry; unknown keys return false", () => {
    const cache = new LogoTextureCache()
    const entry = cache.get(gridOf("#38b6ff"), 1)
    const spy = vi.spyOn(entry.texture, "dispose")
    expect(cache.delete("missing")).toBe(false)
    expect(cache.delete(entry.key)).toBe(true)
    expect(spy).toHaveBeenCalledTimes(1)
    expect(cache.size).toBe(0)
    expect(cache.delete(entry.key)).toBe(false)
  })

  it("clear() disposes every cached texture and can be called repeatedly", () => {
    const cache = new LogoTextureCache()
    const entries = [
      cache.get(gridOf("#111111"), 1),
      cache.get(gridOf("#222222"), 2),
      cache.get(null, 3, "gas"),
    ]
    const spies = entries.map((entry) => vi.spyOn(entry.texture, "dispose"))
    cache.clear()
    for (const spy of spies) expect(spy).toHaveBeenCalledTimes(1)
    expect(cache.size).toBe(0)
    expect(cache.keys()).toEqual([])
    expect(cache.stats()).toEqual({ size: 0, max: 48, hits: 0, misses: 0, evictions: 0 })
    expect(() => cache.clear()).not.toThrow()
    for (const spy of spies) expect(spy).toHaveBeenCalledTimes(1)
  })
})

describe("shared cache helpers", () => {
  it("getLogoTexture shares one texture per key across calls", () => {
    const a = getLogoTexture(gridOf("#e08a2c"), 5, "solid")
    const b = getLogoTexture(gridOf("#E08A2C"), 6, "gas")
    expect(a).toBeInstanceOf(THREE.DataTexture)
    expect(b).toBe(a)
    expect(getLogoTextureCache().stats().hits).toBe(1)
  })

  it("clearLogoTextureCache disposes shared textures and later lookups rebuild", () => {
    const first = getLogoTexture(null, 7, "liquid")
    const dispose = vi.spyOn(first, "dispose")
    clearLogoTextureCache()
    expect(dispose).toHaveBeenCalledTimes(1)
    expect(logoTextureCacheSize()).toBe(0)
    const second = getLogoTexture(null, 7, "liquid")
    expect(second).not.toBe(first)
    expect(second.image.data).not.toBe(first.image.data)
  })

  it("logoKeyHash is a stable uint32 of the cache key", () => {
    const key = logoCacheKey(gridOf("#38b6ff"), 1, "solid")
    expect(logoKeyHash(key)).toBe(logoKeyHash(key))
    expect(Number.isInteger(logoKeyHash(key))).toBe(true)
    expect(logoKeyHash(key)).toBeGreaterThanOrEqual(0)
  })
})
