import * as THREE from "three"
import { describe, expect, it } from "vitest"

import {
  DROP_ZONE_ANCHORS,
  SHELF_BANK,
  type DropTargetId,
} from "@/three/anchors"
import { HUB_POSE } from "@/three/cameraPoses"
import { mixerResultAnchor } from "@/three/hearthLayout"
import { BAY_CONTAINER_Z } from "@/three/props/ShelfBay"
import { bankBayPosition, slotPosition } from "@/lib/container"
import { projectAnchorToScreen } from "@/three/useProjectedAnchors"
import {
  GHOST_EDGE_MARGIN_PX,
  GHOST_SIZE_PX,
  SHELF_CONTAINER_Z,
  ghostPosition,
  resultWorldPosition,
  slotWorldPosition,
  stagePointFromClient,
} from "./dragGeometry"

/** World position computed through the real ShelfBank→ShelfBay→Container transform chain. */
function sceneWorldSlot(slotIndex: number): [number, number, number] {
  const slot = slotPosition(slotIndex)!
  const bayPos = bankBayPosition(slot.cell.section)!
  const bank = new THREE.Object3D()
  bank.position.set(
    SHELF_BANK.groupPosition[0],
    SHELF_BANK.groupPosition[1],
    SHELF_BANK.groupPosition[2]
  )
  bank.rotation.set(0, Math.PI / 2, 0)
  const bay = new THREE.Object3D()
  bay.position.set(bayPos.x, bayPos.y, 0)
  const container = new THREE.Object3D()
  container.position.set(slot.x, slot.y, BAY_CONTAINER_Z)
  bank.add(bay)
  bay.add(container)
  bank.updateMatrixWorld(true)
  const out = new THREE.Vector3()
  container.getWorldPosition(out)
  return [out.x, out.y, out.z]
}

function hubCamera(width = 1344, height = 768): THREE.PerspectiveCamera {
  const camera = new THREE.PerspectiveCamera(32, width / height, 0.1, 60)
  camera.position.set(HUB_POSE.pos[0], HUB_POSE.pos[1], HUB_POSE.pos[2])
  camera.lookAt(HUB_POSE.target[0], HUB_POSE.target[1], HUB_POSE.target[2])
  camera.updateProjectionMatrix()
  camera.updateMatrixWorld()
  return camera
}

describe("dragGeometry — shelf slot world positions", () => {
  it("pins the container z offset to ShelfBay.BAY_CONTAINER_Z", () => {
    expect(SHELF_CONTAINER_Z).toBe(BAY_CONTAINER_Z)
  })

  it("matches the ShelfBank transform chain for every section incl. legacy bays", () => {
    for (const slotIndex of [1, 2, 5, 6, 10, 11, 20, 21, 30, 34, 40]) {
      const geometry = slotWorldPosition(slotIndex)!
      const scene = sceneWorldSlot(slotIndex)
      expect(geometry[0]).toBeCloseTo(scene[0], 8)
      expect(geometry[1]).toBeCloseTo(scene[1], 8)
      expect(geometry[2]).toBeCloseTo(scene[2], 8)
    }
  })

  it("pins slot 1 and slot 10 (S1 near-bottom bay: top-left → bottom-right grooves)", () => {
    const first = slotWorldPosition(1)!
    const last = slotWorldPosition(10)!
    expect(first[0]).toBeCloseTo(-4.58, 9)
    expect(first[1]).toBeCloseTo(1.61, 9)
    expect(first[2]).toBeCloseTo(1.56, 9)
    expect(last[0]).toBeCloseTo(-4.58, 9)
    expect(last[1]).toBeCloseTo(0.99, 9)
    expect(last[2]).toBeCloseTo(-0.24, 9)
    // Row 0 sits above row 1; col 0 is nearest to the room front (+Z).
    expect(slotWorldPosition(1)![1]).toBeGreaterThan(slotWorldPosition(6)![1])
    expect(slotWorldPosition(1)![2]).toBeGreaterThan(slotWorldPosition(5)![2])
    // S2 lives in the far-bottom bay (z far more negative than S1).
    expect(slotWorldPosition(11)![2]).toBeLessThan(slotWorldPosition(1)![2])
    // S3 lives in the top-far bay (higher than S2).
    expect(slotWorldPosition(21)![1]).toBeGreaterThan(slotWorldPosition(11)![1])
  })

  it("returns null for invalid slot indices", () => {
    expect(slotWorldPosition(0)).toBeNull()
    expect(slotWorldPosition(-3)).toBeNull()
    expect(slotWorldPosition(1.5)).toBeNull()
    expect(slotWorldPosition(Number.NaN)).toBeNull()
  })
})

describe("dragGeometry — result + projection", () => {
  it("places ready results at mixerResultAnchor and clamps invalid slots", () => {
    for (const slot of [1, 2, 3, 4] as const) {
      expect(resultWorldPosition(slot)).toBe(mixerResultAnchor(slot))
    }
    expect(resultWorldPosition(99)).toBe(mixerResultAnchor(1))
    expect(resultWorldPosition(0)).toBe(mixerResultAnchor(1))
  })

  it("projects every slot/result/zone anchor on-screen in the desktop hub pose", () => {
    const camera = hubCamera()
    const width = 1344
    const height = 768
    const slotPoints = [1, 5, 6, 10, 11, 20, 21, 30].map((index) =>
      projectAnchorToScreen(slotWorldPosition(index)!, camera, width, height)
    )
    const resultPoints = ([1, 2, 3, 4] as const).map((slot) =>
      projectAnchorToScreen(resultWorldPosition(slot), camera, width, height)
    )
    const zonePoints = (Object.keys(DROP_ZONE_ANCHORS) as DropTargetId[]).map(
      (id) =>
        projectAnchorToScreen(DROP_ZONE_ANCHORS[id], camera, width, height)
    )
    for (const point of [...slotPoints, ...resultPoints, ...zonePoints]) {
      expect(point.visible).toBe(true)
      expect(point.onScreen).toBe(true)
      expect(point.x).toBeGreaterThan(0)
      expect(point.x).toBeLessThan(width)
      expect(point.y).toBeGreaterThan(0)
      expect(point.y).toBeLessThan(height)
    }

    // Shelves project to the left, mixers around the centre, stall to the right.
    const shelves = projectAnchorToScreen(
      DROP_ZONE_ANCHORS.shelves,
      camera,
      width,
      height
    )
    const stall = projectAnchorToScreen(
      DROP_ZONE_ANCHORS.stall,
      camera,
      width,
      height
    )
    expect(shelves.x).toBeLessThan(width * 0.4)
    expect(stall.x).toBeGreaterThan(width * 0.6)
    // Distinct containers never share a chip anchor.
    const slot1 = projectAnchorToScreen(
      slotWorldPosition(1)!,
      camera,
      width,
      height
    )
    const slot2 = projectAnchorToScreen(
      slotWorldPosition(2)!,
      camera,
      width,
      height
    )
    expect(Math.hypot(slot1.x - slot2.x, slot1.y - slot2.y)).toBeGreaterThan(4)
    // Ready results float above their mixer drop anchors.
    for (const slot of [1, 2, 3, 4] as const) {
      const result = projectAnchorToScreen(
        resultWorldPosition(slot),
        camera,
        width,
        height
      )
      const zone = projectAnchorToScreen(
        DROP_ZONE_ANCHORS[`mixer-${slot}` as DropTargetId],
        camera,
        width,
        height
      )
      expect(result.y).toBeLessThan(zone.y)
    }
  })
})

describe("dragGeometry — cursor coordinates and ghost placement", () => {
  it("converts client coordinates into stage-relative CSS px", () => {
    expect(stagePointFromClient(150, 220, { left: 40, top: 20 })).toEqual({
      x: 110,
      y: 200,
    })
    expect(stagePointFromClient(150, 220, null)).toEqual({ x: 150, y: 220 })
    expect(stagePointFromClient(150, 220, { left: 0, top: 0 })).toEqual({
      x: 150,
      y: 220,
    })
    expect(stagePointFromClient(Number.NaN, 10, null)).toBeNull()
    expect(stagePointFromClient(10, Number.POSITIVE_INFINITY, null)).toBeNull()
  })

  it("ghost follows below-right for mouse and floats above the finger for touch", () => {
    const viewport = { width: 1000, height: 700 }
    expect(ghostPosition(200, 300, false, viewport)).toEqual({
      left: 216,
      top: 316,
    })
    expect(ghostPosition(200, 300, true, viewport)).toEqual({
      left: 200 - GHOST_SIZE_PX.width / 2,
      top: 300 - GHOST_SIZE_PX.height - 20,
    })
  })

  it("clamps the ghost inside the viewport with an 8 px margin", () => {
    const viewport = { width: 400, height: 500 }
    const bottomRight = ghostPosition(399, 499, false, viewport)
    expect(bottomRight.left).toBe(
      400 - GHOST_SIZE_PX.width - GHOST_EDGE_MARGIN_PX
    )
    expect(bottomRight.top).toBe(
      500 - GHOST_SIZE_PX.height - GHOST_EDGE_MARGIN_PX
    )
    const topLeft = ghostPosition(-50, -50, false, viewport)
    expect(topLeft).toEqual({
      left: GHOST_EDGE_MARGIN_PX,
      top: GHOST_EDGE_MARGIN_PX,
    })
    const touchTop = ghostPosition(4, 10, true, viewport)
    expect(touchTop.left).toBe(GHOST_EDGE_MARGIN_PX)
    expect(touchTop.top).toBe(GHOST_EDGE_MARGIN_PX)
    const touchRight = ghostPosition(395, 200, true, viewport)
    expect(touchRight.left).toBe(
      400 - GHOST_SIZE_PX.width - GHOST_EDGE_MARGIN_PX
    )
  })

  it("handles a degenerate viewport without producing NaN", () => {
    const point = ghostPosition(120, 80, false, { width: 0, height: 0 })
    expect(point).toEqual({ left: 136, top: 96 })
    expect(
      Number.isFinite(
        ghostPosition(Number.NaN, Number.NaN, true, { width: 0, height: 0 })
          .left
      )
    ).toBe(true)
  })
})
