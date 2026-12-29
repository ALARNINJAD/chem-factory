/**
 * Cursor hover tracking for the 3D hub hotspot plates (cozy real 3D: no
 * floating labels at rest — a plate appears only while the cursor is over the
 * corresponding 3D object, or while the plate itself is hovered/focused).
 *
 * How it works
 * - One `pointermove` listener on the hub stage container (`containerRef`,
 *   which the `<Canvas>` fills 100 %). On every move it converts the pointer to
 *   canvas-relative CSS px (`stagePointFromClient`, i.e. `clientX − rect.left`),
 *   reads the live camera frame (`getHubCameraFrame()` — published by
 *   `CameraRig` every frame the camera moved) and asks the pure
 *   `hitTestHotspots` which hotspot ellipse is under the pointer.
 * - React state only changes when the hovered id changes (moves inside one
 *   object, or over empty scene, do not re-render).
 * - **Plate self-hover**: `setPlateHovered(id)` is called by the plate's
 *   `onPointerEnter` / `onPointerLeave`. The effective `hoveredId` is
 *   `plateHoveredId ?? pointerHoveredId`, so once the label pops up under the
 *   cursor it stays visible while the cursor is on the label (clickable), even
 *   when the cursor is on a part of the label outside the 3D object's ellipse.
 *   Leaving the label clears the plate hover; the next pointer move over the
 *   object re-hits it.
 * - **Touch** has no hover: touch pointer events clear the hover (a finger
 *   drag is a scroll/drag; world object clicks open stations on touch).
 * - `pointerleave` / `pointercancel` on the container, window `blur` and a
 *   hidden document clear the hover.
 * - `enabled: false` (layer/dialog open, not live) detaches the listeners,
 *   forgets both hovers and returns `hoveredId: null`; re-enabling starts
 *   clean (no stale label until the pointer moves again).
 * - When `ids` changes, a hovered id that is no longer part of the visible
 *   hotspot set is forgotten (the pointer must move again).
 *
 * Safe in jsdom: no camera frame / no container listeners firing → the hover
 * simply stays `null`; every listener is removed on unmount or disable.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import type { RefObject } from "react"

import type { HotspotId } from "@/three/anchors"
import { clampHotspotHover, hitTestHotspots } from "@/three/hotspotHover"
import { stagePointFromClient } from "@/three/interaction/dragGeometry"
import { getHubCameraFrame } from "@/three/useProjectedAnchors"

export interface UseHotspotHoverOptions {
  /** Hotspots currently present, in §8.4 order (e.g. `visibleHotspotIds(...)`). */
  ids: readonly HotspotId[]
  /** Master switch: `false` while a layer/dialog is open or the stage is not live. */
  enabled: boolean
  /** Hub stage container (fills the viewport; its rect is the canvas box). */
  containerRef: RefObject<HTMLElement | null>
}

export interface HotspotHoverApi {
  /**
   * Effective hovered hotspot: `plateHoveredId ?? pointerHoveredId`, clamped
   * to `ids` and `null` while disabled. Pass to `HotspotPlates` → `reveal`.
   */
  hoveredId: HotspotId | null
  /**
   * Plate self-hover (`onPointerEnter` → id, `onPointerLeave` → `null`).
   * Ignored while disabled. Stable identity across renders.
   */
  setPlateHovered: (id: HotspotId | null) => void
  /** Forgets pointer and plate hover immediately (e.g. after activation). */
  clear: () => void
}

/**
 * Tracks which hotspot plate should be revealed for the cursor. See the module
 * header for the full behaviour.
 *
 * @example
 * const rootRef = useRef<HTMLDivElement | null>(null)
 * const { hoveredId, setPlateHovered } = useHotspotHover({
 *   ids: hotspotIds,
 *   enabled: layer.kind === "none" && !dialogOpen,
 *   containerRef: rootRef,
 * })
 * // <HotspotPlates reveal={{ hoveredId, onPlateHover: setPlateHovered }} … />
 */
export function useHotspotHover({
  ids,
  enabled,
  containerRef,
}: UseHotspotHoverOptions): HotspotHoverApi {
  const [pointerHoveredId, setPointerHoveredId] = useState<HotspotId | null>(
    null
  )
  const [plateHoveredId, setPlateHoveredId] = useState<HotspotId | null>(null)
  const idsKey = ids.join("|")

  // Adjust state during render (no effects, no extra commit) whenever the
  // master switch flips: nothing stays hovered once disabled, and re-enabling
  // starts clean instead of resurrecting a stale label.
  const [prevEnabled, setPrevEnabled] = useState(enabled)
  if (prevEnabled !== enabled) {
    setPrevEnabled(enabled)
    setPointerHoveredId(null)
    setPlateHoveredId(null)
  }

  // Same for the hotspot set: forget ids that are no longer present.
  const [prevIdsKey, setPrevIdsKey] = useState(idsKey)
  if (prevIdsKey !== idsKey) {
    setPrevIdsKey(idsKey)
    if (
      pointerHoveredId !== null &&
      clampHotspotHover(pointerHoveredId, ids) === null
    ) {
      setPointerHoveredId(null)
    }
    if (
      plateHoveredId !== null &&
      clampHotspotHover(plateHoveredId, ids) === null
    ) {
      setPlateHoveredId(null)
    }
  }

  // Latest inputs for the long-lived pointer listener without re-attaching it.
  // `pointerRef` mirrors the committed pointer hover so repeated moves inside
  // the same hotspot never call setState (no re-render at all).
  const pointerRef = useRef<HotspotId | null>(null)
  const enabledRef = useRef(enabled)
  const idsRef = useRef<readonly HotspotId[]>(ids)

  useEffect(() => {
    enabledRef.current = enabled
    if (!enabled) pointerRef.current = null
  }, [enabled])

  useEffect(() => {
    idsRef.current = ids
    if (
      pointerRef.current !== null &&
      clampHotspotHover(pointerRef.current, ids) === null
    ) {
      pointerRef.current = null
    }
  }, [ids])

  /** Commits a pointer hit (only when the hovered id actually changed). */
  const applyPointer = useCallback((next: HotspotId | null) => {
    const clamped = enabledRef.current
      ? clampHotspotHover(next, idsRef.current)
      : null
    if (pointerRef.current === clamped) return
    pointerRef.current = clamped
    setPointerHoveredId(clamped)
  }, [])

  const clear = useCallback(() => {
    pointerRef.current = null
    setPointerHoveredId(null)
    setPlateHoveredId(null)
  }, [])

  const setPlateHovered = useCallback((id: HotspotId | null) => {
    const next = enabledRef.current ? id : null
    setPlateHoveredId((previous) => (previous === next ? previous : next))
  }, [])

  // Pointer listeners live on the stage container while hover is enabled.
  useEffect(() => {
    if (!enabled) return
    const container = containerRef.current
    if (!container) return

    const handlePointerMove = (event: PointerEvent) => {
      // Touch has no hover: a finger move is a scroll/drag, not a hover.
      if (event.pointerType === "touch") {
        applyPointer(null)
        return
      }
      const frame = getHubCameraFrame()
      if (!frame) {
        applyPointer(null)
        return
      }
      const point = stagePointFromClient(
        event.clientX,
        event.clientY,
        container.getBoundingClientRect()
      )
      if (!point) {
        applyPointer(null)
        return
      }
      const hit = hitTestHotspots({
        pointer: point,
        camera: frame.camera,
        width: frame.width,
        height: frame.height,
        ids: idsRef.current,
      })
      applyPointer(hit ? hit.id : null)
    }
    const handlePointerLeave = () => applyPointer(null)
    const handlePointerCancel = () => applyPointer(null)
    const handleWindowBlur = () => clear()
    const handleVisibilityChange = () => {
      if (document.visibilityState === "hidden" || document.hidden === true) {
        clear()
      }
    }

    container.addEventListener("pointermove", handlePointerMove)
    container.addEventListener("pointerleave", handlePointerLeave)
    container.addEventListener("pointercancel", handlePointerCancel)
    window.addEventListener("blur", handleWindowBlur)
    document.addEventListener("visibilitychange", handleVisibilityChange)
    return () => {
      container.removeEventListener("pointermove", handlePointerMove)
      container.removeEventListener("pointerleave", handlePointerLeave)
      container.removeEventListener("pointercancel", handlePointerCancel)
      window.removeEventListener("blur", handleWindowBlur)
      document.removeEventListener("visibilitychange", handleVisibilityChange)
    }
  }, [applyPointer, clear, containerRef, enabled])

  const hoveredId = useMemo(() => {
    if (!enabled) return null
    return clampHotspotHover(plateHoveredId ?? pointerHoveredId, ids)
  }, [enabled, ids, plateHoveredId, pointerHoveredId])

  return useMemo<HotspotHoverApi>(
    () => ({ hoveredId, setPlateHovered, clear }),
    [clear, hoveredId, setPlateHovered]
  )
}

export default useHotspotHover
