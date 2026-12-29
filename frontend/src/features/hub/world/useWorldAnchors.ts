/**
 * One shared projection loop per close-up: projects a named set of world
 * points (slot tags, popover anchors, note tags, …) through the live hub
 * camera bridge. Thin wrapper over {@link useProjectedPoints} so close-up
 * components and `WorldSpot` anchors share one stable handle type.
 */
import type { Vec3 } from "@/three/anchors"
import {
  useProjectedPoints,
  type ProjectedPointsHandle,
} from "@/three/useProjectedPoints"

/** Named world points projected together (e.g. `{ "tag:1": Vec3, … }`). */
export type WorldPoints = Readonly<Record<string, Vec3>>

export interface UseWorldAnchorsOptions {
  /** Pause the rAF loop (default `true`). */
  enabled?: boolean
}

/**
 * Projects `points` through the published hub camera frame. The returned
 * handle is stable and never re-renders the calling component per frame —
 * pass it to `<WorldSpot anchors={anchors} anchorId="…" />`, which writes
 * its own transform inside the subscription callback.
 */
export function useWorldAnchors(
  points: WorldPoints,
  options: UseWorldAnchorsOptions = {}
): ProjectedPointsHandle {
  return useProjectedPoints({ points, enabled: options.enabled ?? true })
}
