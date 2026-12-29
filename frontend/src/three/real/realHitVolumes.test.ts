/**
 * D2 regression tests — direct 3D clicks / taps must open the station the
 * user aimed at.
 *
 * The real-3D hub raycasts against the invisible hit meshes built from
 * `realHitVolumes.ts`. These tests reproduce the browser raycast from the
 * real hub camera (desktop + aspect-adjusted mobile / tablet hub poses) and
 * assert that the FIRST hit volume along the ray is the matching hotspot —
 * never a neighbouring cauldron's box.
 */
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
  type HotspotId,
  type Vec3,
} from "../anchors"
import { HUB_POSE } from "../cameraPoses"
import { MIXER_STATIONS } from "../hearthLayout"
import { slotWorldPosition } from "../interaction/dragGeometry"
import {
  MARKET_BUY_MAX,
  MARKET_SELL_MAX,
  marketBuyItemWorldPositions,
  marketSellItemWorldPositions,
} from "./realAnchors"
import {
  REAL_ASPECT_REFERENCE,
  getAspectAdjustedRealPose,
  type RealPoseOverrides,
} from "./realCameraPoses"
import {
  CHEST_HIT_BOX,
  DISCOVERY_BOARD_HIT_BOX,
  MARKET_SELL_HIT_BOX,
  MARKET_STALL_HIT_BOX,
  MIXER_HIT_DIMENSIONS,
  REAL_HIT_BOXES,
  SHELF_BAY_HIT_BOX,
  firstHitBox,
  hitBoxWorldBounds,
  hitBoxWorldCenter,
  hitBoxesFor,
  rayHitBox,
  type RealHitBox,
} from "./realHitVolumes"
import { REAL_NOTE_SIZE, realBoardNoteLayout } from "./realLayout"

// ── Helpers ──────────────────────────────────────────────────────────────────

function toVec3(v: THREE.Vector3): Vec3 {
  return [v.x, v.y, v.z]
}

function sub(a: Vec3, b: Vec3): Vec3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
}

/** Perspective camera matching what `RealCameraRig` publishes in the hub. */
function makeCamera(
  pose: { readonly pos: Vec3; readonly target: Vec3; readonly fov: number },
  width: number,
  height: number
): THREE.PerspectiveCamera {
  const camera = new THREE.PerspectiveCamera(pose.fov, width / height, 0.1, 60)
  camera.position.set(pose.pos[0], pose.pos[1], pose.pos[2])
  camera.lookAt(pose.target[0], pose.target[1], pose.target[2])
  camera.updateProjectionMatrix()
  camera.updateMatrixWorld()
  return camera
}

/** What R3F does on a click: ray from the camera through a CSS pixel. */
function hitAtPixel(
  camera: THREE.PerspectiveCamera,
  px: number,
  py: number,
  width: number,
  height: number
) {
  const raycaster = new THREE.Raycaster()
  raycaster.setFromCamera(
    new THREE.Vector2((px / width) * 2 - 1, 1 - (py / height) * 2),
    camera
  )
  return firstHitBox(toVec3(raycaster.ray.origin), toVec3(raycaster.ray.direction))
}

/** Ray from the hub camera straight at a world point (the projected anchor). */
function hitAtPoint(
  camera: THREE.PerspectiveCamera,
  point: Vec3
) {
  const origin = toVec3(camera.position)
  return firstHitBox(origin, sub(point, origin))
}

function project(
  camera: THREE.PerspectiveCamera,
  point: Vec3,
  width: number,
  height: number
): { x: number; y: number } {
  const v = new THREE.Vector3(point[0], point[1], point[2]).project(camera)
  return { x: (v.x + 1) * 0.5 * width, y: (1 - v.y) * 0.5 * height }
}

function hubPose(width: number, height: number, overrides?: RealPoseOverrides) {
  return getAspectAdjustedRealPose("hub", width / height, overrides)
}

function closedHubCamera(width: number, height: number, overrides?: RealPoseOverrides) {
  return makeCamera(hubPose(width, height, overrides), width, height)
}

/**
 * Separation of two yaw-only hit boxes via the separating-axis theorem
 * (world Y interval + the four XZ face normals). Positive = gap in world
 * units, ≤ 0 = overlapping. A plain AABB test would false-positive on the
 * yaw-rotated SELL table corner next to Mixer 2.
 */
function aabbGap(a: RealHitBox, b: RealHitBox): number {
  const ba = hitBoxWorldBounds(a)
  const bb = hitBoxWorldBounds(b)
  const yGap = Math.max(ba.min[1] - bb.max[1], bb.min[1] - ba.max[1])
  const axes: [number, number][] = []
  for (const box of [a, b]) {
    const c = Math.cos(box.rotationY)
    const s = Math.sin(box.rotationY)
    axes.push([c, -s], [s, c])
  }
  let best = yGap
  for (const [ax, az] of axes) {
    const extent = (box: RealHitBox) => {
      const c = Math.cos(box.rotationY)
      const s = Math.sin(box.rotationY)
      const center = hitBoxWorldCenter(box)
      return {
        center: center[0] * ax + center[2] * az,
        radius:
          Math.abs(c * ax - s * az) * box.half[0] +
          Math.abs(s * ax + c * az) * box.half[2],
      }
    }
    const pa = extent(a)
    const pb = extent(b)
    const gap = Math.abs(pa.center - pb.center) - (pa.radius + pb.radius)
    best = Math.max(best, gap)
  }
  return best
}

/** All hotspot ids that currently own at least one hit box. */
const BOX_IDS = [...new Set(REAL_HIT_BOXES.map((box) => box.id))]

// ── Spec shape ───────────────────────────────────────────────────────────────

describe("realHitVolumes — spec", () => {
  it("owns at least one finite, positive hit box for every hotspot id", () => {
    for (const id of HOTSPOT_IDS) {
      const boxes = hitBoxesFor(id)
      expect(boxes.length).toBeGreaterThanOrEqual(1)
      for (const box of boxes) {
        expect(box.id).toBe(id)
        for (const value of [...box.center, ...box.half, ...box.position]) {
          expect(Number.isFinite(value)).toBe(true)
        }
        for (const half of box.half) expect(half).toBeGreaterThan(0)
        expect(Number.isFinite(box.rotationY)).toBe(true)
      }
    }
    // 4 shelf bays + 4 mixers + 2 market (stall + SELL table) + chest + board + banner.
    expect(REAL_HIT_BOXES).toHaveLength(13)
    expect(new Set(BOX_IDS)).toEqual(new Set(HOTSPOT_IDS))
  })

  it("keeps every mixer hit box tight, centred on its station and mutually disjoint", () => {
    const mixerBoxes = [1, 2, 3, 4].map((slot) => {
      const box = hitBoxesFor(`mixer-${slot}` as HotspotId)[0]
      expect(box).toBeDefined()
      return box
    })
    for (const slot of [1, 2, 3, 4] as const) {
      const box = hitBoxesFor(`mixer-${slot}`)[0]
      const station = MIXER_STATIONS[slot].position
      const center = hitBoxWorldCenter(box)
      const bounds = hitBoxWorldBounds(box)
      // Centred on the station footprint (no offset towards the room).
      expect(center[0]).toBeCloseTo(station[0], 6)
      expect(center[2]).toBeCloseTo(station[2], 6)
      // Tight: 1.36 wide/deep (pedestal 1.35, cauldron 1.32) and 1.7 tall.
      expect(bounds.max[0] - bounds.min[0]).toBeCloseTo(MIXER_HIT_DIMENSIONS.width, 6)
      expect(bounds.max[2] - bounds.min[2]).toBeCloseTo(MIXER_HIT_DIMENSIONS.depth, 6)
      expect(bounds.min[1]).toBeCloseTo(0, 6)
      expect(bounds.max[1]).toBeCloseTo(MIXER_HIT_DIMENSIONS.height, 6)
      expect(MIXER_HIT_DIMENSIONS.width).toBeLessThanOrEqual(1.4)
      expect(MIXER_HIT_DIMENSIONS.depth).toBeLessThanOrEqual(1.4)
      expect(MIXER_HIT_DIMENSIONS.height).toBeLessThanOrEqual(1.85)
      // The station anchor sits inside its own hit box.
      expect(rayHitBox(ANCHORS[`mixer-${slot}`], [0, 1, 0], box)).toBe(0)
    }
    // Adjacent stations keep a clear gap (nearest pair is 1.7 apart in z).
    for (let i = 0; i < mixerBoxes.length; i++) {
      for (let j = i + 1; j < mixerBoxes.length; j++) {
        expect(aabbGap(mixerBoxes[i], mixerBoxes[j])).toBeGreaterThanOrEqual(0.3)
      }
    }
  })

  it("never overlaps hit boxes of different hotspots", () => {
    for (let i = 0; i < REAL_HIT_BOXES.length; i++) {
      for (let j = i + 1; j < REAL_HIT_BOXES.length; j++) {
        const a = REAL_HIT_BOXES[i]
        const b = REAL_HIT_BOXES[j]
        if (a.id === b.id) continue
        expect(
          aabbGap(a, b),
          `${a.id} overlaps ${b.id}`
        ).toBeGreaterThan(0)
      }
    }
  })

  it("places each shelf bay volume on its own bay plane (2.4 × 1.8, thin)", () => {
    for (const bay of SHELF_BAYS) {
      const box = hitBoxesFor(bay.id)[0]
      const bounds = hitBoxWorldBounds(box)
      const center = hitBoxWorldCenter(box)
      // Bay plane sits just in front of the containers (x = −4.5).
      expect(center[0]).toBeCloseTo(-4.5, 6)
      expect(center[1]).toBeCloseTo(bay.center[1], 6)
      expect(center[2]).toBeCloseTo(bay.center[2], 6)
      expect(bounds.max[2] - bounds.min[2]).toBeCloseTo(2.4, 6)
      expect(bounds.max[1] - bounds.min[1]).toBeCloseTo(1.8, 6)
      expect(bounds.max[0] - bounds.min[0]).toBeCloseTo(SHELF_BAY_HIT_BOX.half[2] * 2, 6)
    }
  })

  it("wraps the chest, market stall + SELL table, board, banner footprints", () => {
    const chest = hitBoxWorldBounds(hitBoxesFor("chest")[0])
    // chest.glb is 1.3 × 0.81 × 0.85 on the floor → fully inside.
    expect(chest.min[0]).toBeLessThanOrEqual(CHEST.ground[0] - 0.65)
    expect(chest.max[0]).toBeGreaterThanOrEqual(CHEST.ground[0] + 0.65)
    expect(chest.min[1]).toBeLessThanOrEqual(0)
    expect(chest.max[1]).toBeGreaterThanOrEqual(0.81)
    expect(chest.min[2]).toBeLessThanOrEqual(CHEST.ground[2] - 0.425)
    expect(chest.max[2]).toBeGreaterThanOrEqual(CHEST.ground[2] + 0.425)
    expect(CHEST_HIT_BOX.half[1]).toBeGreaterThan(0.4)

    const marketBoxes = hitBoxesFor("market")
    expect(marketBoxes).toHaveLength(2)
    const stall = hitBoxWorldBounds(marketBoxes[0])
    // market_stall.glb is 2.8 × 2.495 × 1.826 at the ground centre.
    expect(stall.min[0]).toBeCloseTo(MARKET_STALL.ground[0] - 1.4, 6)
    expect(stall.max[0]).toBeCloseTo(MARKET_STALL.ground[0] + 1.4, 6)
    expect(stall.min[2]).toBeCloseTo(MARKET_STALL.ground[2] - 0.915, 6)
    expect(stall.max[2]).toBeCloseTo(MARKET_STALL.ground[2] + 0.915, 6)
    expect(stall.max[1]).toBeGreaterThanOrEqual(2.45)
    expect(MARKET_STALL_HIT_BOX.center[2]).toBe(0)

    // SELL table box is rotated with the table and sits beside the stall.
    expect(marketBoxes[1].rotationY).toBeCloseTo(0.24, 6)
    const sell = hitBoxWorldBounds(marketBoxes[1])
    expect(sell.min[1]).toBeCloseTo(0, 6)
    expect(sell.max[1]).toBeGreaterThanOrEqual(1.2)
    expect(aabbGap(marketBoxes[0], marketBoxes[1])).toBeGreaterThan(0.2)
    expect(MARKET_SELL_HIT_BOX.half[0]).toBeCloseTo(0.73, 6)

    const board = hitBoxWorldBounds(hitBoxesFor("discoveries")[0])
    expect(board.min[0]).toBeCloseTo(DISCOVERY_BOARD.center[0] - 1.17, 6)
    expect(board.max[0]).toBeCloseTo(DISCOVERY_BOARD.center[0] + 1.17, 6)
    expect(board.min[1]).toBeCloseTo(DISCOVERY_BOARD.center[1] - 0.95, 6)
    expect(board.max[1]).toBeCloseTo(DISCOVERY_BOARD.center[1] + 0.95, 6)
    expect(board.min[2]).toBeCloseTo(DISCOVERY_BOARD.center[2] - 0.01, 6)
    expect(board.max[2]).toBeCloseTo(DISCOVERY_BOARD.center[2] + 0.25, 6)
    expect(DISCOVERY_BOARD_HIT_BOX.half[2]).toBeCloseTo(0.13, 6)

    // Banner box covers the whole cloth and the carved sign above it.
    const banner = hitBoxWorldBounds(hitBoxesFor("banner")[0])
    expect(banner.min[1]).toBeLessThanOrEqual(WALL_BANNER.center[1] - WALL_BANNER.height / 2)
    expect(banner.max[1]).toBeGreaterThanOrEqual(
      WALL_BANNER.sign.center[1] + WALL_BANNER.sign.height / 2
    )
    expect(banner.min[0]).toBeLessThanOrEqual(WALL_BANNER.center[0] - WALL_BANNER.width / 2)
    expect(banner.max[0]).toBeGreaterThanOrEqual(WALL_BANNER.center[0] + WALL_BANNER.width / 2)
  })
})

// ── Ray math ─────────────────────────────────────────────────────────────────

describe("rayHitBox / firstHitBox — pure ray math", () => {
  const unitBox: RealHitBox = {
    id: "chest",
    center: [0, 0, 0],
    half: [1, 1, 1],
    position: [5, 0, 0],
    rotationY: 0,
  }

  it("returns the entry distance of the closest face", () => {
    // unitBox spans x ∈ [4, 6], y ∈ [−1, 1], z ∈ [−1, 1].
    expect(rayHitBox([0, 0, 0], [1, 0, 0], unitBox)).toBeCloseTo(4, 9)
    expect(rayHitBox([0, 0.5, 0], [1, 0, 0], unitBox)).toBeCloseTo(4, 9)
    expect(rayHitBox([0, 0, 0], [2, 0, 0], unitBox)).toBeCloseTo(2, 9)
  })

  it("returns 0 when the origin is inside and null when the box is behind or missed", () => {
    expect(rayHitBox([5, 0, 0], [1, 0, 0], unitBox)).toBe(0)
    expect(rayHitBox([0, 0, 0], [-1, 0, 0], unitBox)).toBeNull()
    expect(rayHitBox([0, 2, 0], [1, 0, 0], unitBox)).toBeNull()
    expect(rayHitBox([0, 0, 0], [0, 0, 0], unitBox)).toBeNull()
    expect(rayHitBox([Number.NaN, 0, 0], [1, 0, 0], unitBox)).toBeNull()
  })

  it("handles yaw-rotated boxes (SELL table) and picks the nearest of several boxes", () => {
    const sell = hitBoxesFor("market")[1]
    expect(sell.rotationY).not.toBe(0)
    // Straight down onto the table from above its rotated centre.
    const center = hitBoxWorldCenter(sell)
    const down = rayHitBox([center[0], 5, center[2]], [0, -1, 0], sell)
    expect(down).toBeCloseTo(5 - (center[1] + sell.half[1]), 6)
    // A ray from the hub camera to the SELL table hits the market's SELL box.
    const origin: Vec3 = [11.2, 9.6, 12.4]
    const target: Vec3 = [center[0], center[1], center[2]]
    const hit = firstHitBox(origin, sub(target, origin))
    expect(hit?.box).toBe(sell)
  })
})

// ── Anchor rays: desktop, compact, tablet, mobile ────────────────────────────

describe("D2 — hub anchor rays open the matching hotspot", () => {
  const viewports = [
    { label: "desktop 1440×900", width: 1440, height: 900 },
    { label: "desktop 1920×1080 (16:9)", width: 1920, height: 1080 },
    { label: "compact 800×600", width: 800, height: 600 },
    { label: "tablet portrait 768×1024", width: 768, height: 1024 },
    { label: "phone portrait 390×844", width: 390, height: 844 },
  ] as const

  for (const vp of viewports) {
    it(`first hit volume matches every anchor at ${vp.label}`, () => {
      const camera = closedHubCamera(vp.width, vp.height)
      const firstHits: Record<string, string> = {}
      for (const id of HOTSPOT_IDS) {
        const hit = hitAtPoint(camera, ANCHORS[id])
        firstHits[id] = hit ? hit.box.id : "none"
        expect(
          hit?.box.id,
          `${id} anchor opened ${firstHits[id]} at ${vp.label}`
        ).toBe(id)
      }
      expect(Object.keys(firstHits)).toHaveLength(12)
    })
  }

  it("keeps the desktop hub pose untouched (aspect 1.6 ≥ hub reference 1.3)", () => {
    const pose = hubPose(1440, 900)
    expect(pose).toBe(HUB_POSE)
    expect(pose.pos).toEqual(HUB_POSE.pos)
    expect(pose.target).toEqual(HUB_POSE.target)
    expect(REAL_ASPECT_REFERENCE.hub).toBeLessThan(1.6)
  })

  it("regression: mixer-1 / mixer-3 anchor clicks are not stolen by mixer-4 / mixer-3", () => {
    // QA: mixer-1 → "Cauldron 4 (locked)"; mixer-3 → "Cauldron 4".
    const camera = closedHubCamera(1440, 900)
    expect(hitAtPoint(camera, ANCHORS["mixer-1"])?.box.id).toBe("mixer-1")
    expect(hitAtPoint(camera, ANCHORS["mixer-3"])?.box.id).toBe("mixer-3")
    // Mobile touch tap on the owned cauldron (mixer-1 anchor): the projected
    // anchor pixel opens mixer-1 (DOM plates stay the large touch targets).
    const mobile = closedHubCamera(390, 844)
    const px = project(mobile, ANCHORS["mixer-1"], 390, 844)
    expect(hitAtPixel(mobile, px.x, px.y, 390, 844)?.box.id).toBe("mixer-1")
    // Desktop: the anchor pixel of every mixer opens that mixer.
    for (const slot of [1, 2, 3, 4] as const) {
      const p = project(camera, ANCHORS[`mixer-${slot}`], 1440, 900)
      expect(hitAtPixel(camera, p.x, p.y, 1440, 900)?.box.id).toBe(`mixer-${slot}`)
    }
    // Note: the mixer-1 anchor sits ~9 px above Mixer 4's cauldron top rim in
    // the hub view, so points clearly BELOW it legitimately belong to Mixer 4
    // (and its hit volume matches that visual silhouette).
  })
})

// ── Direct 3D clicks on the shelf bays ───────────────────────────────────────

describe("D2 — shelf bay clicks never fall through to a cauldron", () => {
  const W = 1440
  const H = 900

  it("regression: 8 px below the Shelf 1 plate still opens Shelf 1 (not Cauldron 3)", () => {
    const camera = closedHubCamera(W, H)
    for (const id of SHELF_BAYS.map((bay) => bay.id)) {
      const anchor = project(camera, ANCHORS[id], W, H)
      for (const dx of [-40, -20, 0, 20, 40]) {
        for (const dy of [0, 8, 16, 24, 32]) {
          const hit = hitAtPixel(camera, anchor.x + dx, anchor.y + dy, W, H)
          expect(
            hit?.box.id,
            `${id} pixel offset (${dx}, +${dy}) opened ${hit?.box.id ?? "nothing"}`
          ).toBe(id)
        }
      }
    }
  })

  it("clicks on every shelf container (slot 1–40) and its tag lift open the owning bay", () => {
    const camera = closedHubCamera(W, H)
    for (const bay of SHELF_BAYS) {
      for (let index = 0; index < 10; index++) {
        const slotIndex = bay.firstSlot + index
        const base = slotWorldPosition(slotIndex)
        expect(base).not.toBeNull()
        for (const lift of [0, 0.34]) {
          const point: Vec3 = [base![0], base![1] + lift, base![2]]
          const hit = hitAtPoint(camera, point)
          expect(
            hit?.box.id,
            `slot ${slotIndex} (lift ${lift}) opened ${hit?.box.id ?? "nothing"}`
          ).toBe(bay.id)
        }
      }
    }
  })

  it("clicks across each bay's interior open that bay (4 × 5 grid per bay)", () => {
    const camera = closedHubCamera(W, H)
    for (const bay of SHELF_BAYS) {
      for (const dz of [-1.0, -0.5, 0, 0.5, 1.0]) {
        for (const dy of [-0.7, -0.35, 0, 0.35, 0.7]) {
          const point: Vec3 = [-4.5, bay.center[1] + dy, bay.center[2] + dz]
          const hit = hitAtPoint(camera, point)
          expect(
            hit?.box.id,
            `${bay.id} interior (${dy}, ${dz}) opened ${hit?.box.id ?? "nothing"}`
          ).toBe(bay.id)
        }
      }
    }
  })

  it("mobile hub taps on shelf anchors and shelf containers open the matching bay", () => {
    const camera = closedHubCamera(390, 844)
    for (const bay of SHELF_BAYS) {
      expect(hitAtPoint(camera, ANCHORS[bay.id])?.box.id).toBe(bay.id)
      const slot = slotWorldPosition(bay.firstSlot + 4)
      expect(hitAtPoint(camera, slot!)?.box.id).toBe(bay.id)
    }
  })
})

// ── Other stations: market, chest, board, banner ─────────────────────────────

describe("D2 — market, chest, board and banner clicks open their own station", () => {
  const W = 1440
  const H = 900

  it("BUY display vessels (0–9) and SELL table vessels (0–7) open the market", () => {
    const camera = closedHubCamera(W, H)
    const buy = marketBuyItemWorldPositions(MARKET_BUY_MAX)
    const sell = marketSellItemWorldPositions(MARKET_SELL_MAX)
    expect(buy).toHaveLength(10)
    expect(sell).toHaveLength(8)
    for (const point of buy) {
      expect(hitAtPoint(camera, point)?.box.id).toBe("market")
    }
    for (const point of sell) {
      expect(hitAtPoint(camera, point)?.box.id).toBe("market")
    }
    expect(hitAtPoint(camera, ANCHORS.market)?.box.id).toBe("market")
    expect(hitAtPoint(camera, MARKET_STALL.dropZone)?.box.id).toBe("market")
  })

  it("chest anchor and body corners open the chest", () => {
    const camera = closedHubCamera(W, H)
    const [gx, , gz] = CHEST.ground
    const points: Vec3[] = [
      ANCHORS.chest,
      [gx, 0.25, gz],
      [gx - 0.6, 0.45, gz],
      [gx + 0.6, 0.45, gz],
      [gx, 0.75, gz + 0.3],
    ]
    for (const point of points) {
      expect(hitAtPoint(camera, point)?.box.id).toBe("chest")
    }
  })

  it("discovery board centre and all 7 pinned notes open discoveries", () => {
    const camera = closedHubCamera(W, H)
    expect(hitAtPoint(camera, DISCOVERY_BOARD.center)?.box.id).toBe("discoveries")
    const placements = realBoardNoteLayout(7)
    expect(placements).toHaveLength(7)
    for (const placement of placements) {
      const note: Vec3 = [
        DISCOVERY_BOARD.center[0] + placement.x,
        DISCOVERY_BOARD.center[1] + placement.y,
        DISCOVERY_BOARD.center[2] + 0.078 + placement.index * 0.002,
      ]
      const tag: Vec3 = [note[0], note[1] + REAL_NOTE_SIZE.height / 2 + 0.07, note[2]]
      expect(hitAtPoint(camera, note)?.box.id).toBe("discoveries")
      expect(hitAtPoint(camera, tag)?.box.id).toBe("discoveries")
    }
  })

  it("banner cloth corners, centre and carved sign open the banner", () => {
    const camera = closedHubCamera(W, H)
    const [bx, by, bz] = WALL_BANNER.center
    const halfW = WALL_BANNER.width / 2
    const halfH = WALL_BANNER.height / 2
    const [sx, sy, sz] = WALL_BANNER.sign.center
    const points: Vec3[] = [
      ANCHORS.banner,
      [bx - halfW + 0.05, by, bz],
      [bx + halfW - 0.05, by, bz],
      [bx, by - halfH + 0.05, bz],
      [bx, by + halfH - 0.05, bz],
      WALL_BANNER.sign.center,
      [sx, sy + WALL_BANNER.sign.height / 2 - 0.03, sz],
    ]
    for (const point of points) {
      expect(hitAtPoint(camera, point)?.box.id).toBe("banner")
    }
  })
})
