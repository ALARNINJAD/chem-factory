/**
 * Pure screen-space geometry for world-anchored DOM spots (tags / popovers).
 *
 * No React / Three / DOM imports at module scope (the default viewport is read
 * from `window` lazily and guarded) so everything here is deterministic and
 * unit-testable without layout.
 */

/** Minimal viewport size in CSS pixels. */
export interface ViewportSize {
  readonly width: number
  readonly height: number
}

/** Result of {@link clampToViewport}: final top-left plus which axes were pulled. */
export interface ClampedPosition {
  readonly x: number
  readonly y: number
  readonly clampedX: boolean
  readonly clampedY: boolean
}

/** Default gap between a clamped spot and the viewport edges (px). */
export const WORLD_SPOT_MARGIN = 12

/** Where the spot's reference point sits relative to its projected anchor. */
export type WorldSpotPlacement =
  | "center"
  | "center-bottom"
  | "center-top"
  | "right"
  | "left"

/** Top-left of a `w × h` box placed against an anchor point. */
export interface SpotSize {
  readonly width: number
  readonly height: number
}

function readWindowViewport(): ViewportSize | null {
  if (typeof window === "undefined") return null
  const width = window.innerWidth
  const height = window.innerHeight
  if (
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    width <= 0 ||
    height <= 0
  ) {
    return null
  }
  return { width, height }
}

/**
 * Clamps the top-left `(x, y)` of a `w × h` box so it stays fully inside the
 * viewport with a `margin` gap on every side. When the box is larger than the
 * available area the axis pins to `margin` (left / top edge wins so the start
 * of the content stays readable).
 *
 * `viewport` defaults to `window.innerWidth × window.innerHeight` when omitted
 * (`undefined`). An explicit `null` or a non-finite / non-positive viewport
 * (SSR, jsdom edge cases) leaves the position untouched. Non-finite `x` / `y`
 * fall back to `margin`; negative sizes count as `0`.
 */
export function clampToViewport(
  x: number,
  y: number,
  w: number,
  h: number,
  margin: number = WORLD_SPOT_MARGIN,
  viewport?: ViewportSize | null
): ClampedPosition {
  // `undefined` = measure the window; an explicit `null` = no viewport (no clamping).
  const resolved = viewport === undefined ? readWindowViewport() : viewport
  const rawX = Number.isFinite(x) ? x : 0
  const rawY = Number.isFinite(y) ? y : 0
  if (
    !resolved ||
    !Number.isFinite(resolved.width) ||
    !Number.isFinite(resolved.height) ||
    resolved.width <= 0 ||
    resolved.height <= 0
  ) {
    return { x: rawX, y: rawY, clampedX: false, clampedY: false }
  }
  const gap = Number.isFinite(margin) ? Math.max(0, margin) : 0
  const width = Number.isFinite(w) && w > 0 ? w : 0
  const height = Number.isFinite(h) && h > 0 ? h : 0
  const maxX = Math.max(gap, resolved.width - width - gap)
  const maxY = Math.max(gap, resolved.height - height - gap)
  const startX = Number.isFinite(x) ? x : gap
  const startY = Number.isFinite(y) ? y : gap
  const nextX = Math.min(Math.max(startX, gap), maxX)
  const nextY = Math.min(Math.max(startY, gap), maxY)
  return {
    x: nextX,
    y: nextY,
    clampedX: nextX !== x,
    clampedY: nextY !== y,
  }
}

/**
 * Desired top-left of a `size` box placed against the anchor pixel `(ax, ay)`
 * (already including any caller pixel offset), before viewport clamping.
 *
 * - `center` — box centred on the anchor.
 * - `center-bottom` — centred horizontally, bottom edge at the anchor (tag
 *   floating above an object).
 * - `center-top` — centred horizontally, top edge at the anchor (popover
 *   below an object).
 * - `right` — left edge at the anchor, vertically centred (beside it, right).
 * - `left` — right edge at the anchor, vertically centred (beside it, left).
 */
export function spotTopLeft(
  ax: number,
  ay: number,
  size: SpotSize,
  placement: WorldSpotPlacement
): { readonly x: number; readonly y: number } {
  const w = Number.isFinite(size.width) && size.width > 0 ? size.width : 0
  const h = Number.isFinite(size.height) && size.height > 0 ? size.height : 0
  switch (placement) {
    case "center-bottom":
      return { x: ax - w / 2, y: ay - h }
    case "center-top":
      return { x: ax - w / 2, y: ay }
    case "right":
      return { x: ax, y: ay - h / 2 }
    case "left":
      return { x: ax - w, y: ay - h / 2 }
    case "center":
    default:
      return { x: ax - w / 2, y: ay - h / 2 }
  }
}

/**
 * Shortens a visible label to at most `max` Unicode code points (including the
 * ellipsis). Text that already fits is returned unchanged; code points are
 * counted with `Array.from` so surrogate pairs are never split.
 */
export function truncateLabel(text: string, max = 14, ellipsis = "…"): string {
  const clean = text.trim()
  if (max <= 0) return ""
  const points = Array.from(clean)
  if (points.length <= max) return clean
  const tail = Array.from(ellipsis)
  if (max <= tail.length) return tail.slice(0, max).join("")
  return points.slice(0, max - tail.length).join("").trimEnd() + ellipsis
}
