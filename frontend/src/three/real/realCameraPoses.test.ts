import * as THREE from "three"
import { describe, expect, it } from "vitest"

import {
  ANCHORS,
  CHEST,
  DISCOVERY_BOARD,
  HOTSPOT_IDS,
  MARKET_STALL,
  SHELF_BAYS,
  WALL_BANNER,
  type Vec3,
} from "../anchors"
import {
  CAMERA_POSE_IDS,
  HUB_POSE,
  isHubIdlePose,
  type CameraPose,
  type CameraPoseId,
} from "../cameraPoses"
import { MIXER_STATIONS } from "../hearthLayout"
import { slotWorldPosition } from "../interaction/dragGeometry"
import { projectAnchorToScreen, type ScreenPoint } from "../useProjectedAnchors"
import {
  MARKET_BUY_MAX,
  MARKET_SELL_MAX,
  marketBuyItemWorldPositions,
  marketSellItemWorldPositions,
  mixerStationAnchors,
} from "./realAnchors"
import {
  REAL_ASPECT_REFERENCE,
  REAL_ASPECT_SCALE_LIMITS,
  REAL_CAMERA_POSES,
  REAL_FAR_PLANE_MARGIN,
  aspectAdjustedPose,
  aspectPullBackScale,
  getAspectAdjustedRealPose,
  getRealCameraPose,
  realFarPlane,
  referenceAspectForPose,
} from "./realCameraPoses"
import { REAL_NOTE_SIZE, realBoardNoteLayout } from "./realLayout"

function distance(a: readonly number[], b: readonly number[]): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])
}

function poseCamera(pose: (typeof REAL_CAMERA_POSES)[CameraPoseId], width = 1344, height = 768) {
  const camera = new THREE.PerspectiveCamera(pose.fov, width / height, 0.1, 60)
  camera.position.set(pose.pos[0], pose.pos[1], pose.pos[2])
  camera.lookAt(pose.target[0], pose.target[1], pose.target[2])
  camera.updateProjectionMatrix()
  camera.updateMatrixWorld()
  return camera
}

describe("REAL_CAMERA_POSES (dark-fantasy close-ups)", () => {
  it("defines a finite pose for every camera pose id", () => {
    for (const id of CAMERA_POSE_IDS) {
      const pose = REAL_CAMERA_POSES[id]
      expect(pose.id).toBe(id)
      expect(pose.pos.every(Number.isFinite)).toBe(true)
      expect(pose.target.every(Number.isFinite)).toBe(true)
      expect(pose.fov).toBeGreaterThan(20)
      expect(distance(pose.pos, pose.target)).toBeGreaterThan(2.5)
    }
    expect(REAL_CAMERA_POSES.hub).toBe(HUB_POSE)
    expect(isHubIdlePose("hub")).toBe(true)
    expect(isHubIdlePose("mixer-1")).toBe(false)
  })

  it("frames every station as a tight close-up (well under the hub distance)", () => {
    const hubDistance = distance(HUB_POSE.pos, HUB_POSE.target)
    for (const slot of [1, 2, 3, 4] as const) {
      const pose = REAL_CAMERA_POSES[`mixer-${slot}` as CameraPoseId]
      const station = MIXER_STATIONS[slot].position
      // Target stays on the station (shifted 0.22 towards the customer).
      expect(pose.target[0]).toBeCloseTo(station[0], 6)
      expect(pose.target[2]).toBeCloseTo(station[2] + 0.22, 6)
      expect(pose.target[1]).toBeGreaterThan(0.7)
      expect(pose.target[1]).toBeLessThan(1.3)
      const d = distance(pose.pos, pose.target)
      expect(d).toBeLessThan(hubDistance * 0.45)
      expect(d).toBeGreaterThan(5)
      expect(d).toBeLessThan(7.5)
      // Camera looks from the customer side (+Z) and above.
      expect(pose.pos[2]).toBeGreaterThan(pose.target[2] + 3)
      expect(pose.pos[1]).toBeGreaterThan(pose.target[1] + 1.5)
    }
  })

  it("targets the chest, market, board, banner and shelves where they actually are", () => {
    const chest = REAL_CAMERA_POSES.chest
    expect(chest.target[0]).toBeCloseTo(3.4, 3)
    expect(chest.target[2]).toBeCloseTo(2.6, 3)
    expect(distance(chest.pos, chest.target)).toBeLessThan(5)

    const market = REAL_CAMERA_POSES.market
    // Between the stall (4.2, −2.4) and the SELL table (2.42, −0.68).
    expect(market.target[0]).toBeGreaterThan(3.2)
    expect(market.target[0]).toBeLessThan(4.0)
    expect(market.target[2]).toBeLessThan(-1.4)
    expect(distance(market.pos, market.target)).toBeLessThan(7)

    const board = REAL_CAMERA_POSES.discoveries
    expect(board.target[0]).toBeCloseTo(1.4, 3)
    expect(board.target[2]).toBeLessThan(-3.5)
    expect(distance(board.pos, board.target)).toBeLessThan(5)

    const banner = REAL_CAMERA_POSES.banner
    expect(banner.target[0]).toBeCloseTo(-1.2, 3)
    expect(banner.target[1]).toBeGreaterThan(3.0)
    expect(distance(banner.pos, banner.target)).toBeLessThan(5.5)

    for (const id of ["shelf-1", "shelf-2", "shelf-3", "shelf-4"] as const) {
      const pose = REAL_CAMERA_POSES[id]
      // Looking at the left wall shelf plane (x ≈ −4.4) from the room side.
      expect(pose.target[0]).toBeLessThan(-4)
      expect(pose.pos[0]).toBeGreaterThan(pose.target[0] + 2.5)
      expect(distance(pose.pos, pose.target)).toBeLessThan(4.5)
    }
  })

  it("frames Shelf 4 in the top-near bay with a room-side on-screen close-up", () => {
    const pose = REAL_CAMERA_POSES["shelf-4"]
    const centre = ANCHORS["shelf-4"]
    // Target sits just in front of the top-near bay centre (x −4.6, y 3.22, z 0.66).
    expect(pose.target[0]).toBeCloseTo(-4.4, 3)
    expect(pose.target[1]).toBeCloseTo(centre[1], 1)
    expect(pose.target[2]).toBeCloseTo(centre[2], 1)
    expect(Math.abs(pose.target[2] - centre[2])).toBeLessThan(0.25)
    // Mirrors shelf-3's offset (same height/height-above-target) on the near column.
    const shelf3 = REAL_CAMERA_POSES["shelf-3"]
    expect(pose.pos[0]).toBeCloseTo(shelf3.pos[0], 6)
    expect(pose.pos[1]).toBeCloseTo(shelf3.pos[1], 6)
    expect(pose.pos[2] - pose.target[2]).toBeCloseTo(shelf3.pos[2] - shelf3.target[2], 6)
    // Camera stays inside the room (not behind the left wall or outside the floor).
    expect(pose.pos[0]).toBeGreaterThan(-5)
    expect(pose.pos[0]).toBeLessThan(5)
    expect(pose.pos[2]).toBeGreaterThan(-4)
    expect(pose.pos[2]).toBeLessThan(4)

    // Desktop framing: bay centre, top and bottom of the bay project on-screen.
    const camera = poseCamera(pose)
    for (const offsetY of [-0.9, 0, 0.9]) {
      const point = projectAnchorToScreen(
        [centre[0], centre[1] + offsetY, centre[2]],
        camera,
        1344,
        768
      )
      expect(point.visible).toBe(true)
      expect(point.onScreen).toBe(true)
      expect(point.x).toBeGreaterThan(0)
      expect(point.x).toBeLessThan(1344)
      expect(point.y).toBeGreaterThan(0)
      expect(point.y).toBeLessThan(768)
    }
  })

  it("applies optional per-pose overrides and falls back to the hub pose", () => {
    const overridden = getRealCameraPose("mixer-2", {
      "mixer-2": { pos: [1, 2, 3], target: [0, 0, 0], fov: 40 },
    })
    expect(overridden.pos).toEqual([1, 2, 3])
    expect(overridden.target).toEqual([0, 0, 0])
    expect(overridden.fov).toBe(40)
    expect(getRealCameraPose("mixer-2", { chest: { pos: [9, 9, 9] } })).toBe(
      REAL_CAMERA_POSES["mixer-2"]
    )
    expect(getRealCameraPose("unknown-pose")).toBe(HUB_POSE)
    expect(getRealCameraPose(null)).toBe(HUB_POSE)
  })
})

// ── D3: aspect-aware framing (portrait phone / tablet) ───────────────────────

const PHONE = { width: 390, height: 844 } as const
const TABLET = { width: 768, height: 1024 } as const
const DESKTOP = { width: 1440, height: 900 } as const
const COMPACT = { width: 800, height: 600 } as const
const MARGIN_PX = 4

const aspectOf = (vp: { width: number; height: number }): number =>
  vp.width / vp.height

function marginOf(point: ScreenPoint, width: number, height: number): number {
  return Math.min(point.x, width - point.x, point.y, height - point.y)
}

/** Projects `points` with `pose` at `width × height` and asserts every one is on-screen. */
function expectPointsOnScreen(
  label: string,
  points: Readonly<Record<string, Vec3>>,
  pose: CameraPose,
  width: number,
  height: number,
  minMargin: number = MARGIN_PX
): void {
  const camera = poseCamera(pose, width, height)
  const entries = Object.entries(points)
  expect(entries.length).toBeGreaterThan(0)
  for (const [name, point] of entries) {
    const screen = projectAnchorToScreen(point, camera, width, height)
    const margin = marginOf(screen, width, height)
    const where = `(${screen.x.toFixed(1)}, ${screen.y.toFixed(1)})`
    expect(screen.visible, `${label} · ${name}: behind the camera at ${where}`).toBe(true)
    expect(screen.onScreen, `${label} · ${name}: off-screen at ${where}`).toBe(true)
    expect(
      margin,
      `${label} · ${name}: only ${margin.toFixed(1)} px from the edge at ${where}`
    ).toBeGreaterThanOrEqual(minMargin)
  }
}

/**
 * World anchors that must stay visible in a close-up. `visualBounds` adds the
 * surrounding artwork extents (bay corners, stall body, chest and board
 * frames, whole banner cloth) used for the phone / tablet checks; the compact
 * desktop check only requires the interactive key anchors.
 */
function closeupPoints(
  id: CameraPoseId,
  visualBounds = true
): Record<string, Vec3> {
  const points: Record<string, Vec3> = {}
  if (id.startsWith("shelf-")) {
    const bay = SHELF_BAYS.find((entry) => entry.id === id)!
    points.anchor = ANCHORS[bay.id]
    for (let index = 0; index < 10; index++) {
      const slotIndex = bay.firstSlot + index
      const base = slotWorldPosition(slotIndex)!
      points[`slot-${slotIndex}`] = base
      // DOM tag anchor above the vessel (see world close-up tags).
      points[`slot-${slotIndex}-tag`] = [base[0], base[1] + 0.34, base[2]]
      if (visualBounds) {
        // Vessel visual bounds (container size 0.4 → ±0.2 in y and z).
        points[`slot-${slotIndex}-top`] = [base[0], base[1] + 0.21, base[2]]
        points[`slot-${slotIndex}-bottom`] = [base[0], base[1] - 0.21, base[2]]
      }
    }
    if (visualBounds) {
      // Bay corners on the bay plane.
      const [bx, by, bz] = bay.center
      for (const dy of [-0.9, 0.9]) {
        for (const dz of [-1.2, 1.2]) {
          points[`bay-corner-${dy}-${dz}`] = [bx + 0.1, by + dy, bz + dz]
        }
      }
    }
    return points
  }
  if (id.startsWith("mixer-")) {
    const slot = Number(id.slice(-1)) as 1 | 2 | 3 | 4
    const anchors = mixerStationAnchors(slot)
    points.station = anchors.station
    points.anchor = anchors.anchor
    points.wellA = anchors.wellA
    points.wellB = anchors.wellB
    points.lever = anchors.lever
    points.upgrade = anchors.upgrade
    points.result = anchors.result
    if (visualBounds) {
      points.ring = anchors.ring
      points["wellA-rim"] = [anchors.wellA[0] - 0.26, anchors.wellA[1] + 0.02, anchors.wellA[2]]
      points["wellB-rim"] = [anchors.wellB[0] + 0.26, anchors.wellB[1] + 0.02, anchors.wellB[2]]
    }
    // Tallest cauldron vertex (cauldron.glb 1.1493 on the 0.62 pedestal).
    points["cauldron-top"] = [anchors.station[0], 0.62 + 1.1493, anchors.station[2]]
    return points
  }
  switch (id) {
    case "market": {
      points.anchor = ANCHORS.market
      points.dropZone = MARKET_STALL.dropZone
      marketBuyItemWorldPositions(MARKET_BUY_MAX).forEach((p, i) => {
        points[`buy-${i}`] = p
      })
      marketSellItemWorldPositions(MARKET_SELL_MAX).forEach((p, i) => {
        points[`sell-${i}`] = p
      })
      if (visualBounds) {
        // Stall body corners (market_stall.glb 2.8 × 2.495 × 1.826).
        const [gx, , gz] = MARKET_STALL.ground
        for (const dx of [-1.4, 1.4]) {
          for (const dy of [0, 2.495]) {
            for (const dz of [-0.913, 0.913]) {
              points[`stall-${dx}-${dy}-${dz}`] = [gx + dx, dy, gz + dz]
            }
          }
        }
      }
      return points
    }
    case "chest": {
      const [gx, , gz] = CHEST.ground
      points.anchor = ANCHORS.chest
      points.ground = CHEST.ground
      if (visualBounds) {
        // chest.glb 1.3 × 0.81 × 0.85 closed on the floor.
        for (const dx of [-0.65, 0.65]) {
          for (const dy of [0, 0.81]) {
            for (const dz of [-0.43, 0.43]) {
              points[`chest-${dx}-${dy}-${dz}`] = [gx + dx, dy, gz + dz]
            }
          }
        }
      }
      return points
    }
    case "discoveries": {
      points.center = DISCOVERY_BOARD.center
      const [bx, by, bz] = DISCOVERY_BOARD.center
      if (visualBounds) {
        // Board frame corners.
        for (const dx of [-(DISCOVERY_BOARD.width / 2), DISCOVERY_BOARD.width / 2]) {
          for (const dy of [-(DISCOVERY_BOARD.height / 2), DISCOVERY_BOARD.height / 2]) {
            points[`board-${dx}-${dy}`] = [bx + dx, by + dy, bz]
          }
        }
      }
      // All 7 pinned notes + their DOM tag anchors.
      for (const placement of realBoardNoteLayout(7)) {
        const note: Vec3 = [
          bx + placement.x,
          by + placement.y,
          bz + 0.078 + placement.index * 0.002,
        ]
        points[`note-${placement.index}`] = note
        points[`note-${placement.index}-tag`] = [
          note[0],
          note[1] + REAL_NOTE_SIZE.height / 2 + 0.07,
          note[2],
        ]
      }
      return points
    }
    case "banner": {
      const [bx, by, bz] = WALL_BANNER.center
      const halfW = WALL_BANNER.width / 2
      const halfH = WALL_BANNER.height / 2
      points.center = WALL_BANNER.center
      points["cloth-left"] = [bx - halfW, by, bz]
      points["cloth-right"] = [bx + halfW, by, bz]
      points["cloth-top"] = [bx, by + halfH, bz]
      if (visualBounds) points["cloth-bottom"] = [bx, by - halfH, bz]
      points["sign-center"] = WALL_BANNER.sign.center
      const signTop = WALL_BANNER.sign.center[1] + WALL_BANNER.sign.height / 2
      points["sign-top-left"] = [
        WALL_BANNER.sign.center[0] - WALL_BANNER.sign.width / 2,
        signTop,
        WALL_BANNER.sign.center[2],
      ]
      points["sign-top-right"] = [
        WALL_BANNER.sign.center[0] + WALL_BANNER.sign.width / 2,
        signTop,
        WALL_BANNER.sign.center[2],
      ]
      return points
    }
    default:
      return points
  }
}

describe("aspectAdjustedPose — pure aspect-aware framing", () => {
  it("pulls back only below the reference aspect: clamp(reference / aspect, min, max)", () => {
    // Landscape / 4:3 at or above the hub reference → identity.
    expect(aspectPullBackScale(16 / 9)).toBe(1)
    expect(aspectPullBackScale(1.6)).toBe(1)
    expect(aspectPullBackScale(1.3)).toBe(1)
    expect(aspectPullBackScale(4 / 3)).toBe(1)
    // Phone portrait 390×844 (aspect 0.462) → ×2.81.
    expect(390 / 844).toBeLessThan(0.5)
    expect(aspectPullBackScale(390 / 844)).toBeCloseTo(1.3 / (390 / 844), 9)
    expect(aspectPullBackScale(390 / 844)).toBeCloseTo(2.8138, 3)
    // Tablet portrait 768×1024 (0.75) → ×1.733.
    expect(aspectPullBackScale(768 / 1024)).toBeCloseTo(1.7333, 3)
    // Clamps.
    expect(aspectPullBackScale(0.1)).toBe(REAL_ASPECT_SCALE_LIMITS.maxScale)
    expect(aspectPullBackScale(0.1, { maxScale: 3 })).toBe(3)
    expect(aspectPullBackScale(2, { minScale: 0.8 })).toBe(0.8)
    expect(aspectPullBackScale(0.5, { referenceAspect: 1.5, maxScale: 2 })).toBe(2)
    // Unknown / invalid aspects leave the pose alone.
    expect(aspectPullBackScale(0)).toBe(1)
    expect(aspectPullBackScale(-1)).toBe(1)
    expect(aspectPullBackScale(Number.NaN)).toBe(1)
    expect(aspectPullBackScale(Number.POSITIVE_INFINITY)).toBe(1)
    // Invalid options fall back to the defaults.
    expect(
      aspectPullBackScale(390 / 844, { referenceAspect: -3, minScale: Number.NaN })
    ).toBeCloseTo(1.3 / (390 / 844), 9)
  })

  it("dollies along the existing view ray, keeping target, fov and id", () => {
    const pose = REAL_CAMERA_POSES["shelf-1"]
    const aspect = 390 / 844
    const scale = 1.5 / aspect
    const adjusted = aspectAdjustedPose(pose, aspect, { referenceAspect: 1.5 })
    expect(adjusted.id).toBe(pose.id)
    expect(adjusted.target).toEqual(pose.target)
    expect(adjusted.fov).toBe(pose.fov)
    for (let axis = 0; axis < 3; axis++) {
      expect(adjusted.pos[axis]).toBeCloseTo(
        pose.target[axis] + (pose.pos[axis] - pose.target[axis]) * scale,
        9
      )
    }
    // Same view direction (camera stays on the target → camera ray).
    const original = pose.pos.map((v, i) => v - pose.target[i])
    const pulled = adjusted.pos.map((v, i) => v - pose.target[i])
    const lenA = Math.hypot(...original)
    const lenB = Math.hypot(...pulled)
    for (let axis = 0; axis < 3; axis++) {
      expect(pulled[axis] / lenB).toBeCloseTo(original[axis] / lenA, 9)
    }
    expect(lenB).toBeCloseTo(lenA * scale, 9)
  })

  it("returns the authored pose unchanged at or above the reference aspect", () => {
    expect(aspectAdjustedPose(HUB_POSE, 1440 / 900)).toBe(HUB_POSE)
    expect(aspectAdjustedPose(HUB_POSE, 16 / 9)).toBe(HUB_POSE)
    expect(aspectAdjustedPose(REAL_CAMERA_POSES["mixer-1"], 16 / 9)).toBe(
      REAL_CAMERA_POSES["mixer-1"]
    )
    // Close-ups at 1440×900 (1.6) and 4:3 (1.333 < 1.5 → slight pull-back).
    expect(
      aspectAdjustedPose(REAL_CAMERA_POSES["shelf-3"], 1440 / 900, {
        referenceAspect: REAL_ASPECT_REFERENCE.closeup,
      })
    ).toBe(REAL_CAMERA_POSES["shelf-3"])
    const fourThree = aspectAdjustedPose(REAL_CAMERA_POSES["shelf-3"], 4 / 3, {
      referenceAspect: REAL_ASPECT_REFERENCE.closeup,
    })
    expect(fourThree.pos[0]).toBeCloseTo(
      REAL_CAMERA_POSES["shelf-3"].target[0] +
        (REAL_CAMERA_POSES["shelf-3"].pos[0] - REAL_CAMERA_POSES["shelf-3"].target[0]) * 1.125,
      9
    )
    // Invalid aspect → untouched.
    expect(aspectAdjustedPose(HUB_POSE, 0)).toBe(HUB_POSE)
    expect(aspectAdjustedPose(HUB_POSE, Number.NaN)).toBe(HUB_POSE)
  })

  it("keeps the far plane covering the whole room after a portrait pull-back", () => {
    // Desktop stays on the authored CAMERA_FAR (60).
    const hubDistance = distance(HUB_POSE.pos, HUB_POSE.target)
    expect(realFarPlane(hubDistance)).toBe(60)
    expect(realFarPlane(0)).toBe(60)
    expect(realFarPlane(Number.NaN)).toBe(60)
    // Phone hub pose: ~53 units from its target → far plane grows past 60.
    const pose = getAspectAdjustedRealPose("hub", aspectOf(PHONE))
    const phoneDistance = distance(pose.pos, pose.target)
    expect(phoneDistance).toBeGreaterThan(50)
    const far = realFarPlane(phoneDistance)
    expect(far).toBeGreaterThanOrEqual(phoneDistance + REAL_FAR_PLANE_MARGIN)
    // Farthest room corner (back-left wall top, y = wallHeight 5.2) stays in front of the far plane.
    const cam = poseCamera(pose, PHONE.width, PHONE.height)
    for (const corner of [
      [-5, 0, -4],
      [-5, 5.2, -4],
      [-5, 5.2, 4],
      [5, 5.2, 4],
      [5, 0, 4],
      [-5, 0, 4],
    ] as const) {
      const v = new THREE.Vector3(corner[0], corner[1], corner[2]).project(cam)
      expect(v.z, `room corner ${corner}`).toBeLessThan(1)
    }
    // Even a 360×800 phone (aspect 0.45 → ×2.89) stays covered by the grown far plane.
    const narrow = getAspectAdjustedRealPose("hub", 360 / 800)
    const narrowDistance = distance(narrow.pos, narrow.target)
    expect(realFarPlane(narrowDistance)).toBeGreaterThan(narrowDistance + 7.9)
  })

  it("maps pose ids to the hub / close-up reference aspects", () => {
    expect(referenceAspectForPose("hub")).toBe(REAL_ASPECT_REFERENCE.hub)
    expect(referenceAspectForPose("hub")).toBe(1.3)
    for (const id of CAMERA_POSE_IDS) {
      if (id === "hub") continue
      expect(referenceAspectForPose(id)).toBe(REAL_ASPECT_REFERENCE.closeup)
      expect(referenceAspectForPose(id)).toBe(1.5)
    }
  })

  it("applies camera overrides before aspect scaling (consistent with or without overrides)", () => {
    const overrides = {
      "mixer-2": { pos: [4, 5, 6] as Vec3, target: [1, 1, 1] as Vec3, fov: 40 },
    }
    // Desktop: override only, no aspect change.
    const desktop = getAspectAdjustedRealPose("mixer-2", 16 / 9, overrides)
    expect(desktop.pos).toEqual([4, 5, 6])
    expect(desktop.target).toEqual([1, 1, 1])
    expect(desktop.fov).toBe(40)
    // Phone: the same override pose is pulled back ×(1.5 / aspect).
    const aspect = 390 / 844
    const phone = getAspectAdjustedRealPose("mixer-2", aspect, overrides)
    const scale = 1.5 / aspect
    expect(phone.fov).toBe(40)
    expect(phone.target).toEqual([1, 1, 1])
    for (let axis = 0; axis < 3; axis++) {
      expect(phone.pos[axis]).toBeCloseTo(1 + ([4, 5, 6][axis] - 1) * scale, 9)
    }
    // Hub pose with override scales with the hub reference aspect.
    const hubOverride = { hub: { pos: [12, 10, 12] as Vec3, target: [0, 1, 0] as Vec3 } }
    const hubPhone = getAspectAdjustedRealPose("hub", aspect, hubOverride)
    expect(hubPhone.pos[0]).toBeCloseTo(12 * (1.3 / aspect), 9)
    expect(hubPhone.pos[1]).toBeCloseTo(1 + 9 * (1.3 / aspect), 9)
    // No override → same as getRealCameraPose + aspectAdjustedPose.
    expect(getAspectAdjustedRealPose("chest", aspect)).toEqual(
      aspectAdjustedPose(getRealCameraPose("chest"), aspect, { referenceAspect: 1.5 })
    )
    // Unknown pose falls back to the hub pose.
    expect(getAspectAdjustedRealPose("nope", 16 / 9)).toBe(HUB_POSE)
  })
})

describe("D3 — hub hotspots project on-screen on desktop, compact, tablet and phone", () => {
  it("desktop 1440×900: hub pose is unchanged and every anchor is well inside", () => {
    const pose = getAspectAdjustedRealPose("hub", aspectOf(DESKTOP))
    expect(pose).toBe(HUB_POSE)
    expectPointsOnScreen("hub desktop", ANCHORS, pose, DESKTOP.width, DESKTOP.height, 24)
  })

  it("compact 800×600 (4:3): stays on the authored hub pose, all anchors on-screen", () => {
    const pose = getAspectAdjustedRealPose("hub", aspectOf(COMPACT))
    expect(pose).toBe(HUB_POSE)
    expectPointsOnScreen("hub compact", ANCHORS, pose, COMPACT.width, COMPACT.height, 8)
  })

  it("phone 390×844: aspect-adjusted hub pose keeps all 12 anchors inside the viewport (≥ 8 px margin)", () => {
    const pose = getAspectAdjustedRealPose("hub", aspectOf(PHONE))
    // Pulled back ×~2.81 along the view ray; target unchanged.
    expect(pose.target).toEqual(HUB_POSE.target)
    expect(aspectPullBackScale(aspectOf(PHONE))).toBeGreaterThan(2.7)
    expectPointsOnScreen("hub phone", ANCHORS, pose, PHONE.width, PHONE.height, 8)
    // The raw (unadjusted) pose is what used to crop the stations — sanity
    // check that the test can actually see the D3 failure mode.
    const raw = poseCamera(HUB_POSE, PHONE.width, PHONE.height)
    const rawOffScreen = HOTSPOT_IDS.filter(
      (id) => !projectAnchorToScreen(ANCHORS[id], raw, PHONE.width, PHONE.height).onScreen
    )
    expect(rawOffScreen.length).toBeGreaterThanOrEqual(3)
    expect(rawOffScreen).toContain("shelf-1")
    expect(rawOffScreen).toContain("market")
  })

  it("tablet portrait 768×1024: aspect-adjusted hub pose keeps all 12 anchors on-screen", () => {
    const pose = getAspectAdjustedRealPose("hub", aspectOf(TABLET))
    expect(pose.target).toEqual(HUB_POSE.target)
    expectPointsOnScreen("hub tablet", ANCHORS, pose, TABLET.width, TABLET.height, 8)
  })

  it("landscape variants (1920×1080, 844×390) keep the authored hub pose", () => {
    for (const vp of [
      { width: 1920, height: 1080 },
      { width: 844, height: 390 },
    ]) {
      const pose = getAspectAdjustedRealPose("hub", aspectOf(vp))
      expect(pose).toBe(HUB_POSE)
      expectPointsOnScreen(`hub ${vp.width}×${vp.height}`, ANCHORS, pose, vp.width, vp.height, 8)
    }
  })
})

describe("D3 — close-ups keep their key anchors on-screen on a 390×844 phone", () => {
  const PHONE_CLOSEUPS: readonly CameraPoseId[] = [
    "shelf-1",
    "shelf-2",
    "shelf-3",
    "shelf-4",
    "mixer-1",
    "mixer-2",
    "mixer-3",
    "mixer-4",
    "market",
    "chest",
    "discoveries",
    "banner",
  ]

  for (const id of PHONE_CLOSEUPS) {
    it(`${id} close-up frames every interactive anchor with ≥ 4 px margin`, () => {
      const pose = getAspectAdjustedRealPose(id, aspectOf(PHONE))
      const points = closeupPoints(id)
      expect(Object.keys(points).length).toBeGreaterThan(3)
      expectPointsOnScreen(`phone ${id}`, points, pose, PHONE.width, PHONE.height, MARGIN_PX)
      // The authored pose distance is scaled by the close-up reference (1.5).
      const base = REAL_CAMERA_POSES[id]
      const baseDistance = distance(base.pos, base.target)
      const phoneDistance = distance(pose.pos, pose.target)
      expect(phoneDistance).toBeCloseTo(baseDistance * (1.5 / aspectOf(PHONE)), 6)
      expect(phoneDistance).toBeLessThanOrEqual(
        baseDistance * REAL_ASPECT_SCALE_LIMITS.maxScale
      )
      // Target stays the authored look-at point.
      expect(pose.target).toEqual(base.target)
    })
  }

  it("desktop 1440×900 close-ups stay exactly as authored (aspect 1.6 ≥ 1.5)", () => {
    for (const id of PHONE_CLOSEUPS) {
      const pose = getAspectAdjustedRealPose(id, aspectOf(DESKTOP))
      expect(pose).toBe(REAL_CAMERA_POSES[id])
    }
  })

  it("compact 800×600 close-ups (aspect 1.333) pull back slightly and keep the key anchors in frame", () => {
    for (const id of PHONE_CLOSEUPS) {
      const pose = getAspectAdjustedRealPose(id, aspectOf(COMPACT))
      // The authored pose already crops the right awning corner at 4:3; the
      // interactive anchors (tags, vessels, notes) stay in frame.
      expectPointsOnScreen(
        `compact ${id}`,
        closeupPoints(id, false),
        pose,
        COMPACT.width,
        COMPACT.height,
        MARGIN_PX
      )
    }
  })

  it("tablet portrait 768×1024 close-ups keep their key anchors on-screen", () => {
    for (const id of PHONE_CLOSEUPS) {
      const pose = getAspectAdjustedRealPose(id, aspectOf(TABLET))
      expectPointsOnScreen(
        `tablet ${id}`,
        closeupPoints(id),
        pose,
        TABLET.width,
        TABLET.height,
        MARGIN_PX
      )
    }
  })

  it("notices (robot delivery medium shot) keeps the stall framed on a phone", () => {
    // The notices shot is the robot-lane / stall medium shot (no DOM tags);
    // the chest intentionally sits outside this framing on a phone.
    const pose = getAspectAdjustedRealPose("notices", aspectOf(PHONE))
    expectPointsOnScreen(
      "phone notices",
      { market: ANCHORS.market, stall: MARKET_STALL.ground, dropZone: MARKET_STALL.dropZone },
      pose,
      PHONE.width,
      PHONE.height,
      0
    )
  })
})
