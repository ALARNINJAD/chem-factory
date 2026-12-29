import { describe, expect, it } from "vitest"

import {
  ANCHORS,
  CHEST,
  DISCOVERY_BOARD,
  SHELF_BANK,
  WALL_BANNER,
} from "@/three/anchors"
import { slotWorldPosition } from "@/three/interaction/dragGeometry"
import {
  REAL_NOTE_SIZE,
  realBoardNoteLayout,
} from "@/three/real/realLayout"
import { bankBayPosition } from "@/lib/container"
import {
  BANNER_POPOVER_DROP_Y,
  BANNER_POPOVER_FORWARD_Z,
  CHEST_POPOVER_OFFSET,
  DISCOVERY_NOTE_Z,
  DISCOVERY_TAG_GAP_Y,
  SLOT_CONTAINER_HALF_HEIGHT,
  SLOT_OUTER_COLUMN_NUDGE,
  SLOT_POPOVER_LIFT_Y,
  SLOT_TAG_LIFT_Y,
  bannerPopoverAnchor,
  chestPopoverAnchor,
  discoveryBoardAnchor,
  discoveryNoteCenter,
  discoveryNoteTagAnchor,
  shelfSectionAnchor,
  slotPopoverAnchor,
  slotTagAnchor,
} from "./worldAnchors"

describe("shelf slot anchors", () => {
  it("sit the tag just above the container rim (+0.24) and the popover at +0.18", () => {
    // Slot 3 is a middle column (col 2): no horizontal nudge.
    const base = slotWorldPosition(3)!
    expect(base).not.toBeNull()
    expect(slotTagAnchor(3)).toEqual([base[0], base[1] + 0.24, base[2]])
    expect(slotPopoverAnchor(3)).toEqual([base[0], base[1] + 0.18, base[2]])
    expect(SLOT_TAG_LIFT_Y).toBe(0.24)
    expect(SLOT_POPOVER_LIFT_Y).toBe(0.18)

    // The rendered container is ~0.42 tall with its centre at the slot world
    // position, so its rim is +0.21: the tag anchor is 3 cm above the rim
    // (no longer floating 0.13 world ≈ 40–55 px above it), and the popover
    // anchor sits at the vessel mouth just below the rim.
    expect(SLOT_CONTAINER_HALF_HEIGHT).toBe(0.21)
    expect(SLOT_TAG_LIFT_Y - SLOT_CONTAINER_HALF_HEIGHT).toBeCloseTo(0.03, 6)
    expect(SLOT_TAG_LIFT_Y - SLOT_CONTAINER_HALF_HEIGHT).toBeGreaterThan(0)
    expect(SLOT_POPOVER_LIFT_Y).toBeLessThan(SLOT_CONTAINER_HALF_HEIGHT)
    expect(SLOT_POPOVER_LIFT_Y).toBeGreaterThan(0.15)
  })

  it("nudges the outer columns (0 and 4) inward toward the bay centre along world Z", () => {
    expect(SLOT_OUTER_COLUMN_NUDGE).toBe(0.08)
    // Col 0 (slots 1, 6, 11, …) sits at bay-centre z + 0.9 → moves −Z.
    for (const slotIndex of [1, 6, 11, 31]) {
      const base = slotWorldPosition(slotIndex)!
      expect(slotTagAnchor(slotIndex)).toEqual([
        base[0],
        base[1] + SLOT_TAG_LIFT_Y,
        base[2] - SLOT_OUTER_COLUMN_NUDGE,
      ])
      expect(slotPopoverAnchor(slotIndex)).toEqual([
        base[0],
        base[1] + SLOT_POPOVER_LIFT_Y,
        base[2] - SLOT_OUTER_COLUMN_NUDGE,
      ])
    }
    // Col 4 (slots 5, 10, 35, …) sits at bay-centre z − 0.9 → moves +Z.
    for (const slotIndex of [5, 10, 35]) {
      const base = slotWorldPosition(slotIndex)!
      expect(slotTagAnchor(slotIndex)).toEqual([
        base[0],
        base[1] + SLOT_TAG_LIFT_Y,
        base[2] + SLOT_OUTER_COLUMN_NUDGE,
      ])
      expect(slotPopoverAnchor(slotIndex)).toEqual([
        base[0],
        base[1] + SLOT_POPOVER_LIFT_Y,
        base[2] + SLOT_OUTER_COLUMN_NUDGE,
      ])
    }
    // Middle columns (1–3) stay directly above their containers.
    for (const slotIndex of [2, 3, 4, 7, 8, 9]) {
      const base = slotWorldPosition(slotIndex)!
      expect(slotTagAnchor(slotIndex)![2]).toBe(base[2])
      expect(slotPopoverAnchor(slotIndex)![2]).toBe(base[2])
    }
  })

  it("return null for invalid slot indices", () => {
    for (const bad of [0, -1, 1.5, Number.NaN]) {
      expect(slotTagAnchor(bad)).toBeNull()
      expect(slotPopoverAnchor(bad)).toBeNull()
    }
  })
})

describe("shelf section anchors", () => {
  it("use the SHELF_BAYS / ANCHORS centre for sections 1–4", () => {
    expect(shelfSectionAnchor(1)).toEqual(ANCHORS["shelf-1"])
    expect(shelfSectionAnchor(2)).toEqual(ANCHORS["shelf-2"])
    expect(shelfSectionAnchor(3)).toEqual(ANCHORS["shelf-3"])
    // Shelf 4 is the functional top-near bay (slots 31–40), not a decor nook.
    expect(shelfSectionAnchor(4)).toEqual(ANCHORS["shelf-4"])
    expect(shelfSectionAnchor(4)).toEqual([-4.6, 3.22, 0.66])
  })

  it("use the bank transform for legacy sections ≥ 5", () => {
    for (const section of [5, 6]) {
      const bay = bankBayPosition(section)!
      const [gx, gy, gz] = SHELF_BANK.groupPosition
      const anchor = shelfSectionAnchor(section)!
      expect(anchor[0]).toBeCloseTo(gx + 0.02, 6)
      expect(anchor[1]).toBeCloseTo(gy + bay.y, 6)
      expect(anchor[2]).toBeCloseTo(gz - bay.x, 6)
    }
    expect(shelfSectionAnchor(0)).toBeNull()
    expect(shelfSectionAnchor(2.5)).toBeNull()
  })

  it("place slots 31–40 in the top-near Shelf 4 bay around ANCHORS['shelf-4']", () => {
    const [cx, cy, cz] = ANCHORS["shelf-4"]
    const seen = new Set<string>()
    for (let slotIndex = 31; slotIndex <= 40; slotIndex++) {
      const tag = slotTagAnchor(slotIndex)!
      expect(tag).not.toBeNull()
      expect(Math.abs(tag[0] - cx)).toBeLessThan(0.1)
      expect(Math.abs(tag[1] - (cy + SLOT_TAG_LIFT_Y))).toBeLessThan(0.35)
      expect(Math.abs(tag[2] - cz)).toBeLessThan(0.95)
      seen.add(`${tag[0].toFixed(2)}:${tag[1].toFixed(2)}:${tag[2].toFixed(2)}`)
    }
    expect(seen.size).toBe(10)
  })
})

describe("chest and banner anchors", () => {
  it("place the chest popover above / in front of CHEST.anchor", () => {
    expect(chestPopoverAnchor()).toEqual([
      CHEST.anchor[0] + CHEST_POPOVER_OFFSET[0],
      CHEST.anchor[1] + CHEST_POPOVER_OFFSET[1],
      CHEST.anchor[2] + CHEST_POPOVER_OFFSET[2],
    ])
    // [3.4, 0.95, 2.85]
    expect(chestPopoverAnchor()).toEqual([3.4, 0.95, 2.85])
  })

  it("place the banner popover below the banner centre on the lower cloth, just in front of it", () => {
    expect(bannerPopoverAnchor()).toEqual([
      WALL_BANNER.center[0],
      WALL_BANNER.center[1] - BANNER_POPOVER_DROP_Y,
      WALL_BANNER.center[2] + BANNER_POPOVER_FORWARD_Z,
    ])
    // y = 2.35 stays inside the tight banner close-up on every viewport;
    // z = −3.85 sits just in front of the cloth plane (z −3.9).
    expect(bannerPopoverAnchor()).toEqual([-1.2, 2.35, -3.85])
  })
})

describe("discovery note anchors", () => {
  it("match the RealDiscoveryBoard placement: board centre + layout xy + z 0.078 + 0.002·index", () => {
    const [single] = realBoardNoteLayout(1)
    expect(single.x).toBe(0)
    expect(single.y).toBe(0.06)
    expect(discoveryNoteCenter(single)).toEqual([
      DISCOVERY_BOARD.center[0],
      2.4 + 0.06,
      DISCOVERY_BOARD.center[2] + DISCOVERY_NOTE_Z,
    ])
    expect(DISCOVERY_NOTE_Z).toBe(0.078)

    // 7 notes → two rows (4 top, 3 bottom); note 5 is the first of row 2.
    const placements = realBoardNoteLayout(7)
    expect(placements).toHaveLength(7)
    const fifth = placements[5]
    const center = discoveryNoteCenter(fifth)
    expect(center[0]).toBeCloseTo(DISCOVERY_BOARD.center[0] + fifth.x, 6)
    expect(center[1]).toBeCloseTo(2.4 - 0.3, 6)
    expect(center[2]).toBeCloseTo(DISCOVERY_BOARD.center[2] + 0.078 + 5 * 0.002, 6)
  })

  it("lift the tag anchor above the note card by half its height + gap", () => {
    const [single] = realBoardNoteLayout(1)
    const center = discoveryNoteCenter(single)
    const tag = discoveryNoteTagAnchor(single)
    expect(tag[0]).toBeCloseTo(center[0], 6)
    expect(tag[1]).toBeCloseTo(
      center[1] + REAL_NOTE_SIZE.height / 2 + DISCOVERY_TAG_GAP_Y,
      6
    )
    expect(tag[2]).toBeCloseTo(center[2], 6)
    // 2.46 + 0.21 + 0.07 = 2.74
    expect(tag[1]).toBeCloseTo(2.74, 6)
  })

  it("anchor the empty-board cluster at the board centre", () => {
    expect(discoveryBoardAnchor()).toEqual(DISCOVERY_BOARD.center)
    expect(discoveryBoardAnchor()).toEqual(ANCHORS.discoveries)
  })
})
