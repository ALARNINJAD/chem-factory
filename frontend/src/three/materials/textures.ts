/**
 * Procedural fallback textures (design 04 §7.3, §13.1–13.2; AM §2.2/§3.2).
 *
 * Every generator is deterministic (mulberry32 seeded) and builds a tiny
 * RGBA pixel buffer (`PixelBuffer`) from the approved palette. The buffer is
 * painted 1 canvas pixel = 1 texel onto a canvas and wrapped in a
 * `THREE.CanvasTexture` configured `NearestFilter`, `generateMipmaps=false`,
 * `SRGBColorSpace` and `RepeatWrapping` on the axes the texture tiles on.
 *
 * Testability: pixel generation is pure; canvas creation goes through an
 * injectable `CanvasFactory`. The default factory returns `null` when no 2D
 * canvas context exists (jsdom/SSR) so callers can fall back gracefully
 * without throwing or logging.
 *
 * Covers the P0/P1 tiles (`woodFloor`, `woodWall`, `stoneHearth`, `shelfWood`,
 * `awningStripes`, `fogVignette`, `woodBeam`, `recipePaper`, `bannerCloth`,
 * `brassTrim`) plus small FX/shadow sprites (`bubble`, `sparkle`,
 * `blobShadow`, `robotShadow`) and cached flat-colour textures for sprites.
 */
import * as THREE from "three"

import type { AssetId } from "@/assets/manifest"
import { MATERIAL_COLORS } from "./palette"

/** A raw RGBA pixel buffer: row-major from top-left (canvas ImageData order). */
export interface PixelBuffer {
  readonly width: number
  readonly height: number
  /** RGBA bytes, 4 per pixel. Treat as read-only once built. */
  readonly data: Uint8ClampedArray
  /** True when the pattern repeats seamlessly on the X axis. */
  readonly tileX: boolean
  /** True when the pattern repeats seamlessly on the Y axis. */
  readonly tileY: boolean
}

/** A named procedural pixel buffer. */
export interface PixelTexture extends PixelBuffer {
  readonly id: ProceduralId
}

/** Dimensions and tiling axes for every procedural texture / fallback sprite. */
export const PROCEDURAL_SPECS = {
  woodFloor: { width: 64, height: 64, tileX: true, tileY: true },
  woodWall: { width: 64, height: 64, tileX: true, tileY: true },
  stoneHearth: { width: 64, height: 64, tileX: true, tileY: true },
  shelfWood: { width: 64, height: 32, tileX: true, tileY: false },
  awningStripes: { width: 64, height: 64, tileX: true, tileY: false },
  fogVignette: { width: 64, height: 36, tileX: false, tileY: false },
  woodBeam: { width: 32, height: 32, tileX: true, tileY: true },
  recipePaper: { width: 64, height: 64, tileX: false, tileY: false },
  bannerCloth: { width: 64, height: 64, tileX: true, tileY: true },
  brassTrim: { width: 32, height: 32, tileX: true, tileY: true },
  bubble: { width: 8, height: 8, tileX: false, tileY: false },
  sparkle: { width: 16, height: 16, tileX: false, tileY: false },
  blobShadow: { width: 32, height: 16, tileX: false, tileY: false },
  robotShadow: { width: 24, height: 8, tileX: false, tileY: false },
} as const satisfies Readonly<
  Record<
    string,
    { width: number; height: number; tileX: boolean; tileY: boolean }
  >
>

/** Id of any procedural pixel texture or fallback sprite. */
export type ProceduralId = keyof typeof PROCEDURAL_SPECS

/** Tiled / full-screen fallback textures (matching AM texture asset ids). */
export const PROCEDURAL_TEXTURE_IDS = [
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
] as const satisfies readonly ProceduralId[]

/** Sprite-like procedural fallbacks (FX and contact shadows). */
export const PROCEDURAL_SPRITE_IDS = [
  "bubble",
  "sparkle",
  "blobShadow",
  "robotShadow",
] as const satisfies readonly ProceduralId[]

/** A tiled / full-screen procedural texture id. */
export type ProceduralTextureId = (typeof PROCEDURAL_TEXTURE_IDS)[number]

const PROCEDURAL_ID_SET: ReadonlySet<string> = new Set(
  Object.keys(PROCEDURAL_SPECS)
)

/** True when `value` is a procedural texture or sprite id. */
export function isProceduralId(value: unknown): value is ProceduralId {
  return typeof value === "string" && PROCEDURAL_ID_SET.has(value)
}

// ── Deterministic randomness & colour helpers ────────────────────────────────

/**
 * mulberry32 seeded PRNG: returns a function producing floats in [0, 1).
 * Same seed → same sequence; used so every procedural texture is byte-stable.
 */
export function mulberry32(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296
  }
}

const rgbCache = new Map<string, readonly [number, number, number]>()

/** Parses `#rrggbb` into `[r, g, b]` (0–255). Throws on malformed input. */
export function hexToRgb(hex: string): readonly [number, number, number] {
  const cached = rgbCache.get(hex)
  if (cached) return cached
  const match = /^#([0-9a-fA-F]{6})$/.exec(hex)
  if (!match) throw new Error(`hexToRgb: expected #rrggbb, got "${hex}"`)
  const value = Number.parseInt(match[1], 16)
  const rgb = [(value >> 16) & 0xff, (value >> 8) & 0xff, value & 0xff] as const
  rgbCache.set(hex, rgb)
  return rgb
}

function makePixels(id: ProceduralId): PixelTexture {
  const spec = PROCEDURAL_SPECS[id]
  return {
    id,
    width: spec.width,
    height: spec.height,
    tileX: spec.tileX,
    tileY: spec.tileY,
    data: new Uint8ClampedArray(spec.width * spec.height * 4),
  }
}

function setPixel(
  target: PixelTexture,
  x: number,
  y: number,
  hex: string,
  alpha = 255
): void {
  if (x < 0 || y < 0 || x >= target.width || y >= target.height) return
  const [r, g, b] = hexToRgb(hex)
  const index = (y * target.width + x) * 4
  target.data[index] = r
  target.data[index + 1] = g
  target.data[index + 2] = b
  target.data[index + 3] = alpha
}

function fillRect(
  target: PixelTexture,
  x0: number,
  y0: number,
  width: number,
  height: number,
  hex: string,
  alpha = 255
): void {
  for (let y = y0; y < y0 + height; y++) {
    for (let x = x0; x < x0 + width; x++) setPixel(target, x, y, hex, alpha)
  }
}

function fillAll(target: PixelTexture, hex: string, alpha = 255): void {
  fillRect(target, 0, 0, target.width, target.height, hex, alpha)
}

function hashSeed(label: string): number {
  let hash = 0x811c9dc5
  for (let i = 0; i < label.length; i++) {
    hash ^= label.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193)
  }
  return hash >>> 0
}

// ── Generators ───────────────────────────────────────────────────────────────

function generateWoodFloor(target: PixelTexture): void {
  const [base, mid, light, seam] = MATERIAL_COLORS.woodFloor
  const { width, height } = target
  const rand = mulberry32(hashSeed("woodFloor"))
  const plank = 8
  fillAll(target, base)
  for (let y = 0; y < height; y++) {
    const inRow = y % plank
    if (inRow === plank - 1) fillRect(target, 0, y, width, 1, seam)
    else if (inRow === 0) fillRect(target, 0, y, width, 1, light)
    else
      fillRect(
        target,
        0,
        y,
        width,
        1,
        Math.floor(y / plank) % 2 === 0 ? base : mid
      )
  }
  for (let row = 0; row < height / plank; row++) {
    const jointX = (row * 23 + 11) % width
    fillRect(target, jointX, row * plank, 1, plank - 1, seam)
    for (let n = 0; n < 10; n++) {
      const gx = Math.floor(rand() * width)
      const gy = row * plank + 1 + Math.floor(rand() * (plank - 2))
      const len = 2 + Math.floor(rand() * 4)
      const tone = rand() < 0.65 ? light : seam
      for (let k = 0; k < len; k++) setPixel(target, (gx + k) % width, gy, tone)
    }
  }
}

function generateWoodWall(target: PixelTexture): void {
  const [base, mottle, seam, highlight] = MATERIAL_COLORS.woodWall
  const { width, height } = target
  const rand = mulberry32(hashSeed("woodWall"))
  fillAll(target, base)
  for (let n = 0; n < 220; n++) {
    setPixel(
      target,
      Math.floor(rand() * width),
      Math.floor(rand() * height),
      rand() < 0.55 ? mottle : highlight
    )
  }
  for (const seamX of [0, Math.floor(width / 2)]) {
    for (let y = 0; y < height; y++) {
      setPixel(target, seamX, y, seam)
      setPixel(target, seamX + 1, y, highlight)
    }
  }
  fillRect(target, 0, 0, width, 1, seam)
}

function generateStoneHearth(target: PixelTexture): void {
  const [base, dark, light, mortar] = MATERIAL_COLORS.stoneHearth
  const { width, height } = target
  const rand = mulberry32(hashSeed("stoneHearth"))
  const blockW = 32
  const blockH = 16
  for (let y = 0; y < height; y++) {
    const row = Math.floor(y / blockH)
    const offset = (row % 2) * (blockW / 2)
    const by = y % blockH
    for (let x = 0; x < width; x++) {
      const bx = (x + offset) % blockW
      const block = Math.floor((x + offset) / blockW)
      let tone: string
      if (by < 2 || bx < 2) tone = mortar
      else if (by === 2) tone = light
      else if (by >= blockH - 2) tone = dark
      else tone = (block + row) % 2 === 0 ? base : dark
      setPixel(target, x, y, tone)
    }
  }
  for (let n = 0; n < 48; n++) {
    const x = Math.floor(rand() * width)
    const y = Math.floor(rand() * height)
    const tone = rand() < 0.5 ? light : mortar
    // Chips weather the block faces only; mortar rows and highlights stay crisp.
    const by = y % blockH
    if (by < 4 || by > blockH - 3) continue
    if ((x + (Math.floor(y / blockH) % 2) * (blockW / 2)) % blockW < 3) continue
    setPixel(target, x, y, tone)
  }
}

function generateShelfWood(target: PixelTexture): void {
  const [base, mid, light, seam] = MATERIAL_COLORS.shelfWood
  const { width, height } = target
  const rand = mulberry32(hashSeed("shelfWood"))
  const board = 8
  for (let y = 0; y < height; y++) {
    const row = Math.floor(y / board)
    const inBoard = y % board
    if (inBoard === board - 1) fillRect(target, 0, y, width, 1, seam)
    else if (inBoard === 0) fillRect(target, 0, y, width, 1, light)
    else fillRect(target, 0, y, width, 1, row % 2 === 0 ? base : mid)
  }
  for (let row = 0; row < height / board; row++) {
    for (let n = 0; n < 9; n++) {
      const gx = Math.floor(rand() * width)
      const gy = row * board + 1 + Math.floor(rand() * (board - 2))
      const len = 3 + Math.floor(rand() * 4)
      const tone = rand() < 0.6 ? light : seam
      for (let k = 0; k < len; k++) setPixel(target, (gx + k) % width, gy, tone)
    }
  }
}

function generateAwningStripes(target: PixelTexture): void {
  const [amber, cream, amberShade, creamShade] = MATERIAL_COLORS.awningStripes
  const { width, height } = target
  const stripe = 16
  const hemTop = height - 8
  for (let y = 0; y < height; y++) {
    const inHem = y >= hemTop
    for (let x = 0; x < width; x++) {
      const amberStripe = Math.floor(x / stripe) % 2 === 0
      const tone = amberStripe
        ? inHem
          ? amberShade
          : amber
        : inHem
          ? creamShade
          : cream
      setPixel(target, x, y, tone)
    }
  }
  for (let x = 0; x < width; x++) {
    setPixel(
      target,
      x,
      hemTop - 1,
      Math.floor(x / stripe) % 2 === 0 ? amberShade : creamShade
    )
  }
}

function generateFogVignette(target: PixelTexture): void {
  const [shadow] = MATERIAL_COLORS.fogVignette
  const { width, height } = target
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const dx = ((x + 0.5) / width) * 2 - 1
      const dy = ((y + 0.5) / height) * 2 - 1
      const d = Math.min(1, Math.hypot(dx, dy) / Math.SQRT2)
      const t = Math.max(0, (d - 0.35) / 0.65)
      const alpha = Math.round(Math.pow(t, 1.6) * 0.85 * 255)
      setPixel(target, x, y, shadow, alpha)
    }
  }
}

function generateWoodBeam(target: PixelTexture): void {
  const [base, grain, dark] = MATERIAL_COLORS.woodBeam
  const { width, height } = target
  const rand = mulberry32(hashSeed("woodBeam"))
  fillAll(target, base)
  fillRect(target, 0, 0, width, 1, dark)
  fillRect(target, 0, height - 1, width, 1, dark)
  for (let n = 0; n < 64; n++) {
    const gx = Math.floor(rand() * width)
    const gy = 1 + Math.floor(rand() * (height - 2))
    const len = 2 + Math.floor(rand() * 5)
    const tone = rand() < 0.7 ? grain : dark
    for (let k = 0; k < len; k++) setPixel(target, (gx + k) % width, gy, tone)
  }
}

function generateRecipePaper(target: PixelTexture): void {
  const [paper, shade, edge, ink] = MATERIAL_COLORS.recipePaper
  const { width, height } = target
  const rand = mulberry32(hashSeed("recipePaper"))
  fillAll(target, paper)
  for (let n = 0; n < 110; n++) {
    setPixel(
      target,
      Math.floor(rand() * width),
      Math.floor(rand() * height),
      shade
    )
  }
  for (let b = 0; b < 5; b++) {
    const bx = 6 + Math.floor(rand() * (width - 18))
    const by = 6 + Math.floor(rand() * (height - 18))
    fillRect(target, bx, by, 4, 3, shade)
  }
  fillRect(target, 0, 0, width, 2, edge)
  fillRect(target, 0, height - 2, width, 2, edge)
  fillRect(target, 0, 0, 2, height, edge)
  fillRect(target, width - 2, 0, 2, height, edge)
  for (const [cx, cy] of [
    [3, 3],
    [width - 5, 3],
    [3, height - 5],
    [width - 5, height - 5],
  ]) {
    fillRect(target, cx, cy, 2, 2, ink)
  }
}

function generateBannerCloth(target: PixelTexture): void {
  const [base, mid, thread] = MATERIAL_COLORS.bannerCloth
  const { width, height } = target
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let tone: string =
        (Math.floor(x / 2) + Math.floor(y / 2)) % 2 === 0 ? base : mid
      if (x % 8 === 0 || y % 8 === 0) tone = thread
      setPixel(target, x, y, tone)
    }
  }
}

function generateBrassTrim(target: PixelTexture): void {
  const [base, dark, highlight] = MATERIAL_COLORS.brassTrim
  const { width, height } = target
  const rand = mulberry32(hashSeed("brassTrim"))
  for (let y = 0; y < height; y++) {
    const band = y % 8
    const tone = band === 0 ? highlight : band >= 6 ? dark : base
    fillRect(target, 0, y, width, 1, tone)
    if (band >= 1 && band <= 5) {
      for (let n = 0; n < 3; n++) {
        const gx = Math.floor(rand() * width)
        const len = 2 + Math.floor(rand() * 5)
        for (let k = 0; k < len; k++)
          setPixel(target, (gx + k) % width, y, highlight)
      }
    }
  }
}

function generateBubble(target: PixelTexture): void {
  const [white, grey] = MATERIAL_COLORS.bubble
  const { width, height } = target
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const r = Math.hypot(x + 0.5 - width / 2, y + 0.5 - height / 2)
      if (r <= 2.3) setPixel(target, x, y, grey)
      else if (r <= 3.4) setPixel(target, x, y, white)
    }
  }
  setPixel(target, 2, 2, white)
}

function generateSparkle(target: PixelTexture): void {
  const [gold, bright] = MATERIAL_COLORS.sparkle
  const { width, height } = target
  const cx = width / 2
  const cy = height / 2
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const ax = Math.abs(x + 0.5 - cx)
      const ay = Math.abs(y + 0.5 - cy)
      const inside =
        (ax <= 0.5 && ay <= 5.5) || (ay <= 0.5 && ax <= 5.5) || ax + ay <= 5.5
      if (!inside) continue
      setPixel(target, x, y, ax + ay <= 2.5 ? bright : gold)
    }
  }
}

function generateShadow(target: PixelTexture, maxAlpha: number): void {
  const [shadow] = MATERIAL_COLORS.blobShadow
  const { width, height } = target
  const cx = width / 2
  const cy = height / 2
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const dx = (x + 0.5 - cx) / cx
      const dy = (y + 0.5 - cy) / cy
      const r = Math.hypot(dx, dy)
      if (r >= 1) continue
      const alpha = Math.round((1 - r) * maxAlpha)
      if (alpha > 0) setPixel(target, x, y, shadow, alpha)
    }
  }
}

function generate(id: ProceduralId): PixelTexture {
  const target = makePixels(id)
  switch (id) {
    case "woodFloor":
      generateWoodFloor(target)
      break
    case "woodWall":
      generateWoodWall(target)
      break
    case "stoneHearth":
      generateStoneHearth(target)
      break
    case "shelfWood":
      generateShelfWood(target)
      break
    case "awningStripes":
      generateAwningStripes(target)
      break
    case "fogVignette":
      generateFogVignette(target)
      break
    case "woodBeam":
      generateWoodBeam(target)
      break
    case "recipePaper":
      generateRecipePaper(target)
      break
    case "bannerCloth":
      generateBannerCloth(target)
      break
    case "brassTrim":
      generateBrassTrim(target)
      break
    case "bubble":
      generateBubble(target)
      break
    case "sparkle":
      generateSparkle(target)
      break
    case "blobShadow":
      generateShadow(target, Math.round(0.4 * 255))
      break
    case "robotShadow":
      generateShadow(target, Math.round(0.45 * 255))
      break
  }
  return target
}

const pixelCache = new Map<ProceduralId, PixelTexture>()

/**
 * Deterministic pixel buffer for a procedural texture id. Instances are cached
 * and shared, so callers must treat `data` as read-only.
 */
export function buildPixelTexture(id: ProceduralId): PixelTexture {
  const cached = pixelCache.get(id)
  if (cached) return cached
  if (!isProceduralId(id))
    throw new Error(`Unknown procedural texture: ${String(id)}`)
  const built = generate(id)
  pixelCache.set(id, built)
  return built
}

/** Flat-colour pixel buffer (`size × size`, opaque) for sprite fallbacks. */
export function buildSolidPixels(
  hex: string,
  width = 8,
  height = width,
  tile = false
): PixelBuffer {
  const [r, g, b] = hexToRgb(hex)
  const data = new Uint8ClampedArray(width * height * 4)
  for (let i = 0; i < data.length; i += 4) {
    data[i] = r
    data[i + 1] = g
    data[i + 2] = b
    data[i + 3] = 255
  }
  return { width, height, data, tileX: tile, tileY: tile }
}

// ── Canvas & THREE.CanvasTexture factories ───────────────────────────────────

/** A canvas element plus its 2D context (minimum surface used by painting). */
export interface CanvasTarget {
  readonly canvas: HTMLCanvasElement
  readonly ctx: CanvasRenderingContext2D
}

/** Injectable canvas factory; returns `null` when 2D canvas is unavailable. */
export type CanvasFactory = (
  width: number,
  height: number
) => CanvasTarget | null

/** Browser canvas factory: creates a `<canvas>` and its `2d` context. */
export function defaultCanvasFactory(
  width: number,
  height: number
): CanvasTarget | null {
  try {
    if (typeof document === "undefined") return null
    const canvas = document.createElement("canvas")
    canvas.width = width
    canvas.height = height
    const ctx = canvas.getContext("2d")
    if (!ctx) return null
    return { canvas, ctx }
  } catch {
    return null
  }
}

/**
 * Paints a pixel buffer onto a canvas using one `fillRect` per opaque pixel
 * (`imageSmoothingEnabled` is irrelevant at 1×1 pixels). Returns `null` when
 * the factory cannot provide a canvas/context.
 */
export function paintPixelTexture(
  pixels: PixelBuffer,
  createCanvas: CanvasFactory = defaultCanvasFactory
): HTMLCanvasElement | null {
  let target: CanvasTarget | null
  try {
    target = createCanvas(pixels.width, pixels.height)
  } catch {
    return null
  }
  if (!target) return null
  const { canvas, ctx } = target
  const { data, width } = pixels
  let lastStyle = ""
  for (let i = 0, p = 0; i < data.length; i += 4, p++) {
    const alpha = data[i + 3]
    if (alpha === 0) continue
    const style =
      alpha === 255
        ? `rgb(${data[i]},${data[i + 1]},${data[i + 2]})`
        : `rgba(${data[i]},${data[i + 1]},${data[i + 2]},${(alpha / 255).toFixed(4)})`
    if (style !== lastStyle) {
      ctx.fillStyle = style
      lastStyle = style
    }
    ctx.fillRect(p % width, Math.floor(p / width), 1, 1)
  }
  return canvas
}

/** Options for {@link pixelsToCanvasTexture}. */
export interface CanvasTextureOptions {
  /** Canvas factory injection (tests / custom backends). */
  createCanvas?: CanvasFactory
  /** Debug name assigned to the texture. */
  name?: string
}

/**
 * Paints `pixels` and wraps the canvas in a pixel-art `THREE.CanvasTexture`:
 * nearest min/mag filter, no mipmaps, sRGB colour space, repeat wrapping on
 * the tiling axes and clamp elsewhere. Returns `null` when no canvas exists.
 */
export function pixelsToCanvasTexture(
  pixels: PixelBuffer,
  options: CanvasTextureOptions = {}
): THREE.CanvasTexture | null {
  const canvas = paintPixelTexture(pixels, options.createCanvas)
  if (!canvas) return null
  const texture = new THREE.CanvasTexture(canvas)
  texture.name = options.name ?? "procedural"
  texture.magFilter = THREE.NearestFilter
  texture.minFilter = THREE.NearestFilter
  texture.generateMipmaps = false
  texture.colorSpace = THREE.SRGBColorSpace
  texture.wrapS = pixels.tileX
    ? THREE.RepeatWrapping
    : THREE.ClampToEdgeWrapping
  texture.wrapT = pixels.tileY
    ? THREE.RepeatWrapping
    : THREE.ClampToEdgeWrapping
  texture.needsUpdate = true
  return texture
}

const textureCache = new Map<ProceduralId, THREE.CanvasTexture | null>()
const solidCache = new Map<string, THREE.CanvasTexture | null>()

/**
 * Cached procedural `CanvasTexture` for an id (built synchronously). Returns
 * `null` when 2D canvas is unavailable (SSR/jsdom); `null` is cached too so
 * repeated calls stay cheap. Pass `options.createCanvas` to bypass the cache
 * and inject a canvas factory.
 */
export function getProceduralTexture(
  id: ProceduralId,
  options?: { createCanvas?: CanvasFactory }
): THREE.CanvasTexture | null {
  if (options?.createCanvas) {
    return pixelsToCanvasTexture(buildPixelTexture(id), {
      createCanvas: options.createCanvas,
      name: `procedural:${id}`,
    })
  }
  if (!textureCache.has(id)) {
    textureCache.set(
      id,
      pixelsToCanvasTexture(buildPixelTexture(id), { name: `procedural:${id}` })
    )
  }
  return textureCache.get(id) ?? null
}

/** Cached flat-colour `CanvasTexture` (`size × size`) for sprite fallbacks. */
export function getSolidTexture(
  hex: string,
  size = 8,
  options?: { createCanvas?: CanvasFactory }
): THREE.CanvasTexture | null {
  const name = `solid:${hex}:${size}`
  if (options?.createCanvas) {
    return pixelsToCanvasTexture(buildSolidPixels(hex, size), {
      createCanvas: options.createCanvas,
      name,
    })
  }
  const key = name
  if (!solidCache.has(key)) {
    solidCache.set(
      key,
      pixelsToCanvasTexture(buildSolidPixels(hex, size), { name })
    )
  }
  return solidCache.get(key) ?? null
}

/**
 * Procedural fallback texture for a logical asset id, or `null` when the
 * asset has no standalone procedural texture (components render a procedural
 * mesh/box assembly for those instead).
 */
export function proceduralFallbackFor(
  assetId: AssetId,
  options?: { createCanvas?: CanvasFactory }
): THREE.CanvasTexture | null {
  return isProceduralId(assetId) ? getProceduralTexture(assetId, options) : null
}

/** Disposes every cached procedural texture and clears the caches (tests / unmount). */
export function resetProceduralTextures(): void {
  for (const texture of textureCache.values()) texture?.dispose()
  for (const texture of solidCache.values()) texture?.dispose()
  textureCache.clear()
  solidCache.clear()
}
