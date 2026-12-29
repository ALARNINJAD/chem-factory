/**
 * Mixer hearth world layout (design 04 §7.1/§7.2/§7.5/§8.2, HVR §4, UX §3.1).
 *
 * Single source of truth for the four mixer stations in the Direction A hub:
 * - floor positions: the design diamond M1 (−1.4, 0, 0.2), M2 (1.0, 0, 0.2),
 *   M3 (−1.9, 0, 1.9), M4 (0.5, 0, 1.9) — shared by `MixerStation`, camera
 *   poses (`mixer-n` target `[x, 1.0, z]`), drop zones (`mixer-1..4`) and the
 *   HubScene props;
 * - heights of the pedestal, cauldron, brew mouth, bubble/smoke anchors and
 *   the floating ready result;
 * - front-centre plaque and bottom-right padlock anchors (DOM plates are
 *   projected from these — text is never baked into WebGL, F8);
 * - clearance report against the neighbouring stations from the design
 *   (left-wall shelf bank, market stall, money chest, robot lane, room walls).
 *
 * Pure data + pure functions: no React, Three or DOM imports so it can be
 * used from tests, drop-zone logic and the scene alike.
 */
import type { MixerSlot } from "@/api/types"

/** Immutable world-space point `[x, y, z]` (floor is y = 0, +Z faces camera). */
export type Vec3 = readonly [number, number, number]

/** The four mixer slots in unlock order (1 = starter cauldron, 2–4 locked). */
export const MIXER_SLOTS = [1, 2, 3, 4] as const satisfies readonly MixerSlot[]

/** Drop-target id of a mixer station (`mixer-1` … `mixer-4`, §8.2). */
export type MixerDropId = `mixer-${MixerSlot}`

/** Every DOM/projection anchor id owned by one mixer station. */
export interface MixerAnchorIds {
  readonly drop: MixerDropId
  readonly plaque: `${MixerDropId}-plaque`
  readonly lock: `${MixerDropId}-lock`
  readonly result: `${MixerDropId}-result`
  readonly ring: `${MixerDropId}-ring`
}

/** Any anchor id emitted by {@link mixerAnchorIds}. */
export type MixerAnchorId = MixerAnchorIds[keyof MixerAnchorIds]

// ── Vertical dimensions (world units, y measured from the floor) ─────────────

/** Floor decal height for drop rings and selection rings (design §8.2). */
export const MIXER_RING_Y = 0.03

/**
 * Pedestal metrics. `height` is the top face where the cauldron rests and
 * matches the 64×64 `pedestal-empty/locked` sprite art (alpha rows 12–55,
 * top-face centre ≈ row 22): a 1.25 world-unit plane with its art bottom on
 * the floor sits at `spriteCenterY = 0.469` and its top face at ≈ 0.65.
 */
export const PEDESTAL = {
  height: 0.62,
  baseRadius: 0.64,
  topRadius: 0.48,
  spriteSize: 1.25,
  spriteCenterY: 0.469,
} as const

/**
 * Cauldron metrics. `height` is the HVR §7 reference height (1.2 u vs the
 * ≤ 0.5 u robot). The 128×128 tier sprites draw the pot in alpha rows 6–116
 * of 128 with the brew surface around row 40: a 1.4 plane with its base on
 * the pedestal (`baseY`) is centred at `spriteCenterY = 1.19`, its mouth at
 * `mouthY = 1.46` and the tallest art (handles/hat/stars) reaches `topY`.
 * The procedural fallback cauldron reuses `baseY`, `centerY` and `mouthY`.
 */
export const CAULDRON = {
  height: 1.2,
  width: 1.2,
  baseY: 0.62,
  centerY: 1.22,
  mouthY: 1.46,
  topY: 1.82,
  spriteSize: 1.4,
  spriteCenterY: 1.19,
} as const

/** Cosmetic FX anchors relative to the cauldron (bubbles, steam, result). */
export const MIXER_FX = {
  /** Bubbles spawn at the brew surface and rise this far. */
  bubbleSpawnY: CAULDRON.mouthY,
  bubbleRise: 0.5,
  /** Horizontal spawn radius around the mouth centre. */
  bubbleSpread: 0.2,
  /** Steam/smoke puffs start above the tallest rim art. */
  smokeAnchorY: CAULDRON.topY,
  /** Ready result floats above the rim (y in world space). */
  resultFloatY: 2.2,
  /** Placeholder result orb radius when no Container is supplied. */
  resultRadius: 0.24,
} as const

/** Locked pedestal price plaque (48×16 `plaque` sprite, front-centre). */
export const MIXER_PLAQUE = {
  width: 0.6,
  height: 0.2,
  centerY: 0.16,
  zOffset: 0.66,
} as const

/**
 * Padlock overlay tag (16×16 `padlock` sprite, bottom-right rim). Sits on the
 * front-right rim inside the pedestal silhouette (√(0.38² + 0.48²) ≈ 0.61 u
 * < half of the 1.25 u pedestal sprite), just right of the plaque.
 */
export const MIXER_LOCK = {
  size: 0.24,
  offsetX: 0.38,
  centerY: 0.19,
  zOffset: 0.48,
} as const

// ── Drop zone contract (design §8.1–8.2) ─────────────────────────────────────

/** Projection/camera anchor height of `mixer-n` (`[x, 1.0, z]`, §7.1/§8.2). */
export const MIXER_DROP_ANCHOR_Y = 1.0

/**
 * World-space radius of the floor drop ring drawn around a mixer station.
 * 0.84 u wraps the 0.64 u pedestal base while two rings (1.68 u) still stay
 * apart at the closest pair M2–M4 (1.77 u).
 */
export const MIXER_DROP_RADIUS = 0.84

/** Screen-space hit radius for drop resolution (§8.1; used by `dropZones`). */
export const MIXER_DROP_PX_RADIUS = { fine: 88, touch: 96 } as const

/** Footprint half-width used for spacing/clearance checks (sprite + margin). */
export const MIXER_FOOTPRINT_RADIUS = 0.66

// ── Station table ────────────────────────────────────────────────────────────

/** Complete layout of one mixer station (all points are world-space). */
export interface MixerStationLayout {
  readonly slot: MixerSlot
  readonly anchors: MixerAnchorIds
  /** Floor position of the pedestal/hearth, y = 0. */
  readonly position: Vec3
  /** Drop & projection anchor `[x, 1.0, z]` (`mixer-n`, camera target). */
  readonly dropAnchor: Vec3
  /** Floor ring centre `[x, 0.03, z]` for drop/selection rings. */
  readonly ringAnchor: Vec3
  /** Price plaque centre, front-centre of the pedestal facing +Z. */
  readonly plaqueAnchor: Vec3
  /** Padlock centre, bottom-right of the pedestal rim. */
  readonly lockAnchor: Vec3
  /** Bubble spawn point at the brew surface. */
  readonly bubbleAnchor: Vec3
  /** Steam/smoke anchor above the rim. */
  readonly smokeAnchor: Vec3
  /** Anchor of the floating ready result above the cauldron. */
  readonly resultAnchor: Vec3
}

/** Design diamond coordinates (x, z) for `[M1, M2, M3, M4]` (§7.2, UX §3.1). */
const STATION_XZ: Readonly<
  Record<MixerSlot, { readonly x: number; readonly z: number }>
> = {
  1: { x: -1.4, z: 0.2 },
  2: { x: 1.0, z: 0.2 },
  3: { x: -1.9, z: 1.9 },
  4: { x: 0.5, z: 1.9 },
}

function vec3(x: number, y: number, z: number): Vec3 {
  return Object.freeze([x, y, z]) as Vec3
}

function dropId(slot: MixerSlot): MixerDropId {
  return `mixer-${slot}`
}

function anchorIds(slot: MixerSlot): MixerAnchorIds {
  const drop = dropId(slot)
  return Object.freeze({
    drop,
    plaque: `${drop}-plaque`,
    lock: `${drop}-lock`,
    result: `${drop}-result`,
    ring: `${drop}-ring`,
  })
}

function buildStation(slot: MixerSlot): MixerStationLayout {
  const { x, z } = STATION_XZ[slot]
  return Object.freeze({
    slot,
    anchors: anchorIds(slot),
    position: vec3(x, 0, z),
    dropAnchor: vec3(x, MIXER_DROP_ANCHOR_Y, z),
    ringAnchor: vec3(x, MIXER_RING_Y, z),
    plaqueAnchor: vec3(x, MIXER_PLAQUE.centerY, z + MIXER_PLAQUE.zOffset),
    lockAnchor: vec3(
      x + MIXER_LOCK.offsetX,
      MIXER_LOCK.centerY,
      z + MIXER_LOCK.zOffset
    ),
    bubbleAnchor: vec3(x, MIXER_FX.bubbleSpawnY, z),
    smokeAnchor: vec3(x, MIXER_FX.smokeAnchorY, z),
    resultAnchor: vec3(x, MIXER_FX.resultFloatY, z),
  })
}

function buildStations(): Readonly<Record<MixerSlot, MixerStationLayout>> {
  return Object.freeze({
    1: buildStation(1),
    2: buildStation(2),
    3: buildStation(3),
    4: buildStation(4),
  })
}

/** Layout of every mixer station keyed by slot. */
export const MIXER_STATIONS: Readonly<Record<MixerSlot, MixerStationLayout>> =
  buildStations()

/**
 * World-space drop anchors keyed by `mixer-1` … `mixer-4` (design §8.2):
 * `[x, 1.0, z]`, the same point is the `mixer-n` camera target (§7.1).
 */
export const MIXER_DROP_ANCHORS: Readonly<Record<MixerDropId, Vec3>> =
  Object.freeze({
    "mixer-1": MIXER_STATIONS[1].dropAnchor,
    "mixer-2": MIXER_STATIONS[2].dropAnchor,
    "mixer-3": MIXER_STATIONS[3].dropAnchor,
    "mixer-4": MIXER_STATIONS[4].dropAnchor,
  })

// ── Helpers ──────────────────────────────────────────────────────────────────

/** True when `value` is one of the four mixer slots (1..4). */
export function isMixerSlot(value: unknown): value is MixerSlot {
  return (
    typeof value === "number" &&
    Number.isInteger(value) &&
    value >= 1 &&
    value <= MIXER_SLOTS.length
  )
}

/** Full layout for a slot. */
export function mixerStation(slot: MixerSlot): MixerStationLayout {
  return MIXER_STATIONS[slot]
}

/** Floor position of the pedestal/hearth `[x, 0, z]`. */
export function mixerStationPosition(slot: MixerSlot): Vec3 {
  return MIXER_STATIONS[slot].position
}

/** Drop & projection anchor `[x, 1.0, z]` (alias of {@link MIXER_DROP_ANCHORS}). */
export function mixerDropAnchor(id: MixerDropId): Vec3 {
  return MIXER_DROP_ANCHORS[id]
}

/** Floor ring centre `[x, 0.03, z]`. */
export function mixerRingAnchor(slot: MixerSlot): Vec3 {
  return MIXER_STATIONS[slot].ringAnchor
}

/** Price plaque anchor (front-centre, facing +Z) for DOM plates. */
export function mixerPlaqueAnchor(slot: MixerSlot): Vec3 {
  return MIXER_STATIONS[slot].plaqueAnchor
}

/** Padlock anchor (bottom-right rim) for DOM/icon overlays. */
export function mixerLockAnchor(slot: MixerSlot): Vec3 {
  return MIXER_STATIONS[slot].lockAnchor
}

/** Bubble spawn anchor at the brew surface. */
export function mixerBubbleAnchor(slot: MixerSlot): Vec3 {
  return MIXER_STATIONS[slot].bubbleAnchor
}

/** Steam/smoke anchor above the rim. */
export function mixerSmokeAnchor(slot: MixerSlot): Vec3 {
  return MIXER_STATIONS[slot].smokeAnchor
}

/** Ready-result anchor floating above the cauldron. */
export function mixerResultAnchor(slot: MixerSlot): Vec3 {
  return MIXER_STATIONS[slot].resultAnchor
}

/** Anchor ids for DOM hotspot plates / projected labels of one station. */
export function mixerAnchorIds(slot: MixerSlot): MixerAnchorIds {
  return MIXER_STATIONS[slot].anchors
}

// ── Clearance against the rest of the hub (design §7.2, §9, C25) ─────────────

/** Room shell extents used for wall-clearance checks (floor 10 × 8). */
export const HUB_ROOM = {
  halfWidth: 5,
  halfDepth: 4,
  leftWallX: -5,
  backWallZ: -4,
} as const

/** Floor footprint of a neighbouring station from the design. */
export interface NeighborFootprint {
  readonly id: "shelves" | "market" | "chest"
  readonly shape: "circle" | "rect"
  readonly x: number
  readonly z: number
  /** Circle radius (circle footprint). */
  readonly radius?: number
  /** Half extents along x/z (rect footprint). */
  readonly halfX?: number
  readonly halfZ?: number
}

/**
 * Neighbour footprints transcribed from the design so the clearance test is
 * verifiable:
 * - shelves: `ShelfBank` on the left wall `x ≈ −4.6`, faces +X, bays span
 *   roughly `z ∈ [−3.2, 1.2]`, depth to `x ≈ −4.1` (§7.2, C20);
 * - market: `MarketStall` at `(4.2, 0, −2.4)` (§7.2);
 * - chest: `Chest` at `(3.4, 0, 2.6)` (§7.2, §9).
 * Wall-mounted props (banner `(−1.2, 3.0, −3.9)`, discovery board
 * `(1.4, 2.4, −3.9)`) never touch the floor and are not listed here.
 */
export const HUB_NEIGHBORS: readonly NeighborFootprint[] = Object.freeze([
  {
    id: "shelves",
    shape: "rect",
    x: -4.55,
    z: -1.0,
    halfX: 0.45,
    halfZ: 2.2,
  },
  { id: "market", shape: "circle", x: 4.2, z: -2.4, radius: 1.2 },
  { id: "chest", shape: "circle", x: 3.4, z: 2.6, radius: 0.65 },
])

/** Robot lane waypoints on the floor `[x, z]` (C25 / HVR §7). */
export const ROBOT_TRACK_XZ: readonly (readonly [number, number])[] =
  Object.freeze([
    Object.freeze([5.7, -1.0] as const),
    Object.freeze([4.0, -0.9] as const),
    Object.freeze([3.2, 1.0] as const),
    Object.freeze([5.0, 2.2] as const),
    Object.freeze([7.5, 2.6] as const),
  ])

/** Free gap between a station footprint circle and one neighbour footprint. */
function neighborGap(x: number, z: number, n: NeighborFootprint): number {
  if (n.shape === "circle") {
    return Math.hypot(x - n.x, z - n.z) - (n.radius ?? 0)
  }
  const dx = Math.max(Math.abs(x - n.x) - (n.halfX ?? 0), 0)
  const dz = Math.max(Math.abs(z - n.z) - (n.halfZ ?? 0), 0)
  return Math.hypot(dx, dz)
}

function pointToSegmentDistance(
  px: number,
  pz: number,
  ax: number,
  az: number,
  bx: number,
  bz: number
): number {
  const dx = bx - ax
  const dz = bz - az
  const lengthSq = dx * dx + dz * dz
  const t =
    lengthSq === 0
      ? 0
      : Math.min(1, Math.max(0, ((px - ax) * dx + (pz - az) * dz) / lengthSq))
  return Math.hypot(px - (ax + t * dx), pz - (az + t * dz))
}

/** Edge-to-edge free gap (world units) from one station to its surroundings. */
export interface MixerClearance {
  readonly slot: MixerSlot
  /** Nearest other mixer station (sprite/plane footprint to footprint). */
  readonly nearestMixer: number
  /** Left-wall shelf bank. */
  readonly shelves: number
  /** Market stall. */
  readonly market: number
  /** Money chest. */
  readonly chest: number
  /** Dotted robot lane polyline. */
  readonly robotTrack: number
  /** Room walls / front edge. */
  readonly wall: number
}

/**
 * Free gap (world units) between each station footprint and everything else
 * placed by the design. Positive = no overlap; exported so the layout test
 * (and HubScene) can assert it instead of duplicating coordinates.
 */
export function mixerClearances(): readonly MixerClearance[] {
  const r = MIXER_FOOTPRINT_RADIUS
  return MIXER_SLOTS.map((slot) => {
    const { x, z } = STATION_XZ[slot]
    const others = MIXER_SLOTS.filter((s) => s !== slot).map((s) => {
      const o = STATION_XZ[s]
      return Math.hypot(x - o.x, z - o.z) - 2 * r
    })
    const track = ROBOT_TRACK_XZ.slice(1).map(([bx, bz], i) => {
      const [ax, az] = ROBOT_TRACK_XZ[i]
      return pointToSegmentDistance(x, z, ax, az, bx, bz) - r
    })
    const wall =
      Math.min(
        HUB_ROOM.halfWidth - Math.abs(x),
        HUB_ROOM.halfDepth - Math.abs(z)
      ) - r
    const gap = (id: NeighborFootprint["id"]) =>
      neighborGap(
        x,
        z,
        HUB_NEIGHBORS.find((n) => n.id === id)!
      ) - r
    return {
      slot,
      nearestMixer: Math.min(...others),
      shelves: gap("shelves"),
      market: gap("market"),
      chest: gap("chest"),
      robotTrack: Math.min(...track),
      wall,
    }
  })
}
