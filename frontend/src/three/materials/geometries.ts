/**
 * Shared low-poly geometry helpers (design 04 §7.3, §9, §15).
 *
 * The hub reuses a small set of memoized `BufferGeometry` instances instead
 * of allocating per component:
 * - sprite planes / shadow quads share one unit `PlaneGeometry(1, 1)` and are
 *   sized with `mesh.scale`;
 * - boxes and cylinders are cached per quantized size / segment signature.
 *
 * Sizes are quantized to 3 decimals so float noise does not blow up the
 * cache. Call `disposeGeometryCache()` once at scene unmount.
 */
import * as THREE from "three"

/** Low-poly segment defaults (tris budget §15; coin §9 = 8 segments). */
export const GEOMETRY_SEGMENTS = {
  plane: 1,
  box: 1,
  coin: 8,
  pedestal: 12,
  cauldron: 12,
  height: 1,
} as const

/** Coin cylinder dimensions pinned by design 04 §9 (r 0.1, h 0.03, 8 seg). */
export const COIN_CYLINDER = {
  radius: 0.1,
  height: 0.03,
  radialSegments: GEOMETRY_SEGMENTS.coin,
} as const

const MAX_SEGMENTS = 64
const geometryCache = new Map<string, THREE.BufferGeometry>()

function quantize(value: number, fallback: number): number {
  if (!Number.isFinite(value) || value <= 0) return fallback
  return Math.round(value * 1000) / 1000
}

function quantizeSegments(value: number, fallback: number, min = 3): number {
  if (!Number.isFinite(value)) return fallback
  return Math.min(MAX_SEGMENTS, Math.max(min, Math.trunc(value)))
}

function memo<T extends THREE.BufferGeometry>(key: string, create: () => T): T {
  const existing = geometryCache.get(key)
  if (existing) return existing as T
  const geometry = create()
  geometry.name = key
  geometryCache.set(key, geometry)
  return geometry
}

/** Memoized `PlaneGeometry(width, height)` (1 segment, faces +Z). */
export function getPlaneGeometry(width = 1, height = 1): THREE.PlaneGeometry {
  const w = quantize(width, 1)
  const h = quantize(height, 1)
  return memo(`plane:${w}x${h}`, () => new THREE.PlaneGeometry(w, h, 1, 1))
}

/** Memoized `BoxGeometry(width, height, depth)` (1 segment per axis). */
export function getBoxGeometry(
  width: number,
  height: number,
  depth: number
): THREE.BoxGeometry {
  const w = quantize(width, 1)
  const h = quantize(height, 1)
  const d = quantize(depth, 1)
  return memo(
    `box:${w}x${h}x${d}`,
    () => new THREE.BoxGeometry(w, h, d, 1, 1, 1)
  )
}

/**
 * Memoized `CylinderGeometry(radiusTop, radiusBottom, height, radialSegments,
 * heightSegments, openEnded)`; radial segments default to the pedestal bucket
 * (12) and are clamped to 3..64.
 */
export function getCylinderGeometry(
  radiusTop: number,
  radiusBottom: number,
  height: number,
  radialSegments: number = GEOMETRY_SEGMENTS.pedestal,
  heightSegments: number = GEOMETRY_SEGMENTS.height,
  openEnded = false
): THREE.CylinderGeometry {
  const rt = quantize(radiusTop, 0.5)
  const rb = quantize(radiusBottom, 0.5)
  const h = quantize(height, 1)
  const rs = quantizeSegments(radialSegments, GEOMETRY_SEGMENTS.pedestal)
  const hs = quantizeSegments(heightSegments, GEOMETRY_SEGMENTS.height, 1)
  return memo(
    `cyl:${rt},${rb},${h},${rs},${hs},${openEnded ? 1 : 0}`,
    () => new THREE.CylinderGeometry(rt, rb, h, rs, hs, openEnded)
  )
}

/** Memoized brass coin cylinder from the §9 spec (r 0.1, h 0.03, 8 segments). */
export function getCoinGeometry(): THREE.CylinderGeometry {
  return getCylinderGeometry(
    COIN_CYLINDER.radius,
    COIN_CYLINDER.radius,
    COIN_CYLINDER.height,
    COIN_CYLINDER.radialSegments
  )
}

/** Number of geometries currently held by the shared cache. */
export function geometryCacheSize(): number {
  return geometryCache.size
}

/** Disposes and clears every cached geometry (call on scene unmount). */
export function disposeGeometryCache(): void {
  for (const geometry of geometryCache.values()) geometry.dispose()
  geometryCache.clear()
}
