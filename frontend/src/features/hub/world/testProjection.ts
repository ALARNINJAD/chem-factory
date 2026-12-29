/**
 * Test-only projection fake for world close-up component tests (not exported
 * from the barrel, never imported by production code).
 *
 * `vi.mock("@/three/useProjectedPoints", …)` replaces the real rAF/bridge hook
 * with {@link fakeUseProjectedPoints}, which reports every tracked point as
 * visible on screen at {@link TEST_PROJECTION_POINT} (so `WorldSpot` writes a
 * deterministic transform and tags stay clickable in jsdom, where there is no
 * layout or WebGL camera).
 */
import type { ScreenPoint } from "@/three/useProjectedAnchors"
import type {
  ProjectedPointsHandle,
  UseProjectedPointsOptions,
} from "@/three/useProjectedPoints"

/** Screen position reported for every tracked point by the fake hook. */
export const TEST_PROJECTION_POINT: ScreenPoint = Object.freeze({
  x: 512,
  y: 384,
  visible: true,
  onScreen: true,
})

/** Drop-in for `useProjectedPoints` in component tests. */
export function fakeUseProjectedPoints(
  options: UseProjectedPointsOptions
): ProjectedPointsHandle {
  const positions: Record<string, ScreenPoint> = {}
  for (const id of Object.keys(options.points)) {
    positions[id] = TEST_PROJECTION_POINT
  }
  return {
    get positions() {
      return positions
    },
    get(id: string) {
      return positions[id] ?? null
    },
    subscribe(listener) {
      listener(positions)
      return () => {}
    },
    refresh() {
      return positions
    },
  }
}
