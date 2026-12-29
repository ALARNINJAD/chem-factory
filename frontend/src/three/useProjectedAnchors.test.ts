import { act, renderHook } from "@testing-library/react"
import * as THREE from "three"
import { afterEach, describe, expect, it, vi } from "vitest"

import { ANCHORS, HOTSPOT_IDS, type HotspotId } from "./anchors"
import { HUB_POSE, adjustPoseForViewport } from "./cameraPoses"
import {
  clearHubCameraFrame,
  getHubCameraFrame,
  projectAnchorToScreen,
  projectAnchors,
  publishHubCameraFrame,
  resetHubCameraFrame,
  useProjectedAnchors,
  type ProjectedAnchorMap,
} from "./useProjectedAnchors"

function hubCamera(width = 1344, height = 768): THREE.PerspectiveCamera {
  const camera = new THREE.PerspectiveCamera(32, width / height, 0.1, 60)
  camera.position.set(HUB_POSE.pos[0], HUB_POSE.pos[1], HUB_POSE.pos[2])
  camera.lookAt(HUB_POSE.target[0], HUB_POSE.target[1], HUB_POSE.target[2])
  camera.updateProjectionMatrix()
  camera.updateMatrixWorld()
  return camera
}

function mobileCamera(width = 390, height = 338): THREE.PerspectiveCamera {
  const pose = adjustPoseForViewport(HUB_POSE, "mobile")
  const camera = new THREE.PerspectiveCamera(pose.fov, width / height, 0.1, 60)
  camera.position.set(pose.pos[0], pose.pos[1], pose.pos[2])
  camera.lookAt(pose.target[0], pose.target[1], pose.target[2])
  camera.updateProjectionMatrix()
  camera.updateMatrixWorld()
  return camera
}

afterEach(() => {
  resetHubCameraFrame()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe("projectAnchorToScreen", () => {
  const camera = (() => {
    const cam = new THREE.PerspectiveCamera(90, 1, 0.1, 100)
    cam.position.set(0, 0, 10)
    cam.lookAt(0, 0, 0)
    cam.updateProjectionMatrix()
    cam.updateMatrixWorld()
    return cam
  })()

  it("maps the look-at point to the centre and offsets in CSS pixels", () => {
    const center = projectAnchorToScreen([0, 0, 0], camera, 200, 200)
    expect(center.x).toBeCloseTo(100, 6)
    expect(center.y).toBeCloseTo(100, 6)
    expect(center.visible).toBe(true)
    expect(center.onScreen).toBe(true)

    // fov 90° at distance 10 → half-height 10 at z = 0; +1 unit = 0.1 NDC.
    const upRight = projectAnchorToScreen([1, 1, 0], camera, 200, 200)
    expect(upRight.x).toBeCloseTo(110, 6)
    expect(upRight.y).toBeCloseTo(90, 6)
    expect(upRight.onScreen).toBe(true)

    const downLeft = projectAnchorToScreen([-2, -1, 0], camera, 400, 200)
    expect(downLeft.x).toBeCloseTo(160, 6)
    expect(downLeft.y).toBeCloseTo(110, 6)
    expect(downLeft.onScreen).toBe(true)
  })

  it("accepts tuples, THREE.Vector3 and {x,y,z} records alike", () => {
    const a = projectAnchorToScreen([1.25, -0.5, 0.75], camera, 320, 240)
    const b = projectAnchorToScreen(
      new THREE.Vector3(1.25, -0.5, 0.75),
      camera,
      320,
      240
    )
    const c = projectAnchorToScreen(
      { x: 1.25, y: -0.5, z: 0.75 },
      camera,
      320,
      240
    )
    expect(b).toEqual(a)
    expect(c).toEqual(a)
  })

  it("flags points behind the camera or outside the frustum as not visible", () => {
    const behind = projectAnchorToScreen([0, 0, 20], camera, 200, 200)
    expect(behind.visible).toBe(false)
    expect(behind.onScreen).toBe(false)

    const beyondFar = projectAnchorToScreen([0, 0, -200], camera, 200, 200)
    expect(beyondFar.visible).toBe(false)
    expect(beyondFar.onScreen).toBe(false)

    const offRight = projectAnchorToScreen([30, 0, 0], camera, 200, 200)
    expect(offRight.visible).toBe(true)
    expect(offRight.onScreen).toBe(false)
    expect(offRight.x).toBeGreaterThan(200)

    const corner = projectAnchorToScreen([0, 0, 0], camera, 200, 200)
    expect(corner.onScreen).toBe(true)
  })

  it("returns a hidden point for invalid sizes or non-finite vectors", () => {
    for (const [w, h] of [
      [0, 200],
      [200, 0],
      [-10, 200],
      [Number.NaN, 200],
      [200, Number.POSITIVE_INFINITY],
    ]) {
      const p = projectAnchorToScreen([0, 0, 0], camera, w, h)
      expect(p).toEqual({ x: 0, y: 0, visible: false, onScreen: false })
    }
    expect(
      projectAnchorToScreen([Number.NaN, 0, 0], camera, 200, 200).visible
    ).toBe(false)
    expect(
      projectAnchorToScreen({ x: 0, y: 0, z: Number.NaN }, camera, 200, 200)
        .visible
    ).toBe(false)
  })

  it("refreshes a stale camera matrixWorld before projecting", () => {
    const stale = new THREE.PerspectiveCamera(90, 1, 0.1, 100)
    stale.position.set(0, 0, 10)
    stale.lookAt(0, 0, 0)
    stale.updateProjectionMatrix()
    // Deliberately no stale.updateMatrixWorld() here.
    const p = projectAnchorToScreen([0, 0, 0], stale, 200, 200)
    expect(p.x).toBeCloseTo(100, 6)
    expect(p.y).toBeCloseTo(100, 6)
    expect(p.onScreen).toBe(true)
  })

  it("matches a manual THREE projection for the pinned hub camera", () => {
    const cam = hubCamera()
    const world = new THREE.Vector3(...ANCHORS.banner)
    const ndc = world.clone().project(cam)
    const p = projectAnchorToScreen(ANCHORS.banner, cam, 1344, 768)
    expect(p.x).toBeCloseTo(((ndc.x + 1) / 2) * 1344, 6)
    expect(p.y).toBeCloseTo(((1 - ndc.y) / 2) * 768, 6)
    expect(p.visible).toBe(true)
    expect(p.onScreen).toBe(true)
    // §7.2 anchor (−1.2, 3.0, −3.9) lands at ≈ (55.7 %, 24.6 %) of a 1344×768 stage.
    expect(p.x).toBeGreaterThan(0.552 * 1344)
    expect(p.x).toBeLessThan(0.562 * 1344)
    expect(p.y).toBeGreaterThan(0.241 * 768)
    expect(p.y).toBeLessThan(0.251 * 768)
  })
})

describe("projectAnchors", () => {
  it("projects a subset by key", () => {
    const cam = hubCamera()
    const result = projectAnchors(
      { chest: ANCHORS.chest, banner: ANCHORS.banner },
      cam,
      1344,
      768
    )
    expect(Object.keys(result).sort()).toEqual(["banner", "chest"])
    expect(result.chest).toEqual(
      projectAnchorToScreen(ANCHORS.chest, cam, 1344, 768)
    )
    expect(result.banner).toEqual(
      projectAnchorToScreen(ANCHORS.banner, cam, 1344, 768)
    )
    expect(result.chest.visible).toBe(true)
    expect(result.chest.onScreen).toBe(true)
  })
})

describe("hub pose framing (all hotspot anchors visible & non-overlapping)", () => {
  it("desktop 1344×768: every anchor is on screen, inside the stage band, and well separated", () => {
    const cam = hubCamera(1344, 768)
    const projected = projectAnchors(ANCHORS, cam, 1344, 768)
    const points: { id: HotspotId; x: number; y: number }[] = []
    for (const id of HOTSPOT_IDS) {
      const p = projected[id]
      expect(p.visible, id).toBe(true)
      expect(p.onScreen, id).toBe(true)
      expect(p.x, id).toBeGreaterThan(0.2 * 1344)
      expect(p.x, id).toBeLessThan(0.85 * 1344)
      expect(p.y, id).toBeGreaterThan(0.15 * 768)
      expect(p.y, id).toBeLessThan(0.88 * 768)
      points.push({ id, x: p.x, y: p.y })
    }
    let minDistance = Number.POSITIVE_INFINITY
    for (let i = 0; i < points.length; i++) {
      for (let j = i + 1; j < points.length; j++) {
        minDistance = Math.min(
          minDistance,
          Math.hypot(points[i].x - points[j].x, points[i].y - points[j].y)
        )
      }
    }
    // Hotspot plates are ≥ 44 px tall with labels; anchors stay ≥ 60 px apart.
    expect(minDistance).toBeGreaterThan(60)
  })

  it("mobile 390×338 with the ×1.18 pulled-back pose: every anchor stays on screen", () => {
    const cam = mobileCamera(390, 338)
    const projected = projectAnchors(ANCHORS, cam, 390, 338)
    const points: { x: number; y: number }[] = []
    for (const id of HOTSPOT_IDS) {
      const p = projected[id]
      expect(p.visible, id).toBe(true)
      expect(p.onScreen, id).toBe(true)
      expect(p.x, id).toBeGreaterThan(0.1 * 390)
      expect(p.x, id).toBeLessThan(0.95 * 390)
      expect(p.y, id).toBeGreaterThan(0.15 * 338)
      expect(p.y, id).toBeLessThan(0.88 * 338)
      points.push(p)
    }
    let minDistance = Number.POSITIVE_INFINITY
    for (let i = 0; i < points.length; i++) {
      for (let j = i + 1; j < points.length; j++) {
        minDistance = Math.min(
          minDistance,
          Math.hypot(points[i].x - points[j].x, points[i].y - points[j].y)
        )
      }
    }
    expect(minDistance).toBeGreaterThan(20)
  })
})

describe("hub camera bridge", () => {
  it("publishes a versioned frame and clears it on request", () => {
    const camera = hubCamera()
    expect(getHubCameraFrame()).toBeNull()

    const v1 = publishHubCameraFrame(camera, 1344, 768, false)
    expect(getHubCameraFrame()).toEqual({
      camera,
      width: 1344,
      height: 768,
      version: v1,
    })

    // No movement, same camera/size → version unchanged.
    expect(publishHubCameraFrame(camera, 1344, 768, false)).toBe(v1)
    // Movement bumps the version.
    expect(publishHubCameraFrame(camera, 1344, 768, true)).toBe(v1 + 1)
    // Resize bumps the version even without movement.
    const v3 = publishHubCameraFrame(camera, 800, 600, false)
    expect(v3).toBe(v1 + 2)
    expect(getHubCameraFrame()?.width).toBe(800)

    // A different camera replaces the frame and bumps the version.
    const other = mobileCamera()
    const v4 = publishHubCameraFrame(other, 390, 338, false)
    expect(v4).toBe(v3 + 1)
    expect(getHubCameraFrame()?.camera).toBe(other)
    // Clearing with the wrong camera is a no-op; the owner clears it.
    clearHubCameraFrame(camera)
    expect(getHubCameraFrame()?.camera).toBe(other)
    clearHubCameraFrame(other)
    expect(getHubCameraFrame()).toBeNull()
  })
})

describe("useProjectedAnchors", () => {
  it("projects with an explicit camera/size, notifies once per change, and stays quiet when idle", () => {
    const camera = hubCamera(800, 600)
    const updates: ProjectedAnchorMap[] = []
    const { result } = renderHook(() =>
      useProjectedAnchors({
        ids: ["chest", "banner"],
        camera,
        size: { width: 800, height: 600 },
        enabled: false,
        onUpdate: (positions) => updates.push(positions),
      })
    )

    // Initial synchronous projection on mount.
    expect(updates).toHaveLength(1)
    expect(Object.keys(result.current.positions).sort()).toEqual([
      "banner",
      "chest",
    ])
    expect(result.current.get("chest")).toEqual(
      projectAnchorToScreen(ANCHORS.chest, camera, 800, 600)
    )
    expect(result.current.get("banner")).toEqual(
      projectAnchorToScreen(ANCHORS.banner, camera, 800, 600)
    )
    expect(result.current.get("mixer-1")).toBeNull()

    // Nothing moved → refresh does not notify again (no render loops).
    const first = updates[0]
    expect(result.current.refresh()).toBe(first)
    expect(updates).toHaveLength(1)

    // Camera moves → one notification with fresh values; same handle identity.
    camera.position.set(10, 8, 12)
    camera.lookAt(0.2, 1.3, -0.4)
    const refreshed = result.current.refresh()
    expect(updates).toHaveLength(2)
    expect(refreshed).not.toBe(first)
    expect(result.current.positions).toBe(refreshed)
    expect(result.current.get("chest")).toEqual(
      projectAnchorToScreen(ANCHORS.chest, camera, 800, 600)
    )
    expect(result.current.get("chest")?.x).not.toBeCloseTo(first.chest.x, 3)
    expect(updates[1]).toBe(refreshed)
  })

  it("supports subscribe() alongside or instead of onUpdate", () => {
    const camera = hubCamera()
    const { result, unmount } = renderHook(() =>
      useProjectedAnchors({
        ids: ["market"],
        camera,
        size: { width: 1344, height: 768 },
        enabled: false,
      })
    )
    const seen: number[] = []
    const unsubscribe = result.current.subscribe((positions) => {
      seen.push(positions.market.x)
    })
    camera.position.set(9, 8, 13)
    camera.lookAt(0.2, 1.3, -0.4)
    result.current.refresh()
    expect(seen).toHaveLength(1)
    expect(seen[0]).toBe(
      projectAnchorToScreen(ANCHORS.market, camera, 1344, 768).x
    )

    unsubscribe()
    camera.position.set(8, 9, 14)
    camera.lookAt(0.2, 1.3, -0.4)
    result.current.refresh()
    expect(seen).toHaveLength(1)
    unmount()
  })

  it("reads the camera published by CameraRig through the bridge", () => {
    const camera = hubCamera(1000, 500)
    const updates: ProjectedAnchorMap[] = []
    const { result } = renderHook(() =>
      useProjectedAnchors({
        ids: ["mixer-1"],
        enabled: false,
        onUpdate: (positions) => updates.push(positions),
      })
    )
    // No camera published yet → empty map, no notifications.
    expect(result.current.positions).toEqual({})
    expect(updates).toHaveLength(0)
    expect(result.current.get("mixer-1")).toBeNull()

    publishHubCameraFrame(camera, 1000, 500, true)
    const first = result.current.refresh()
    expect(updates).toHaveLength(1)
    expect(first["mixer-1"]).toEqual(
      projectAnchorToScreen(ANCHORS["mixer-1"], camera, 1000, 500)
    )

    // Same version → version shortcut, no notification.
    expect(result.current.refresh()).toBe(first)
    expect(updates).toHaveLength(1)

    // Camera moved + version bumped → re-projected and notified.
    camera.position.set(10.5, 9, 12.5)
    camera.lookAt(0.2, 1.3, -0.4)
    publishHubCameraFrame(camera, 1000, 500, true)
    const second = result.current.refresh()
    expect(updates).toHaveLength(2)
    expect(second).not.toBe(first)
    expect(second["mixer-1"]).toEqual(
      projectAnchorToScreen(ANCHORS["mixer-1"], camera, 1000, 500)
    )

    // Version bumped but projection identical (no actual move) → no notification.
    publishHubCameraFrame(camera, 1000, 500, true)
    expect(result.current.refresh()).toBe(second)
    expect(updates).toHaveLength(2)

    // Camera unmounted → bridge cleared; last positions are kept.
    clearHubCameraFrame(camera)
    expect(result.current.refresh()).toBe(second)
  })

  it("re-projects when the tracked ids change", () => {
    const camera = hubCamera()
    const updates: ProjectedAnchorMap[] = []
    const { result, rerender } = renderHook(
      ({ ids }: { ids: readonly HotspotId[] }) =>
        useProjectedAnchors({
          ids,
          camera,
          size: { width: 1344, height: 768 },
          enabled: false,
          onUpdate: (positions) => updates.push(positions),
        }),
      { initialProps: { ids: ["banner"] as readonly HotspotId[] } }
    )
    expect(Object.keys(result.current.positions)).toEqual(["banner"])
    expect(updates).toHaveLength(1)

    // New array identity, same content → no reset, no notification.
    rerender({ ids: ["banner"] })
    expect(updates).toHaveLength(1)

    rerender({ ids: ["banner", "chest", "market"] })
    expect(Object.keys(result.current.positions).sort()).toEqual([
      "banner",
      "chest",
      "market",
    ])
    expect(updates).toHaveLength(2)
    expect(result.current.positions["market"]).toEqual(
      projectAnchorToScreen(ANCHORS.market, camera, 1344, 768)
    )
  })

  it("runs a single rAF loop while enabled and stops on unmount", () => {
    const callbacks: FrameRequestCallback[] = []
    vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
      callbacks.push(cb)
      return callbacks.length
    })
    const cancel = vi.fn()
    vi.stubGlobal("cancelAnimationFrame", cancel)

    const camera = hubCamera()
    publishHubCameraFrame(camera, 1344, 768, true)
    const updates: ProjectedAnchorMap[] = []
    const { result, unmount } = renderHook(() =>
      useProjectedAnchors({
        ids: ["chest"],
        onUpdate: (positions) => updates.push(positions),
      })
    )
    // The mount effect projected once; the rAF loop scheduled the next tick.
    expect(updates).toHaveLength(1)
    expect(callbacks.length).toBeGreaterThanOrEqual(1)

    // Move the camera + publish, then run the scheduled frame.
    camera.position.set(10, 8, 12)
    camera.lookAt(0.2, 1.3, -0.4)
    publishHubCameraFrame(camera, 1344, 768, true)
    const pending = callbacks.length
    act(() => {
      callbacks[pending - 1](16)
    })
    expect(updates).toHaveLength(2)
    expect(result.current.get("chest")).toEqual(
      projectAnchorToScreen(ANCHORS.chest, camera, 1344, 768)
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

  it("does nothing without a camera and without throwing", () => {
    const { result } = renderHook(() => useProjectedAnchors({ enabled: false }))
    expect(result.current.positions).toEqual({})
    expect(result.current.get("banner")).toBeNull()
    expect(result.current.refresh()).toEqual({})
  })
})
