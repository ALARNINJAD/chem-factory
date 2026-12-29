/**
 * Pure world-space anchor math for the world close-ups (inventory shelves,
 * chest, discovery board notes, banner). No React / Three / DOM imports so the
 * same numbers drive the overlays and the unit tests.
 *
 * Every position is derived from the single sources of truth the 3D scene
 * renders from:
 * - shelf slots: `slotWorldPosition(slot_index)` (`dragGeometry.ts`, bay
 *   plane centre of the rendered container) + a lift to just above the
 *   container rim (0.24) and a small inward nudge for the outer columns.
 * - shelf bays: `ANCHORS['shelf-N']` / `SHELF_BAYS` for sections 1–4, the
 *   `bankBayPosition` transform for legacy sections ≥ 5.
 * - discovery notes: `realBoardNoteLayout` + the board-local note z used by
 *   `RealDiscoveryBoard` (`0.078 + index * 0.002`) relative to
 *   `DISCOVERY_BOARD.center`.
 * - chest: `CHEST.anchor` + a small lift toward the lid / viewer.
 * - banner: `WALL_BANNER.center` + a drop below the cloth.
 */
import {
  ANCHORS,
  CHEST,
  DISCOVERY_BOARD,
  SHELF_BANK,
  WALL_BANNER,
  type Vec3,
} from "@/three/anchors"
import {
  SHELF_CONTAINER_Z,
  slotWorldPosition,
} from "@/three/interaction/dragGeometry"
import {
  REAL_NOTE_SIZE,
  type RealNotePlacement,
} from "@/three/real/realLayout"
import {
  CONTAINER_BASE_SIZE,
  SHELF_GRID_COLS,
  bankBayPosition,
  slotCell,
} from "@/lib/container"

/**
 * Half the rendered container height (`CONTAINER_BASE_SIZE / 2`): the vessel's
 * rim sits this far above its centre, which is what `slotWorldPosition`
 * returns (the model is base-origin at `groove.y − 0.21`).
 */
export const SLOT_CONTAINER_HALF_HEIGHT = CONTAINER_BASE_SIZE / 2
/**
 * World +Y lift of a shelf slot's tag anchor above the container centre:
 * 0.24 = rim + 0.03, so the `center-bottom` tag box sits just above the rim
 * (about 9 px at the shelf close-up zoom) instead of floating ~40–55 px high.
 */
export const SLOT_TAG_LIFT_Y = 0.24
/**
 * World +Y lift of a shelf slot's popover anchor above the container centre:
 * just above the rim (rim + 0.18 − 0.21 = −0.03 ≈ the vessel's mouth).
 */
export const SLOT_POPOVER_LIFT_Y = 0.18
/**
 * World inward nudge (along world Z = the shelf plane's horizontal axis) of
 * the outermost column anchors (col 0 and col 4) toward the bay centre, so a
 * 5th-column tag clears the shelf's right frame post / hanging lamp while
 * still pointing at its container.
 */
export const SLOT_OUTER_COLUMN_NUDGE = 0.08

/** Board-local z of the first pinned note in `RealDiscoveryBoard` (`noteZ`). */
export const DISCOVERY_NOTE_Z = 0.078
/** Per-note forward nudge (board-local z) used to avoid z-fighting in 3D. */
export const DISCOVERY_NOTE_Z_STEP = 0.002
/** World +Y gap between a note's top edge and its tag anchor. */
export const DISCOVERY_TAG_GAP_Y = 0.07

/** World offset of the chest popover anchor from `CHEST.anchor` (above/front). */
export const CHEST_POPOVER_OFFSET: Vec3 = [0, 0.35, 0.25]
/**
 * World -Y drop of the banner popover anchor below `WALL_BANNER.center`:
 * lands on the lower banner cloth (y = 2.35), which stays inside the tight
 * `banner` close-up pose on desktop, compact and landscape viewports (a
 * larger drop such as 1.25 projected below the viewport bottom there). The
 * popover hangs from this anchor below the banner centre and is clamped into
 * view by `WorldSpot`.
 */
export const BANNER_POPOVER_DROP_Y = 0.65
/** World +Z shift of the banner popover anchor toward the viewer. */
export const BANNER_POPOVER_FORWARD_Z = 0.05

function addVec(base: Vec3, offset: Vec3): Vec3 {
  return [base[0] + offset[0], base[1] + offset[1], base[2] + offset[2]]
}

/**
 * Shared shelf-slot anchor: the rendered container centre
 * (`slotWorldPosition`) lifted `liftY` in world +Y, with the outermost
 * columns nudged {@link SLOT_OUTER_COLUMN_NUDGE} toward the bay centre. The
 * shelf plane's horizontal axis is world Z (the bank is rotated +π/2 about
 * Y): col 0 sits at bay-centre z + 0.9, col 4 at bay-centre z − 0.9, so
 * col 0 moves −Z and col 4 +Z to head inward. `null` for invalid indices.
 */
function slotAnchor(slotIndex: number, liftY: number): Vec3 | null {
  const base = slotWorldPosition(slotIndex)
  if (!base) return null
  const cell = slotCell(slotIndex)
  let z = base[2]
  if (cell) {
    if (cell.col === 0) z -= SLOT_OUTER_COLUMN_NUDGE
    else if (cell.col === SHELF_GRID_COLS - 1) z += SLOT_OUTER_COLUMN_NUDGE
  }
  return [base[0], base[1] + liftY, z]
}

/**
 * World tag anchor of a physical shelf slot: the rendered container centre
 * (`slotWorldPosition`) lifted {@link SLOT_TAG_LIFT_Y} above it (just above
 * the container rim; outer columns nudged inward). `null` for invalid slot
 * indices.
 */
export function slotTagAnchor(slotIndex: number): Vec3 | null {
  return slotAnchor(slotIndex, SLOT_TAG_LIFT_Y)
}

/**
 * World popover anchor of a physical shelf slot: the container centre lifted
 * {@link SLOT_POPOVER_LIFT_Y} (just above the rim; same outer-column nudge as
 * the tag). `null` for invalid slot indices.
 */
export function slotPopoverAnchor(slotIndex: number): Vec3 | null {
  return slotAnchor(slotIndex, SLOT_POPOVER_LIFT_Y)
}

/**
 * World anchor of a shelf bay (its `SHELF_BAYS`/`ANCHORS` centre for sections
 * 1–4, the bank transform for legacy sections ≥ 5). `null` for invalid input.
 */
export function shelfSectionAnchor(section: number): Vec3 | null {
  if (!Number.isInteger(section) || section < 1) return null
  if (section === 1) return ANCHORS["shelf-1"]
  if (section === 2) return ANCHORS["shelf-2"]
  if (section === 3) return ANCHORS["shelf-3"]
  if (section === 4) return ANCHORS["shelf-4"]
  const bay = bankBayPosition(section)
  if (!bay) return null
  const [groupX, groupY, groupZ] = SHELF_BANK.groupPosition
  // Same transform as `slotWorldPosition` (rotation +π/2 about Y).
  return [groupX + SHELF_CONTAINER_Z, groupY + bay.y, groupZ - bay.x]
}

/** World anchor of the chest popover, lifted above / in front of `CHEST.anchor`. */
export function chestPopoverAnchor(): Vec3 {
  return addVec(CHEST.anchor, CHEST_POPOVER_OFFSET)
}

/**
 * World centre of a pinned discovery note (same formula as
 * `RealDiscoveryBoard`: board origin `DISCOVERY_BOARD.center` plus the
 * placement offset and board-local note z `0.078 + index * 0.002`).
 */
export function discoveryNoteCenter(
  placement: Pick<RealNotePlacement, "index" | "x" | "y">,
  center: Vec3 = DISCOVERY_BOARD.center
): Vec3 {
  return [
    center[0] + placement.x,
    center[1] + placement.y,
    center[2] + DISCOVERY_NOTE_Z + placement.index * DISCOVERY_NOTE_Z_STEP,
  ]
}

/**
 * World tag anchor above a pinned discovery note: its centre raised by half
 * the note card height plus {@link DISCOVERY_TAG_GAP_Y}.
 */
export function discoveryNoteTagAnchor(
  placement: Pick<RealNotePlacement, "index" | "x" | "y">,
  center: Vec3 = DISCOVERY_BOARD.center
): Vec3 {
  const note = discoveryNoteCenter(placement, center)
  return [
    note[0],
    note[1] + REAL_NOTE_SIZE.height / 2 + DISCOVERY_TAG_GAP_Y,
    note[2],
  ]
}

/** World anchor of the empty-board cluster: the board centre itself. */
export function discoveryBoardAnchor(): Vec3 {
  return DISCOVERY_BOARD.center
}

/** World anchor of the banner popover: below the cloth, slightly toward the viewer. */
export function bannerPopoverAnchor(): Vec3 {
  return [
    WALL_BANNER.center[0],
    WALL_BANNER.center[1] - BANNER_POPOVER_DROP_Y,
    WALL_BANNER.center[2] + BANNER_POPOVER_FORWARD_Z,
  ]
}
