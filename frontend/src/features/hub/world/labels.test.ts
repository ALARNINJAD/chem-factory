import { describe, expect, it } from "vitest"

import type { DiscoveryEntry } from "@/lib/discoveries"
import {
  anEmptySlotItem,
  makeInventoryExport,
  makeSlotItem,
  makeSlots,
} from "@/test/factories"
import {
  buildShelfPoints,
  buildShelfSlots,
  makeEmptySlot,
  slotPopoverPointId,
  slotTagPointId,
  SHELF_CENTER_POINT,
} from "./inventoryModel"
import {
  discoverySoldCopy,
  discoveryTagAriaLabel,
  discoveryTypeLabel,
  materialPrice,
  shelfLockedAriaLabel,
  shelfUnlockAriaLabel,
  slotAmountCaption,
  slotTagAriaLabel,
} from "./labels"
import {
  shelfSectionAnchor,
  slotPopoverAnchor,
  slotTagAnchor,
} from "./worldAnchors"

function entry(overrides: Partial<DiscoveryEntry> = {}): DiscoveryEntry {
  return {
    materialId: 201,
    name: "Sunlit Tonic",
    type: "liquid",
    logo: null,
    favorite: false,
    soldCount: 0,
    seenAt: 1000,
    lastSeenAt: 1000,
    order: 1,
    ...overrides,
  }
}

describe("slot labels", () => {
  it("builds the accessible name for filled slots: name, amount, price, flags", () => {
    const slot = makeSlotItem({
      slot_index: 3,
      material_name: "Glowmoss",
      amount: 4,
      material_price: 25,
    })
    expect(slotTagAriaLabel(slot)).toBe("Slot 3, Glowmoss, 4 stored, price 25 coins")

    expect(
      slotTagAriaLabel(
        makeSlotItem({
          slot_index: 3,
          material_name: "Glowmoss",
          amount: 4,
          material_price: 25,
          favorite: true,
        })
      )
    ).toBe("Slot 3, Glowmoss, 4 stored, price 25 coins, favorite")

    expect(
      slotTagAriaLabel(
        makeSlotItem({
          slot_index: 1,
          amount: 25,
          capacity: 10,
          material_price: 0,
        })
      )
    ).toBe("Slot 1, Glowing Dust, 25 stored, overfull")
  })

  it("omits the price when material_price is missing, zero or invalid", () => {
    const slot = makeSlotItem({
      slot_index: 2,
      material_name: "Dust",
      amount: 1,
      material_price: 0,
    })
    expect(slotTagAriaLabel(slot)).toBe("Slot 2, Dust, 1 stored")
    expect(
      slotTagAriaLabel({
        ...slot,
        material_price: undefined as unknown as number,
      })
    ).toBe("Slot 2, Dust, 1 stored")
    expect(materialPrice({ ...slot, material_price: Number.NaN })).toBe(0)
    expect(materialPrice({ ...slot, material_price: 40 })).toBe(40)
  })

  it("labels empty slots `Slot N: empty` and captions ×amount", () => {
    expect(slotTagAriaLabel(anEmptySlotItem({ slot_index: 7 }))).toBe(
      "Slot 7: empty"
    )
    expect(slotAmountCaption({ amount: 4 })).toBe("×4")
    expect(slotAmountCaption({ amount: 0 })).toBe("×0")
    expect(slotAmountCaption({ amount: 1234 })).toBe("×1,234")
  })

  it("labels shelf unlock / locked tags with grouped coins", () => {
    expect(shelfUnlockAriaLabel(2, 300)).toBe("Unlock Shelf 2 for 300 coins")
    expect(shelfUnlockAriaLabel(2, 1200)).toBe("Unlock Shelf 2 for 1,200 coins")
    expect(shelfUnlockAriaLabel(2, null)).toBe("Unlock Shelf 2")
    expect(shelfLockedAriaLabel(3, 600)).toBe("Shelf 3 locked, 600 coins")
    expect(shelfLockedAriaLabel(3, null)).toBe("Shelf 3 locked")
  })
})

describe("discovery labels", () => {
  it("maps discovery types to their display labels", () => {
    expect(discoveryTypeLabel("solid")).toBe("Solid")
    expect(discoveryTypeLabel("liquid")).toBe("Liquid")
    expect(discoveryTypeLabel("gas")).toBe("Gas")
    expect(discoveryTypeLabel("")).toBe("Material")
  })

  it("formats the sold copy only for positive counts", () => {
    expect(discoverySoldCopy(0)).toBeNull()
    expect(discoverySoldCopy(-2)).toBeNull()
    expect(discoverySoldCopy(1)).toBe("Sold 1 time")
    expect(discoverySoldCopy(3)).toBe("Sold 3 times")
    expect(discoverySoldCopy(1200)).toBe("Sold 1,200 times")
  })

  it("builds the note tag accessible name", () => {
    expect(discoveryTagAriaLabel(entry())).toBe("Sunlit Tonic, Liquid")
    expect(
      discoveryTagAriaLabel(entry({ soldCount: 3, favorite: true, type: "gas" }))
    ).toBe("Sunlit Tonic, Gas, Sold 3 times, favorite")
    expect(discoveryTagAriaLabel(entry({ type: "" }))).toBe(
      "Sunlit Tonic, Material"
    )
  })
})

describe("inventory model", () => {
  it("returns the 10 physical slots of a section in ascending slot_index order", () => {
    const empty = buildShelfSlots(null, 2)
    expect(empty.map((view) => view.slotIndex)).toEqual([
      11, 12, 13, 14, 15, 16, 17, 18, 19, 20,
    ])
    expect(empty.every((view) => !view.filled)).toBe(true)
    expect(empty[0].slot.slot_index).toBe(11)
    expect(empty[0].slot.material_id).toBeNull()
    expect(makeEmptySlot(5).slot_index).toBe(5)

    // Payload rows in arbitrary order; rows from other sections are ignored.
    const inventory = makeInventoryExport({
      slots: [
        ...makeSlots(10, 2),
        makeSlotItem({ slot_index: 17, material_name: "Moon Salt", amount: 3 }),
        anEmptySlotItem({ slot_index: 12 }),
        makeSlotItem({ slot_index: 11, material_name: "Ember Root", amount: 6 }),
      ],
      slots_total: 20,
    })
    const shelf2 = buildShelfSlots(inventory, 2)
    expect(shelf2.map((view) => view.slotIndex)).toEqual([
      11, 12, 13, 14, 15, 16, 17, 18, 19, 20,
    ])
    expect(shelf2[0]).toMatchObject({ slotIndex: 11, filled: true })
    expect(shelf2[0].slot.material_name).toBe("Ember Root")
    expect(shelf2[1]).toMatchObject({ slotIndex: 12, filled: false })
    expect(shelf2[6]).toMatchObject({ slotIndex: 17, filled: true })
    expect(shelf2[6].slot.material_name).toBe("Moon Salt")
    expect(shelf2[9]).toMatchObject({ slotIndex: 20, filled: false })
  })

  it("returns no slots for invalid sections", () => {
    expect(buildShelfSlots(makeInventoryExport(), 0)).toEqual([])
    expect(buildShelfSlots(makeInventoryExport(), 1.5)).toEqual([])
  })

  it("tracks tag / popover anchors per slot plus the section centre point", () => {
    const points = buildShelfPoints(2)
    expect(points[SHELF_CENTER_POINT]).toEqual(shelfSectionAnchor(2))
    expect(Object.keys(points).sort()).toEqual(
      [
        SHELF_CENTER_POINT,
        ...Array.from({ length: 10 }, (_, i) => slotTagPointId(11 + i)),
        ...Array.from({ length: 10 }, (_, i) => slotPopoverPointId(11 + i)),
      ].sort()
    )
    expect(points[slotTagPointId(14)]).toEqual(slotTagAnchor(14))
    expect(points[slotPopoverPointId(14)]).toEqual(slotPopoverAnchor(14))
    expect(slotTagPointId(4)).toBe("tag:4")
    expect(slotPopoverPointId(4)).toBe("pop:4")
  })
})
