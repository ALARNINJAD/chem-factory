import { act, renderHook } from "@testing-library/react"
import * as THREE from "three"
import { afterEach, describe, expect, it, vi } from "vitest"

import type { Vec3 } from "./anchors"
import {
  clearHubCameraFrame,
  projectAnchorToScreen,
  publishHubCameraFrame,
  resetHubCameraFrame,
  type ProjectedAnchorMap,
} from "./useProjectedAnchors"
import {
  pointsSignature,
  projectPointSet,
  useProjectedPoints,
  type WorldPointMap,
} from "./useProjectedPoints"

/** Simple camera at `(0, 0, 10)` looking at the origin (fov 90° → half-height 10). */
function cameraAt(px = 0, py = 0, pz = 10): THREE.PerspectiveCamera {
  const camera = new THREE.PerspectiveCamera(90, 1, 0.1, 100)
  camera.position.set(px, py, pz)
  camera.lookAt(0, 0, 0)
  camera.updateProjectionMatrix()
  camera.updateMatrixWorld()
  return camera
}

const POINTS: WorldPointMap = {
  origin: [0, 0, 0],
  up: [0, 1, 0],
  right: [1, 0, 0],
  behind: [0, 0, 20],
}

afterEach(() => {
  resetHubCameraFrame()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe("projectPointSet", () => {
  it("projects arbitrary keyed world points like projectAnchorToScreen", () => {
    const camera = cameraAt()
    const result = projectPointSet(POINTS, camera, 200, 200)
    expect(Object.keys(result).sort()).toEqual([
      "behind",
      "origin",
      "right",
      "up",
    ])
    expect(result.origin).toEqual(
      projectAnchorToScreen([0, 0, 0], camera, 200, 200)
    )
    expect(result.origin.x).toBeCloseTo(100, 6)
    expect(result.origin.y).toBeCloseTo(100, 6)
    expect(result.origin.visible).toBe(true)
    expect(result.origin.onScreen).toBe(true)

    // fov 90° at distance 10 → +1 unit = 0.1 NDC = 10 CSS px on a 200 px box.
    expect(result.up.x).toBeCloseTo(100, 6)
    expect(result.up.y).toBeCloseTo(90, 6)
    expect(result.right.x).toBeCloseTo(110, 6)
    expect(result.right.y).toBeCloseTo(100, 6)
  })

  it("hides points behind the camera and returns hidden points for invalid sizes", () => {
    const camera = cameraAt()
    const result = projectPointSet(POINTS, camera, 200, 200)
    expect(result.behind.visible).toBe(false)
    expect(result.behind.onScreen).toBe(false)

    const invalid = projectPointSet(POINTS, camera, 0, 200)
    for (const point of Object.values(invalid)) {
      expect(point).toEqual({ x: 0, y: 0, visible: false, onScreen: false })
    }
  })
})

describe("pointsSignature", () => {
  it("is stable for equal point sets regardless of key insertion order", () => {
    const a: WorldPointMap = { a: [1, 2, 3], b: [4, 5, 6] }
    const b: WorldPointMap = { b: [4, 5, 6], a: [1, 2, 3] }
    expect(pointsSignature(a)).toBe(pointsSignature(b))
    expect(pointsSignature(a)).not.toBe(
      pointsSignature({ a: [1, 2, 3], b: [4, 5, 6.5] })
    )
    expect(pointsSignature(a)).not.toBe(pointsSignature({ a: [1, 2, 3] }))
  })
})

describe("useProjectedPoints", () => {
  it("projects arbitrary points with an explicit camera/size and notifies once per change", () => {
    const camera = cameraAt()
    const updates: ProjectedAnchorMap[] = []
    const points: WorldPointMap = {
      shelf: [-1.25, -0.96, 0.66],
      "tag:1": [-4.58, 2.02, 1.32],
    }
    const { result } = renderHook(() =>
      useProjectedPoints({
        points,
        camera,
        size: { width: 800, height: 600 },
        enabled: false,
        onUpdate: (positions) => updates.push(positions),
      })
    )

    // Initial synchronous projection on mount.
    expect(updates).toHaveLength(1)
    expect(Object.keys(result.current.positions).sort()).toEqual([
      "shelf",
      "tag:1",
    ])
    expect(result.current.get("tag:1")).toEqual(
      projectAnchorToScreen(points["tag:1"] as Vec3, camera, 800, 600)
    )
    expect(result.current.get("missing")).toBeNull()

    // Nothing moved → refresh does not notify again (no render loops).
    const first = updates[0]
    expect(result.current.refresh()).toBe(first)
    expect(updates).toHaveLength(1)

    // Camera moves → one notification with fresh values; same handle identity.
    camera.position.set(3, 2, 10)
    camera.lookAt(0, 0, 0)
    const refreshed = result.current.refresh()
    expect(updates).toHaveLength(2)
    expect(refreshed).not.toBe(first)
    expect(result.current.positions).toBe(refreshed)
    expect(result.current.get("tag:1")).toEqual(
      projectAnchorToScreen(points["tag:1"] as Vec3, camera, 800, 600)
    )
    expect(result.current.get("tag:1")?.x).not.toBeCloseTo(
      first["tag:1"].x,
      3
    )
    expect(updates[1]).toBe(refreshed)
  })

  it("marks a point behind the camera as not visible and onScreen false", () => {
    const camera = cameraAt()
    camera.far = 100
    const { result } = renderHook(() =>
      useProjectedPoints({
        points: { front: [0, 0, 0], behind: [0, 0, 20] },
        camera,
        size: { width: 400, height: 400 },
        enabled: false,
      })
    )
    const front = result.current.get("front")
    const behind = result.current.get("behind")
    expect(front?.visible).toBe(true)
    expect(front?.onScreen).toBe(true)
    expect(behind?.visible).toBe(false)
    expect(behind?.onScreen).toBe(false)
  })

  it("does not reset when the points object is rebuilt with equal values, but re-projects when coordinates change", () => {
    const camera = cameraAt()
    const updates: ProjectedAnchorMap[] = []
    const { result, rerender } = renderHook(
      ({ x }: { x: number }) =>
        useProjectedPoints({
          // Fresh object every render (callers may build it inline).
          points: { a: [x, 0, 0], b: [0, 1, 0] } as Record<string, Vec3>,
          camera,
          size: { width: 400, height: 400 },
          enabled: false,
          onUpdate: (positions) => updates.push(positions),
        }),
      { initialProps: { x: 0 } }
    )
    expect(updates).toHaveLength(1)
    const handle = result.current
    const first = result.current.positions

    // Same values, new object identity → no reset, no notification, same handle.
    rerender({ x: 0 })
    expect(updates).toHaveLength(1)
    expect(result.current).toBe(handle)
    expect(result.current.positions).toBe(first)

    // Coordinate change → immediate reset + re-projection with the new point.
    rerender({ x: 2 })
    expect(updates).toHaveLength(2)
    expect(result.current.get("a")).toEqual(
      projectAnchorToScreen([2, 0, 0], camera, 400, 400)
    )
    expect(result.current.get("a")?.x).toBeGreaterThan(
      (first.a?.x ?? 0) + 10
    )
    expect(result.current.get("b")).toEqual(first.b)
  })

  it("supports subscribe() alongside or instead of onUpdate", () => {
    const camera = cameraAt()
    const { result, unmount } = renderHook(() =>
      useProjectedPoints({
        points: { only: [1, 0.5, 0] },
        camera,
        size: { width: 200, height: 200 },
        enabled: false,
      })
    )
    const seen: number[] = []
    const unsubscribe = result.current.subscribe((positions) => {
      seen.push(positions.only.x)
    })
    camera.position.set(2, 1, 10)
    camera.lookAt(0, 0, 0)
    result.current.refresh()
    expect(seen).toHaveLength(1)
    expect(seen[0]).toBe(
      projectAnchorToScreen([1, 0.5, 0], camera, 200, 200).x
    )

    unsubscribe()
    camera.position.set(-2, 0, 10)
    camera.lookAt(0, 0, 0)
    result.current.refresh()
    expect(seen).toHaveLength(1)
    unmount()
  })

  it("reads the camera published by CameraRig through the bridge", () => {
    const camera = cameraAt()
    const updates: ProjectedAnchorMap[] = []
    const { result } = renderHook(() =>
      useProjectedPoints({
        points: { chest: [1, 0.5, 0] },
        enabled: false,
        onUpdate: (positions) => updates.push(positions),
      })
    )
    // No camera published yet → empty map, no notifications.
    expect(result.current.positions).toEqual({})
    expect(updates).toHaveLength(0)
    expect(result.current.get("chest")).toBeNull()

    publishHubCameraFrame(camera, 1000, 500, true)
    const first = result.current.refresh()
    expect(updates).toHaveLength(1)
    expect(first.chest).toEqual(
      projectAnchorToScreen([1, 0.5, 0], camera, 1000, 500)
    )

    // Same version → version shortcut, no notification.
    expect(result.current.refresh()).toBe(first)
    expect(updates).toHaveLength(1)

    // Camera moved + version bumped → re-projected and notified.
    camera.position.set(1, 1, 10)
    camera.lookAt(0, 0, 0)
    publishHubCameraFrame(camera, 1000, 500, true)
    const second = result.current.refresh()
    expect(updates).toHaveLength(2)
    expect(second).not.toBe(first)
    expect(second.chest).toEqual(
      projectAnchorToScreen([1, 0.5, 0], camera, 1000, 500)
    )

    // Version bumped but projection identical → no notification.
    publishHubCameraFrame(camera, 1000, 500, true)
    expect(result.current.refresh()).toBe(second)
    expect(updates).toHaveLength(2)

    // Camera unmounted → bridge cleared; last positions are kept.
    clearHubCameraFrame(camera)
    expect(result.current.refresh()).toBe(second)
  })

  it("runs a single rAF loop while enabled and stops on unmount", () => {
    const callbacks: FrameRequestCallback[] = []
    vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
      callbacks.push(cb)
      return callbacks.length
    })
    const cancel = vi.fn()
    vi.stubGlobal("cancelAnimationFrame", cancel)

    const camera = cameraAt()
    publishHubCameraFrame(camera, 1344, 768, true)
    const updates: ProjectedAnchorMap[] = []
    const { result, unmount } = renderHook(() =>
      useProjectedPoints({
        points: { chest: [1, 0.5, 0] },
        onUpdate: (positions) => updates.push(positions),
      })
    )
    // The mount effect projected once; the rAF loop scheduled the next tick.
    expect(updates).toHaveLength(1)
    expect(callbacks.length).toBeGreaterThanOrEqual(1)

    // Move the camera + publish, then run the scheduled frame.
    camera.position.set(2, 1, 10)
    camera.lookAt(0, 0, 0)
    publishHubCameraFrame(camera, 1344, 768, true)
    const pending = callbacks.length
    act(() => {
      callbacks[pending - 1](16)
    })
    expect(updates).toHaveLength(2)
    expect(result.current.get("chest")).toEqual(
      projectAnchorToScreen([1, 0.5, 0], camera, 1344, 768)
    )
    // Exactly one new frame was scheduled (single loop).
    expect(callbacks.length).toBe(pending + 1)

    // An idle frame (no publish) does no work and notifies nobody.
    act(() => {
      callbacks[callbacks.length - 1](32)
    })
    expect(updates).toHaveLength(2)

    unmount()
    expect(cancel).toHaveBeenCalled()
    const afterUnmount = updates.length
    // A queued callback must not schedule further frames after unmount.
    act(() => {
      callbacks[callbacks.length - 1](48)
    })
    expect(updates).toHaveLength(afterUnmount)
  })

  it("does nothing without a camera or points and without throwing", () => {
    const { result } = renderHook(() =>
      useProjectedPoints({ points: {}, enabled: false })
    )
    expect(result.current.positions).toEqual({})
    expect(result.current.get("anything")).toBeNull()
    expect(result.current.refresh()).toEqual({})
  })
})
