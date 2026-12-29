/**
 * Projecting an arbitrary set of world points to CSS pixels for DOM overlays
 * pinned onto 3D objects (world close-up tags / popovers).
 *
 * Same data flow as `useProjectedAnchors`, generalised from the fixed hotspot
 * table to any `Record<string, Vec3>`:
 * 1. `CameraRig` (inside `<Canvas>`) publishes the live camera + CSS canvas
 *    size every frame it moved (`publishHubCameraFrame`, versioned).
 * 2. `useProjectedPoints` runs ONE rAF loop that reads the published version,
 *    projects the requested world points with `projectAnchorToScreen` and —
 *    only when a projected value actually changed (> 0.01 px or visibility
 *    flipped) — hands the new `{x, y, visible, onScreen}` map to `onUpdate` /
 *    subscribers. There is no React state in the loop, so pinned DOM tags
 *    move every frame without re-rendering React.
 * 3. Consumers write `transform: translate3d(x px, y px, 0)` straight to their
 *    element refs inside the subscription callback (or read `handle.get(id)`
 *    on demand).
 *
 * Callers may rebuild the `points` object on every render: the hook compares
 * a stable signature ({@link pointsSignature}: sorted keys + exact
 * coordinates) instead of object identity, so a fresh object with the same
 * points does **not** reset or re-notify. When keys or coordinates do change,
 * the hook resets and re-projects once immediately (signature effect).
 *
 * Coordinates are CSS pixels relative to the canvas box (`top-left` origin),
 * the same space as `useProjectedAnchors`. The pure helper
 * `projectPointSet` takes any `THREE.Camera` and is unit-tested without R3F
 * or a DOM canvas.
 */
import { useCallback, useEffect, useMemo, useRef } from "react"
import type * as THREE from "three"

import type { Vec3 } from "./anchors"
import {
  getHubCameraFrame,
  projectAnchors,
  projectAnchorToScreen,
  type ProjectedAnchorMap,
  type ProjectedAnchorUpdateListener,
  type ScreenPoint,
} from "./useProjectedAnchors"

/** World positions to track, keyed by caller-defined point id. */
export type WorldPointMap = Readonly<Record<string, Vec3>>

/**
 * Projects several world points through `camera` to CSS pixels of a
 * `width × height` canvas box. Pure apart from refreshing the camera's cached
 * world matrix (see `projectAnchorToScreen`); invalid sizes / non-finite
 * vectors yield a hidden point per id.
 */
export function projectPointSet<T extends string>(
  points: Readonly<Record<T, Vec3>>,
  camera: THREE.Camera,
  width: number,
  height: number
): Record<T, ScreenPoint> {
  return projectAnchors(points, camera, width, height)
}

/**
 * Stable identity of a point set: sorted ids joined with their exact
 * coordinates. Two point objects with the same ids and coordinate values
 * produce the same signature (so rebuilding the object each render is free);
 * any key or coordinate change produces a new one.
 */
export function pointsSignature(points: WorldPointMap): string {
  const ids = Object.keys(points).sort()
  let signature = ""
  for (const id of ids) {
    const point = points[id]
    signature += `${signature === "" ? "" : "|"}${id}:${point[0]},${point[1]},${point[2]}`
  }
  return signature
}

export interface UseProjectedPointsOptions {
  /** World points to project (keyed by arbitrary id). */
  points: WorldPointMap
  /** When false the rAF loop pauses (`refresh()` still works). Default true. */
  enabled?: boolean
  /**
   * Called at most once per animation frame, only when a projected value
   * changed (> 0.01 px). Write DOM transforms here. Use this *or* `subscribe`.
   */
  onUpdate?: ProjectedAnchorUpdateListener
  /** Explicit camera (tests / other canvases). Default: CameraRig bridge. */
  camera?: THREE.Camera | null
  /** Explicit canvas size in CSS px (tests). Default: CameraRig bridge. */
  size?: { readonly width: number; readonly height: number } | null
}

/** Stable handle returned by {@link useProjectedPoints} (no React state). */
export interface ProjectedPointsHandle {
  /** Latest positions map (live getter backed by a ref; never re-renders). */
  readonly positions: ProjectedAnchorMap
  /** Latest projection for one point id, or `null` when not tracked. */
  get(id: string): ScreenPoint | null
  /** Subscribe to updates (same payload as `onUpdate`); returns unsubscribe. */
  subscribe(listener: ProjectedAnchorUpdateListener): () => void
  /** Projects synchronously now and notifies if a value changed. */
  refresh(): ProjectedAnchorMap
}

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
 * Projects an arbitrary set of world points to CSS pixels for DOM overlays
 * without re-rendering React per frame. See the module header for the data
 * flow.
 *
 * @example
 * const anchors = useProjectedPoints({
 *   points: { "tag:1": [-4.58, 2.02, 1.32], "tag:2": [-4.58, 2.02, 0.87] },
 * })
 * const stop = anchors.subscribe((positions) => {
 *   for (const [id, p] of Object.entries(positions)) {
 *     const el = refs.current[id]
 *     if (el) el.style.transform = `translate3d(${p.x}px, ${p.y}px, 0)`
 *   }
 * })
 */
export function useProjectedPoints(
  options: UseProjectedPointsOptions
): ProjectedPointsHandle {
  const { points } = options
  const signature = pointsSignature(points)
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
  const pointsRef = useRef<WorldPointMap>(points)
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

    const currentPoints = pointsRef.current
    const ids = Object.keys(currentPoints)
    const previous = positionsRef.current
    let changed = Object.keys(previous).length !== ids.length
    const next: Record<string, ScreenPoint> = {}
    for (const id of ids) {
      const point = projectAnchorToScreen(
        currentPoints[id],
        camera,
        width,
        height
      )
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

  // Keep the latest callback / point set without re-subscribing listeners.
  useEffect(() => {
    onUpdateRef.current = options.onUpdate
  }, [options.onUpdate])

  // Points / explicit camera / size changed → reset and project once
  // immediately. `signature` stands in for the `points` object identity so a
  // caller rebuilding an equal object every render does not reset the loop.
  useEffect(() => {
    pointsRef.current = points
    overrideRef.current = { camera: cameraOverride, size: sizeOverride }
    lastVersionRef.current = -1
    lastCameraRef.current = null
    positionsRef.current = {}
    runProjection()
    // `signature`/`sizeWidth`/`sizeHeight` stand in for the values read above.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signature, cameraOverride, sizeWidth, sizeHeight, runProjection])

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

  return useMemo<ProjectedPointsHandle>(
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
