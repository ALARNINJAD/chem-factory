/**
 * Hub camera poses (design 04 §7.1) — pure data + pure math, no Three import.
 *
 * - `HUB_POSE` is the pinned 16:9 hub framing: pos `[11.2, 9.6, 12.4]`,
 *   target `[0.2, 1.3, -0.4]`, fov 32°.
 * - Every other pose uses the §7.1 recipe
 *   `pos = target + normalize(HUB.pos − HUB.target) · distance + (0, lift, 0)`.
 * - Targets come from `anchors.ts` so the scene, plates and camera agree:
 *   `shelf-n` (n = 1..4) → `[-4.6, 1.3, section z]`, `mixer-n` → cauldron `[x, 1.0, z]`,
 *   `chest` → `[3.4, 0.6, 2.6]`, `market` → `[4.2, 1.3, -2.4]`,
 *   `discoveries` → `[1.4, 2.4, -3.9]`, `banner` (player) → hub pose.
 * - `notices` (pickup-notice overlay) reuses the market recipe so the stall,
 *   robot lane and chest stay framed while the robot hauls a crate.
 * - `adjustPoseForViewport` applies §7.1/§13.5 responsive framing: compact
 *   ×1.12, mobile portrait ×1.18, target y lowered by 0.3 on bottom-sheet
 *   layouts (compact + mobile).
 * - `applyHubParallax` rotates the camera around its target by a clamped
 *   ±6° yaw (pointer parallax, hub idle only).
 */
import {
  ANCHORS,
  MARKET_STALL,
  SHELF_BANK,
  type HotspotId,
  type Vec3,
} from "./anchors"

/** Vertical field of view of every hub pose (degrees). */
export const CAMERA_FOV = 32
export const CAMERA_NEAR = 0.1
export const CAMERA_FAR = 60

/** Pinned hub camera inputs (§7.1). */
export const HUB_POSE_INPUT = {
  pos: [11.2, 9.6, 12.4],
  target: [0.2, 1.3, -0.4],
} as const satisfies { pos: Vec3; target: Vec3 }

/** A resolved camera pose. */
export interface CameraPose {
  readonly id: CameraPoseId
  readonly pos: Vec3
  readonly target: Vec3
  /** Vertical field of view in degrees. */
  readonly fov: number
}

/** Inputs of the §7.1 per-station recipe. */
export interface CameraPoseRecipe {
  readonly target: Vec3
  /** Distance from target along the hub view direction (world units). */
  readonly distance: number
  /** Extra height added to the camera after the distance step. */
  readonly lift: number
}

/** All pose ids: hub, every station hotspot (banner = player menu), notices. */
export const CAMERA_POSE_IDS = [
  "hub",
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
  "notices",
] as const

export type CameraPoseId = "hub" | HotspotId | "notices"

/** Normalised hub view direction (target → camera). */
export const HUB_DIRECTION: Vec3 = (() => {
  const dx = HUB_POSE_INPUT.pos[0] - HUB_POSE_INPUT.target[0]
  const dy = HUB_POSE_INPUT.pos[1] - HUB_POSE_INPUT.target[1]
  const dz = HUB_POSE_INPUT.pos[2] - HUB_POSE_INPUT.target[2]
  const length = Math.hypot(dx, dy, dz)
  return [dx / length, dy / length, dz / length] as const
})()

/** Resolves a §7.1 recipe into a world-space camera pose. */
export function poseFromRecipe(
  id: Exclude<CameraPoseId, "hub" | "banner">,
  recipe: CameraPoseRecipe
): CameraPose {
  const { target, distance, lift } = recipe
  return {
    id,
    target,
    pos: [
      target[0] + HUB_DIRECTION[0] * distance,
      target[1] + HUB_DIRECTION[1] * distance + lift,
      target[2] + HUB_DIRECTION[2] * distance,
    ],
    fov: CAMERA_FOV,
  }
}

const shelfTarget = (z: number): Vec3 => [SHELF_BANK.x, 1.3, z]

/** §7.1 pose table (every id except `hub` and the `banner` alias). */
export const STATION_POSE_RECIPES: Readonly<
  Record<Exclude<CameraPoseId, "hub" | "banner">, CameraPoseRecipe>
> = {
  "shelf-1": {
    target: shelfTarget(ANCHORS["shelf-1"][2]),
    distance: 10.5,
    lift: 0.4,
  },
  "shelf-2": {
    target: shelfTarget(ANCHORS["shelf-2"][2]),
    distance: 10.5,
    lift: 0.4,
  },
  "shelf-3": {
    target: shelfTarget(ANCHORS["shelf-3"][2]),
    distance: 10.5,
    lift: 0.4,
  },
  "shelf-4": {
    target: shelfTarget(ANCHORS["shelf-4"][2]),
    distance: 10.5,
    lift: 0.4,
  },
  "mixer-1": { target: ANCHORS["mixer-1"], distance: 11.0, lift: 0.3 },
  "mixer-2": { target: ANCHORS["mixer-2"], distance: 11.0, lift: 0.3 },
  "mixer-3": { target: ANCHORS["mixer-3"], distance: 11.0, lift: 0.3 },
  "mixer-4": { target: ANCHORS["mixer-4"], distance: 11.0, lift: 0.3 },
  chest: { target: ANCHORS.chest, distance: 7.5, lift: 0.5 },
  market: {
    target: [MARKET_STALL.ground[0], 1.3, MARKET_STALL.ground[2]],
    distance: 12.5,
    lift: 0.4,
  },
  discoveries: { target: ANCHORS.discoveries, distance: 11.0, lift: 0 },
  notices: {
    target: [MARKET_STALL.ground[0], 1.3, MARKET_STALL.ground[2]],
    distance: 12.5,
    lift: 0.4,
  },
}

const MIXER_POSE_IDS = ["mixer-1", "mixer-2", "mixer-3", "mixer-4"] as const
const CORE_POSE_IDS = [
  "shelf-1",
  "shelf-2",
  "shelf-3",
  "shelf-4",
  ...MIXER_POSE_IDS,
  "chest",
  "market",
  "discoveries",
  "notices",
] as const

/** Resolved camera pose for every pose id (design 04 §7.1). */
export const CAMERA_POSES: Readonly<Record<CameraPoseId, CameraPose>> = (() => {
  const poses = {
    hub: {
      id: "hub",
      pos: HUB_POSE_INPUT.pos,
      target: HUB_POSE_INPUT.target,
      fov: CAMERA_FOV,
    },
    banner: {
      id: "banner",
      pos: HUB_POSE_INPUT.pos,
      target: HUB_POSE_INPUT.target,
      fov: CAMERA_FOV,
    },
  } as Record<CameraPoseId, CameraPose>
  for (const id of CORE_POSE_IDS)
    poses[id] = poseFromRecipe(id, STATION_POSE_RECIPES[id])
  for (const id of CAMERA_POSE_IDS) Object.freeze(poses[id])
  return Object.freeze(poses)
})()

/** The pinned hub pose (also used by `GameCanvas`'s initial camera). */
export const HUB_POSE: CameraPose = CAMERA_POSES.hub

const CAMERA_POSE_ID_SET: ReadonlySet<string> = new Set(CAMERA_POSE_IDS)

/** True when `value` is a known camera pose id. */
export function isCameraPoseId(value: unknown): value is CameraPoseId {
  return typeof value === "string" && CAMERA_POSE_ID_SET.has(value)
}

/**
 * Resolves a pose id (hub, station hotspot, notices). Unknown / missing ids
 * fall back to the hub pose so the camera can never be left in a bad state.
 */
export function getCameraPose(
  id: CameraPoseId | string | null | undefined
): CameraPose {
  return isCameraPoseId(id) ? CAMERA_POSES[id] : HUB_POSE
}

/** True only for the neutral hub pose (pointer parallax is allowed there). */
export function isHubIdlePose(id: CameraPoseId | string): boolean {
  return id === "hub"
}

// ── Responsive framing (§7.1, §13.5) ─────────────────────────────────────────

export type CameraViewport = "desktop" | "compact" | "mobile" | "landscape"

export interface ViewportPoseModifier {
  /** Scale applied to the target → camera offset (pull-back). */
  readonly distanceScale: number
  /** Vertical shift of the look-at target (lowering keeps the stage above sheets). */
  readonly targetYOffset: number
}

/** Responsive pose modifiers (design 04 §7.1, §13.5). */
export const VIEWPORT_POSE_MODIFIERS: Readonly<
  Record<CameraViewport, ViewportPoseModifier>
> = {
  desktop: { distanceScale: 1, targetYOffset: 0 },
  compact: { distanceScale: 1.12, targetYOffset: -0.3 },
  mobile: { distanceScale: 1.18, targetYOffset: -0.3 },
  landscape: { distanceScale: 1.12, targetYOffset: 0 },
}

/**
 * Applies responsive framing to a pose: the target is lowered by
 * `targetYOffset`, and the camera is moved along the (already offset) view
 * ray by `distanceScale`. Desktop is the identity.
 */
export function adjustPoseForViewport(
  pose: CameraPose,
  viewport: CameraViewport
): CameraPose {
  const modifier =
    VIEWPORT_POSE_MODIFIERS[viewport] ?? VIEWPORT_POSE_MODIFIERS.desktop
  const { distanceScale, targetYOffset } = modifier
  if (distanceScale === 1 && targetYOffset === 0) return pose
  const target: Vec3 = [
    pose.target[0],
    pose.target[1] + targetYOffset,
    pose.target[2],
  ]
  const pos: Vec3 = [
    target[0] + (pose.pos[0] - pose.target[0]) * distanceScale,
    target[1] + (pose.pos[1] - pose.target[1]) * distanceScale,
    target[2] + (pose.pos[2] - pose.target[2]) * distanceScale,
  ]
  return { id: pose.id, pos, target, fov: pose.fov }
}

// ── Pointer parallax & damping (§7.1) ────────────────────────────────────────

/** Maximum pointer-parallax yaw around the target (±6°, design 04 §7.1). */
export const PARALLAX_MAX_YAW_DEG = 6
export const PARALLAX_MAX_YAW_RAD = (PARALLAX_MAX_YAW_DEG * Math.PI) / 180

/** Damping rates (1/s) and the frame-time clamp used by `CameraRig`. */
export const POSE_DAMP_LAMBDA = 5
export const PARALLAX_DAMP_LAMBDA = 4
export const MAX_FRAME_DT = 0.1

/** Clamps a yaw offset (radians) to the ±6° parallax budget. */
export function clampParallaxYaw(yawRad: number): number {
  if (!Number.isFinite(yawRad)) return 0
  return Math.max(-PARALLAX_MAX_YAW_RAD, Math.min(PARALLAX_MAX_YAW_RAD, yawRad))
}

/** Pointer NDC x (−1…1) → clamped parallax yaw (radians). */
export function parallaxYawForPointer(pointerNdcX: number): number {
  const x = Number.isFinite(pointerNdcX)
    ? Math.max(-1, Math.min(1, pointerNdcX))
    : 0
  return clampParallaxYaw(x * PARALLAX_MAX_YAW_RAD)
}

/** Rotates `point` around `pivot` about the world Y axis by `angleRad`. */
export function rotateAroundY(
  point: Vec3,
  pivot: Vec3,
  angleRad: number
): Vec3 {
  const dx = point[0] - pivot[0]
  const dz = point[2] - pivot[2]
  const cos = Math.cos(angleRad)
  const sin = Math.sin(angleRad)
  return [
    pivot[0] + dx * cos + dz * sin,
    point[1],
    pivot[2] - dx * sin + dz * cos,
  ]
}

/**
 * Orbits the camera around its target by a clamped yaw (radians). Keeps the
 * camera height and its distance to the target; yaw 0 returns the pose
 * unchanged. Only meaningful for the hub pose.
 */
export function applyHubParallax(pose: CameraPose, yawRad: number): CameraPose {
  const yaw = clampParallaxYaw(yawRad)
  if (yaw === 0) return pose
  return { ...pose, pos: rotateAroundY(pose.pos, pose.target, yaw) }
}

/**
 * Frame-rate independent damping factor for `current += (target − current) · k`
 * with rate `lambda` (1/s): `k = 1 − e^(−lambda · dt)`. Returns 0 for
 * non-positive / non-finite `dt` or non-positive `lambda`.
 */
export function dampFactor(lambda: number, dt: number): number {
  if (
    !Number.isFinite(dt) ||
    dt <= 0 ||
    !Number.isFinite(lambda) ||
    lambda <= 0
  )
    return 0
  return 1 - Math.exp(-lambda * dt)
}

/** Scalar damped lerp toward `target` (see {@link dampFactor}). */
export function damp(
  current: number,
  target: number,
  lambda: number,
  dt: number
): number {
  return current + (target - current) * dampFactor(lambda, dt)
}
