/**
 * Single source of world positions & dimensions for the Direction A cozy hub
 * (design 04 §7.1–7.2, §8.2, §8.4, §9, §10.1–10.3; HVR §5–§8; UX §3.1).
 *
 * COORDINATE SYSTEM
 * - Right-handed, Three.js convention: `x` → screen-right, `y` → up,
 *   `z` → toward the viewer (front of the room).
 * - Units: world units (≈ metres). Origin: centre of the room floor. The
 *   floor spans `x ∈ [-5, 5]`, `z ∈ [-4, 4]` at `y = 0` (10 × 8 units).
 * - Back wall inner face `z = -4`, left wall inner face `x = -5`; both face
 *   into the room (+Z / +X). No ceiling / right wall (cutaway diorama).
 * - Scale references: cauldron ≈ 1.2 u, robot ≤ 0.5 u, floor blob shadows
 *   and drop rings sit at `y ≥ 0.03` (above the 0.02 stone-hearth inlay).
 *
 * Pure data + pure math only (no React / Three / DOM imports) so the scene,
 * the DOM plate projector, the drag layer and unit tests share one truth.
 * FE-2d (shelves), FE-2e (mixers), FE-2f (stall/board/banner/chest/robot) and
 * FE-3a (drop zones) read positions from here instead of re-declaring them.
 */
import { LIGHT_COLORS } from "./materials/palette"

/** World position / vector as a readonly `[x, y, z]` tuple. */
export type Vec3 = readonly [number, number, number]

const clamp01 = (value: number): number =>
  Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0
const smooth = (u: number): number => u * u * (3 - 2 * u)
const lerp = (a: number, b: number, u: number): number => a + (b - a) * u

// ── Room shell ───────────────────────────────────────────────────────────────

/** Room shell dimensions (design 04 §7.2). Floor top is `y = ROOM.floorY`. */
export const ROOM = {
  width: 10,
  depth: 8,
  /** Inner wall height (sign top ≈ 4.61, pipes at y ≈ 4.82, caps above). */
  wallHeight: 5.2,
  wallThickness: 0.3,
  floorThickness: 0.5,
  minX: -5,
  maxX: 5,
  minZ: -4,
  maxZ: 4,
  backWallZ: -4,
  leftWallX: -5,
  floorY: 0,
  /** Texture repeats (U, V) per surface. */
  woodFloorRepeat: [6, 5],
  woodWallBackRepeat: [5, 3],
  woodWallLeftRepeat: [4, 3],
  stoneRepeat: [3, 2],
} as const

/**
 * Stone-hearth inlay under the mixer diamond. Top face at `y = 0.02`: drop
 * rings (`y = 0.03`) and blob shadows (`y ≥ 0.035`) draw above it; pedestals
 * stay at `y = 0` (2 cm of the base is hidden inside the inlay).
 */
export const HEARTH_SLAB = {
  center: [-0.45, 0.01, 0.95],
  width: 4.6,
  depth: 3.4,
  thickness: 0.02,
  topY: 0.02,
} as const

/** Top wooden cap beams and the inner corner post (room trim). */
export const ROOM_TRIM = {
  capHeight: 0.26,
  capOverhang: 0.1,
  cornerPost: { x: -4.98, z: -3.98, width: 0.4, depth: 0.4 },
} as const

// ── Shelf bank (left wall, 2 × 2 bays) ───────────────────────────────────────

/**
 * Shelf bank layout (design 04 §7.2, C1, C20; UX §3.1). `x` is the wall-facing
 * plane (faces +X), bays are laid out along `z` (near = larger z) and `y`.
 * - shelf-1: near-bottom (slots 1–10, owned at start)
 * - shelf-2: far-bottom (slots 11–20, locked · 300)
 * - shelf-3: far-top (slots 21–30, locked · 600; hotspot only once Shelf 2 is owned)
 * - shelf-4: near-top (slots 31–40, locked · 1200; hotspot only once Shelf 3 is owned)
 * Section centre z of both columns averages to −0.6 = the drop-zone anchor.
 *
 * Geometry matches the shelf bank / `bankBayPosition` (bay 2.4 × 1.8,
 * gap 0.12, pitch 2.52 × 1.92): mount `<ShelfBank position={SHELF_BANK.groupPosition} />`
 * (default rotation `[0, +π/2, 0]`) and the four bay centres land exactly on
 * `SHELF_BAYS[].center`. `topY = bottomY + bayHeight + gapY` (3.22).
 */
export const SHELF_BANK = {
  x: -4.6,
  facing: "+x",
  bayWidth: 2.4,
  bayHeight: 1.8,
  gapZ: 0.12,
  gapY: 0.12,
  nearZ: 0.66,
  farZ: -1.86,
  bottomY: 1.3,
  topY: 3.22,
  /** Group origin passed to `<ShelfBank position>` (bay grid centre). */
  groupPosition: [-4.6, 2.26, -0.6],
  rows: 2,
  cols: 5,
  slotsPerSection: 10,
} as const

export type ShelfBayId = "shelf-1" | "shelf-2" | "shelf-3" | "shelf-4"

export interface ShelfBay {
  readonly id: ShelfBayId
  /** Inventory section (1–4: one functional shelf of 10 slots each). */
  readonly section: 1 | 2 | 3 | 4
  /** True when the bay has a station hotspot (§8.4). */
  readonly hotspot: boolean
  /** Bay centre on the shelf plane (also the hotspot anchor for bays 1–4). */
  readonly center: Vec3
  /** `slot_index` of the bay's first groove (1, 11, 21, 31). */
  readonly firstSlot: number
}

/** The four bays in hotspot order (design 04 §7.2, §8.4). */
export const SHELF_BAYS: readonly ShelfBay[] = [
  {
    id: "shelf-1",
    section: 1,
    hotspot: true,
    center: [SHELF_BANK.x, SHELF_BANK.bottomY, SHELF_BANK.nearZ],
    firstSlot: 1,
  },
  {
    id: "shelf-2",
    section: 2,
    hotspot: true,
    center: [SHELF_BANK.x, SHELF_BANK.bottomY, SHELF_BANK.farZ],
    firstSlot: 11,
  },
  {
    id: "shelf-3",
    section: 3,
    hotspot: true,
    center: [SHELF_BANK.x, SHELF_BANK.topY, SHELF_BANK.farZ],
    firstSlot: 21,
  },
  {
    id: "shelf-4",
    section: 4,
    hotspot: true,
    center: [SHELF_BANK.x, SHELF_BANK.topY, SHELF_BANK.nearZ],
    firstSlot: 31,
  },
]

// ── Mixer stations (diamond in the centre, design 04 §7.2/§8.2) ──────────────

export type MixerSlot = 1 | 2 | 3 | 4
export type MixerHotspotId = `mixer-${MixerSlot}`

export interface MixerSlotPoint {
  readonly slot: MixerSlot
  readonly hotspotId: MixerHotspotId
  /** Floor point where the pedestal / cauldron group stands (y = 0). */
  readonly ground: Vec3
  /** Hotspot plate, camera look-at target and drop-zone anchor (`[x, 1.0, z]`). */
  readonly anchor: Vec3
  /** Pedestal footprint radius (matches FE-2e `MIXER_FOOTPRINT_RADIUS`). */
  readonly radius: number
}

/** The four mixer positions in slot order (design 04 §7.2). */
export const MIXER_SLOTS: readonly MixerSlotPoint[] = [
  {
    slot: 1,
    hotspotId: "mixer-1",
    ground: [-1.4, 0, 0.2],
    anchor: [-1.4, 1.0, 0.2],
    radius: 0.66,
  },
  {
    slot: 2,
    hotspotId: "mixer-2",
    ground: [1.0, 0, 0.2],
    anchor: [1.0, 1.0, 0.2],
    radius: 0.66,
  },
  {
    slot: 3,
    hotspotId: "mixer-3",
    ground: [-1.9, 0, 1.9],
    anchor: [-1.9, 1.0, 1.9],
    radius: 0.66,
  },
  {
    slot: 4,
    hotspotId: "mixer-4",
    ground: [0.5, 0, 1.9],
    anchor: [0.5, 1.0, 1.9],
    radius: 0.66,
  },
]

/** Lookup for one mixer slot; invalid slots clamp to slot 1 (never throws). */
export function getMixerSlot(slot: number): MixerSlotPoint {
  const index = Number.isInteger(slot) && slot >= 1 && slot <= 4 ? slot - 1 : 0
  return MIXER_SLOTS[index]
}

/** Anchor of an owned/empty pedestal top (cauldron sits here, ≈ 1.2 u tall). */
export const CAULDRON = {
  /** Pedestal top height above the floor. */
  pedestalTopY: 0.42,
  /** Cauldron height above the pedestal top (HVR §7 scale reference). */
  height: 1.2,
  /** Floating ready-result container: height above the cauldron rim. */
  resultFloatY: 0.55,
} as const

// ── Market stall, chest, wall pieces ─────────────────────────────────────────

/** Market stall body (design 04 §7.2, §8.2; UX §3.1). Ground centre (4.2, 0, −2.4). */
export const MARKET_STALL = {
  ground: [4.2, 0, -2.4],
  /** Hotspot plate anchor (centre of the stall body). */
  anchor: [4.2, 1.6, -2.4],
  /** Drop-zone / projection anchor in front of the counter (§8.2). */
  dropZone: [4.2, 1.0, -1.6],
  width: 2.8,
  depth: 1.5,
  counterHeight: 1.15,
  awningHeight: 3.0,
  /** Small blank plank sign for the +10 stall expansion (§9). */
  extensionPlank: [5.75, 0.85, -1.75],
} as const

/** Money chest, front-right (design 04 §9; HVR §6). No number at rest. */
export const CHEST = {
  ground: [3.4, 0, 2.6],
  /** Hotspot plate, camera target and drop-zone projection anchor (§8.2). */
  anchor: [3.4, 0.6, 2.6],
  width: 1.25,
  depth: 0.9,
  height: 1.0,
} as const

/** Hanging wall banner + carved sign above it (design 04 §10.1; HVR §5). */
export const WALL_BANNER = {
  /** Cloth centre on the back wall (2.2 × 1.9; top at y = 3.95). */
  center: [-1.2, 3.0, -3.9],
  width: 2.2,
  height: 1.9,
  /** `banner-sign` sprite plane above the cloth. */
  sign: { center: [-1.2, 4.32, -3.86], width: 2.0, height: 0.58 },
  /** Plain text area on the cloth (kept free of baked text; HVR §5). */
  textRect: [14, 30, 100, 112],
} as const

/** Discovery board on the back wall (design 04 §10.2). Up to 7 pinned notes. */
export const DISCOVERY_BOARD = {
  center: [1.4, 2.4, -3.9],
  width: 2.2,
  height: 1.7,
  maxNotes: 7,
} as const

// ── Hotspot ids & anchors (§8.4 order) ───────────────────────────────────────

/**
 * Station hotspots in keyboard / read order (design 04 §8.4, UX §3.1):
 * `banner → shelf-1 → shelf-2 → shelf-3 → shelf-4 → mixer-1 → mixer-2 →
 * mixer-3 → mixer-4 → chest → market → discoveries`.
 * `shelf-3` is only interactive once Shelf 2 is owned (or legacy
 * `slots_total > 20`) and `shelf-4` only once Shelf 3 is owned (or legacy
 * `slots_total > 30`): use {@link visibleHotspotIds}. The robot and the top
 * utilities are never station hotspots.
 *
 * Count note: the enumeration above has 12 ids — 10 visible by default, 11
 * once Shelf 3 exists, 12 once Shelf 4 exists.
 */
export const HOTSPOT_IDS = [
  "banner",
  "shelf-1",
  "shelf-2",
  "shelf-3",
  "shelf-4",
  "mixer-1",
  "mixer-2",
  "mixer-3",
  "mixer-4",
  "chest",
  "market",
  "discoveries",
] as const

export type HotspotId = (typeof HOTSPOT_IDS)[number]

const HOTSPOT_ID_SET: ReadonlySet<string> = new Set(HOTSPOT_IDS)

/** True when `value` is a station hotspot id. */
export function isHotspotId(value: unknown): value is HotspotId {
  return typeof value === "string" && HOTSPOT_ID_SET.has(value)
}

/**
 * Hotspots currently present:
 * - default (neither shelf-3 nor shelf-4): 10 ids;
 * - `hasShelf3` (Shelf 2 owned / legacy slots > 20): 11 ids (`shelf-3` appears);
 * - `hasShelf4` (Shelf 3 owned / legacy slots > 30): 12 ids (`shelf-4`
 *   appears; `shelf-3` is implied since shelf-4 can only exist after it).
 */
export function visibleHotspotIds(
  hasShelf3: boolean,
  hasShelf4 = false
): readonly HotspotId[] {
  const showShelf3 = hasShelf3 || hasShelf4
  return HOTSPOT_IDS.filter((id) => {
    if (id === "shelf-3") return showShelf3
    if (id === "shelf-4") return hasShelf4
    return true
  })
}

/** World anchor of every station hotspot (plate / projection point, §8.4). */
export const ANCHORS: Readonly<Record<HotspotId, Vec3>> = {
  banner: WALL_BANNER.center,
  "shelf-1": SHELF_BAYS[0].center,
  "shelf-2": SHELF_BAYS[1].center,
  "shelf-3": SHELF_BAYS[2].center,
  "shelf-4": SHELF_BAYS[3].center,
  "mixer-1": MIXER_SLOTS[0].anchor,
  "mixer-2": MIXER_SLOTS[1].anchor,
  "mixer-3": MIXER_SLOTS[2].anchor,
  "mixer-4": MIXER_SLOTS[3].anchor,
  chest: CHEST.anchor,
  market: MARKET_STALL.anchor,
  discoveries: DISCOVERY_BOARD.center,
}

// ── Drag/drop zone anchors (§8.2) ────────────────────────────────────────────

/** Drop targets of `dropRules.ts` (design 04 §8.2). */
export type DropTargetId =
  "shelves" | "stall" | "mixer-1" | "mixer-2" | "mixer-3" | "mixer-4"

/**
 * Projection anchors of the floor drop zones (design 04 §8.2): shelves
 * `(-4.6, 1.4, -0.6)` (bank centre), stall `(4.2, 1.0, -1.6)` (in front of the
 * counter), mixer-n `(x, 1.0, z)`, plus the chest projection anchor
 * `(3.4, 0.6, 2.6)` (never a drop target). Rings draw on the floor at
 * `y = 0.03`; `FE-3a` resolves screen-space hits against the projected
 * positions of these anchors (radius 88 px, 96 px touch).
 */
export const DROP_ZONE_ANCHORS: Readonly<Record<DropTargetId, Vec3>> = {
  shelves: [-4.6, 1.4, -0.6],
  stall: MARKET_STALL.dropZone,
  "mixer-1": MIXER_SLOTS[0].anchor,
  "mixer-2": MIXER_SLOTS[1].anchor,
  "mixer-3": MIXER_SLOTS[2].anchor,
  "mixer-4": MIXER_SLOTS[3].anchor,
}

/** Height of the floor drop-zone rings (design 04 §8.2). */
export const DROP_RING_Y = 0.03

// ── Decor anchors (Room / Lantern / Decor / BlobShadow) ──────────────────────

export type LanternId = "shelf" | "hearth" | "stall"

export interface LanternAnchor {
  readonly id: LanternId
  /** Lantern body centre: point light, emissive body and glow sprite sit here. */
  readonly position: Vec3
  /** Brass bracket plate on the wall; the arm runs horizontally at `mount.y`. */
  readonly mount: Vec3
  readonly color: string
  readonly intensity: number
  readonly distance: number
}

/** Three warm lanterns: above the shelves, back-left wall, above the stall. */
export const LANTERNS: readonly LanternAnchor[] = [
  {
    id: "shelf",
    mount: [-4.97, 4.25, 0.5],
    position: [-4.08, 4.02, 0.5],
    color: LIGHT_COLORS.lantern,
    intensity: 12,
    distance: 8,
  },
  {
    id: "hearth",
    mount: [-3.05, 4.25, -3.97],
    position: [-3.05, 4.02, -3.5],
    color: LIGHT_COLORS.lantern,
    intensity: 11,
    distance: 8,
  },
  {
    id: "stall",
    mount: [3.35, 4.25, -3.97],
    position: [3.35, 4.02, -3.5],
    color: LIGHT_COLORS.lantern,
    intensity: 11,
    distance: 8,
  },
]

/** Potted plants (floor positions; pot radius ≈ 0.2 × scale, height ≈ 0.8 × scale). */
export interface PlantAnchor {
  readonly id: "corner" | "stall" | "shelves"
  readonly position: Vec3
  readonly scale: number
}

export const PLANTS: readonly PlantAnchor[] = [
  { id: "corner", position: [-4.15, 0, -3.42], scale: 1 },
  { id: "stall", position: [2.55, 0, -3.45], scale: 0.9 },
  { id: "shelves", position: [-4.25, 0, 2.15], scale: 0.8 },
]

/** Woven runner rug in front of the shelves (thin plane just above the floor). */
export const RUG = {
  center: [-3.55, 0.014, -0.6],
  width: 1.15,
  depth: 2.7,
} as const

/** Hanging parchment notes on the left wall, near the front corner. */
export interface HangingNoteAnchor {
  readonly position: Vec3
  /** Small roll (radians) around the wall-plane normal. */
  readonly tilt: number
}

export const NOTES_STRING = {
  from: [-4.95, 3.6, 1.9],
  to: [-4.95, 3.5, 3.38],
  radius: 0.014,
} as const

export const HANGING_NOTES: readonly HangingNoteAnchor[] = [
  { position: [-4.93, 3.35, 2.2], tilt: -0.06 },
  { position: [-4.93, 3.32, 2.65], tilt: 0.05 },
  { position: [-4.93, 3.29, 3.1], tilt: -0.03 },
]

/** A straight brass pipe run (cylinder between two points). */
export interface PipeRun {
  readonly id: string
  readonly from: Vec3
  readonly to: Vec3
  readonly radius: number
}

/** Wall-top brass pipe runs + vertical drops (back wall & left wall). */
export const PIPE_RUNS: readonly PipeRun[] = [
  {
    id: "back-top",
    from: [-4.66, 4.82, -3.9],
    to: [4.8, 4.82, -3.9],
    radius: 0.07,
  },
  {
    id: "left-top",
    from: [-4.9, 4.82, -3.66],
    to: [-4.9, 4.82, 3.86],
    radius: 0.07,
  },
  {
    id: "left-drop",
    from: [-4.9, 4.82, -3.3],
    to: [-4.9, 0.18, -3.3],
    radius: 0.06,
  },
  {
    id: "back-drop",
    from: [4.3, 4.82, -3.9],
    to: [4.3, 3.3, -3.9],
    radius: 0.06,
  },
]

// ── Tiny robot: track, timing & sampling (design 04 §10.3 C25; HVR §7) ───────

/** Robot scale & timing constants (HVR §7: ≤ 0.5 u tall, 2.8 s walk, exit fade). */
export const ROBOT = {
  /** Visible robot height in world units (≤ 0.5 u vs cauldron 1.2 u). */
  height: 0.48,
  /** Square 32×32 sprite frame (robot art ≈ 22 px of 32 → 0.48 u tall). */
  frameSize: 0.7,
  /** Blob shadow at the feet (24 × 8 px → 3:1). */
  shadowWidth: 0.72,
  shadowDepth: 0.24,
  /** Total walk duration in seconds, hatch → exit (C25: 2.8 s). */
  totalSeconds: 2.8,
  /** Fade-out window at the exit (HVR §7: 0.3 s fade at exit). */
  exitFadeSeconds: 0.3,
  /** Peak height of the in-place lift bounce at the stall pickup. */
  liftBounce: 0.16,
  /** Sheet playback rates (HVR §7). */
  walkEmptyFps: 10,
  carryFps: 8,
  pickupFrameSeconds: 0.07,
} as const

export type RobotPathPointId =
  "hatch" | "pickup" | "lift" | "lane" | "turn" | "exit"

export interface RobotPathPoint {
  readonly id: RobotPathPointId
  /** Floor position of the robot's feet anchor (bottom-centre). */
  readonly position: Vec3
  /** Seconds from walk start (monotonic, 0 → 2.8). */
  readonly atSeconds: number
}

/**
 * C25 robot path: `hatch (5.7, 0, −1.0) → stall pickup (4.0, 0, −0.9) → lift
 * bounce in place → lane (3.2, 0, 1.0) → turn (5.0, 0, 2.2) → off right
 * (7.5, 0, 2.6)` in 2.8 s. `pickup → lift` holds position while the crate is
 * lifted (0.28 s = 4 × 0.07 s pickup frames). The track never crosses a mixer
 * slot or the chest tray.
 */
export const ROBOT_PATH: readonly RobotPathPoint[] = [
  { id: "hatch", position: [5.7, 0, -1.0], atSeconds: 0 },
  { id: "pickup", position: [4.0, 0, -0.9], atSeconds: 0.7 },
  { id: "lift", position: [4.0, 0, -0.9], atSeconds: 0.98 },
  { id: "lane", position: [3.2, 0, 1.0], atSeconds: 1.62 },
  { id: "turn", position: [5.0, 0, 2.2], atSeconds: 2.24 },
  { id: "exit", position: [7.5, 0, 2.6], atSeconds: 2.8 },
]

/** Distinct floor points of the dotted brass track (lift in-place is skipped). */
export const ROBOT_TRACK_POINTS: readonly Vec3[] = ROBOT_PATH.filter(
  (point) => point.id !== "lift"
).map((point) => point.position)

/** Phase of the walk, for `Robot.tsx` sheet rows (HVR §7). */
export type RobotPhase = "walk-empty" | "pickup" | "carry" | "exit"

/** One sampled pose along the C25 robot path. */
export interface RobotPathSample {
  readonly x: number
  readonly y: number
  readonly z: number
  readonly phase: RobotPhase
  /** True while the crate is held overhead (after the lift passes halfway). */
  readonly carrying: boolean
  readonly facing: "left" | "right"
  /** Fade multiplier at the exit (1 until the last 0.3 s, 0 at 2.8 s). */
  readonly opacity: number
  /** Walk progress 0..1 (`seconds / 2.8`). */
  readonly progress: number
  /** Leg being travelled: the waypoint the robot left (`pickup` = lift hold). */
  readonly leg: "hatch" | "pickup" | "lift" | "lane" | "turn"
}

function alongPath(
  from: RobotPathPoint,
  to: RobotPathPoint,
  seconds: number
): readonly [number, number, number] {
  const span = to.atSeconds - from.atSeconds
  const u = span > 0 ? smooth(clamp01((seconds - from.atSeconds) / span)) : 1
  return [
    lerp(from.position[0], to.position[0], u),
    lerp(from.position[1], to.position[1], u),
    lerp(from.position[2], to.position[2], u),
  ]
}

/**
 * Pure sampler for the 2.8 s robot walk: maps seconds (clamped to
 * `[0, ROBOT.totalSeconds]`, non-finite → 0) to a world position + animation
 * phase. Uses smoothstep-damped interpolation per leg (cosmetic only — never
 * drives game state). At `t ≥ 2.8` it returns the exit point with `opacity: 0`.
 */
export function sampleRobotPath(seconds: number): RobotPathSample {
  const total = ROBOT.totalSeconds
  const t = Number.isFinite(seconds) ? Math.min(total, Math.max(0, seconds)) : 0
  const [hatch, pickup, lift, lane, turn, exit] = ROBOT_PATH
  const progress = t / total

  if (t < pickup.atSeconds) {
    const [x, y, z] = alongPath(hatch, pickup, t)
    return {
      x,
      y,
      z,
      phase: "walk-empty",
      carrying: false,
      facing: "left",
      opacity: 1,
      progress,
      leg: "hatch",
    }
  }

  if (t < lift.atSeconds) {
    const u = (t - pickup.atSeconds) / (lift.atSeconds - pickup.atSeconds)
    return {
      x: pickup.position[0],
      y: pickup.position[1] + Math.sin(Math.PI * u) * ROBOT.liftBounce,
      z: pickup.position[2],
      phase: "pickup",
      carrying: u >= 0.5,
      facing: "left",
      opacity: 1,
      progress,
      leg: "pickup",
    }
  }

  const fadeStart = total - ROBOT.exitFadeSeconds
  const opacity =
    t > fadeStart ? clamp01((total - t) / ROBOT.exitFadeSeconds) : 1

  if (t < lane.atSeconds) {
    const [x, y, z] = alongPath(lift, lane, t)
    return {
      x,
      y,
      z,
      phase: t > fadeStart ? "exit" : "carry",
      carrying: true,
      facing: "left",
      opacity,
      progress,
      leg: "lift",
    }
  }

  if (t < turn.atSeconds) {
    const [x, y, z] = alongPath(lane, turn, t)
    return {
      x,
      y,
      z,
      phase: t > fadeStart ? "exit" : "carry",
      carrying: true,
      facing: "right",
      opacity,
      progress,
      leg: "lane",
    }
  }

  const [x, y, z] = alongPath(turn, exit, t)
  return {
    x,
    y,
    z,
    phase: t > fadeStart ? "exit" : "carry",
    carrying: true,
    facing: "right",
    opacity,
    progress,
    leg: "turn",
  }
}
