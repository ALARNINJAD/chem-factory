/**
 * SSR smoke tests for the real-3D shelf bank (4 functional bays, no decor
 * nook). GLB loaders and vessel meshes are stubbed so the scene graph of the
 * bank itself — bay placement, ownership/lock visuals, containers and
 * hotspot hit planes — can be asserted without WebGL.
 */
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it, vi } from "vitest"

import type { SlotItem } from "@/api/types"
import { anEmptySlotItem, makeSlotItem, makeSlots } from "@/test/factories"

vi.mock("./RealModel", () => ({
  RealModel: ({ name }: { name?: string }) => (
    <group name={name ?? "real-model"} />
  ),
}))

vi.mock("./RealContainer", () => ({
  RealContainer: ({
    meta,
    materialId,
  }: {
    meta?: { slot_index: number }
    materialId?: number | null
  }) => (
    <group
      name={`real-container-${
        meta?.slot_index != null ? `slot-${meta.slot_index}` : materialId
      }`}
    />
  ),
}))

import { RealShelfBank } from "./RealShelfBank"

function filledSlot(slotIndex: number): SlotItem {
  return makeSlotItem({
    slot_index: slotIndex,
    material_id: 900 + slotIndex,
    material_name: `Mat ${slotIndex}`,
    amount: 2,
  })
}

/** 40 slots where only the given indices hold material. */
function sparseSlots(total: number, filled: readonly number[]): SlotItem[] {
  const base = makeSlots(total, 0)
  const set = new Set(filled)
  return base.map((slot) =>
    set.has(slot.slot_index)
      ? filledSlot(slot.slot_index)
      : anEmptySlotItem({ slot_index: slot.slot_index })
  )
}

/** Extracts the serialized chunk of one bay (up to the next section's bay). */
function bayChunk(html: string, section: number): string {
  const start = html.indexOf(`name="shelf-bay-${section}"`)
  expect(start).toBeGreaterThanOrEqual(0)
  const rest = html.slice(start)
  const nextBay = rest.indexOf(`name="shelf-bay-${section + 1}"`, 1)
  return nextBay >= 0 ? rest.slice(0, nextBay) : rest
}

describe("RealShelfBank — 4 functional bays", () => {
  it("renders S1–S4 for a fresh account with no decor nook; only S1/S2 are interactive", () => {
    const html = renderToStaticMarkup(
      <RealShelfBank
        slots={sparseSlots(10, [1])}
        slotsTotal={10}
        nextShelfCost={300}
        position={[-4.6, 2.26, -0.6]}
        onBayHotspot={() => undefined}
      />
    )
    for (const section of [1, 2, 3, 4]) {
      expect(html).toContain(`name="shelf-bay-${section}"`)
    }
    expect(html).not.toContain("shelf-bay-decor")
    expect(html).not.toContain("shelf-bay-0")
    // Owned S1 shows its container; locked S2–S4 show no containers.
    expect(html).toContain("real-container-slot-1")
    expect(html.match(/real-container-/g)).toHaveLength(1)
    // Locked bays: S2 (next, interactive) + dimmed S3 + dimmed S4 → 3 padlocks.
    expect(html.match(/shelf-lock-3d/g)).toHaveLength(3)
    // Hotspot hit planes: owned S1 + next purchasable S2 only.
    expect(html.match(/shelf-bay-hotspot/g)).toHaveLength(2)
  })

  it("makes the top-near bay (S4) interactive at 1,200 once Shelf 3 is owned", () => {
    const html = renderToStaticMarkup(
      <RealShelfBank
        slots={sparseSlots(30, [1])}
        slotsTotal={30}
        nextShelfCost={1200}
        position={[-4.6, 2.26, -0.6]}
        onBayHotspot={() => undefined}
      />
    )
    const bay4 = bayChunk(html, 4)
    expect(bay4).toContain("shelf-lock-3d")
    expect(bay4).toContain("shelf-bay-hotspot")
    // S1–S3 owned (interactive) + S4 next locked (interactive) → 4 hotspots.
    expect(html.match(/shelf-bay-hotspot/g)).toHaveLength(4)
    // Only Shelf 4 is still locked.
    expect(html.match(/shelf-lock-3d/g)).toHaveLength(1)
  })

  it("renders slots 31–40 containers inside the top-near Shelf 4 bay when owned", () => {
    const shelf4Slots = Array.from({ length: 10 }, (_, i) => 31 + i)
    const html = renderToStaticMarkup(
      <RealShelfBank
        slots={sparseSlots(40, [1, ...shelf4Slots])}
        slotsTotal={40}
        nextShelfCost={null}
        position={[-4.6, 2.26, -0.6]}
        onBayHotspot={() => undefined}
      />
    )
    const bay1 = bayChunk(html, 1)
    const bay4 = bayChunk(html, 4)
    expect(bay1).toContain("real-container-slot-1")
    for (const slotIndex of shelf4Slots) {
      expect(bay4).toContain(`real-container-slot-${slotIndex}`)
    }
    // Containers of other sections never leak into the top-near bay.
    expect(bay4).not.toContain('real-container-slot-1"')
    expect(bay1).not.toContain("real-container-slot-31")
    // Fully expanded: 4 owned interactive bays, no padlocks.
    expect(html.match(/shelf-bay-hotspot/g)).toHaveLength(4)
    expect(html.match(/shelf-lock-3d/g)).toBeNull()
  })

  it("keeps legacy accounts above 40 slots rendering extra owned bays beyond the 2×2 bank", () => {
    const html = renderToStaticMarkup(
      <RealShelfBank
        slots={sparseSlots(50, [41])}
        slotsTotal={50}
        nextShelfCost={null}
        position={[-4.6, 2.26, -0.6]}
        onBayHotspot={() => undefined}
      />
    )
    for (const section of [1, 2, 3, 4, 5]) {
      expect(html).toContain(`name="shelf-bay-${section}"`)
    }
    expect(bayChunk(html, 5)).toContain("real-container-slot-41")
    expect(html.match(/shelf-bay-hotspot/g)).toHaveLength(5)
    expect(html.match(/shelf-lock-3d/g)).toBeNull()
  })

  it("hides hit planes when no onBayHotspot handler is wired", () => {
    const html = renderToStaticMarkup(
      <RealShelfBank slots={sparseSlots(40, [1])} slotsTotal={40} nextShelfCost={null} />
    )
    expect(html.match(/shelf-bay-hotspot/g)).toBeNull()
  })
})
