/**
 * Pure view model for the world inventory (shelves) close-up: the ten
 * physical slots of one shelf section in ascending `slot_index` order (the
 * keyboard / read order), plus the world points the projection loop tracks.
 */
import type { InventoryExport, SlotItem } from "@/api/types"
import { isFilledSlot } from "@/features/hub/stations/inventory/SlotTile"
import {
  SHELF_GRID_COLS,
  SHELF_GRID_ROWS,
  SLOTS_PER_SECTION,
  slotIndexAt,
} from "@/lib/container"
import { ANCHORS, type Vec3 } from "@/three/anchors"
import {
  shelfSectionAnchor,
  slotPopoverAnchor,
  slotTagAnchor,
} from "./worldAnchors"

/** Projected point id of the shelf bay centre (loading / locked tags). */
export const SHELF_CENTER_POINT = "center"

/** Projected point id of a slot's tag anchor (above the container). */
export function slotTagPointId(slotIndex: number): string {
  return `tag:${slotIndex}`
}

/** Projected point id of a slot's popover anchor (just above the container rim). */
export function slotPopoverPointId(slotIndex: number): string {
  return `pop:${slotIndex}`
}

/** One physical slot of the open section. */
export interface ShelfSlotView {
  readonly slotIndex: number
  readonly slot: SlotItem
  readonly filled: boolean
}

/** Synthetic empty slot used when the payload has no row for a groove. */
export function makeEmptySlot(slotIndex: number): SlotItem {
  return {
    slot_index: slotIndex,
    capacity: 10,
    material_id: null,
    material_name: "",
    amount: 0,
    date_time: "",
    is_legacy_overfull: false,
    material_type: "",
    material_logo: null,
    favorite: false,
    sold_count: 0,
    material_price: 0,
  }
}

/**
 * The ten physical slots of `section` in `slot_index` ascending order
 * (`slotIndexAt(section, row, col)` — row 0 top, col 0 leftmost), filled with
 * the matching `inventory.slots` rows in any order. Missing rows become empty
 * slots; invalid sections yield `[]`.
 */
export function buildShelfSlots(
  inventory: Pick<InventoryExport, "slots"> | null | undefined,
  section: number
): ShelfSlotView[] {
  if (!Number.isInteger(section) || section < 1) return []
  const byIndex = new Map<number, SlotItem>()
  const rows = Array.isArray(inventory?.slots) ? inventory.slots : []
  const first = (section - 1) * SLOTS_PER_SECTION + 1
  const last = first + SLOTS_PER_SECTION - 1
  for (const row of rows) {
    if (!row || typeof row !== "object") continue
    const idx = row.slot_index
    if (!Number.isInteger(idx) || idx < first || idx > last) continue
    byIndex.set(idx, row)
  }
  const views: ShelfSlotView[] = []
  for (let row = 0; row < SHELF_GRID_ROWS; row++) {
    for (let col = 0; col < SHELF_GRID_COLS; col++) {
      const slotIndex = slotIndexAt(section, row, col)
      if (slotIndex === null) continue
      const slot = byIndex.get(slotIndex) ?? makeEmptySlot(slotIndex)
      views.push({ slotIndex, slot, filled: isFilledSlot(slot) })
    }
  }
  return views.sort((a, b) => a.slotIndex - b.slotIndex)
}

/**
 * World points tracked by the shelves close-up:
 * - `tag:{slot}` just above each container rim, `pop:{slot}` just above the
 *   rim beside it for every slot of the section (valid slot indices only);
 * - `center` at the section's bay anchor (falling back to `shelf-1` while the
 *   inventory has not loaded yet) for the locked / loading tag.
 */
export function buildShelfPoints(section: number): Record<string, Vec3> {
  const points: Record<string, Vec3> = {
    [SHELF_CENTER_POINT]: shelfSectionAnchor(section) ?? ANCHORS["shelf-1"],
  }
  for (const view of buildShelfSlots(null, section)) {
    const tag = slotTagAnchor(view.slotIndex)
    const pop = slotPopoverAnchor(view.slotIndex)
    if (tag) points[slotTagPointId(view.slotIndex)] = tag
    if (pop) points[slotPopoverPointId(view.slotIndex)] = pop
  }
  return points
}
