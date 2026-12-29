/**
 * DragLayer — DOM cursor drag-and-drop overlay for the 3D hub (design 04
 * F7, §7.4, §8.1–8.2; UX §4–§5; FE-3b/FE-3c, DOM overlay variant).
 *
 * Sits over the GameCanvas stage (absolute inset-0, z = 15: above
 * `HotspotPlates` at z-10, below the context-lost overlay at z-20 / HUD z-30
 * / LayerStack z-40) and only exists in the 3D hub pose (`mode === '3d'`,
 * `layer.kind === 'none'`, not paused). While a layer or dialog is open it
 * returns `null` and cancels any drag, so overlays, plates, hotkeys and 2D
 * paths are untouched.
 *
 * - **Grab chips**: real `<button tabIndex={-1}>` 44 px hit areas positioned
 *   every animation frame over each filled shelf container and each
 *   server-ready mixer result (projected through the `CameraRig` bridge
 *   `getHubCameraFrame` + `projectAnchors`; transforms written straight to
 *   refs, no React state per frame). A small brass grip dot marks the handle;
 *   the art stays visible. `touch-action: none`, `aria-label` "Drag {name}
 *   from slot {n}" / "Drag ready {name} from Mixer {n}".
 * - **Drag lifecycle**: pointerdown arms (`beginDrag`, pointer capture) →
 *   pointermove updates `moveDrag` (7 px threshold in the store) → valid
 *   targets highlight once `drag.active`; pointerup resolves the FE-3a
 *   `resolvePointerDrop` (88 px mouse / 96 px touch) and either runs the
 *   intent (`useDropIntent.runDrop`), toasts the invalid reason + wobble, or
 *   cancels silently outside every zone. Esc / pointercancel / window blur
 *   cancel. Below the threshold a pointerup is a click: Inventory for the
 *   slot's section, Naming (pick) for an unnamed ready result, else the Mixer
 *   card — so chips never swallow taps. Keyboard/AT `click` (detail 0) uses
 *   the same fallback; chips are not in the Tab order (plates + cards keep
 *   keyboard parity).
 * - **Drop zones**: while dragging, the six `DROP_ZONE_ANCHORS` render as DOM
 *   rings + labels from `DROP_ZONE_META`: valid = Potion Blue ring + uppercase
 *   label (`ADD TO MIXER n`, `SELL AT STALL`, `STORE ON SHELVES`), hovered
 *   valid brightens; invalid stays quiet (dashed neutral) until hovered, then
 *   turns `#FF7A5C` red with the FE-3a reason copy. An invalid drop toasts the
 *   reason (Base UI live region — never duplicated via `announce`) and
 *   wobbles that zone briefly (skipped under reduced motion). Invalid zones
 *   never highlight blue.
 * - **Ghost**: `DragGhost` (fixed, pointer-events-none) follows the pointer
 *   once past the threshold; no trailing/snap animation.
 * - **Reduced motion**: no pulse, no wobble, no transitions; drag, ghost,
 *   highlights and announcements all still work.
 */
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from "react"
import { cn } from "cn"

import type {
  InventoryExport,
  MarketExport,
  MixersResponse,
  MixesResponse,
} from "@/api/types"
import { playSfx } from "@/audio/sfx"
import { useToast } from "@/components/ui/use-toast"
import { GHOST_RETURN_MS, GHOST_SNAP_MS } from "@/lib/motion"
import {
  useGameStore,
  type DragSource,
  type DropTargetId,
  type Layer,
} from "@/stores/game.store"
import { DROP_ZONE_ANCHORS } from "@/three/anchors"
import { canDrop, type DropResult } from "@/three/interaction/dropRules"
import {
  DROP_ZONE_IDS,
  DROP_ZONE_META,
  createDropZones,
  hoverDropZone,
  resolvePointerDrop,
  type DropZone,
} from "@/three/interaction/dropZones"
import {
  ghostPosition,
  stagePointFromClient,
} from "@/three/interaction/dragGeometry"
import {
  getHubCameraFrame,
  projectAnchors,
  type ScreenPoint,
  type Vector3Like,
} from "@/three/useProjectedAnchors"
import { announce } from "../a11y/announce"
import { useDropIntent } from "../useDropIntent"
import { DragGhost } from "./DragGhost"
import {
  buildDragChips,
  buildDropSnapshot,
  clickLayerForSource,
  describeDragSource,
  dragStartAnnouncement,
  type DragChip,
  type DragGhostModel,
} from "./dragModel"

/** Stacking level of the drag overlay inside the hub shell (above plates z-10). */
export const DRAG_LAYER_Z_INDEX = 15

/** Half of the 44 px chip hit area (chips are centred on the projected object). */
export const CHIP_HALF_PX = 22

/** How long a rejected zone stays visible while wobbling. */
export const REJECT_WOBBLE_MS = 320

/** How long the one-shot drop confirmation ring stays at the drop point. */
export const DROP_FLASH_MS = 280

const WRONG_TARGET_COPY = "That doesn\u2019t go there."

const OFFSCREEN_TRANSFORM = "translate3d(-9999px, -9999px, 0)"

const CHIP_STYLE = {
  transform: OFFSCREEN_TRANSFORM,
  touchAction: "none",
} as const
const ZONE_STYLE = { transform: OFFSCREEN_TRANSFORM } as const
const RING_CENTER_STYLE = { transform: "translate(-50%, -50%)" } as const
const ROOT_STYLE = { zIndex: DRAG_LAYER_Z_INDEX } as const

/** Cursor travel helper: `armed` (≤ 7 px) → `active` (drag threshold passed). */
type DragPhase = "idle" | "armed" | "active"

interface RejectedZone {
  readonly id: DropTargetId
  readonly reason: string
  readonly nonce: number
}

interface DropFlash {
  readonly point: ScreenPoint
  readonly nonce: number
}

interface GhostExit {
  readonly model: DragGhostModel
  readonly point: { readonly left: number; readonly top: number }
  readonly mode: "snap" | "return"
  readonly nonce: number
  readonly source: { readonly left: number; readonly top: number } | null
}

export interface DragLayerProps {
  /** Active overlay layer: chips only exist in the hub pose (`kind: 'none'`). */
  layer: Layer
  /** Host pause (hidden tab, dialog, full-screen sheet): hides + cancels drags. */
  paused?: boolean
  /** Reduced motion: no pulse, wobble or transitions (drag still works). */
  reducedMotion: boolean
  inventory: InventoryExport | null | undefined
  market: MarketExport | null | undefined
  mixers: MixersResponse | null | undefined
  mixes: MixesResponse | null | undefined
  /** Fixed server-clock ms for deterministic tests (default `serverNow()`). */
  nowMs?: number
}

/**
 * Cursor drag-and-drop layer for the 3D hub. Mount once in `HubShell` over the
 * stage; requires `QueryClientProvider` (pick mutation) and the camera bridge
 * published by `CameraRig`.
 */
export function DragLayer({
  layer,
  paused = false,
  reducedMotion,
  inventory,
  market,
  mixers,
  mixes,
  nowMs,
}: DragLayerProps) {
  const mode = useGameStore((state) => state.mode)
  const drafts = useGameStore((state) => state.drafts)
  const phase = useGameStore((state): DragPhase =>
    state.drag === null ? "idle" : state.drag.active ? "active" : "armed"
  )
  const dragSource = useGameStore((state) =>
    state.drag?.active ? state.drag.source : null
  )
  const overZone = useGameStore((state) => state.drag?.overZone ?? null)
  const enabled = mode === "3d" && layer.kind === "none" && !paused

  const { toast } = useToast()
  const { runDrop } = useDropIntent()

  const [rejectedZone, setRejectedZone] = useState<RejectedZone | null>(null)
  const rejectNonceRef = useRef(0)
  const [dropFlash, setDropFlash] = useState<DropFlash | null>(null)
  const flashNonceRef = useRef(0)
  const [ghostExit, setGhostExit] = useState<GhostExit | null>(null)
  const exitNonceRef = useRef(0)
  const exitGhostRef = useRef<HTMLDivElement | null>(null)
  const lastGhostPointRef = useRef<{
    readonly left: number
    readonly top: number
  } | null>(null)
  const sourceGhostRef = useRef<{
    readonly left: number
    readonly top: number
  } | null>(null)

  /* ----------------------------- derived data --------------------------- */
  const snapshot = useMemo(
    () =>
      buildDropSnapshot({
        inventory,
        mixers,
        mixes,
        market,
        drafts,
        selection: null,
        now: nowMs,
      }),
    [inventory, mixers, mixes, market, drafts, nowMs]
  )
  const chips = useMemo(
    () => buildDragChips({ inventory, mixers, mixes }),
    [inventory, mixers, mixes]
  )
  const ghostModel = useMemo(
    () => (dragSource ? describeDragSource(dragSource, snapshot) : null),
    [dragSource, snapshot]
  )
  const showZones = phase === "active" || rejectedZone !== null

  const makeSnapshot = useCallback(
    () =>
      buildDropSnapshot({
        inventory,
        mixers,
        mixes,
        market,
        drafts,
        selection: null,
        now: nowMs,
      }),
    [inventory, mixers, mixes, market, drafts, nowMs]
  )

  /* --------------------------------- refs -------------------------------- */
  const rootRef = useRef<HTMLDivElement | null>(null)
  const ghostRef = useRef<HTMLDivElement | null>(null)
  const chipRefs = useRef<Map<string, HTMLButtonElement>>(new Map())
  const zoneRefs = useRef<Map<DropTargetId, HTMLDivElement>>(new Map())
  const ringRefs = useRef<Map<DropTargetId, HTMLDivElement>>(new Map())
  const latestChipScreensRef = useRef<Map<string, ScreenPoint>>(new Map())
  const latestZoneScreensRef = useRef<Map<DropTargetId, ScreenPoint>>(new Map())
  const latestZonesRef = useRef<DropZone[]>([])
  const lastFrameVersionRef = useRef(-1)
  const lastPointerRef = useRef<{
    x: number
    y: number
    touch: boolean
  } | null>(null)
  const pointerTypeRef = useRef("mouse")
  const captureRef = useRef<{ el: Element; pointerId: number } | null>(null)
  const announcedDragRef = useRef<DragSource | null>(null)

  /* --------------------------- DOM transform writes ---------------------- */
  const applyChipScreen = useCallback(
    (el: HTMLButtonElement, point: ScreenPoint): void => {
      if (!point.visible || !point.onScreen) {
        el.style.visibility = "hidden"
        return
      }
      el.style.visibility = "visible"
      el.style.transform = `translate3d(${point.x - CHIP_HALF_PX}px, ${point.y - CHIP_HALF_PX}px, 0)`
    },
    []
  )

  const applyZoneScreen = useCallback(
    (el: HTMLDivElement, point: ScreenPoint): void => {
      if (!point.visible || !point.onScreen) {
        el.style.visibility = "hidden"
        return
      }
      el.style.visibility = "visible"
      el.style.transform = `translate3d(${point.x}px, ${point.y}px, 0)`
    },
    []
  )

  /** Projects the six drop-zone anchors right now (fresh camera frame). */
  const projectZonesFresh = useCallback((): DropZone[] => {
    const frame = getHubCameraFrame()
    if (!frame) return latestZonesRef.current
    const points = {} as Record<DropTargetId, Vector3Like>
    for (const id of DROP_ZONE_IDS) points[id] = DROP_ZONE_ANCHORS[id]
    const projected = projectAnchors(
      points,
      frame.camera,
      frame.width,
      frame.height
    )
    const anchors: Partial<Record<DropTargetId, ScreenPoint>> = {}
    for (const id of DROP_ZONE_IDS) anchors[id] = projected[id]
    const zones = createDropZones(anchors, {
      viewport: { width: frame.width, height: frame.height },
    })
    latestZonesRef.current = zones
    return zones
  }, [])

  /**
   * rAF projection: projects chips + zones only when the published camera frame
   * version changed (or when forced after a structural change), writes DOM
   * transforms and refreshes the hovered zone if the camera drifted mid-drag.
   */
  const syncProjection = useCallback(
    (force: boolean): void => {
      const frame = getHubCameraFrame()
      if (!frame) {
        lastFrameVersionRef.current = -1
        return
      }
      if (!force && frame.version === lastFrameVersionRef.current) return
      lastFrameVersionRef.current = frame.version

      const points: Record<string, Vector3Like> = {}
      for (const chip of chips) points[chip.id] = chip.world
      for (const id of DROP_ZONE_IDS) points[id] = DROP_ZONE_ANCHORS[id]
      const projected = projectAnchors(
        points,
        frame.camera,
        frame.width,
        frame.height
      )

      const chipScreens = new Map<string, ScreenPoint>()
      for (const chip of chips) {
        const point = projected[chip.id]
        if (!point) continue
        chipScreens.set(chip.id, point)
        const el = chipRefs.current.get(chip.id)
        if (el) applyChipScreen(el, point)
      }
      latestChipScreensRef.current = chipScreens

      const zoneAnchors: Partial<Record<DropTargetId, ScreenPoint>> = {}
      const zoneScreens = new Map<DropTargetId, ScreenPoint>()
      for (const id of DROP_ZONE_IDS) {
        const point = projected[id]
        if (!point) continue
        zoneScreens.set(id, point)
        zoneAnchors[id] = point
        const el = zoneRefs.current.get(id)
        if (el) applyZoneScreen(el, point)
      }
      latestZoneScreensRef.current = zoneScreens
      latestZonesRef.current = createDropZones(zoneAnchors, {
        viewport: { width: frame.width, height: frame.height },
      })

      // Camera drift while dragging (parallax easing back to rest) → refresh hover.
      const state = useGameStore.getState()
      const drag = state.drag
      const pointer = lastPointerRef.current
      if (drag?.active && pointer) {
        const stagePoint = stagePointFromClient(
          pointer.x,
          pointer.y,
          rootRef.current?.getBoundingClientRect()
        )
        const hover = stagePoint
          ? hoverDropZone(
              latestZonesRef.current,
              stagePoint,
              drag.source,
              makeSnapshot(),
              { touch: pointer.touch }
            )
          : null
        state.setDragTarget(hover?.zoneId ?? null)
      }
    },
    [applyChipScreen, applyZoneScreen, chips, makeSnapshot]
  )

  const setChipRef = useCallback(
    (id: string, el: HTMLButtonElement | null): void => {
      if (!el) {
        chipRefs.current.delete(id)
        return
      }
      chipRefs.current.set(id, el)
      const point = latestChipScreensRef.current.get(id)
      if (point) applyChipScreen(el, point)
    },
    [applyChipScreen]
  )

  const setZoneRef = useCallback(
    (id: DropTargetId, el: HTMLDivElement | null): void => {
      if (!el) {
        zoneRefs.current.delete(id)
        return
      }
      zoneRefs.current.set(id, el)
      const point = latestZoneScreensRef.current.get(id)
      if (point) applyZoneScreen(el, point)
    },
    [applyZoneScreen]
  )

  const setRingRef = useCallback(
    (id: DropTargetId, el: HTMLDivElement | null): void => {
      if (!el) {
        ringRefs.current.delete(id)
        return
      }
      ringRefs.current.set(id, el)
    },
    []
  )

  const releaseCapture = useCallback((): void => {
    const capture = captureRef.current
    captureRef.current = null
    if (!capture) return
    const target = capture.el as Element & {
      releasePointerCapture?: (pointerId: number) => void
    }
    try {
      target.releasePointerCapture?.(capture.pointerId)
    } catch {
      // Capture may already be gone (pointercancel / element detached).
    }
  }, [])

  const applyGhostAt = useCallback(
    (clientX: number, clientY: number, touch: boolean): void => {
      const el = ghostRef.current
      if (!el) return
      const viewport =
        typeof window === "undefined"
          ? { width: 0, height: 0 }
          : { width: window.innerWidth, height: window.innerHeight }
      const point = ghostPosition(clientX, clientY, touch, viewport)
      lastGhostPointRef.current = { left: point.left, top: point.top }
      el.style.transform = `translate3d(${point.left}px, ${point.top}px, 0)`
    },
    []
  )

  const updateHoverAt = useCallback(
    (clientX: number, clientY: number, touch: boolean): void => {
      const drag = useGameStore.getState().drag
      if (!drag?.active) return
      const stagePoint = stagePointFromClient(
        clientX,
        clientY,
        rootRef.current?.getBoundingClientRect()
      )
      if (!stagePoint) return
      const zones = projectZonesFresh()
      const hover = hoverDropZone(
        zones,
        stagePoint,
        drag.source,
        makeSnapshot(),
        {
          touch,
        }
      )
      useGameStore.getState().setDragTarget(hover?.zoneId ?? null)
    },
    [makeSnapshot, projectZonesFresh]
  )

  /** Tap/click without drag: open the matching layer (see `clickLayerForSource`). */
  const activateSource = useCallback(
    (source: DragSource): void => {
      useGameStore
        .getState()
        .openLayer(clickLayerForSource(source, mixes?.mixes ?? []))
    },
    [mixes]
  )

  /* ------------------------------- effects ------------------------------- */
  // Position immediately after commit (new chips / zones / phase flips).
  useLayoutEffect(() => {
    if (!enabled) return
    syncProjection(true)
  }, [enabled, showZones, phase, syncProjection])

  // One rAF loop while the layer is live; checks the camera frame version only.
  useEffect(() => {
    if (!enabled) return
    if (typeof requestAnimationFrame !== "function") {
      syncProjection(true)
      return
    }
    let cancelled = false
    let handle = 0
    const tick = () => {
      if (cancelled) return
      syncProjection(false)
      handle = requestAnimationFrame(tick)
    }
    handle = requestAnimationFrame(tick)
    return () => {
      cancelled = true
      cancelAnimationFrame(handle)
    }
  }, [enabled, syncProjection])

  // Leaving the hub pose / pausing cancels any drag in progress.
  useEffect(() => {
    if (enabled) return
    const state = useGameStore.getState()
    if (state.drag !== null) state.cancelDrag()
  }, [enabled])

  // Unmount (layer closed, 2D switch) never leaves a stale drag in the store.
  useEffect(
    () => () => {
      const state = useGameStore.getState()
      if (state.drag !== null) state.cancelDrag()
    },
    []
  )

  // Position the freshly mounted ghost at the current pointer.
  useLayoutEffect(() => {
    if (phase !== "active" || ghostModel === null) return
    const drag = useGameStore.getState().drag
    if (!drag) return
    applyGhostAt(drag.x, drag.y, pointerTypeRef.current === "touch")
  }, [phase, ghostModel, applyGhostAt])

  // One polite announcement when a drag passes the threshold (per drag).
  useEffect(() => {
    if (phase !== "active" || dragSource === null) {
      announcedDragRef.current = null
      return
    }
    if (announcedDragRef.current === dragSource) return
    announcedDragRef.current = dragSource
    announce(dragStartAnnouncement(dragSource, makeSnapshot()))
    playSfx("drag-pick")
  }, [phase, dragSource, makeSnapshot])

  // Rejected zone: wobble (WAAPI, skipped under reduced motion) then clear.
  useEffect(() => {
    const rejected = rejectedZone
    if (!rejected) return
    const ring = ringRefs.current.get(rejected.id)
    if (ring && typeof ring.animate === "function" && !reducedMotion) {
      try {
        ring.animate(
          [
            { translate: "0 0" },
            { translate: "-5px 0" },
            { translate: "5px 0" },
            { translate: "-3px 0" },
            { translate: "3px 0" },
            { translate: "0 0" },
          ],
          { duration: 280, easing: "ease-in-out" }
        )
      } catch {
        // Cosmetic only.
      }
    }
    const timer = setTimeout(() => {
      setRejectedZone((current) =>
        current && current.nonce === rejected.nonce ? null : current
      )
    }, REJECT_WOBBLE_MS)
    return () => clearTimeout(timer)
  }, [rejectedZone, reducedMotion])

  // Drop confirmation ring: one-shot flash at the hovered zone, then clear.
  useEffect(() => {
    const flash = dropFlash
    if (!flash) return
    const timer = setTimeout(() => {
      setDropFlash((current) =>
        current && current.nonce === flash.nonce ? null : current
      )
    }, DROP_FLASH_MS)
    return () => clearTimeout(timer)
  }, [dropFlash])

  // Ghost exit: snap/squash onto a drop target, or glide back to the source
  // on cancel. Skipped entirely under reduced motion (the ghost just hides).
  useLayoutEffect(() => {
    const exit = ghostExit
    if (!exit) return
    const el = exitGhostRef.current
    let raf: number | null = null
    if (el) {
      const transform = (left: number, top: number) =>
        `translate3d(${left}px, ${top}px, 0)`
      if (exit.mode === "snap") {
        el.style.transform = `${transform(exit.point.left, exit.point.top)} scaleY(0.96)`
      } else {
        el.style.transform = transform(exit.point.left, exit.point.top)
        // Flush styles so the transition runs from the drop point, not off-screen.
        void el.offsetWidth
        el.classList.add(
          "transition-transform",
          "duration-[var(--cf-dur-fast)]",
          "ease-[var(--cf-ease-out)]"
        )
        const target = exit.source ?? exit.point
        if (typeof requestAnimationFrame === "function") {
          raf = requestAnimationFrame(() => {
            el.style.transform = transform(target.left, target.top)
          })
        } else {
          el.style.transform = transform(target.left, target.top)
        }
      }
    }
    const duration = exit.mode === "snap" ? GHOST_SNAP_MS : GHOST_RETURN_MS
    const timer = setTimeout(() => {
      setGhostExit((current) =>
        current && current.nonce === exit.nonce ? null : current
      )
    }, duration)
    return () => {
      clearTimeout(timer)
      if (raf !== null) cancelAnimationFrame(raf)
    }
  }, [ghostExit])

  // Window-level drag listeners while a pointer is captured (armed or active).
  const armed = phase !== "idle"
  useEffect(() => {
    if (!armed || typeof window === "undefined") return

    const onMove = (event: PointerEvent) => {
      const state = useGameStore.getState()
      const drag = state.drag
      if (!drag || drag.pointerId !== event.pointerId) return
      const pointerType = event.pointerType || pointerTypeRef.current
      pointerTypeRef.current = pointerType
      const touch = pointerType === "touch"
      lastPointerRef.current = { x: event.clientX, y: event.clientY, touch }
      state.moveDrag(event.clientX, event.clientY)
      const next = useGameStore.getState().drag
      if (!next || !next.active) return
      updateHoverAt(event.clientX, event.clientY, touch)
      applyGhostAt(event.clientX, event.clientY, touch)
    }

    const onUp = (event: PointerEvent) => {
      const state = useGameStore.getState()
      const drag = state.drag
      if (!drag || drag.pointerId !== event.pointerId) return
      const pointerType = event.pointerType || pointerTypeRef.current
      const touch = pointerType === "touch"
      // The pointerup sample also decides whether the 7 px threshold was passed.
      state.moveDrag(event.clientX, event.clientY)
      const finalDrag = useGameStore.getState().drag
      if (!finalDrag) return
      lastPointerRef.current = null
      releaseCapture()

      if (!finalDrag.active) {
        useGameStore.getState().endDrag()
        activateSource(finalDrag.source)
        return
      }

      const stagePoint = stagePointFromClient(
        event.clientX,
        event.clientY,
        rootRef.current?.getBoundingClientRect()
      )
      const zones = projectZonesFresh()
      const resolution = stagePoint
        ? resolvePointerDrop(
            zones,
            stagePoint,
            finalDrag.source,
            makeSnapshot(),
            {
              touch,
            }
          )
        : null
      const startGhostExit = (mode: "snap" | "return"): void => {
        if (reducedMotion) return
        const point = lastGhostPointRef.current
        if (point === null) return
        exitNonceRef.current += 1
        setGhostExit({
          model: describeDragSource(finalDrag.source, makeSnapshot()),
          point,
          mode,
          nonce: exitNonceRef.current,
          source: mode === "return" ? sourceGhostRef.current : null,
        })
      }
      if (!resolution || resolution.zoneId === null) {
        startGhostExit("return")
        useGameStore.getState().endDrag()
        return // silent cancel
      }
      if (resolution.valid) {
        if (!reducedMotion) {
          const zonePoint = latestZoneScreensRef.current.get(
            resolution.zoneId
          )
          if (zonePoint) {
            flashNonceRef.current += 1
            setDropFlash({ point: zonePoint, nonce: flashNonceRef.current })
          }
        }
        startGhostExit("snap")
        useGameStore.getState().endDrag()
        playSfx("drag-drop")
        void runDrop(resolution.intent)
        return
      }
      // Invalid zone: wooden "no" + toast the FE-3a reason (toast has its own live region).
      useGameStore.getState().endDrag()
      playSfx("drag-reject")
      toast({ title: resolution.reason, type: "warning" })
      if (!reducedMotion) {
        rejectNonceRef.current += 1
        setRejectedZone({
          id: resolution.zoneId,
          reason: resolution.reason,
          nonce: rejectNonceRef.current,
        })
      }
    }

    const returnGhostOnCancel = (): void => {
      if (reducedMotion) return
      const current = useGameStore.getState().drag
      if (!current?.active) return
      const point = lastGhostPointRef.current
      if (point === null) return
      exitNonceRef.current += 1
      setGhostExit({
        model: describeDragSource(current.source, makeSnapshot()),
        point,
        mode: "return",
        nonce: exitNonceRef.current,
        source: sourceGhostRef.current,
      })
    }

    const onCancel = (event: PointerEvent) => {
      const drag = useGameStore.getState().drag
      if (!drag || drag.pointerId !== event.pointerId) return
      lastPointerRef.current = null
      releaseCapture()
      returnGhostOnCancel()
      useGameStore.getState().cancelDrag()
    }

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" && event.key !== "Esc") return
      if (useGameStore.getState().drag === null) return
      lastPointerRef.current = null
      releaseCapture()
      returnGhostOnCancel()
      useGameStore.getState().cancelDrag()
    }

    const onBlur = () => {
      if (useGameStore.getState().drag === null) return
      lastPointerRef.current = null
      releaseCapture()
      returnGhostOnCancel()
      useGameStore.getState().cancelDrag()
    }

    window.addEventListener("pointermove", onMove)
    window.addEventListener("pointerup", onUp)
    window.addEventListener("pointercancel", onCancel)
    window.addEventListener("keydown", onKeyDown)
    window.addEventListener("blur", onBlur)
    return () => {
      window.removeEventListener("pointermove", onMove)
      window.removeEventListener("pointerup", onUp)
      window.removeEventListener("pointercancel", onCancel)
      window.removeEventListener("keydown", onKeyDown)
      window.removeEventListener("blur", onBlur)
    }
  }, [
    armed,
    activateSource,
    applyGhostAt,
    makeSnapshot,
    projectZonesFresh,
    reducedMotion,
    releaseCapture,
    runDrop,
    toast,
    updateHoverAt,
  ])

  /* ----------------------------- pointerdown ----------------------------- */
  const handleChipPointerDown = useCallback(
    (event: ReactPointerEvent<HTMLButtonElement>, chip: DragChip): void => {
      if (!enabled) return
      if (event.button !== 0) return
      const state = useGameStore.getState()
      if (state.drag !== null) return
      event.preventDefault()
      setRejectedZone(null)

      const el = event.currentTarget
      const pointerId = event.pointerId
      if (typeof el.setPointerCapture === "function") {
        try {
          el.setPointerCapture(pointerId)
        } catch {
          // jsdom / unsupported capture: window listeners still receive events.
        }
      }
      state.beginDrag({
        source: chip.source,
        pointerId,
        startX: event.clientX,
        startY: event.clientY,
        x: event.clientX,
        y: event.clientY,
      })
      if (useGameStore.getState().drag === null) {
        try {
          el.releasePointerCapture?.(pointerId)
        } catch {
          // ignore
        }
        return
      }
      captureRef.current = { el, pointerId }
      const pointerType = event.pointerType || "mouse"
      pointerTypeRef.current = pointerType
      lastPointerRef.current = {
        x: event.clientX,
        y: event.clientY,
        touch: pointerType === "touch",
      }
      const viewport =
        typeof window === "undefined"
          ? { width: 0, height: 0 }
          : { width: window.innerWidth, height: window.innerHeight }
      sourceGhostRef.current = ghostPosition(
        event.clientX,
        event.clientY,
        pointerType === "touch",
        viewport
      )
      lastGhostPointRef.current = sourceGhostRef.current
    },
    [enabled]
  )

  const handleChipClick = useCallback(
    (event: ReactMouseEvent<HTMLButtonElement>, chip: DragChip): void => {
      // Keyboard / assistive-tech activation only; pointer clicks are settled
      // by the pointerup handler above.
      if (event.detail !== 0) return
      activateSource(chip.source)
    },
    [activateSource]
  )

  /* --------------------------------- render ------------------------------ */
  if (!enabled) return null

  const dragging = phase === "active"
  const activeSource = dragging ? dragSource : null
  const zoneResults = new Map<DropTargetId, DropResult>()
  if (activeSource) {
    for (const id of DROP_ZONE_IDS) {
      zoneResults.set(id, canDrop(activeSource, id, snapshot))
    }
  }

  return (
    <div
      ref={rootRef}
      data-slot="drag-layer"
      data-state={phase}
      data-zones-visible={showZones ? "true" : undefined}
      style={ROOT_STYLE}
      className="pointer-events-none absolute inset-0 overflow-visible select-none"
    >
      {chips.map((chip) => {
        const chipDragging = phase !== "idle"
        return (
          <button
            key={chip.id}
            ref={(el) => setChipRef(chip.id, el)}
            type="button"
            tabIndex={-1}
            draggable={false}
            data-slot="drag-chip"
            data-drag-chip={chip.id}
            data-drag-kind={chip.kind}
            data-slot-index={chip.kind === "slot" ? chip.slotIndex : undefined}
            data-mixer-slot={
              chip.kind === "result" ? chip.mixerSlot : undefined
            }
            data-material-id={chip.materialId ?? undefined}
            data-dragging={chipDragging ? "true" : undefined}
            aria-label={chip.ariaLabel}
            aria-hidden={dragging ? true : undefined}
            onPointerDown={(event) => handleChipPointerDown(event, chip)}
            onClick={(event) => handleChipClick(event, chip)}
            style={CHIP_STYLE}
            className={cn(
              "group pointer-events-auto absolute top-0 left-0 flex size-11 cursor-grab touch-none items-center justify-center rounded-full bg-transparent p-0 outline-none select-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cf-potion active:cursor-grabbing",
              dragging && "pointer-events-none opacity-0",
              phase === "armed" && "opacity-70"
            )}
          >
            {/* Subtle brass grip dot: marks the handle without hiding the art. */}
            <span
              aria-hidden="true"
              data-slot="drag-chip-grip"
              className="pointer-events-none absolute right-0 bottom-0 inline-flex size-3.5 items-center justify-center rounded-full border-2 border-cf-walnut bg-cf-brass opacity-90 shadow-sm group-hover:opacity-100 group-focus-visible:outline-2 group-focus-visible:outline-offset-1 group-focus-visible:outline-cf-potion"
            >
              <span className="block size-1 rounded-full bg-cf-walnut" />
            </span>
          </button>
        )
      })}

      {showZones
        ? DROP_ZONE_IDS.map((id) => {
            const meta = DROP_ZONE_META[id]
            const result = zoneResults.get(id)
            const valid = result?.ok === true
            const hovered = dragging && overZone === id
            const rejected = rejectedZone?.id === id
            const invalidActive = !valid && (hovered || rejected)
            const reason = invalidActive
              ? hovered
                ? result && !result.ok
                  ? result.reason
                  : WRONG_TARGET_COPY
                : (rejectedZone?.reason ?? WRONG_TARGET_COPY)
              : null
            const tone = valid ? "valid" : invalidActive ? "invalid" : "quiet"
            return (
              <div
                key={id}
                ref={(el) => setZoneRef(id, el)}
                data-slot="drop-zone"
                data-zone-id={id}
                data-zone-kind={meta.kind}
                data-tone={tone}
                data-valid={valid ? "true" : "false"}
                data-hovered={hovered ? "true" : undefined}
                data-rejected={rejected ? "true" : undefined}
                aria-hidden="true"
                style={ZONE_STYLE}
                className="pointer-events-none absolute top-0 left-0 will-change-transform"
              >
                <div
                  ref={(el) => setRingRef(id, el)}
                  data-slot="drop-zone-ring"
                  style={RING_CENTER_STYLE}
                  className={cn(
                    "absolute top-0 left-0 flex items-center justify-center rounded-full",
                    valid &&
                      (hovered
                        ? "size-24 border-4 border-cf-potion bg-cf-potion/25 shadow-[0_0_0_4px_rgba(70,141,209,0.35),0_0_28px_rgba(70,141,209,0.65)]"
                        : "size-20 border-2 border-cf-potion bg-cf-potion/10 shadow-[0_0_0_3px_rgba(70,141,209,0.3),0_0_18px_rgba(70,141,209,0.45)] motion-safe:animate-pulse"),
                    invalidActive &&
                      "size-24 border-2 border-cf-alert-dark bg-cf-alert-dark/20 shadow-[0_0_0_3px_rgba(240,138,110,0.3),0_0_20px_rgba(240,138,110,0.45)]",
                    !valid &&
                      !invalidActive &&
                      "size-16 border-2 border-dashed border-cf-parchment/45 bg-cf-shadow/25 opacity-70"
                  )}
                >
                  {valid ? (
                    <span
                      data-slot="drop-zone-label"
                      className={cn(
                        "pointer-events-none absolute top-full left-1/2 mt-2 -translate-x-1/2 rounded-full border border-cf-potion/70 bg-cf-walnut/95 px-2.5 py-1 font-display text-[10px] leading-none font-semibold tracking-wide whitespace-nowrap text-cf-glass uppercase shadow-lg shadow-black/30",
                        hovered && "bg-cf-deepwood"
                      )}
                    >
                      {meta.label}
                    </span>
                  ) : invalidActive && reason !== null ? (
                    <span
                      data-slot="drop-zone-reason"
                      className="pointer-events-none absolute top-full left-1/2 mt-2 w-max max-w-[15rem] -translate-x-1/2 rounded-xl border border-cf-alert-dark/70 bg-cf-walnut/95 px-2.5 py-1 text-center font-body text-xs leading-snug font-bold text-cf-alert-dark shadow-lg shadow-black/30"
                    >
                      {reason}
                    </span>
                  ) : null}
                </div>
              </div>
            )
          })
        : null}

      {dropFlash !== null && !reducedMotion ? (
        <div
          data-slot="drop-flash"
          aria-hidden="true"
          style={{
            transform: `translate3d(${dropFlash.point.x}px, ${dropFlash.point.y}px, 0)`,
          }}
          className="pointer-events-none absolute top-0 left-0 z-20"
        >
          <span className="absolute block size-24 -translate-x-1/2 -translate-y-1/2 rounded-full border-4 border-cf-potion animate-cf-flash motion-reduce:hidden" />
        </div>
      ) : null}

      {dragging && ghostModel !== null ? (
        <DragGhost model={ghostModel} ghostRef={ghostRef} />
      ) : null}

      {ghostExit !== null ? (
        <DragGhost model={ghostExit.model} ghostRef={exitGhostRef} />
      ) : null}
    </div>
  )
}

export default DragLayer
