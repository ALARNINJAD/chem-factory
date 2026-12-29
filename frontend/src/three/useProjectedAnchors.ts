/**
 * Projecting world anchors to CSS pixels for DOM plates / drop zones
 * (design 04 F8, §7.1, §8.4; UX §3.1).
 *
 * How it fits together
 * 1. `CameraRig` (inside `<Canvas>`) publishes the live camera + CSS canvas
 *    size every frame it moved (`publishHubCameraFrame`, versioned).
 * 2. `useProjectedAnchors` is called from DOM overlays *outside* `<Canvas>`
 *    (e.g. `HotspotPlates`, drop-zone hit testing). It runs one rAF loop that
 *    checks the published version, projects the requested anchors and — only
 *    when a value actually changed — hands the new `{x, y, visible, onScreen}`
 *    map to `onUpdate` / subscribers. There is **no React state** in the loop,
 *    so plates move every frame without re-rendering React (design §8.4:
 *    "a single rAF loop that writes transforms directly to refs").
 * 3. Consumers write `transform: translate3d(x px, y px, 0)` on their buttons
 *    inside `onUpdate` (or read `handle.get(id)` on demand for drop tests).
 *
 * Coordinates are CSS pixels relative to the canvas box (`top-left` origin),
 * which is the stage overlay that hosts the plates (the `<Canvas>` fills it).
 *
 * The pure helpers `projectAnchorToScreen` / `projectAnchors` take any
 * `THREE.Camera` and are unit-tested without R3F or a DOM canvas.
 */
import { useCallback, useEffect, useMemo, useRef } from "react"
import * as THREE from "three"

import { ANCHORS, HOTSPOT_IDS, type HotspotId, type Vec3 } from "./anchors"

/** Projected anchor in CSS pixels relative to the canvas box. */
export interface ScreenPoint {
  /** CSS px from the canvas left edge (meaningful only when `visible`). */
  readonly x: number
  /** CSS px from the canvas top edge (meaningful only when `visible`). */
  readonly y: number
  /** True when the point is in front of the camera and inside near…far. */
  readonly visible: boolean
  /** True when `visible` and inside `[0, width] × [0, height]`. */
  readonly onScreen: boolean
}

/** Any `[x, y, z]` tuple, `THREE.Vector3` or `{x, y, z}` record. */
export type Vector3Like =
  | Vec3
  | THREE.Vector3
  | { readonly x: number; readonly y: number; readonly z: number }

/** Positions of the tracked anchors, keyed by anchor id. */
export type ProjectedAnchorMap = Readonly<Record<string, ScreenPoint>>

export type ProjectedAnchorUpdateListener = (
  positions: ProjectedAnchorMap
) => void

const HIDDEN_POINT: ScreenPoint = Object.freeze({
  x: 0,
  y: 0,
  visible: false,
  onScreen: false,
})

const scratch = new THREE.Vector3()

function readVector(
  vector: Vector3Like
): readonly [number, number, number] | null {
  if (Array.isArray(vector)) {
    const [x, y, z] = vector as Vec3
    return Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z)
      ? [x, y, z]
      : null
  }
  const { x, y, z } = vector as { x: number; y: number; z: number }
  return Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z)
    ? [x, y, z]
    : null
}

/**
 * Projects one world position through `camera` to CSS pixels of a
 * `width × height` canvas box. Pure apart from refreshing the camera's cached
 * world matrix (`camera.updateMatrixWorld()`), so callers may pass a camera
 * whose position changed this frame. The projection matrix is assumed current
 * (`updateProjectionMatrix()` after fov/aspect changes).
 *
 * `visible` = in front of the camera and within its near/far range (`ndc.z`
 * in `[−1, 1]`); `onScreen` = `visible` and inside the canvas box. Invalid
 * sizes / non-finite input return a hidden point.
 */
export function projectAnchorToScreen(
  vector: Vector3Like,
  camera: THREE.Camera,
  width: number,
  height: number
): ScreenPoint {
  if (
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    width <= 0 ||
    height <= 0
  ) {
    return HIDDEN_POINT
  }
  const world = readVector(vector)
  if (!world) return HIDDEN_POINT
  camera.updateMatrixWorld()
  scratch.set(world[0], world[1], world[2]).project(camera)
  if (
    !Number.isFinite(scratch.x) ||
    !Number.isFinite(scratch.y) ||
    !Number.isFinite(scratch.z)
  ) {
    return HIDDEN_POINT
  }
  const visible = scratch.z >= -1 && scratch.z <= 1
  const x = (scratch.x + 1) * 0.5 * width
  const y = (1 - scratch.y) * 0.5 * height
  return {
    x,
    y,
    visible,
    onScreen: visible && x >= 0 && x <= width && y >= 0 && y <= height,
  }
}

/** Projects several world positions (see {@link projectAnchorToScreen}). */
export function projectAnchors<T extends string>(
  points: Readonly<Record<T, Vector3Like>>,
  camera: THREE.Camera,
  width: number,
  height: number
): Record<T, ScreenPoint> {
  const result = {} as Record<T, ScreenPoint>
  for (const id of Object.keys(points) as T[]) {
    result[id] = projectAnchorToScreen(points[id], camera, width, height)
  }
  return result
}

// ── Live hub camera bridge (written by CameraRig, read by DOM overlays) ──────

/** Camera frame published by `CameraRig` for DOM overlays. */
export interface HubCameraFrame {
  readonly camera: THREE.Camera
  /** Canvas CSS width in px. */
  readonly width: number
  /** Canvas CSS height in px. */
  readonly height: number
  /** Bumped whenever the camera moved or the canvas resized. */
  readonly version: number
}

let publishedFrame: {
  camera: THREE.Camera
  width: number
  height: number
} | null = null
let publishedVersion = 0

/**
 * Publishes the hub camera (called by `CameraRig` on mount and every frame the
 * camera moved or the canvas resized). Returns the new version number.
 */
export function publishHubCameraFrame(
  camera: THREE.Camera,
  width: number,
  height: number,
  moved: boolean
): number {
  const current = publishedFrame
  if (
    !current ||
    current.camera !== camera ||
    current.width !== width ||
    current.height !== height
  ) {
    publishedFrame = { camera, width, height }
    publishedVersion += 1
  } else if (moved) {
    publishedVersion += 1
  }
  return publishedVersion
}

/** Clears the published camera when its owning `CameraRig` unmounts. */
export function clearHubCameraFrame(camera: THREE.Camera): void {
  if (publishedFrame?.camera !== camera) return
  publishedFrame = null
  publishedVersion += 1
}

/** Latest published camera frame, or `null` before `CameraRig` mounts. */
export function getHubCameraFrame(): HubCameraFrame | null {
  return publishedFrame
    ? { ...publishedFrame, version: publishedVersion }
    : null
}

/** Test helper: forget the published camera and reset the version counter. */
export function resetHubCameraFrame(): void {
  publishedFrame = null
  publishedVersion = 0
}

// ── Hook ─────────────────────────────────────────────────────────────────────

export interface UseProjectedAnchorsOptions {
  /** Anchor ids to project. Default: all 12 station hotspots (§8.4 order). */
  ids?: readonly HotspotId[]
  /**
   * Called at most once per animation frame, only when a projected value
   * changed (> 0.01 px). Write DOM transforms here. Use this *or* `subscribe`.
   */
  onUpdate?: ProjectedAnchorUpdateListener
  /** When false the rAF loop pauses (`refresh()` still works). Default true. */
  enabled?: boolean
  /** Explicit camera (tests / other canvases). Default: CameraRig bridge. */
  camera?: THREE.Camera | null
  /** Explicit canvas size in CSS px (tests). Default: CameraRig bridge. */
  size?: { readonly width: number; readonly height: number } | null
}

/** Stable handle returned by {@link useProjectedAnchors} (no React state). */
export interface ProjectedAnchorsHandle {
  /** Latest positions map (live getter backed by a ref; never re-renders). */
  readonly positions: ProjectedAnchorMap
  /** Latest projection for one anchor id, or `null` when not tracked. */
  get(id: string): ScreenPoint | null
  /** Subscribe to updates (same payload as `onUpdate`); returns unsubscribe. */
  subscribe(listener: ProjectedAnchorUpdateListener): () => void
  /** Projects synchronously now and notifies if a value changed. */
  refresh(): ProjectedAnchorMap
}

const DEFAULT_IDS: readonly HotspotId[] = HOTSPOT_IDS
const CHANGE_EPSILON = 0.01

function samePoint(a: ScreenPoint, b: ScreenPoint): boolean {
  return (
    a.visible === b.visible &&
    a.onScreen === b.onScreen &&
    Math.abs(a.x - b.x) <= CHANGE_EPSILON &&
    Math.abs(a.y - b.y) <= CHANGE_EPSILON
  )
}

/**
 * Projects world anchors to CSS pixels for DOM overlays without re-rendering
 * React per frame. See the module header for the data flow.
 *
 * @example
 * const plates = useProjectedAnchors({
 *   ids: visibleHotspotIds(hasShelf3),
 *   onUpdate: (positions) => {
 *     for (const [id, p] of Object.entries(positions)) {
 *       const el = plateRefs.current[id]
 *       if (el) el.style.transform = `translate3d(${p.x}px, ${p.y}px, 0)`
 *     }
 *   },
 * })
 */
export function useProjectedAnchors(
  options: UseProjectedAnchorsOptions = {}
): ProjectedAnchorsHandle {
  const ids = options.ids ?? DEFAULT_IDS
  const idsKey = ids.join("|")
  const cameraOverride = options.camera ?? null
  const sizeOverride = options.size ?? null
  const sizeWidth = sizeOverride?.width ?? 0
  const sizeHeight = sizeOverride?.height ?? 0
  const enabled = options.enabled ?? true

  const positionsRef = useRef<ProjectedAnchorMap>({})
  const listenersRef = useRef<Set<ProjectedAnchorUpdateListener>>(new Set())
  const onUpdateRef = useRef<ProjectedAnchorUpdateListener | undefined>(
    options.onUpdate
  )
  const idsRef = useRef<readonly HotspotId[]>(ids)
  const overrideRef = useRef<{
    camera: THREE.Camera | null
    size: { readonly width: number; readonly height: number } | null
  }>({ camera: cameraOverride, size: sizeOverride })
  const lastVersionRef = useRef(-1)
  const lastCameraRef = useRef<THREE.Camera | null>(null)

  const runProjection = useCallback((): ProjectedAnchorMap => {
    const override = overrideRef.current
    let camera: THREE.Camera
    let width: number
    let height: number
    if (override.camera && override.size) {
      camera = override.camera
      width = override.size.width
      height = override.size.height
    } else {
      const frame = getHubCameraFrame()
      if (!frame) return positionsRef.current
      if (
        frame.version === lastVersionRef.current &&
        frame.camera === lastCameraRef.current
      ) {
        return positionsRef.current
      }
      lastVersionRef.current = frame.version
      lastCameraRef.current = frame.camera
      camera = frame.camera
      width = frame.width
      height = frame.height
    }
    if (
      !Number.isFinite(width) ||
      !Number.isFinite(height) ||
      width <= 0 ||
      height <= 0
    ) {
      return positionsRef.current
    }

    const currentIds = idsRef.current
    const previous = positionsRef.current
    let changed = Object.keys(previous).length !== currentIds.length
    const next: Record<string, ScreenPoint> = {}
    for (const id of currentIds) {
      const point = projectAnchorToScreen(ANCHORS[id], camera, width, height)
      next[id] = point
      const prev = previous[id]
      if (!prev || !samePoint(prev, point)) changed = true
    }
    if (!changed) return previous
    positionsRef.current = next
    for (const listener of [...listenersRef.current]) listener(next)
    onUpdateRef.current?.(next)
    return next
  }, [])

  // Keep the latest callbacks / inputs without re-subscribing listeners.
  useEffect(() => {
    onUpdateRef.current = options.onUpdate
  }, [options.onUpdate])

  // Ids / explicit camera / size changed → reset and project once immediately.
  useEffect(() => {
    idsRef.current = ids
    overrideRef.current = { camera: cameraOverride, size: sizeOverride }
    lastVersionRef.current = -1
    lastCameraRef.current = null
    positionsRef.current = {}
    runProjection()
    // `idsKey`/`sizeWidth`/`sizeHeight` stand in for the values read above.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [idsKey, cameraOverride, sizeWidth, sizeHeight, runProjection])

  // One rAF loop for the lifetime of the overlay; no state, no React renders.
  useEffect(() => {
    if (!enabled) return
    if (typeof requestAnimationFrame !== "function") {
      runProjection()
      return
    }
    let handle = 0
    let cancelled = false
    const tick = () => {
      if (cancelled) return
      runProjection()
      handle = requestAnimationFrame(tick)
    }
    handle = requestAnimationFrame(tick)
    return () => {
      cancelled = true
      cancelAnimationFrame(handle)
    }
  }, [enabled, runProjection])

  return useMemo<ProjectedAnchorsHandle>(
    () => ({
      get positions() {
        return positionsRef.current
      },
      get(id: string) {
        return positionsRef.current[id] ?? null
      },
      subscribe(listener: ProjectedAnchorUpdateListener) {
        listenersRef.current.add(listener)
        return () => {
          listenersRef.current.delete(listener)
        }
      },
      refresh() {
        return runProjection()
      },
    }),
    [runProjection]
  )
}
