/**
 * Pure world/cursor geometry for the hub drag layer (design 04 §7.2–7.4,
 * §8.1–8.2; FE-3b/FE-3c, DOM overlay variant).
 *
 * No React / Three / DOM imports: the DOM `DragLayer` projects these world
 * points through the live camera bridge (`getHubCameraFrame` + `projectAnchors`)
 * and writes transforms straight to its chips / drop zones, so the same math is
 * deterministic in unit tests.
 *
 * Coordinate truth (verified against the scene props in `dragGeometry.test.ts`):
 * - `ShelfBank` group sits at `SHELF_BANK.groupPosition` with rotation
 *   `[0, +π/2, 0]` (bank-local +X = far = world −Z; bank-local +Z = out of the
 *   wall = world +X). Each bay is at `bankBayPosition(section)`, each container
 *   at `groovePosition(indexInSection)` with `z = BAY_CONTAINER_Z` (0.02) in
 *   bay space (`ShelfBay.tsx`), so
 *   `world = groupPosition + (0.02, bay.y + groove.y, −(bay.x + groove.x))`.
 * - Ready mixer results float at `mixerResultAnchor(slot)` (hearthLayout).
 * - Drop zones use `DROP_ZONE_ANCHORS` (anchors.ts) — the same points the
 *   floor rings and FE-3a hit tests use.
 */
import { SHELF_BANK, type Vec3 } from "@/three/anchors"
import { bankBayPosition, slotPosition } from "@/lib/container"
import { isMixerSlot, mixerResultAnchor } from "@/three/hearthLayout"

/**
 * z offset of the container plane inside its bay (bay-local, towards the
 * room). Pinned to `ShelfBay.BAY_CONTAINER_Z` by `dragGeometry.test.ts`.
 */
export const SHELF_CONTAINER_Z = 0.02

/**
 * World position of the container drawn in a physical shelf slot (any owned
 * section: the four 2×2 bays S1–S4 incl. top-near Shelf 4, plus legacy bays
 * ≥ 5). `null` for invalid slot indices.
 */
export function slotWorldPosition(slotIndex: number): Vec3 | null {
  const slot = slotPosition(slotIndex)
  if (!slot) return null
  const bay = bankBayPosition(slot.cell.section)
  if (!bay) return null
  const [groupX, groupY, groupZ] = SHELF_BANK.groupPosition
  // Rotation +π/2 about Y maps local (x, y, z) → world (z, y, −x).
  return [
    groupX + SHELF_CONTAINER_Z,
    groupY + bay.y + slot.y,
    groupZ - (bay.x + slot.x),
  ]
}

/** World position of the floating ready result above a mixer cauldron. */
export function resultWorldPosition(slot: number): Vec3 {
  return mixerResultAnchor(isMixerSlot(slot) ? slot : 1)
}

/* -------------------------------------------------------------------------- */
/* Cursor → stage coordinates                                                 */
/* -------------------------------------------------------------------------- */

/** Top-left origin of the stage box (the DragLayer root / canvas box). */
export interface StageRect {
  readonly left: number
  readonly top: number
}

/**
 * Converts viewport (client) pointer coordinates into stage-relative CSS px
 * (the coordinate space of projected anchors / drop zones). A missing or
 * non-finite rect falls back to `(0, 0)` (the stage is the viewport box).
 * Returns `null` for non-finite pointer coordinates.
 */
export function stagePointFromClient(
  clientX: number,
  clientY: number,
  rect: StageRect | null | undefined
): { readonly x: number; readonly y: number } | null {
  if (!Number.isFinite(clientX) || !Number.isFinite(clientY)) return null
  const left = rect && Number.isFinite(rect.left) ? rect.left : 0
  const top = rect && Number.isFinite(rect.top) ? rect.top : 0
  return { x: clientX - left, y: clientY - top }
}

/* -------------------------------------------------------------------------- */
/* Ghost placement                                                            */
/* -------------------------------------------------------------------------- */

/** Approximate ghost footprint used for viewport clamping. */
export const GHOST_SIZE_PX = { width: 208, height: 80 } as const

/** Minimum gap between the ghost and the viewport edges. */
export const GHOST_EDGE_MARGIN_PX = 8

/** Mouse/pen: ghost sits just below-right of the cursor. */
export const GHOST_MOUSE_OFFSET_PX = 16

/** Touch: ghost floats above the finger so it is never covered. */
export const GHOST_TOUCH_LIFT_PX = 20

export interface GhostPoint {
  readonly left: number
  readonly top: number
}

function clamp(value: number, min: number, max: number): number {
  if (max < min) return min
  return Math.min(max, Math.max(min, value))
}

/**
 * Viewport-safe fixed position of the drag ghost for a cursor at
 * `(clientX, clientY)`. Mouse/pen → +16 px right/below; touch → centred above
 * the finger; always clamped inside the viewport with an 8 px margin.
 */
export function ghostPosition(
  clientX: number,
  clientY: number,
  touch: boolean,
  viewport: { readonly width: number; readonly height: number }
): GhostPoint {
  const width =
    Number.isFinite(viewport.width) && viewport.width > 0 ? viewport.width : 0
  const height =
    Number.isFinite(viewport.height) && viewport.height > 0
      ? viewport.height
      : 0
  const { width: ghostW, height: ghostH } = GHOST_SIZE_PX
  const margin = GHOST_EDGE_MARGIN_PX
  const x = Number.isFinite(clientX) ? clientX : margin
  const y = Number.isFinite(clientY) ? clientY : margin
  const rawLeft = touch ? x - ghostW / 2 : x + GHOST_MOUSE_OFFSET_PX
  const rawTop = touch
    ? y - ghostH - GHOST_TOUCH_LIFT_PX
    : y + GHOST_MOUSE_OFFSET_PX
  const maxLeft =
    width > 0 ? Math.max(margin, width - ghostW - margin) : rawLeft
  const maxTop =
    height > 0 ? Math.max(margin, height - ghostH - margin) : rawTop
  return {
    left: clamp(rawLeft, margin, maxLeft),
    top: clamp(rawTop, margin, maxTop),
  }
}
