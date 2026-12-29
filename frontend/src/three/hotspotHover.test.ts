import * as THREE from "three"
import { describe, expect, it } from "vitest"

import {
  ANCHORS,
  HOTSPOT_IDS,
  visibleHotspotIds,
  type HotspotId,
  type Vec3,
} from "./anchors"
import {
  HOTSPOT_HOVER_RADIUS,
  MIN_HOTSPOT_HOVER_RADIUS_PX,
  clampHotspotHover,
  hitTestHotspots,
  hotspotScreenRadius,
  type AnchorProjector,
} from "./hotspotHover"
import { HUB_POSE, adjustPoseForViewport } from "./cameraPoses"
import { projectAnchorToScreen, type ScreenPoint } from "./useProjectedAnchors"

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

/** Axis-aligned 100 px / world unit projector (ignores the camera). */
const linearProjector: AnchorProjector = (anchor) => ({
  x: anchor[0] * 100 + 500,
  y: 300 - anchor[1] * 100,
  visible: true,
  onScreen: true,
})

function sameVec(a: Vec3, b: Vec3): boolean {
  return a[0] === b[0] && a[1] === b[1] && a[2] === b[2]
}

describe("HOTSPOT_HOVER_RADIUS", () => {
  it("defines a positive finite world radius for every hotspot", () => {
    for (const id of HOTSPOT_IDS) {
      const radius = HOTSPOT_HOVER_RADIUS[id]
      expect(Number.isFinite(radius), id).toBe(true)
      expect(radius, id).toBeGreaterThan(0)
    }
    expect(Object.keys(HOTSPOT_HOVER_RADIUS).sort()).toEqual(
      [...HOTSPOT_IDS].sort()
    )
  })

  it("keeps adjacent shelf bays disjoint (1.92 vertical / 2.52 horizontal pitch)", () => {
    for (const id of ["shelf-1", "shelf-2", "shelf-3", "shelf-4"] as const) {
      // 2 × radius must stay below the 1.92 bay pitch.
      expect(HOTSPOT_HOVER_RADIUS[id] * 2).toBeLessThan(1.92)
    }
  })
})

describe("hotspotScreenRadius", () => {
  const camera = (() => {
    const cam = new THREE.PerspectiveCamera(90, 1, 0.1, 100)
    cam.position.set(0, 0, 10)
    cam.lookAt(0, 0, 0)
    cam.updateProjectionMatrix()
    cam.updateMatrixWorld()
    return cam
  })()

  it("projects the world radius on the X and Y axes into pixel radii", () => {
    // fov 90° at distance 10 → 1 world unit = 0.1 NDC = 10 % of the box.
    const square = hotspotScreenRadius([0, 0, 0], 1, camera, 200, 200)
    expect(square).not.toBeNull()
    expect(square!.rx).toBeCloseTo(10, 6)
    expect(square!.ry).toBeCloseTo(10, 6)

    const wide = hotspotScreenRadius([0, 0, 0], 1, camera, 400, 200)
    expect(wide!.rx).toBeCloseTo(20, 6)
    expect(wide!.ry).toBeCloseTo(10, 6)

    const double = hotspotScreenRadius([0, 0, 0], 2, camera, 200, 200)
    expect(double!.rx).toBeCloseTo(20, 6)
    expect(double!.ry).toBeCloseTo(20, 6)
  })

  it("returns null when the anchor is off-screen, behind the camera or inputs are invalid", () => {
    // Off-screen (to the right of the box).
    expect(hotspotScreenRadius([30, 0, 0], 1, camera, 200, 200)).toBeNull()
    // Behind the camera.
    expect(hotspotScreenRadius([0, 0, 20], 1, camera, 200, 200)).toBeNull()
    // Beyond the far plane.
    expect(hotspotScreenRadius([0, 0, -200], 1, camera, 200, 200)).toBeNull()
    // Invalid sizes.
    expect(hotspotScreenRadius([0, 0, 0], 1, camera, 0, 200)).toBeNull()
    expect(hotspotScreenRadius([0, 0, 0], 1, camera, 200, 0)).toBeNull()
    expect(
      hotspotScreenRadius([0, 0, 0], 1, camera, Number.NaN, 200)
    ).toBeNull()
    // Invalid radii.
    expect(hotspotScreenRadius([0, 0, 0], 0, camera, 200, 200)).toBeNull()
    expect(hotspotScreenRadius([0, 0, 0], -1, camera, 200, 200)).toBeNull()
    expect(
      hotspotScreenRadius([0, 0, 0], Number.NaN, camera, 200, 200)
    ).toBeNull()
  })

  it("returns null for a degenerate footprint projection (collapsed / behind camera)", () => {
    const collapsed: AnchorProjector = () => ({
      x: 100,
      y: 100,
      visible: true,
      onScreen: true,
    })
    expect(
      hotspotScreenRadius([0, 0, 0], 1, camera, 200, 200, collapsed)
    ).toBeNull()

    const offsetBehind: AnchorProjector = (anchor): ScreenPoint => ({
      // Anchor itself visible; any offset point is reported behind the camera.
      x: anchor[0] === 0 && anchor[1] === 0 && anchor[2] === 0 ? 100 : 0,
      y: 100,
      visible: sameVec(anchor, [0, 0, 0]),
      onScreen: true,
    })
    expect(
      hotspotScreenRadius([0, 0, 0], 1, camera, 200, 200, offsetBehind)
    ).toBeNull()
  })

  it("projects sensible pixel radii for the pinned hub camera", () => {
    const desktop = hubCamera(1344, 768)
    const shelf = hotspotScreenRadius(
      ANCHORS["shelf-1"],
      HOTSPOT_HOVER_RADIUS["shelf-1"],
      desktop,
      1344,
      768
    )
    const market = hotspotScreenRadius(
      ANCHORS.market,
      HOTSPOT_HOVER_RADIUS.market,
      desktop,
      1344,
      768
    )
    expect(shelf).not.toBeNull()
    expect(market).not.toBeNull()
    expect(shelf!.rx).toBeGreaterThan(10)
    expect(shelf!.ry).toBeGreaterThan(10)
    // The stall is wider than a shelf bay, so its ellipse is wider too.
    expect(market!.rx).toBeGreaterThan(shelf!.rx)
  })
})

describe("hitTestHotspots — pinned hub camera", () => {
  const width = 1344
  const height = 768
  const camera = hubCamera(width, height)
  const desktopIds = visibleHotspotIds(false, false)
  const allIds = HOTSPOT_IDS

  it("hits every hotspot at its projected anchor (distance ≈ 0)", () => {
    for (const id of allIds) {
      const p = projectAnchorToScreen(ANCHORS[id], camera, width, height)
      expect(p.visible, id).toBe(true)
      expect(p.onScreen, id).toBe(true)
      const hit = hitTestHotspots({
        pointer: { x: p.x, y: p.y },
        camera,
        width,
        height,
        ids: allIds,
      })
      expect(hit, id).not.toBeNull()
      expect(hit!.id, id).toBe(id)
      expect(hit!.distance, id).toBeCloseTo(0, 5)
    }
  })

  it("does not let any hotspot steal another hotspot's anchor", () => {
    for (const id of allIds) {
      const center = projectAnchorToScreen(ANCHORS[id], camera, width, height)
      const radii = hotspotScreenRadius(
        ANCHORS[id],
        HOTSPOT_HOVER_RADIUS[id],
        camera,
        width,
        height
      )!
      for (const other of allIds) {
        if (other === id) continue
        const p = projectAnchorToScreen(ANCHORS[other], camera, width, height)
        const distance = Math.hypot(
          (p.x - center.x) / radii.rx,
          (p.y - center.y) / radii.ry
        )
        expect(distance, `${other} inside ${id}`).toBeGreaterThan(1)
      }
    }
  })

  it("returns null over empty stage (far from every object)", () => {
    const hit = hitTestHotspots({
      pointer: { x: width - 14, y: height - 14 },
      camera,
      width,
      height,
      ids: allIds,
    })
    expect(hit).toBeNull()
  })

  it("only considers the ids passed in (visible hotspot subset)", () => {
    const shelf3 = projectAnchorToScreen(
      ANCHORS["shelf-3"],
      camera,
      width,
      height
    )
    // shelf-3 is not part of the default 10 hotspots.
    expect(
      hitTestHotspots({
        pointer: shelf3,
        camera,
        width,
        height,
        ids: desktopIds,
      })
    ).toBeNull()
    expect(
      hitTestHotspots({
        pointer: shelf3,
        camera,
        width,
        height,
        ids: visibleHotspotIds(true, false),
      })?.id
    ).toBe("shelf-3")

    const mixer2 = projectAnchorToScreen(
      ANCHORS["mixer-2"],
      camera,
      width,
      height
    )
    expect(
      hitTestHotspots({
        pointer: mixer2,
        camera,
        width,
        height,
        ids: ["mixer-1"],
      })
    ).toBeNull()
  })

  it("reports the normalised distance inside the ellipse", () => {
    const anchor = ANCHORS["shelf-1"]
    const center = projectAnchorToScreen(anchor, camera, width, height)
    const radii = hotspotScreenRadius(
      anchor,
      HOTSPOT_HOVER_RADIUS["shelf-1"],
      camera,
      width,
      height
    )!
    const hit = hitTestHotspots({
      pointer: { x: center.x + radii.rx * 0.5, y: center.y },
      camera,
      width,
      height,
      ids: ["shelf-1"],
    })
    expect(hit).not.toBeNull()
    expect(hit!.id).toBe("shelf-1")
    expect(hit!.distance).toBeCloseTo(0.5, 5)

    // Just outside the ellipse edge → no hit.
    expect(
      hitTestHotspots({
        pointer: { x: center.x + radii.rx * 1.01, y: center.y },
        camera,
        width,
        height,
        ids: ["shelf-1"],
      })
    ).toBeNull()
  })

  it("respects custom world radii (smaller ellipse, zero disables the hotspot)", () => {
    const anchor = ANCHORS["shelf-1"]
    const center = projectAnchorToScreen(anchor, camera, width, height)
    const radii = hotspotScreenRadius(
      anchor,
      HOTSPOT_HOVER_RADIUS["shelf-1"],
      camera,
      width,
      height
    )!
    const nearEdge = { x: center.x + radii.rx * 0.98, y: center.y }

    expect(
      hitTestHotspots({
        pointer: nearEdge,
        camera,
        width,
        height,
        ids: ["shelf-1"],
      })?.id
    ).toBe("shelf-1")
    expect(
      hitTestHotspots({
        pointer: nearEdge,
        camera,
        width,
        height,
        ids: ["shelf-1"],
        radius: { "shelf-1": 0.4 },
      })
    ).toBeNull()
    // A radius of 0 disables the hotspot even at its anchor.
    expect(
      hitTestHotspots({
        pointer: center,
        camera,
        width,
        height,
        ids: ["shelf-1"],
        radius: { "shelf-1": 0 },
      })
    ).toBeNull()
    // A zero-radius override only affects its own id.
    expect(
      hitTestHotspots({
        pointer: center,
        camera,
        width,
        height,
        ids: ["shelf-1", "shelf-2"],
        radius: { "shelf-1": 0 },
      })
    ).toBeNull()
  })

  it("works on the mobile viewport pose too", () => {
    const mobile = mobileCamera(390, 338)
    for (const id of desktopIds) {
      const p = projectAnchorToScreen(ANCHORS[id], mobile, 390, 338)
      expect(p.onScreen, id).toBe(true)
      const hit = hitTestHotspots({
        pointer: p,
        camera: mobile,
        width: 390,
        height: 338,
        ids: desktopIds,
      })
      expect(hit?.id, id).toBe(id)
    }
  })
})

describe("hitTestHotspots — skipping, fallbacks and ordering", () => {
  it("skips anchors that are behind the camera or off-screen", () => {
    // Camera in the room looking away from it → every anchor is behind it.
    const away = new THREE.PerspectiveCamera(45, 1, 0.1, 60)
    away.position.set(0, 1, 10)
    away.lookAt(0, 1, 30)
    away.updateProjectionMatrix()
    away.updateMatrixWorld()
    for (const id of HOTSPOT_IDS) {
      expect(
        projectAnchorToScreen(ANCHORS[id], away, 400, 400).visible,
        id
      ).toBe(false)
    }
    expect(
      hitTestHotspots({
        pointer: { x: 100, y: 100 },
        camera: away,
        width: 400,
        height: 400,
        ids: HOTSPOT_IDS,
      })
    ).toBeNull()

    // Hub camera in a very narrow 160×768 box: the horizontal field of view
    // shrinks so shelf-1 projects off-screen to the left (still visible).
    const narrow = hubCamera(160, 768)
    const shelf1 = projectAnchorToScreen(ANCHORS["shelf-1"], narrow, 160, 768)
    expect(shelf1.visible).toBe(true)
    expect(shelf1.onScreen).toBe(false)
    expect(shelf1.x).toBeLessThan(0)
    expect(
      hitTestHotspots({
        pointer: shelf1,
        camera: narrow,
        width: 160,
        height: 768,
        ids: HOTSPOT_IDS,
      })
    ).toBeNull()
  })

  it("skips anchors a custom projector marks as not visible / not on-screen", () => {
    const center = projectAnchorToScreen(
      ANCHORS["shelf-2"],
      hubCamera(),
      1344,
      768
    )
    const project = (anchor: Vec3): ScreenPoint => {
      if (sameVec(anchor, ANCHORS["shelf-1"])) {
        return { x: center.x, y: center.y, visible: true, onScreen: false }
      }
      if (sameVec(anchor, ANCHORS["mixer-1"])) {
        return { x: center.x, y: center.y, visible: false, onScreen: false }
      }
      return {
        ...projectAnchorToScreen(anchor, hubCamera(), 1344, 768),
        // Radius probes are real projections; centre probes are handled above.
      }
    }
    const hit = hitTestHotspots({
      pointer: center,
      camera: hubCamera(),
      width: 1344,
      height: 768,
      ids: ["shelf-1", "mixer-1", "shelf-2"],
      project,
    })
    expect(hit?.id).toBe("shelf-2")
  })

  it("falls back to a 28 px circle when the footprint projection collapses", () => {
    const center = { x: 300, y: 200, visible: true, onScreen: true }
    const collapsed: AnchorProjector = () => center

    const inside = hitTestHotspots({
      pointer: {
        x: center.x + MIN_HOTSPOT_HOVER_RADIUS_PX - 1,
        y: center.y,
      },
      camera: hubCamera(),
      width: 1344,
      height: 768,
      ids: ["chest"],
      project: collapsed,
    })
    expect(inside).not.toBeNull()
    expect(inside!.id).toBe("chest")
    expect(inside!.distance).toBeCloseTo(
      (MIN_HOTSPOT_HOVER_RADIUS_PX - 1) / MIN_HOTSPOT_HOVER_RADIUS_PX,
      5
    )

    const outside = hitTestHotspots({
      pointer: {
        x: center.x,
        y: center.y + MIN_HOTSPOT_HOVER_RADIUS_PX + 1,
      },
      camera: hubCamera(),
      width: 1344,
      height: 768,
      ids: ["chest"],
      project: collapsed,
    })
    expect(outside).toBeNull()
  })

  it("falls back to 28 px when the height probe is behind the camera", () => {
    const anchor = ANCHORS["chest"]
    const center = { x: 300, y: 200, visible: true, onScreen: true }
    const heightBehind: AnchorProjector = (probe) => {
      if (sameVec(probe, anchor)) return center
      // X probe projects 10 px, Y probe (y + r) is behind the camera → fallback.
      if (probe[0] !== anchor[0]) {
        return { x: center.x + 10, y: center.y, visible: true, onScreen: true }
      }
      return { x: center.x, y: center.y, visible: false, onScreen: false }
    }
    // Both axes fall back to 28 px because one probe is degenerate.
    expect(
      hitTestHotspots({
        pointer: { x: center.x + 20, y: center.y },
        camera: hubCamera(),
        width: 1344,
        height: 768,
        ids: ["chest"],
        project: heightBehind,
      })?.distance
    ).toBeCloseTo(20 / MIN_HOTSPOT_HOVER_RADIUS_PX, 5)
    expect(
      hitTestHotspots({
        pointer: { x: center.x + 29, y: center.y },
        camera: hubCamera(),
        width: 1344,
        height: 768,
        ids: ["chest"],
        project: heightBehind,
      })
    ).toBeNull()
  })

  it("picks the smallest normalised distance (nearest overrides order)", () => {
    // mixer-1 → (360, 200), mixer-2 → (600, 200); radius 2 → 200 px circles.
    const input = {
      camera: hubCamera(),
      width: 1344,
      height: 768,
      ids: ["mixer-1", "mixer-2"] as const,
      radius: { "mixer-1": 2, "mixer-2": 2 },
      project: linearProjector,
    }
    // Midpoint: both 0.6 → tie keeps the earlier id in `ids` order.
    const tie = hitTestHotspots({ ...input, pointer: { x: 480, y: 200 } })
    expect(tie).not.toBeNull()
    expect(tie!.id).toBe("mixer-1")
    expect(tie!.distance).toBeCloseTo(0.6, 6)

    const tieReversed = hitTestHotspots({
      ...input,
      ids: ["mixer-2", "mixer-1"],
      pointer: { x: 480, y: 200 },
    })
    expect(tieReversed!.id).toBe("mixer-2")
    expect(tieReversed!.distance).toBeCloseTo(0.6, 6)

    // Closer to mixer-2 (0.3) than mixer-1 (0.9) → mixer-2 even when listed last.
    const nearest = hitTestHotspots({ ...input, pointer: { x: 540, y: 200 } })
    expect(nearest!.id).toBe("mixer-2")
    expect(nearest!.distance).toBeCloseTo(0.3, 6)
  })

  it("selects the bay nearest the pointer between stacked shelf bays", () => {
    const camera = hubCamera()
    const ids: readonly HotspotId[] = ["shelf-2", "shelf-3"]
    const shelf2 = projectAnchorToScreen(ANCHORS["shelf-2"], camera, 1344, 768)
    const shelf3 = projectAnchorToScreen(ANCHORS["shelf-3"], camera, 1344, 768)
    // The stacked bays sit only ~110 px apart with ~55 px vertical radii, so
    // their ellipses nearly touch; a quarter of the way up from shelf-2 must
    // still select shelf-2 and three quarters selects shelf-3.
    expect(
      hitTestHotspots({
        pointer: {
          x: shelf2.x + (shelf3.x - shelf2.x) * 0.25,
          y: shelf2.y + (shelf3.y - shelf2.y) * 0.25,
        },
        camera,
        width: 1344,
        height: 768,
        ids,
      })?.id
    ).toBe("shelf-2")
    expect(
      hitTestHotspots({
        pointer: {
          x: shelf2.x + (shelf3.x - shelf2.x) * 0.75,
          y: shelf2.y + (shelf3.y - shelf2.y) * 0.75,
        },
        camera,
        width: 1344,
        height: 768,
        ids,
      })?.id
    ).toBe("shelf-3")
  })

  it("returns null for invalid sizes or non-finite pointer coordinates", () => {
    const camera = hubCamera()
    const anchor = projectAnchorToScreen(ANCHORS.chest, camera, 1344, 768)
    const base = { camera, ids: ["chest"] as const }
    expect(
      hitTestHotspots({
        ...base,
        pointer: { x: anchor.x, y: anchor.y },
        width: 0,
        height: 768,
      })
    ).toBeNull()
    expect(
      hitTestHotspots({
        ...base,
        pointer: { x: anchor.x, y: anchor.y },
        width: 1344,
        height: 0,
      })
    ).toBeNull()
    expect(
      hitTestHotspots({
        ...base,
        pointer: { x: anchor.x, y: anchor.y },
        width: Number.NaN,
        height: 768,
      })
    ).toBeNull()
    expect(
      hitTestHotspots({
        ...base,
        pointer: { x: Number.NaN, y: anchor.y },
        width: 1344,
        height: 768,
      })
    ).toBeNull()
    expect(
      hitTestHotspots({
        ...base,
        pointer: { x: anchor.x, y: Number.POSITIVE_INFINITY },
        width: 1344,
        height: 768,
      })
    ).toBeNull()
    expect(
      hitTestHotspots({
        ...base,
        pointer: { x: anchor.x, y: anchor.y },
        width: 1344,
        height: 768,
        ids: [],
      })
    ).toBeNull()
  })
})

describe("clampHotspotHover", () => {
  const ids = visibleHotspotIds(false, false)

  it("keeps ids that are part of the hotspot set", () => {
    expect(clampHotspotHover("shelf-1", ids)).toBe("shelf-1")
    expect(clampHotspotHover("banner", ids)).toBe("banner")
  })

  it("drops ids outside the set and non-string values", () => {
    expect(clampHotspotHover("shelf-3", ids)).toBeNull()
    expect(clampHotspotHover("not-a-hotspot", ids)).toBeNull()
    expect(clampHotspotHover(null, ids)).toBeNull()
    expect(clampHotspotHover(undefined, ids)).toBeNull()
    expect(clampHotspotHover(42, ids)).toBeNull()
    expect(clampHotspotHover({ id: "shelf-1" }, ids)).toBeNull()
    expect(clampHotspotHover("shelf-1", [])).toBeNull()
  })
})
