/**
 * Pure world-space click hit volumes for the real-3D hub (D2 fix).
 *
 * Every invisible R3F hotspot mesh in `src/three/real/*` takes its box centre
 * and size from THIS module, and the same specs drive the ray-cast regression
 * tests (`realHitVolumes.test.ts`), so "what the browser raycasts against" and
 * "what the tests assert" can never drift apart.
 *
 * Why a dedicated spec instead of ad-hoc meshes:
 * - The old mixer hit box (2.3 × 2.4 × 1.8, shifted +0.2 z) overlapped its
 *   neighbours; a ray from the hub camera to `mixer-1`, `shelf-1` or
 *   `shelf-2` could be intercepted by `mixer-4` / `mixer-3` first and open
 *   the wrong station. Each volume now tightly wraps its own visual footprint
 *   (see {@link MIXER_HIT_DIMENSIONS}) with clear gaps between stations.
 * - Each hotspot only owns boxes around its own artwork (the market owns the
 *   stall AND the SELL side table; each shelf bay owns one thin box on its
 *   bay plane). Boxes of different hotspots never overlap.
 *
 * Geometry model: every box lives in a yaw-only local frame ("placement"):
 * `world = position + rotateY(localPoint, rotationY)` with Three.js' Y-rotation
 * convention `(x, z) → (x·cos + z·sin, −x·sin + z·cos)`. Rotation 0 boxes are
 * plain world AABBs; the shelf bays use `rotationY = +π/2` (bank facing +X)
 * and the SELL table uses `rotationY = MARKET_SELL_TABLE.rotationY`.
 *
 * Pure TypeScript + data (no React / Three / DOM imports).
 */
import type { MixerSlot } from "@/api/types"
import {
  CHEST,
  DISCOVERY_BOARD,
  MARKET_STALL,
  SHELF_BAYS,
  SHELF_BANK,
  WALL_BANNER,
  type HotspotId,
  type Vec3,
} from "../anchors"
import { MIXER_STATIONS } from "../hearthLayout"
import { MARKET_SELL_TABLE } from "./realAnchors"

/** Axis-aligned box in a yaw-only placement frame. */
export interface RealHitBox {
  /** Hotspot this volume belongs to (the click handler it triggers). */
  readonly id: HotspotId
  /** Box centre in the placement's local frame. */
  readonly center: Vec3
  /** Half extents along the placement's local X / Y / Z axes. */
  readonly half: Vec3
  /** World position of the placement frame's origin. */
  readonly position: Vec3
  /** Yaw (radians) of the placement frame about world +Y. */
  readonly rotationY: number
}

/** Result of the first hit volume along a ray. */
export interface HitBoxHit {
  readonly box: RealHitBox
  /** Ray parameter `t` (`origin + dir · t`) of the entry point (0 = inside). */
  readonly distance: number
}

const round3 = (value: number): number => Math.round(value * 1000) / 1000

// ── Mixer stations ───────────────────────────────────────────────────────────

/**
 * Tight mixer hit box (station-local, centred on the station, no z offset).
 *
 * - `width` / `depth` 1.36 wrap the `pedestal.glb` base (1.35 × 1.35) and the
 *   `cauldron.glb` body (1.32 × 1.256); the nearest stations are 1.7 apart in
 *   z, so 1.36 leaves a ≥ 0.34 gap between neighbouring boxes.
 * - `height` 1.7 covers the pedestal and the cauldron body up to y = 1.70
 *   (the GLB rim peaks at 0.62 + 1.15 = 1.77). It deliberately stops below
 *   the rim: from the hub camera the lower-far corner of Shelf 1 sits behind
 *   Mixer 3, and the `mixer-1` anchor sight-line passes just over Mixer 4 —
 *   a taller box (≥ ~1.72) starts stealing those rays (see
 *   `realHitVolumes.test.ts`).
 */
export const MIXER_HIT_DIMENSIONS = {
  width: 1.36,
  depth: 1.36,
  height: 1.7,
  centerY: 0.85,
} as const

/** Local hit box of one mixer station (placement = station ground position). */
export const MIXER_HIT_BOX = {
  center: [0, MIXER_HIT_DIMENSIONS.centerY, 0] as Vec3,
  half: [
    MIXER_HIT_DIMENSIONS.width / 2,
    MIXER_HIT_DIMENSIONS.height / 2,
    MIXER_HIT_DIMENSIONS.depth / 2,
  ] as Vec3,
} as const

// ── Shelf bays ───────────────────────────────────────────────────────────────

/**
 * Local hit box of one shelf bay (bay-local, inside the rotated bank group):
 * one thin box on the bay plane (thickness 0.12, spans x ∈ [−4.56, −4.44] in
 * the hub placement) sized exactly 2.4 × 1.8 like the bay artwork. Adjacent
 * bays keep the bank's 0.12 gap in z / y, so the four bay volumes never touch.
 */
export const SHELF_BAY_HIT_BOX = {
  center: [0, 0, 0.1] as Vec3,
  half: [SHELF_BANK.bayWidth / 2, SHELF_BANK.bayHeight / 2, 0.06] as Vec3,
} as const

/** Yaw of the shelf bank group (`REAL_SHELF_BANK_ROTATION`, faces +X). */
export const SHELF_BANK_HIT_ROTATION_Y = Math.PI / 2

// ── Chest / market / board / banner ──────────────────────────────────────────

/**
 * Chest hit box (chest-local): wraps `chest.glb` (1.3 × 0.81 × 0.85, body
 * z ∈ [−0.4, 0.45]) seated just above the floor, with margin for the open lid.
 */
export const CHEST_HIT_BOX = {
  center: [0, 0.52, 0] as Vec3,
  half: [0.72, 0.54, 0.5] as Vec3,
} as const

/**
 * Market stall hit box (stall-local): wraps `market_stall.glb`
 * (2.8 × 2.495 × 1.826, origin floor centre) — counter + awning, no forward
 * offset into the room.
 */
export const MARKET_STALL_HIT_BOX = {
  center: [0, 1.25, 0] as Vec3,
  half: [1.4, 1.25, 0.915] as Vec3,
} as const

/**
 * Alchemist's SELL side-table hit box (table-local, rotated with the table):
 * wraps the 1.46 × 0.76 table plus its riser and the vessels standing on it
 * (top of the tallest vessel ≈ 0.94 + 0.3 = 1.24). Keeps a ≥ 0.26 gap to the
 * stall box.
 */
export const MARKET_SELL_HIT_BOX = {
  center: [0, 0.62, 0] as Vec3,
  half: [0.73, 0.62, 0.38] as Vec3,
} as const

/** Discovery board hit box (board-local): frame trim + pinned notes. */
export const DISCOVERY_BOARD_HIT_BOX = {
  center: [0, 0, 0.12] as Vec3,
  half: [(DISCOVERY_BOARD.width + 0.14) / 2, (DISCOVERY_BOARD.height + 0.2) / 2, 0.13] as Vec3,
} as const

/**
 * Wall banner hit box (banner-local, origin `WALL_BANNER.center`): cloth
 * (2.2 × 1.9, y ∈ [−0.95, 0.95]) plus the carved sign above it
 * (`WALL_BANNER.sign`, local y ∈ [1.03, 1.61]).
 */
export const BANNER_HIT_BOX = {
  center: [0, 0.33, 0.08] as Vec3,
  half: [(WALL_BANNER.width + 0.2) / 2, 1.28, 0.12] as Vec3,
} as const

// ── Spec table ───────────────────────────────────────────────────────────────

function makeBox(
  id: HotspotId,
  center: Vec3,
  half: Vec3,
  position: Vec3,
  rotationY: number
): RealHitBox {
  return Object.freeze({
    id,
    center: Object.freeze([...center]) as Vec3,
    half: Object.freeze([...half]) as Vec3,
    position: Object.freeze([...position]) as Vec3,
    rotationY,
  })
}

const MIXER_SLOTS: readonly MixerSlot[] = [1, 2, 3, 4]

/**
 * Every click hit volume of the real-3D hub (one per shelf bay and mixer,
 * two for the market stall + SELL table, one each for chest, board, banner).
 */
export const REAL_HIT_BOXES: readonly RealHitBox[] = Object.freeze([
  ...SHELF_BAYS.map((bay) =>
    makeBox(bay.id, SHELF_BAY_HIT_BOX.center, SHELF_BAY_HIT_BOX.half, bay.center, SHELF_BANK_HIT_ROTATION_Y)
  ),
  ...MIXER_SLOTS.map((slot) =>
    makeBox(
      `mixer-${slot}`,
      MIXER_HIT_BOX.center,
      MIXER_HIT_BOX.half,
      MIXER_STATIONS[slot].position,
      0
    )
  ),
  makeBox("chest", CHEST_HIT_BOX.center, CHEST_HIT_BOX.half, CHEST.ground, 0),
  makeBox("market", MARKET_STALL_HIT_BOX.center, MARKET_STALL_HIT_BOX.half, MARKET_STALL.ground, 0),
  makeBox(
    "market",
    MARKET_SELL_HIT_BOX.center,
    MARKET_SELL_HIT_BOX.half,
    MARKET_SELL_TABLE.center,
    MARKET_SELL_TABLE.rotationY
  ),
  makeBox("discoveries", DISCOVERY_BOARD_HIT_BOX.center, DISCOVERY_BOARD_HIT_BOX.half, DISCOVERY_BOARD.center, 0),
  makeBox("banner", BANNER_HIT_BOX.center, BANNER_HIT_BOX.half, WALL_BANNER.center, 0),
])

/** All hit boxes owned by one hotspot id (empty for unknown ids). */
export function hitBoxesFor(id: HotspotId): readonly RealHitBox[] {
  return REAL_HIT_BOXES.filter((box) => box.id === id)
}

// ── Pure transform / ray math ────────────────────────────────────────────────

/** Rotates a vector about the world +Y axis (Three.js convention). */
function rotateYVector(
  x: number,
  z: number,
  angle: number
): readonly [number, number] {
  const cos = Math.cos(angle)
  const sin = Math.sin(angle)
  return [x * cos + z * sin, -x * sin + z * cos]
}

/** World-space centre of a hit box. */
export function hitBoxWorldCenter(box: RealHitBox): Vec3 {
  const [rx, rz] = rotateYVector(box.center[0], box.center[2], box.rotationY)
  return [
    round3(box.position[0] + rx),
    round3(box.position[1] + box.center[1]),
    round3(box.position[2] + rz),
  ]
}

/** World-space axis-aligned bounds of a hit box (all 8 corners transformed). */
export function hitBoxWorldBounds(box: RealHitBox): {
  readonly min: Vec3
  readonly max: Vec3
} {
  let minX = Infinity
  let minY = Infinity
  let minZ = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  let maxZ = -Infinity
  for (const sx of [-1, 1]) {
    for (const sy of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const lx = box.center[0] + sx * box.half[0]
        const ly = box.center[1] + sy * box.half[1]
        const lz = box.center[2] + sz * box.half[2]
        const [rx, rz] = rotateYVector(lx, lz, box.rotationY)
        const wx = box.position[0] + rx
        const wy = box.position[1] + ly
        const wz = box.position[2] + rz
        minX = Math.min(minX, wx)
        maxX = Math.max(maxX, wx)
        minY = Math.min(minY, wy)
        maxY = Math.max(maxY, wy)
        minZ = Math.min(minZ, wz)
        maxZ = Math.max(maxZ, wz)
      }
    }
  }
  return {
    min: [round3(minX), round3(minY), round3(minZ)],
    max: [round3(maxX), round3(maxY), round3(maxZ)],
  }
}

/**
 * Ray / hit-box intersection (slab test in the box's local frame). `dir` need
 * not be normalised — the returned `distance` is in units of `dir`'s length
 * (normalised input → world distance). Returns `null` for a miss, for boxes
 * entirely behind the origin, or for non-finite input / a zero direction.
 */
export function rayHitBox(
  origin: Vec3,
  dir: Vec3,
  box: RealHitBox
): number | null {
  if (
    !origin.every(Number.isFinite) ||
    !dir.every(Number.isFinite) ||
    !box.half.every((h) => Number.isFinite(h) && h >= 0)
  ) {
    return null
  }
  // Translate to the placement origin, rotate into the box's local frame.
  const ox = origin[0] - box.position[0]
  const oy = origin[1] - box.position[1]
  const oz = origin[2] - box.position[2]
  const [lox, loz] = rotateYVector(ox, oz, -box.rotationY)
  const [ldx, ldz] = rotateYVector(dir[0], dir[2], -box.rotationY)
  const lo = [lox - box.center[0], oy - box.center[1], loz - box.center[2]]
  const ld = [ldx, dir[1], ldz]
  if (ld[0] === 0 && ld[1] === 0 && ld[2] === 0) return null

  let tMin = -Infinity
  let tMax = Infinity
  for (let axis = 0; axis < 3; axis++) {
    const half = box.half[axis]
    const min = -half
    const max = half
    if (ld[axis] === 0) {
      if (lo[axis] < min || lo[axis] > max) return null
      continue
    }
    let t1 = (min - lo[axis]) / ld[axis]
    let t2 = (max - lo[axis]) / ld[axis]
    if (t1 > t2) {
      const swap = t1
      t1 = t2
      t2 = swap
    }
    tMin = Math.max(tMin, t1)
    tMax = Math.min(tMax, t2)
    if (tMin > tMax) return null
  }
  if (tMax < 0) return null
  return tMin >= 0 ? tMin : 0
}

/**
 * First hit volume along a ray from `origin` in direction `dir` (closest
 * non-negative entry distance), or `null` when the ray hits nothing.
 * Ties keep the earlier box in {@link REAL_HIT_BOXES}.
 */
export function firstHitBox(
  origin: Vec3,
  dir: Vec3,
  boxes: readonly RealHitBox[] = REAL_HIT_BOXES
): HitBoxHit | null {
  let best: HitBoxHit | null = null
  for (const box of boxes) {
    const distance = rayHitBox(origin, dir, box)
    if (distance !== null && (best === null || distance < best.distance)) {
      best = { box, distance }
    }
  }
  return best
}
