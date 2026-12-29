/**
 * WorldSpot — one DOM element pinned to a projected world point.
 *
 * The close-up component owns ONE projection loop (`useWorldAnchors`) and
 * passes its handle down; every `WorldSpot` subscribes to that handle and
 * writes its own `transform: translate3d(x, y, 0)` inside the callback — no
 * React state, no re-renders per frame.
 *
 * Placement: the projected pixel `(x, y)` (+ optional `offset` in CSS px) is
 * the anchor point; `placement` decides where the measured content box sits
 * relative to it (`center-bottom` = tag floating above an object, `right` =
 * popover beside it, …). When `clamp` is on (default) the box's top-left is
 * pulled inside the viewport with `clampToViewport` using the element's own
 * `offsetWidth/offsetHeight` (or `estimate` when layout is unavailable, e.g.
 * jsdom) and `window.innerWidth/innerHeight`, so tags never clip on mobile.
 *
 * Visibility follows the projection: hidden (`visibility:hidden` +
 * `pointer-events:none`) when the point is behind the camera or off-screen.
 * A `ResizeObserver` (when available) re-clamps when the content resizes
 * (e.g. a popover's copy changes after the camera came to rest).
 */
import { useCallback, useEffect, useRef } from "react"
import type { ReactNode } from "react"
import { cn } from "cn"

import type { ProjectedPointsHandle } from "@/three/useProjectedPoints"
import {
  WORLD_SPOT_MARGIN,
  clampToViewport,
  spotTopLeft,
  type WorldSpotPlacement,
} from "./geometry"

/** Initial transform before the first projection lands (keeps layout off-screen). */
export const WORLD_SPOT_OFFSCREEN_TRANSFORM = "translate3d(-9999px, -9999px, 0)"

export interface WorldSpotProps {
  /** Shared projection handle from `useWorldAnchors`. */
  anchors: ProjectedPointsHandle
  /** Id of the world point inside the handle's point map. */
  anchorId: string
  /** Pixel nudge added to the projected anchor `[dx, dy]`. Default `[0, 0]`. */
  offset?: readonly [number, number]
  /** Where the content box sits relative to the anchor pixel. Default `center`. */
  placement?: WorldSpotPlacement
  /** Keep the content box inside the viewport (default `true`). */
  clamp?: boolean
  /** Viewport edge gap in px when clamping. Default `12`. */
  margin?: number
  /** Fallback content size used when layout reports 0 (SSR / jsdom). */
  estimate?: { readonly width: number; readonly height: number }
  /** Extra classes for the absolutely positioned wrapper (e.g. `z-20`). */
  className?: string
  children: ReactNode
}

export function WorldSpot({
  anchors,
  anchorId,
  offset,
  placement = "center",
  clamp = true,
  margin = WORLD_SPOT_MARGIN,
  estimate,
  className,
  children,
}: WorldSpotProps) {
  const spotRef = useRef<HTMLDivElement>(null)
  const contentRef = useRef<HTMLDivElement>(null)
  const offsetX = offset?.[0] ?? 0
  const offsetY = offset?.[1] ?? 0
  const estimateWidth = estimate?.width ?? 0
  const estimateHeight = estimate?.height ?? 0

  const position = useCallback(() => {
    const spot = spotRef.current
    if (!spot) return
    const point = anchors.get(anchorId)
    if (!point || !point.visible || !point.onScreen) {
      spot.style.visibility = "hidden"
      spot.style.pointerEvents = "none"
      return
    }
    const content = contentRef.current
    const width = content?.offsetWidth || estimateWidth
    const height = content?.offsetHeight || estimateHeight
    const desired = spotTopLeft(
      point.x + offsetX,
      point.y + offsetY,
      { width, height },
      placement
    )
    const next = clamp
      ? clampToViewport(desired.x, desired.y, width, height, margin)
      : { x: desired.x, y: desired.y }
    spot.style.visibility = "visible"
    spot.style.pointerEvents = ""
    spot.style.transform = `translate3d(${next.x}px, ${next.y}px, 0)`
  }, [
    anchors,
    anchorId,
    offsetX,
    offsetY,
    placement,
    clamp,
    margin,
    estimateWidth,
    estimateHeight,
  ])

  useEffect(() => {
    position()
    const unsubscribe = anchors.subscribe(position)
    let observer: ResizeObserver | null = null
    const content = contentRef.current
    if (content && typeof ResizeObserver !== "undefined") {
      observer = new ResizeObserver(position)
      observer.observe(content)
    }
    return () => {
      unsubscribe()
      observer?.disconnect()
    }
  }, [anchors, position])

  return (
    <div
      ref={spotRef}
      data-world-spot={anchorId}
      data-placement={placement}
      className={cn(
        "pointer-events-none absolute top-0 left-0 will-change-transform",
        className
      )}
      style={{
        transform: WORLD_SPOT_OFFSCREEN_TRANSFORM,
        visibility: "hidden",
      }}
    >
      <div ref={contentRef} className="pointer-events-auto w-fit">
        {children}
      </div>
    </div>
  )
}
