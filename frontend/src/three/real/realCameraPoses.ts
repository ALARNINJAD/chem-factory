/**
 * Close-up camera poses for the real-3D hub (dark-fantasy gothic laboratory).
 *
 * Same pose ids as `cameraPoses.ts` (`hub`, `banner`, `shelf-1..4`,
 * `mixer-1..4`, `chest`, `market`, `discoveries`, `notices`) so the existing
 * layer → pose mapping (`hubPoseForLayer`) and `RealCameraRig` keep working,
 * but every station pose is a tight, purpose-framed close-up of the actual 3D
 * object instead of the legacy medium shot:
 *
 * - `shelf-n`  → square-on close-up of the walnut shelf bay (containers large)
 * - `mixer-n`  → cauldron + pedestal + both offering wells + lever + runes
 * - `chest`    → open chest mouth and coin heap
 * - `market`   → stall display shelf (BUY items) + alchemist's SELL table
 * - `discoveries` → pinned notes on the recipe board
 * - `banner`   → cloth + carved CHEM FACTORY sign
 *
 * `hub` is the pinned `HUB_POSE`. Callers may further override any pose via
 * `poseOverrides` (see `RealCameraRig`).
 */
import type { MixerSlot } from "@/api/types"
import { MIXER_STATIONS } from "../hearthLayout"
import {
  CAMERA_FAR,
  HUB_POSE,
  type CameraPose,
  type CameraPoseId,
} from "../cameraPoses"
import type { Vec3 } from "../anchors"

/** Per-pose override accepted by `RealCameraRig` / `RealHubScene`. */
export interface RealPoseOverride {
  readonly pos?: Vec3
  readonly target?: Vec3
  readonly fov?: number
}

/** Optional partial overrides keyed by camera pose id. */
export type RealPoseOverrides = Partial<Record<CameraPoseId, RealPoseOverride>>

const FOV = 32

function makePose(
  id: CameraPoseId,
  pos: Vec3,
  target: Vec3,
  fov: number = FOV
): CameraPose {
  return { id, pos, target, fov }
}

function mixerCloseup(slot: MixerSlot): CameraPose {
  const station = MIXER_STATIONS[slot].position
  // Frame cauldron + pedestal + both offering wells + lever + upgrade rune.
  const target: Vec3 = [station[0], 0.95, station[2] + 0.22]
  // Camera 2.75 right / 2.5 up / 4.9 forward of the target (≈ 6.2 away).
  const pos: Vec3 = [station[0] + 2.75, 3.45, station[2] + 0.22 + 4.92]
  return makePose(`mixer-${slot}`, pos, target)
}

/** Tight close-up pose table for the real-3D hub. */
export const REAL_CAMERA_POSES: Readonly<Record<CameraPoseId, CameraPose>> = {
  hub: HUB_POSE,
  banner: makePose("banner", [-1.75, 3.86, 0.35], [-1.2, 3.42, -3.9]),
  "shelf-1": makePose("shelf-1", [-0.78, 1.84, 1.34], [-4.4, 1.32, 0.62]),
  "shelf-2": makePose("shelf-2", [-0.78, 1.84, -1.14], [-4.4, 1.32, -1.86]),
  "shelf-3": makePose("shelf-3", [-0.78, 3.76, -1.14], [-4.4, 3.24, -1.86]),
  // Shelf 4 is the top-near bay (slots 31–40): mirror the shelf-3 close-up
  // offset (camera +3.62 x / +0.52 y / +0.72 z from the target) on the near
  // column so the whole bay is framed from inside the room.
  "shelf-4": makePose("shelf-4", [-0.78, 3.76, 1.34], [-4.4, 3.24, 0.62]),
  "mixer-1": mixerCloseup(1),
  "mixer-2": mixerCloseup(2),
  "mixer-3": mixerCloseup(3),
  "mixer-4": mixerCloseup(4),
  chest: makePose("chest", [5.25, 2.3, 5.65], [3.4, 0.62, 2.6]),
  market: makePose("market", [6.1, 3.55, 3.15], [3.5, 1.1, -1.85]),
  discoveries: makePose("discoveries", [3.25, 3.12, -0.25], [1.4, 2.42, -3.9]),
  notices: makePose("notices", [6.5, 3.7, 3.3], [4.0, 1.25, -1.7]),
}

// ── Aspect-aware framing (D3: portrait phones / tablets) ─────────────────────

/**
 * Reference landscape aspects per pose class. At or above the reference the
 * pose is used unchanged (desktop 16:10 / 16:9 and 4:3 stay as framed); below
 * it the camera pulls back along its view ray by `reference / aspect`.
 *
 * - `hub`: 1.3 — identical on desktop (1.6–1.78) and 4:3 / compact (1.333),
 *   pulls back ×2.81 on a 390×844 phone (aspect 0.462) so all 12 hotspot
 *   anchors project on-screen.
 * - `closeup`: 1.5 — desktop 16:10 / 16:9 unchanged, 4:3 pulls back ×1.125
 *   for extra tag margin, 390×844 pulls back ×3.25 so every shelf slot,
 *   mixer prop, market vessel, note and banner corner stays in frame.
 */
export const REAL_ASPECT_REFERENCE = {
  hub: 1.3,
  closeup: 1.5,
} as const

/** Default clamp bounds of {@link aspectPullBackScale}. */
export const REAL_ASPECT_SCALE_LIMITS = {
  minScale: 1,
  maxScale: 3.6,
} as const

/** Options of {@link aspectAdjustedPose} / {@link aspectPullBackScale}. */
export interface AspectPoseOptions {
  /** Aspect at which the pose is already framed (default 1.3). */
  readonly referenceAspect?: number
  /** Never dolly closer than the authored pose (default 1). */
  readonly minScale?: number
  /** Upper bound of the pull-back factor (default 3.6). */
  readonly maxScale?: number
}

function positiveOr(value: number | undefined, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? value
    : fallback
}

/**
 * Pull-back factor for a canvas aspect ratio:
 * `clamp(referenceAspect / aspect, minScale, maxScale)`. Wide / reference
 * aspects → `minScale` (1, no change); narrow portrait aspects → up to
 * `maxScale`. Non-finite or non-positive aspects return `minScale` (leave the
 * pose alone when the canvas size is unknown).
 */
export function aspectPullBackScale(
  aspect: number,
  opts: AspectPoseOptions = {}
): number {
  const referenceAspect = positiveOr(opts.referenceAspect, 1.3)
  const minScale = positiveOr(opts.minScale, REAL_ASPECT_SCALE_LIMITS.minScale)
  const maxScale = Math.max(
    minScale,
    positiveOr(opts.maxScale, REAL_ASPECT_SCALE_LIMITS.maxScale)
  )
  if (typeof aspect !== "number" || !Number.isFinite(aspect) || aspect <= 0) {
    return minScale
  }
  return Math.min(maxScale, Math.max(minScale, referenceAspect / aspect))
}

/**
 * Aspect-aware pose: dollies the camera along its existing view ray
 * (`pos = target + (pos − target) · scale`, target and fov unchanged) so a
 * narrow canvas keeps the same horizontal coverage as the reference landscape
 * framing. At or above `referenceAspect` the original pose object is returned
 * unchanged.
 */
export function aspectAdjustedPose(
  pose: CameraPose,
  aspect: number,
  opts: AspectPoseOptions = {}
): CameraPose {
  const scale = aspectPullBackScale(aspect, opts)
  if (scale === 1) return pose
  const target = pose.target
  const pos: Vec3 = [
    target[0] + (pose.pos[0] - target[0]) * scale,
    target[1] + (pose.pos[1] - target[1]) * scale,
    target[2] + (pose.pos[2] - target[2]) * scale,
  ]
  return { id: pose.id, pos, target, fov: pose.fov }
}

/** Reference aspect used for a pose id (`hub` vs close-ups, see above). */
export function referenceAspectForPose(id: CameraPoseId): number {
  return id === "hub" ? REAL_ASPECT_REFERENCE.hub : REAL_ASPECT_REFERENCE.closeup
}

/**
 * Full aspect-aware resolution used by `RealCameraRig`: applies caller
 * overrides first (`getRealCameraPose`), then scales the resolved pose for
 * the live canvas aspect with the pose class's reference aspect.
 */
export function getAspectAdjustedRealPose(
  id: CameraPoseId | string | null | undefined,
  aspect: number,
  overrides?: RealPoseOverrides,
  opts: Omit<AspectPoseOptions, "referenceAspect"> = {}
): CameraPose {
  const pose = getRealCameraPose(id, overrides)
  return aspectAdjustedPose(pose, aspect, {
    ...opts,
    referenceAspect: referenceAspectForPose(pose.id),
  })
}

/**
 * Far-plane headroom beyond the camera → look-at distance. Every room corner
 * lies within ~7.9 world units of the hub target (10 × 8 × 5.2 room), so
 * `cameraDistance + 8` always covers the whole room.
 */
export const REAL_FAR_PLANE_MARGIN = 8

/**
 * Far plane a pose needs from its camera → target distance:
 * `max(CAMERA_FAR, distance + 8)`. The hub pose pulled back for a 390×844
 * phone sits ~53 units from its target, so the authored 60 is nearly
 * exhausted; narrower phones need a slightly larger far plane so the room
 * never clips. Landscape distances stay well under `CAMERA_FAR` → 60.
 */
export function realFarPlane(cameraDistance: number): number {
  if (!Number.isFinite(cameraDistance) || cameraDistance <= 0) {
    return CAMERA_FAR
  }
  return Math.max(CAMERA_FAR, cameraDistance + REAL_FAR_PLANE_MARGIN)
}

/** Resolves a close-up pose id, applying optional caller overrides. */
export function getRealCameraPose(
  id: CameraPoseId | string | null | undefined,
  overrides?: RealPoseOverrides
): CameraPose {
  const base =
    typeof id === "string" && Object.prototype.hasOwnProperty.call(REAL_CAMERA_POSES, id)
      ? REAL_CAMERA_POSES[id as CameraPoseId]
      : HUB_POSE
  const override = overrides && typeof id === "string" ? overrides[base.id] : undefined
  if (!override) return base
  return {
    id: base.id,
    pos: override.pos ?? base.pos,
    target: override.target ?? base.target,
    fov: override.fov ?? base.fov,
  }
}
