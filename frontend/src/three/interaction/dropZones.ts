/**
 * Screen-space drop zones & pointer resolution (design 04 §8.1–8.2, FE-3a;
 * UX §4.1, §5).
 *
 * Pure: no React / Three / DOM imports. Anchors are injected as CSS-pixel
 * points (`{x, y, visible?, onScreen?}` — the shape produced by FE-2b
 * `useProjectedAnchors` / `projectAnchors`), so the same code serves the live
 * hub overlay and deterministic tests.
 *
 * Resolution rules (§8.1):
 * - Hit radius: 88 px for fine pointers, 96 px for touch (`pointerType ===
 *   'touch'`), matching `hearthLayout.MIXER_DROP_PX_RADIUS`.
 * - Hover (`hoverDropZone`): nearest zone within radius, valid or not — the
 *   caller shows the blue ring when valid and the red ring + reason when not.
 * - Drop (`resolvePointerDrop`): the nearest VALID zone within radius wins; if
 *   none is valid, the nearest invalid zone within radius is returned for
 *   feedback (toast + wobble + cancel); otherwise no zone → silent cancel.
 * - Ties are broken by canonical zone order (`DROP_ZONE_IDS`), so results are
 *   deterministic.
 * - Hidden anchors (`visible === false`, `onScreen === false`, or outside the
 *   injected viewport) never produce a zone.
 */
import type { MixerSlot } from "@/stores/game.store"
import { MIXER_DROP_PX_RADIUS } from "@/three/hearthLayout"
import {
  DROP_TARGET_IDS,
  canDrop,
  type DragSource,
  type DropAllowed,
  type DropIntent,
  type DropRejected,
  type DropSnapshot,
  type DropTargetId,
} from "./dropRules"

// ── Zone ids, radii & metadata ───────────────────────────────────────────────

/** Every drop zone in canonical order: `shelves`, `stall`, `mixer-1..4`. */
export const DROP_ZONE_IDS = DROP_TARGET_IDS

/** A drop zone id (same union as `DropTargetId`). */
export type DropZoneId = DropTargetId

/** Screen-space hit radii in CSS px (§8.1): mouse 88, touch 96. */
export const DROP_RADIUS_PX = {
  mouse: MIXER_DROP_PX_RADIUS.fine,
  touch: MIXER_DROP_PX_RADIUS.touch,
} as const

/** Hit radius for a pointer kind (`touch` → 96 px, else 88 px). */
export function dropRadius(touch: boolean): number {
  return touch ? DROP_RADIUS_PX.touch : DROP_RADIUS_PX.mouse
}

export type DropZoneKind = "shelves" | "stall" | "mixer"

/** Static definition of one drop zone (labels per §8.2). */
export interface DropZoneMeta {
  readonly id: DropTargetId
  readonly kind: DropZoneKind
  /** Mixer slot for `mixer-1..4`, else `null`. */
  readonly mixerSlot: MixerSlot | null
  /** Short human name for announcements, e.g. `Mixer 1`, `Market stall`. */
  readonly name: string
  /** Uppercase DOM label shown while dragging, e.g. `ADD TO MIXER 1`. */
  readonly label: string
}

/** Zone definitions keyed by id (uppercase DOM labels per §8.2). */
export const DROP_ZONE_META: Readonly<Record<DropTargetId, DropZoneMeta>> = {
  shelves: {
    id: "shelves",
    kind: "shelves",
    mixerSlot: null,
    name: "Shelves",
    label: "STORE ON SHELVES",
  },
  stall: {
    id: "stall",
    kind: "stall",
    mixerSlot: null,
    name: "Market stall",
    label: "SELL AT STALL",
  },
  "mixer-1": {
    id: "mixer-1",
    kind: "mixer",
    mixerSlot: 1,
    name: "Mixer 1",
    label: "ADD TO MIXER 1",
  },
  "mixer-2": {
    id: "mixer-2",
    kind: "mixer",
    mixerSlot: 2,
    name: "Mixer 2",
    label: "ADD TO MIXER 2",
  },
  "mixer-3": {
    id: "mixer-3",
    kind: "mixer",
    mixerSlot: 3,
    name: "Mixer 3",
    label: "ADD TO MIXER 3",
  },
  "mixer-4": {
    id: "mixer-4",
    kind: "mixer",
    mixerSlot: 4,
    name: "Mixer 4",
    label: "ADD TO MIXER 4",
  },
}

/** Metadata of one drop zone. */
export function dropZoneMeta(id: DropTargetId): DropZoneMeta {
  return DROP_ZONE_META[id]
}

// ── Zone creation from projected anchors ─────────────────────────────────────

/** A CSS-pixel point (`[0, 0]` = top-left of the canvas / stage overlay). */
export interface Point2D {
  readonly x: number
  readonly y: number
}

/**
 * Projected anchor shape accepted by `createDropZones`. Matches FE-2b
 * `ScreenPoint` (`{x, y, visible, onScreen}`); the flags are optional so plain
 * `{x, y}` points work in tests.
 */
export interface DropZoneAnchor extends Point2D {
  /** `false` → zone omitted (default `true`). */
  readonly visible?: boolean
  /** `false` → zone omitted; `true` → keep even without a viewport check. */
  readonly onScreen?: boolean
}

/** Anchors keyed by drop target id; missing/null entries are skipped. */
export type DropZoneAnchorMap = Readonly<
  Partial<Record<DropTargetId, DropZoneAnchor | null | undefined>>
>

export interface ViewportSize {
  readonly width: number
  readonly height: number
}

export interface CreateDropZonesOptions {
  /**
   * Canvas size in CSS px. When given, anchors without an explicit `onScreen`
   * flag are dropped if they fall outside `[0, width] × [0, height]`.
   */
  readonly viewport?: ViewportSize | null
}

/** A live drop zone: static metadata + the anchor's screen position. */
export interface DropZone {
  readonly id: DropTargetId
  readonly kind: DropZoneKind
  readonly mixerSlot: MixerSlot | null
  readonly name: string
  readonly label: string
  /** Anchor x in CSS px from the left edge. */
  readonly x: number
  /** Anchor y in CSS px from the top edge. */
  readonly y: number
}

function normalizeViewport(
  viewport: ViewportSize | null | undefined
): ViewportSize | null {
  if (!viewport) return null
  const { width, height } = viewport
  if (
    typeof width !== "number" ||
    typeof height !== "number" ||
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    width <= 0 ||
    height <= 0
  ) {
    return null
  }
  return viewport
}

function isAnchorUsable(
  anchor: DropZoneAnchor,
  viewport: ViewportSize | null
): boolean {
  if (!Number.isFinite(anchor.x) || !Number.isFinite(anchor.y)) return false
  if (anchor.visible === false || anchor.onScreen === false) return false
  if (anchor.onScreen === true) return true
  if (!viewport) return true
  return (
    anchor.x >= 0 &&
    anchor.x <= viewport.width &&
    anchor.y >= 0 &&
    anchor.y <= viewport.height
  )
}

/**
 * Builds the visible drop zones from projected anchors, in canonical
 * `DROP_ZONE_IDS` order. Deterministic: the same inputs always yield the same
 * zones.
 */
export function createDropZones(
  anchors: DropZoneAnchorMap,
  options: CreateDropZonesOptions = {}
): DropZone[] {
  const viewport = normalizeViewport(options.viewport)
  const zones: DropZone[] = []
  for (const id of DROP_ZONE_IDS) {
    const anchor = anchors[id]
    if (!anchor || !isAnchorUsable(anchor, viewport)) continue
    const meta = DROP_ZONE_META[id]
    zones.push({
      id,
      kind: meta.kind,
      mixerSlot: meta.mixerSlot,
      name: meta.name,
      label: meta.label,
      x: anchor.x,
      y: anchor.y,
    })
  }
  return zones
}

// ── Nearest-zone helpers ─────────────────────────────────────────────────────

function isValidPoint(point: Point2D | null | undefined): boolean {
  return (
    point !== null &&
    point !== undefined &&
    Number.isFinite(point.x) &&
    Number.isFinite(point.y)
  )
}

function canonicalOrder(id: DropTargetId): number {
  const index = DROP_ZONE_IDS.indexOf(id)
  return index === -1 ? Number.MAX_SAFE_INTEGER : index
}

/** Distance first, canonical zone order second (deterministic ties). */
function isBetterHit(
  distance: number,
  id: DropTargetId,
  bestDistance: number,
  bestId: DropTargetId
): boolean {
  if (distance !== bestDistance) return distance < bestDistance
  return canonicalOrder(id) < canonicalOrder(bestId)
}

/** A nearest-zone hit: the zone plus its Euclidean pointer distance in px. */
export interface NearestDropZone {
  readonly zoneId: DropTargetId
  readonly zone: DropZone
  readonly screenDistance: number
}

/**
 * Nearest zone within `radius` px of `pointer` (valid or not), or `null`.
 * Default radius: 88 px (mouse). Ties resolve by canonical zone order.
 */
export function nearestDropZone(
  zones: readonly DropZone[],
  pointer: Point2D,
  radius: number = DROP_RADIUS_PX.mouse
): NearestDropZone | null {
  if (!isValidPoint(pointer) || !Number.isFinite(radius) || radius < 0) {
    return null
  }
  let best: NearestDropZone | null = null
  for (const zone of zones) {
    const screenDistance = Math.hypot(pointer.x - zone.x, pointer.y - zone.y)
    if (screenDistance > radius) continue
    if (
      best === null ||
      isBetterHit(screenDistance, zone.id, best.screenDistance, best.zoneId)
    ) {
      best = { zoneId: zone.id, zone, screenDistance }
    }
  }
  return best
}

// ── Pointer resolution (hover + drop) ────────────────────────────────────────

export interface PointerDropOptions {
  /** `pointerType === "touch"` → 96 px radius, else 88 px. */
  readonly touch?: boolean
  /** Explicit radius in px; overrides `touch`. */
  readonly radius?: number
}

function resolveRadius(options: PointerDropOptions): number {
  return typeof options.radius === "number" && Number.isFinite(options.radius)
    ? options.radius
    : dropRadius(options.touch === true)
}

/** Hover feedback for the nearest zone within radius (valid or invalid). */
export interface DropHover {
  readonly zoneId: DropTargetId
  readonly screenDistance: number
  readonly valid: boolean
  /** Toast copy when `valid` is false; `null` when valid. */
  readonly reason: string | null
}

/**
 * Hover resolution for `drag.overZone` (§8.1: "nearest zone within radius
 * (valid or not)"). Returns `null` when no zone is within radius.
 */
export function hoverDropZone(
  zones: readonly DropZone[],
  pointer: Point2D,
  source: DragSource,
  snapshot: DropSnapshot,
  options: PointerDropOptions = {}
): DropHover | null {
  const hit = nearestDropZone(zones, pointer, resolveRadius(options))
  if (!hit) return null
  const result = canDrop(source, hit.zoneId, snapshot)
  return {
    zoneId: hit.zoneId,
    screenDistance: hit.screenDistance,
    valid: result.ok,
    reason: result.ok ? null : result.reason,
  }
}

/** Drop resolved onto a valid zone: execute `intent` (§8.2). */
export interface PointerDropHit {
  readonly zoneId: DropTargetId
  readonly screenDistance: number
  readonly valid: true
  readonly reason: null
  readonly result: DropAllowed
  readonly intent: DropIntent
}

/** Drop near only invalid zones: show `reason`, wobble the zone, cancel. */
export interface PointerDropRejected {
  readonly zoneId: DropTargetId
  readonly screenDistance: number
  readonly valid: false
  readonly reason: string
  readonly result: DropRejected
  readonly intent: null
}

/** Drop not near any zone: cancel silently (ghost snaps back). */
export interface PointerDropNone {
  readonly zoneId: null
  readonly screenDistance: null
  readonly valid: false
  readonly reason: null
  readonly result: null
  readonly intent: null
}

export type PointerDropResolution =
  PointerDropHit | PointerDropRejected | PointerDropNone

const NO_DROP: PointerDropNone = Object.freeze({
  zoneId: null,
  screenDistance: null,
  valid: false,
  reason: null,
  result: null,
  intent: null,
})

/**
 * Resolves a pointerup drop (§8.1–8.2):
 * 1. nearest VALID zone within radius → `{ valid: true, intent }`;
 * 2. else nearest invalid zone within radius → `{ valid: false, reason }`
 *    (toast its reason, wobble that zone, cancel);
 * 3. else `{ zoneId: null, … }` (cancel silently).
 */
export function resolvePointerDrop(
  zones: readonly DropZone[],
  pointer: Point2D,
  source: DragSource,
  snapshot: DropSnapshot,
  options: PointerDropOptions = {}
): PointerDropResolution {
  if (!isValidPoint(pointer)) return NO_DROP
  const radius = resolveRadius(options)
  if (!Number.isFinite(radius) || radius < 0) return NO_DROP

  let bestValid: {
    zoneId: DropTargetId
    screenDistance: number
    result: DropAllowed
  } | null = null
  let bestInvalid: {
    zoneId: DropTargetId
    screenDistance: number
    result: DropRejected
  } | null = null

  for (const zone of zones) {
    const screenDistance = Math.hypot(pointer.x - zone.x, pointer.y - zone.y)
    if (screenDistance > radius) continue
    const result = canDrop(source, zone.id, snapshot)
    if (result.ok) {
      if (
        bestValid === null ||
        isBetterHit(
          screenDistance,
          zone.id,
          bestValid.screenDistance,
          bestValid.zoneId
        )
      ) {
        bestValid = { zoneId: zone.id, screenDistance, result }
      }
    } else if (
      bestInvalid === null ||
      isBetterHit(
        screenDistance,
        zone.id,
        bestInvalid.screenDistance,
        bestInvalid.zoneId
      )
    ) {
      bestInvalid = { zoneId: zone.id, screenDistance, result }
    }
  }

  if (bestValid) {
    return {
      zoneId: bestValid.zoneId,
      screenDistance: bestValid.screenDistance,
      valid: true,
      reason: null,
      result: bestValid.result,
      intent: bestValid.result.intent,
    }
  }
  if (bestInvalid) {
    return {
      zoneId: bestInvalid.zoneId,
      screenDistance: bestInvalid.screenDistance,
      valid: false,
      reason: bestInvalid.result.reason,
      result: bestInvalid.result,
      intent: null,
    }
  }
  return NO_DROP
}
