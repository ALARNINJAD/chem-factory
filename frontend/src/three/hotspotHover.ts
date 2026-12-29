/**
 * Screen-space hover geometry for the 3D hub hotspot plates.
 *
 * The hub shows no floating labels at rest: a plate appears only while the
 * cursor is over the corresponding 3D object (or the plate is keyboard
 * focused). This module answers "which hotspot is under the pointer?" from the
 * live camera frame published by `CameraRig` (`getHubCameraFrame()`).
 *
 * Pure data + math (type-only Three import; the default projector is the pure
 * `projectAnchorToScreen` from `useProjectedAnchors`), so hit testing is
 * deterministic and unit-testable with a real `THREE.PerspectiveCamera`.
 * No React / DOM imports.
 *
 * Coordinates are CSS pixels relative to the canvas box (`top-left` origin) —
 * the same space as the projected anchors (`useProjectedAnchors`, `DragLayer`).
 *
 * How a hotspot is tested
 * - Each hotspot is an ellipse centred on its projected world anchor
 *   (`ANCHORS[id]`). `rx` / `ry` are the projected pixel offsets of
 *   `anchor + [r, 0, 0]` and `anchor + [0, r, 0]`, where
 *   `r = HOTSPOT_HOVER_RADIUS[id]` is the object's world-space footprint radius.
 * - The pointer hits the hotspot when `(dx / rx)² + (dy / ry)² <= 1`
 *   (`dx = pointer.x − anchor.x`, `dy = pointer.y − anchor.y`).
 * - Radii are tuned so the object's visual body triggers the label while
 *   adjacent objects never overlap:
 *   - shelves `0.95`: shelf bays sit 1.92 apart vertically (2·0.95 = 1.90) and
 *     2.52 apart horizontally → neighbouring bays stay distinct ellipses;
 *   - mixers `0.85`: cauldron ≈ 1.25 wide, stations ≥ 1.9 apart;
 *   - chest `0.85` (chest is 1.25 × 1.0), market `1.55` (stall ≈ 2.8 × 1.8),
 *     discoveries `1.05` (board 2.2 × 1.7), banner `1.05` (cloth 2.2 × 1.9).
 *   `hotspotHover.test.ts` pins "no two hover ellipses overlap" for the hub
 *   camera on desktop and mobile.
 * - Among several hits the smallest **normalised** distance wins (0 = anchor,
 *   1 = ellipse edge); ties keep the earlier id in `ids` (the §8.4 order).
 * - Anchors that are behind the camera / outside the frustum / off-screen are
 *   skipped. A visible anchor whose footprint projection is degenerate (e.g.
 *   `rx <= 0`) falls back to a 28 px circle.
 */
import type * as THREE from "three"

import { ANCHORS, type HotspotId, type Vec3 } from "./anchors"
import { projectAnchorToScreen } from "./useProjectedAnchors"

/**
 * World-space hover footprint radius per hotspot (see the module header for
 * why each value was chosen). Override per call via `radius` in
 * {@link hitTestHotspots}.
 */
export const HOTSPOT_HOVER_RADIUS: Readonly<Record<HotspotId, number>> =
  Object.freeze({
    banner: 1.05,
    "shelf-1": 0.95,
    "shelf-2": 0.95,
    "shelf-3": 0.95,
    "shelf-4": 0.95,
    "mixer-1": 0.85,
    "mixer-2": 0.85,
    "mixer-3": 0.85,
    "mixer-4": 0.85,
    chest: 0.85,
    market: 1.55,
    discoveries: 1.05,
  })

/** Screen radius (px) used when a hotspot's projected footprint degenerates. */
export const MIN_HOTSPOT_HOVER_RADIUS_PX = 28

/**
 * Minimal screen point shape needed from a projector (subset of
 * `ScreenPoint`). `visible === false` / `onScreen === false` skip the hotspot;
 * omitting them treats the point as visible and on-screen.
 */
export interface ScreenPointLike {
  x: number
  y: number
  visible?: boolean
  onScreen?: boolean
}

/** A hotspot hit: id + normalised ellipse distance (`0` centre … `1` edge). */
export interface HotspotHoverHit {
  id: HotspotId
  distance: number
}

/** Projects a world position to CSS px of a `width × height` canvas box. */
export type AnchorProjector = (
  anchor: Vec3,
  camera: THREE.Camera,
  width: number,
  height: number
) => ScreenPointLike

/** Pixel radii of one hotspot's hover ellipse on screen. */
export interface HotspotScreenRadius {
  rx: number
  ry: number
}

function validSize(width: number, height: number): boolean {
  return (
    Number.isFinite(width) && Number.isFinite(height) && width > 0 && height > 0
  )
}

/**
 * Projected ellipse radii around an already-projected anchor centre, or
 * `null` when the footprint projection is degenerate (offset behind the
 * camera, non-finite, or collapsed to zero px on either axis).
 */
function radiiAround(
  anchor: Vec3,
  center: ScreenPointLike,
  worldRadius: number,
  camera: THREE.Camera,
  width: number,
  height: number,
  project: AnchorProjector
): HotspotScreenRadius | null {
  if (!Number.isFinite(worldRadius) || worldRadius <= 0) return null
  if (!Number.isFinite(center.x) || !Number.isFinite(center.y)) return null
  const [x, y, z] = anchor
  const alongX = project([x + worldRadius, y, z], camera, width, height)
  const alongY = project([x, y + worldRadius, z], camera, width, height)
  if (alongX.visible === false || alongY.visible === false) return null
  const rx = Math.abs(alongX.x - center.x)
  const ry = Math.abs(alongY.y - center.y)
  if (!Number.isFinite(rx) || !Number.isFinite(ry) || rx <= 0 || ry <= 0) {
    return null
  }
  return { rx, ry }
}

/**
 * Screen-space radii (px) of a world-space sphere of `worldRadius` around
 * `anchor`: `rx = |proj(anchor + [r, 0, 0]) − proj(anchor)|`, `ry` likewise on
 * the world Y axis. Returns `null` when the size is invalid, the anchor is
 * behind the camera / off-screen (`!visible || !onScreen`), or the projection
 * is degenerate (non-finite / zero radii).
 *
 * `project` is injectable for tests; it defaults to `projectAnchorToScreen`.
 */
export function hotspotScreenRadius(
  anchor: Vec3,
  worldRadius: number,
  camera: THREE.Camera,
  width: number,
  height: number,
  project: AnchorProjector = projectAnchorToScreen
): HotspotScreenRadius | null {
  if (!validSize(width, height)) return null
  if (!Number.isFinite(worldRadius) || worldRadius <= 0) return null
  const center = project(anchor, camera, width, height)
  if (center.visible === false || center.onScreen === false) return null
  return radiiAround(
    anchor,
    center,
    worldRadius,
    camera,
    width,
    height,
    project
  )
}

export interface HitTestHotspotsInput {
  /** Pointer position in CSS px relative to the canvas box (`top-left`). */
  pointer: { x: number; y: number }
  /** Live camera (e.g. `getHubCameraFrame()?.camera`). */
  camera: THREE.Camera
  /** Canvas CSS width in px (the camera frame width). */
  width: number
  /** Canvas CSS height in px (the camera frame height). */
  height: number
  /** Candidate hotspots in priority order (ties keep the earlier id). */
  ids: readonly HotspotId[]
  /** Optional world-radius overrides per hotspot (non-positive disables it). */
  radius?: Partial<Record<HotspotId, number>>
  /** Optional projector override; defaults to `projectAnchorToScreen`. */
  project?: AnchorProjector
}

/**
 * Finds the hotspot under `pointer`. For each id (in `ids` order): projects its
 * anchor, skips it when not visible / off-screen, measures its hover ellipse
 * (28 px fallback circle when the footprint projection is degenerate) and
 * tests `(dx/rx)² + (dy/ry)² <= 1`. Returns the hit with the smallest
 * normalised distance (ties → earlier id), or `null` when nothing is hit.
 */
export function hitTestHotspots(
  input: HitTestHotspotsInput
): HotspotHoverHit | null {
  const { pointer, camera, width, height, ids } = input
  if (!Number.isFinite(pointer.x) || !Number.isFinite(pointer.y)) return null
  if (!validSize(width, height)) return null
  const project = input.project ?? projectAnchorToScreen

  let best: HotspotHoverHit | null = null
  for (const id of ids) {
    const anchor = ANCHORS[id]
    if (!anchor) continue
    const center = project(anchor, camera, width, height)
    if (center.visible === false || center.onScreen === false) continue
    if (!Number.isFinite(center.x) || !Number.isFinite(center.y)) continue

    const worldRadius = input.radius?.[id] ?? HOTSPOT_HOVER_RADIUS[id]
    if (!Number.isFinite(worldRadius) || worldRadius <= 0) continue
    const radii = radiiAround(
      anchor,
      center,
      worldRadius,
      camera,
      width,
      height,
      project
    )
    const rx = radii?.rx ?? MIN_HOTSPOT_HOVER_RADIUS_PX
    const ry = radii?.ry ?? MIN_HOTSPOT_HOVER_RADIUS_PX

    const dx = pointer.x - center.x
    const dy = pointer.y - center.y
    const distance = Math.hypot(dx / rx, dy / ry)
    if (distance > 1) continue
    if (best === null || distance < best.distance) {
      best = { id, distance }
    }
  }
  return best
}

/**
 * Narrows an unknown value to a hotspot id contained in `ids` (`null` when the
 * value is not a string or is not part of the current hotspot set).
 */
export function clampHotspotHover(
  value: unknown,
  ids: readonly HotspotId[]
): HotspotId | null {
  if (typeof value !== "string") return null
  return (ids as readonly string[]).includes(value)
    ? (value as HotspotId)
    : null
}
