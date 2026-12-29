/**
 * LRU cache of 10×10 logo `DataTexture`s (design 04 §7.4, §13.2; AM §4 decal
 * contract; HVR §3).
 *
 * - Source grid: server `material_logo` hex grid when valid (lowercased for
 *   the cache key), else the deterministic `sigilColors(materialId, type)`
 *   fallback — never blank.
 * - Bytes: RGBA, one byte per channel, written from `#rrggbb` hex. `DataTexture`
 *   uses `flipY = false`, so buffer row 0 is texture v = 0 (the bottom of a
 *   `PlaneGeometry`). Grids are top-left origin, therefore `encodeLogoBytes`
 *   writes grid row `r` into buffer row `9 − r`: row 0 renders at the top.
 * - Texture settings: `NearestFilter` min/mag, no mipmaps, `SRGBColorSpace`,
 *   clamped wrapping, `flipY = false` — 1 logo texel = 1 sprite texel.
 * - LRU ≤ 48 entries keyed by the resolved grid (`grid:<cells>`) or fallback
 *   (`sigil:<materialId>:<type>`). A cache hit moves the entry to most-recent.
 *   Evicted entries are disposed.
 *
 * Sharing & disposal contract:
 * - Textures returned by `getLogoTexture` are shared by every decal with the
 *   same logo; callers must NOT dispose them individually.
 * - `clearLogoTextureCache()` disposes every cached texture. Call it only at
 *   scene unmount or in tests. A texture that is still referenced by a mounted
 *   decal after eviction/clear is re-uploaded by Three.js on its next draw
 *   (dispose only frees the GPU handle), so eviction never crashes the scene;
 *   the next lookup simply builds a fresh texture.
 * - Pure byte encoding / key resolution works without WebGL; `THREE.DataTexture`
 *   is constructed in jsdom without a GL context, so the cache is unit-testable.
 */
import * as THREE from "three"

import {
  ERASER_HEX,
  LOGO_SIZE,
  fnv1a32,
  isHexColor,
  isValidLogoGrid,
  sigilColors,
  type LogoGrid,
  type SigilSeed,
} from "@/lib/logo"

/** Texture edge in texels (10×10 grid, AM §4). */
export const LOGO_TEXTURE_SIZE = LOGO_SIZE

/** Bytes per logo texture (10 · 10 · 4). */
export const LOGO_TEXTURE_BYTES = LOGO_TEXTURE_SIZE * LOGO_TEXTURE_SIZE * 4

/** Maximum entries kept by the shared logo texture cache (design 04 §7.4). */
export const LOGO_TEXTURE_LRU_MAX = 48

/** A resolved logo: grid actually encoded, fallback flag and stable cache key. */
export interface ResolvedLogo {
  /** 10×10 lowercase `#rrggbb` grid (server logo or sigil fallback). */
  readonly grid: LogoGrid
  /** True when the sigil fallback was used (missing/malformed logo). */
  readonly fallback: boolean
  /** Stable cache key: `grid:<rows>` or `sigil:<materialId>:<type>`. */
  readonly key: string
}

/** Debug-friendly 32-bit hash of a cache key (never used for equality). */
export function logoKeyHash(key: string): number {
  return fnv1a32(key)
}

function normalizeSigilType(type: unknown): string {
  return type === "solid" || type === "gas" || type === "liquid" ? type : ""
}

function normalizeGrid(grid: LogoGrid): LogoGrid {
  return grid.map((row) => row.map((cell) => cell.toLowerCase()))
}

/**
 * Resolves the logo grid for rendering (C26): a valid 10×10 hex grid wins;
 * anything else falls back to `sigilColors(materialId, type)`. Deterministic
 * and pure: the key is the normalized serialized grid (case-insensitive) or
 * `sigil:<id>:<type|unknown>`.
 */
export function resolveLogo(
  logo: unknown,
  materialId: SigilSeed | null | undefined,
  type?: string | null
): ResolvedLogo {
  if (isValidLogoGrid(logo)) {
    const grid = normalizeGrid(logo)
    return {
      grid,
      fallback: false,
      key: `grid:${grid.map((row) => row.join("")).join("/")}`,
    }
  }
  const id = materialId === null || materialId === undefined ? "" : String(materialId)
  const sigilType = normalizeSigilType(type)
  return {
    grid: sigilColors(id, sigilType),
    fallback: true,
    key: `sigil:${id}:${sigilType || "unknown"}`,
  }
}

/** Cache key for a logo input (same rules as {@link resolveLogo}). */
export function logoCacheKey(
  logo: unknown,
  materialId?: SigilSeed | null,
  type?: string | null
): string {
  return resolveLogo(logo, materialId, type).key
}

/** Parses `#rrggbb` into `[r, g, b]` bytes; malformed input → `null`. */
export function parseHexBytes(hex: unknown): readonly [number, number, number] | null {
  if (!isHexColor(hex)) return null
  const value = Number.parseInt(hex.slice(1), 16)
  return [(value >> 16) & 0xff, (value >> 8) & 0xff, value & 0xff]
}

/**
 * Encodes a 10×10 logo grid to RGBA bytes for a `flipY = false` `DataTexture`.
 *
 * Grid row 0 (top) is written to buffer row 9 so it renders at the top of the
 * mesh; row 9 (bottom) is buffer row 0. Malformed/out-of-range cells become
 * Night Walnut (`#241a14`). Alpha is always 255 (logos are opaque).
 */
export function encodeLogoBytes(grid: LogoGrid): Uint8Array {
  const data = new Uint8Array(LOGO_TEXTURE_BYTES)
  for (let row = 0; row < LOGO_TEXTURE_SIZE; row++) {
    const sourceRow: unknown = Array.isArray(grid) ? grid[row] : undefined
    const bufferRow = LOGO_TEXTURE_SIZE - 1 - row
    for (let col = 0; col < LOGO_TEXTURE_SIZE; col++) {
      const cell: unknown = Array.isArray(sourceRow) ? sourceRow[col] : undefined
      const rgb = parseHexBytes(cell) ?? parseHexBytes(ERASER_HEX)!
      const offset = (bufferRow * LOGO_TEXTURE_SIZE + col) * 4
      data[offset] = rgb[0]
      data[offset + 1] = rgb[1]
      data[offset + 2] = rgb[2]
      data[offset + 3] = 255
    }
  }
  return data
}

/**
 * Creates a pixel-exact 10×10 `THREE.DataTexture` from a logo grid:
 * `NearestFilter` min/mag, `generateMipmaps = false`, `SRGBColorSpace`,
 * `flipY = false`, clamped wrapping. No WebGL context is needed to build it.
 */
export function createLogoDataTexture(grid: LogoGrid): THREE.DataTexture {
  const texture = new THREE.DataTexture(
    encodeLogoBytes(grid),
    LOGO_TEXTURE_SIZE,
    LOGO_TEXTURE_SIZE,
    THREE.RGBAFormat,
    THREE.UnsignedByteType
  )
  texture.name = "logo:10x10"
  texture.magFilter = THREE.NearestFilter
  texture.minFilter = THREE.NearestFilter
  texture.generateMipmaps = false
  texture.colorSpace = THREE.SRGBColorSpace
  texture.flipY = false
  texture.wrapS = THREE.ClampToEdgeWrapping
  texture.wrapT = THREE.ClampToEdgeWrapping
  texture.unpackAlignment = 1
  texture.needsUpdate = true
  return texture
}

/** One cached logo texture. */
export interface LogoTextureEntry {
  readonly key: string
  readonly texture: THREE.DataTexture
  /** Resolved grid encoded into the texture. */
  readonly grid: LogoGrid
  /** True when the texture is a sigil fallback. */
  readonly fallback: boolean
}

/** Cache counters (oldest → newest order is `keys()`). */
export interface LogoTextureCacheStats {
  readonly size: number
  readonly max: number
  readonly hits: number
  readonly misses: number
  readonly evictions: number
}

/** Options for {@link LogoTextureCache}. */
export interface LogoTextureCacheOptions {
  /** Maximum entries (default 48, always ≥ 1). */
  readonly max?: number
  /** Texture factory injection (tests); defaults to {@link createLogoDataTexture}. */
  readonly createTexture?: (grid: LogoGrid) => THREE.DataTexture
}

function safeDispose(texture: THREE.Texture | null | undefined): void {
  if (!texture) return
  try {
    texture.dispose()
  } catch {
    // Disposal must never break rendering.
  }
}

/**
 * Bounded LRU cache of logo textures. `Map` insertion order is the recency
 * order: the first key is the least-recently-used entry (evicted first), the
 * last key is the most recently used.
 */
export class LogoTextureCache {
  readonly max: number
  private readonly createTexture: (grid: LogoGrid) => THREE.DataTexture
  private readonly entries = new Map<string, LogoTextureEntry>()
  private hitCount = 0
  private missCount = 0
  private evictionCount = 0

  constructor(options: LogoTextureCacheOptions = {}) {
    const requested = options.max ?? LOGO_TEXTURE_LRU_MAX
    this.max =
      Number.isFinite(requested) && requested >= 1
        ? Math.trunc(requested)
        : LOGO_TEXTURE_LRU_MAX
    this.createTexture = options.createTexture ?? createLogoDataTexture
  }

  /** Current number of cached textures. */
  get size(): number {
    return this.entries.size
  }

  /**
   * Returns the shared texture entry for a logo, creating it on a miss.
   * A hit refreshes recency; a miss beyond `max` evicts and disposes the
   * least-recently-used entry.
   */
  get(
    logo: unknown,
    materialId?: SigilSeed | null,
    type?: string | null
  ): LogoTextureEntry {
    const resolved = resolveLogo(logo, materialId, type)
    const existing = this.entries.get(resolved.key)
    if (existing) {
      this.hitCount += 1
      // Refresh recency: move to the newest position.
      this.entries.delete(resolved.key)
      this.entries.set(resolved.key, existing)
      return existing
    }
    this.missCount += 1
    const entry: LogoTextureEntry = {
      key: resolved.key,
      texture: this.createTexture(resolved.grid),
      grid: resolved.grid,
      fallback: resolved.fallback,
    }
    this.entries.set(entry.key, entry)
    while (this.entries.size > this.max) {
      const oldest = this.entries.keys().next().value
      if (oldest === undefined) break
      const evicted = this.entries.get(oldest)
      this.entries.delete(oldest)
      this.evictionCount += 1
      safeDispose(evicted?.texture)
    }
    return entry
  }

  /** Entry for a key without touching recency, or `undefined`. */
  peek(key: string): LogoTextureEntry | undefined {
    return this.entries.get(key)
  }

  /** True when a key is cached (does not touch recency). */
  has(key: string): boolean {
    return this.entries.has(key)
  }

  /** Cached keys from least-recently-used to most-recently-used. */
  keys(): string[] {
    return [...this.entries.keys()]
  }

  /** Removes one key and disposes its texture; true when it existed. */
  delete(key: string): boolean {
    const entry = this.entries.get(key)
    if (!entry) return false
    this.entries.delete(key)
    safeDispose(entry.texture)
    return true
  }

  /** Disposes every cached texture, empties the cache and resets counters. */
  clear(): void {
    for (const entry of this.entries.values()) safeDispose(entry.texture)
    this.entries.clear()
    this.hitCount = 0
    this.missCount = 0
    this.evictionCount = 0
  }

  /** Snapshot of cache counters. */
  stats(): LogoTextureCacheStats {
    return {
      size: this.entries.size,
      max: this.max,
      hits: this.hitCount,
      misses: this.missCount,
      evictions: this.evictionCount,
    }
  }
}

let defaultCache: LogoTextureCache | null = null

/** The shared app logo texture cache (created lazily, LRU 48). */
export function getLogoTextureCache(): LogoTextureCache {
  if (!defaultCache) defaultCache = new LogoTextureCache()
  return defaultCache
}

/**
 * Shared 10×10 logo texture for `(logo, materialId, type)` from the default
 * LRU cache. Valid server logo hex grids win; malformed/missing logos resolve
 * to the deterministic sigil for `materialId` + `type`. Never dispose the
 * returned texture — it is shared; use `clearLogoTextureCache()` on scene
 * unmount.
 */
export function getLogoTexture(
  logo: unknown,
  materialId?: SigilSeed | null,
  type?: string | null
): THREE.DataTexture {
  return getLogoTextureCache().get(logo, materialId, type).texture
}

/** Disposes and clears the shared cache (scene unmount / tests). */
export function clearLogoTextureCache(): void {
  defaultCache?.clear()
}

/** Number of textures currently held by the shared cache. */
export function logoTextureCacheSize(): number {
  return defaultCache?.size ?? 0
}
