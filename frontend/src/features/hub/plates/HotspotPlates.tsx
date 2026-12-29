/**
 * DOM hotspot plates for the 3D hub (design 04 §8.3–8.4, §10.1, §13.6;
 * UX §3–§5; FE-2h).
 *
 * Every 3D station hotspot is mirrored by a real DOM button positioned at the
 * projection of its world anchor. `useProjectedAnchors` runs one rAF loop
 * outside the Canvas and writes `transform` straight to anchor refs — plates
 * never re-render per frame, only when their label/state changes.
 *
 * - `banner` is the `BannerPlaque` button tagged `data-hotspot-id="banner"`
 *   (same action: open the Player layer).
 * - Generic plates render in §8.4 keyboard order, ≥44 px targets. Locked
 *   shelves/mixers show a lock + cost and open the Upgrade dialog; the chest
 *   plate says only `CHEST`.
 * - **Reveal mode** (`reveal` prop — no floating labels at rest): plates are
 *   hidden (`data-revealed="false"`, `opacity-0`, `pointer-events-none`) and
 *   only the plate matching `reveal.hoveredId` (cursor over the 3D object or
 *   the plate itself) or the keyboard-focused plate (`focusedId`, tracked from
 *   group focus/blur) is shown (`data-revealed="true"`). Hidden plates stay
 *   mounted (roving Tab stop, `pendingFocus` lookups) and visible to assistive
 *   tech — only their visuals/pointer hit area are removed. Every plate's
 *   visibility flag lives on its wrapper `[data-slot="hotspot-reveal"]`
 *   (`button.closest("[data-revealed]")`). While `inert` (layer/dialog open)
 *   all plates are hidden in reveal mode. Without `reveal` the legacy
 *   always-visible behaviour is kept for existing callers/tests.
 * - When a layer or dialog is open the group is `inert` (not focusable /
 *   clickable) while the overlay owns focus.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import type {
  FocusEvent,
  KeyboardEvent,
  PointerEvent as ReactPointerEvent,
  RefObject,
} from "react"
import { HourglassIcon, LockIcon, SparklesIcon } from "lucide-react"
import { cn } from "cn"

import type {
  InventoryExport,
  MarketExport,
  MixersResponse,
  MixesResponse,
  Profile,
} from "@/api/types"
import { BannerPlaque } from "@/features/hub/stations/player/BannerPlaque"
import type { Layer } from "@/stores/game.store"
import { isHotspotId, visibleHotspotIds, type HotspotId } from "@/three/anchors"
import {
  useProjectedAnchors,
  type ProjectedAnchorMap,
} from "@/three/useProjectedAnchors"
import { SKIP_LINK_TARGET_ID } from "../a11y/SkipLink"
import {
  buildHotspotModels,
  hasShelf3Hotspot,
  hasShelf4Hotspot,
  type HotspotAction,
  type HotspotPlateModel,
} from "./hotspotModel"

/**
 * Hover/focus reveal state (from `useHotspotHover`). When passed, plates are
 * hidden at rest and only the hovered (`hoveredId`, object or plate) or
 * keyboard-focused plate is shown.
 */
export interface HotspotPlatesReveal {
  /** Effective hovered hotspot (`useHotspotHover().hoveredId`). */
  hoveredId: HotspotId | null
  /** Plate self-hover (`useHotspotHover().setPlateHovered`). */
  onPlateHover: (id: HotspotId | null) => void
}

export interface HotspotPlatesProps {
  /** Active layer (drives `active` state and hides the chest plate when open). */
  layer: Layer
  profile: Profile | null
  inventory: InventoryExport | null | undefined
  mixers: MixersResponse | null | undefined
  mixes: MixesResponse | null | undefined
  market: MarketExport | null | undefined
  notices: number
  discoveryCount: number
  finishingIds: readonly number[]
  /** Enables the projection loop and renders the group (3D only). */
  enabled: boolean
  /** A layer or dialog is open: plates stay visible but inert. */
  inert: boolean
  /** Level-up badge level from the game store (BannerPlaque "Level n!"). */
  levelUpLevel?: number | null
  /** Profile refetch in flight → subtle "Updating…" mark on the banner. */
  bannerUpdating?: boolean
  onAction: (action: HotspotAction, model: HotspotPlateModel) => void
  onGroupKeyDown: (event: KeyboardEvent<HTMLElement>) => void
  onGroupFocus: (event: FocusEvent<HTMLElement>) => void
  groupRef: RefObject<HTMLDivElement | null>
  /** Fixed server-clock ms for deterministic tests (optional). */
  nowMs?: number
  /**
   * Enables reveal-on-hover/focus mode (no floating labels at rest). Omit to
   * keep the legacy always-visible plates.
   */
  reveal?: HotspotPlatesReveal
}

/** Initial off-screen transform applied until the first camera frame lands. */
const OFFSCREEN_TRANSFORM = "translate3d(-9999px, -9999px, 0)"

const PLATE_BASE =
  "pointer-events-auto relative inline-flex min-h-11 min-w-11 max-w-[14rem] cursor-pointer flex-col items-center justify-center gap-1 rounded-2xl border border-cf-frame/15 bg-card px-2.5 py-1.5 text-center text-cf-walnut shadow-lg shadow-black/15 transition-[translate,scale,box-shadow,background-color] duration-150 hover:-translate-y-0.5 hover:bg-cf-frost hover:shadow-xl hover:shadow-black/20 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cf-potion motion-reduce:transition-none"

const REVEAL_BASE =
  "transition-[opacity,translate,scale] duration-150 ease-out motion-reduce:transition-none"

/** Opacity/translate/scale of the reveal wrapper (hidden at rest, pops in). */
function revealStateClasses(revealed: boolean): string {
  return revealed
    ? "translate-y-0 scale-100 opacity-100"
    : "pointer-events-none translate-y-1 scale-95 opacity-0"
}

/** `[data-hotspot-id]` element containing `target` (group focus tracking). */
function hotspotIdFromTarget(target: EventTarget | null): HotspotId | null {
  if (target === null || typeof target !== "object") return null
  const element = target as {
    closest?: (selector: string) => Element | null
  }
  const button = element.closest?.("[data-hotspot-id]")
  const id = button?.getAttribute("data-hotspot-id") ?? null
  return isHotspotId(id) ? id : null
}

/** `target` when it is a DOM node inside `group`, else `null`. */
function focusTargetInside(
  group: HTMLElement | null,
  target: EventTarget | null
): EventTarget | null {
  if (group === null || target === null) return null
  const node = target as Node
  if (typeof node.nodeType !== "number") return null
  return group.contains(node) ? target : null
}

function plateStateClasses(model: HotspotPlateModel): string {
  if (model.locked) return "bg-cf-parchment/95"
  switch (model.state) {
    case "ready":
      return "bg-cf-frost"
    case "ready-unnamed":
      return "border-cf-amber bg-cf-brass"
    case "finishing":
      return "bg-cf-parchment"
    case "mixing":
      return "bg-cf-parchment"
    default:
      return ""
  }
}

function StateIcon({ model }: { model: HotspotPlateModel }) {
  if (model.locked) {
    return <LockIcon aria-hidden="true" className="size-3.5 shrink-0" />
  }
  if (model.state === "mixing" || model.state === "finishing") {
    return <HourglassIcon aria-hidden="true" className="size-3.5 shrink-0" />
  }
  if (model.state === "ready" || model.state === "ready-unnamed") {
    return <SparklesIcon aria-hidden="true" className="size-3.5 shrink-0" />
  }
  return null
}

interface PlateButtonProps {
  model: HotspotPlateModel
  active: boolean
  inert: boolean
  /** False = hidden at rest (reveal mode): not hoverable/clickable. */
  revealed: boolean
  onActivate: (model: HotspotPlateModel) => void
}

function PlateButton({
  model,
  active,
  inert,
  revealed,
  onActivate,
}: PlateButtonProps) {
  const hasCaption = model.caption !== ""
  const badge = model.badge
  const unaffordable = model.locked && model.affordable === false
  return (
    <button
      type="button"
      data-hotspot-id={model.id}
      data-kind={model.kind}
      data-state={model.state}
      data-locked={model.locked ? "true" : undefined}
      data-affordable={
        model.affordable === null ? undefined : String(model.affordable)
      }
      data-active={active ? "true" : undefined}
      data-ready-name={model.readyName ?? undefined}
      aria-label={model.ariaLabel}
      tabIndex={-1}
      onClick={() => onActivate(model)}
      className={cn(
        PLATE_BASE,
        plateStateClasses(model),
        active && "outline-2 outline-offset-2 outline-cf-amber",
        inert && "cursor-default opacity-70",
        !revealed && "pointer-events-none"
      )}
    >
      <span className="flex items-center justify-center gap-1.5">
        <StateIcon model={model} />
        <span className="font-display text-xs leading-[1.35] tracking-wide uppercase">
          {model.label}
        </span>
      </span>
      {hasCaption ? (
        <span
          data-slot="hotspot-caption"
          className={cn(
            "flex items-center justify-center gap-1 font-pixel text-sm leading-none font-bold",
            unaffordable ? "text-cf-alert" : "text-cf-deepwood",
            model.state === "finishing" && "text-cf-oak"
          )}
        >
          {model.caption}
        </span>
      ) : null}
      {badge > 0 ? (
        <span
          data-slot="hotspot-badge"
          aria-hidden="true"
          className="absolute -top-2 -right-2 inline-flex min-h-6 min-w-6 items-center justify-center rounded-full border border-cf-walnut/20 bg-cf-brass px-1 font-display text-[10px] leading-none font-semibold text-cf-walnut shadow-md shadow-black/15"
        >
          {badge > 9 ? "9+" : badge}
        </span>
      ) : null}
    </button>
  )
}

/**
 * Positioned hotspot plates + BannerPlaque. Safe to mount only in 3D mode
 * (`enabled`); returns `null` while disabled.
 */
export function HotspotPlates({
  layer,
  profile,
  inventory,
  mixers,
  mixes,
  market,
  notices,
  discoveryCount,
  finishingIds,
  enabled,
  inert,
  levelUpLevel = null,
  bannerUpdating = false,
  onAction,
  onGroupKeyDown,
  onGroupFocus,
  groupRef,
  nowMs,
  reveal,
}: HotspotPlatesProps) {
  const [focusedId, setFocusedId] = useState<HotspotId | null>(null)

  // Last input modality (default "keyboard": initial Tab navigation and tests
  // that focus a plate without pointer events still reveal it). Focus only
  // reveals a plate for keyboard-originated focus — programmatic focus restore
  // after a pointer close (Back chip / dialog close) must not leave a plate
  // stuck visible. The listeners run in the capture phase so the modality is
  // updated before focus moves anywhere.
  const modalityRef = useRef<"keyboard" | "pointer">("keyboard")
  const revealActive = reveal !== undefined
  useEffect(() => {
    if (!enabled || !revealActive) return
    if (typeof document === "undefined") return
    const handleKeyDown = () => {
      modalityRef.current = "keyboard"
    }
    const clearFocused = () => {
      setFocusedId((previous) => (previous === null ? previous : null))
    }
    const handlePointer = (event: Event) => {
      modalityRef.current = "pointer"
      // A pointer press on empty space / elsewhere in the UI hides a
      // keyboard-revealed plate. A press landing on a plate keeps it revealed
      // long enough for the click to land (hiding it mid-click would drop the
      // click in real browsers); the click / cancel below clears it right
      // after activation, and opening its layer also clears via `inert`.
      const target = event.target
      const onPlate =
        target !== null &&
        typeof target === "object" &&
        (target as { closest?: (selector: string) => Element | null }).closest?.(
          "[data-hotspot-id]"
        ) != null
      if (onPlate) return
      clearFocused()
    }
    const handleClick = () => {
      // Runs after React's click activation (bubble phase on document).
      if (modalityRef.current === "pointer") clearFocused()
    }
    document.addEventListener("keydown", handleKeyDown, true)
    document.addEventListener("pointerdown", handlePointer, true)
    document.addEventListener("mousedown", handlePointer, true)
    document.addEventListener("touchstart", handlePointer, true)
    document.addEventListener("pointercancel", clearFocused, true)
    document.addEventListener("click", handleClick)
    return () => {
      document.removeEventListener("keydown", handleKeyDown, true)
      document.removeEventListener("pointerdown", handlePointer, true)
      document.removeEventListener("mousedown", handlePointer, true)
      document.removeEventListener("touchstart", handlePointer, true)
      document.removeEventListener("pointercancel", clearFocused, true)
      document.removeEventListener("click", handleClick)
    }
  }, [enabled, revealActive])

  // Leaving the hub pose (layer/dialog open → inert): forget keyboard focus so
  // no stale plate pops back up when the close-up layer goes away. Adjusted
  // during render (React's derived-state pattern) rather than in an effect.
  const [prevInert, setPrevInert] = useState(inert)
  if (prevInert !== inert) {
    setPrevInert(inert)
    if (inert && focusedId !== null) setFocusedId(null)
  }

  const handleGroupFocus = useCallback(
    (event: FocusEvent<HTMLDivElement>) => {
      onGroupFocus(event)
      // Only keyboard focus reveals a plate: focus restored after a pointer
      // interaction (close-up / dialog close) keeps every plate hidden.
      setFocusedId(
        modalityRef.current === "keyboard"
          ? hotspotIdFromTarget(event.target)
          : null
      )
    },
    [onGroupFocus]
  )

  const handleGroupBlur = useCallback(
    (event: FocusEvent<HTMLDivElement>) => {
      // Focus moving to another plate inside the group (keyboard roving)
      // reveals that plate; pointer focus changes and leaving the group hide
      // everything.
      const next = focusTargetInside(groupRef.current, event.relatedTarget)
      setFocusedId(
        modalityRef.current === "keyboard" ? hotspotIdFromTarget(next) : null
      )
    },
    [groupRef]
  )

  const hasShelf3 = useMemo(() => hasShelf3Hotspot(inventory), [inventory])
  const hasShelf4 = useMemo(() => hasShelf4Hotspot(inventory), [inventory])
  const ids = useMemo(
    () => visibleHotspotIds(hasShelf3, hasShelf4),
    [hasShelf3, hasShelf4]
  )
  const idsKey = ids.join("|")

  const models = useMemo(
    () =>
      buildHotspotModels({
        layer,
        profile,
        inventory,
        mixers,
        mixes,
        market,
        notices,
        discoveryCount,
        finishingIds,
        nowMs,
      }),
    [
      layer,
      profile,
      inventory,
      mixers,
      mixes,
      market,
      notices,
      discoveryCount,
      finishingIds,
      nowMs,
    ]
  )
  const modelById = useMemo(() => {
    const map = new Map<HotspotId, HotspotPlateModel>()
    for (const model of models) map.set(model.id, model)
    return map
  }, [models])

  const plateRefs = useRef<Partial<Record<HotspotId, HTMLDivElement | null>>>(
    {}
  )
  const latestPositionsRef = useRef<ProjectedAnchorMap>({})
  const idsRef = useRef<readonly HotspotId[]>(ids)
  useEffect(() => {
    idsRef.current = ids
  }, [ids])

  // Writes projected positions straight to DOM transforms (no React state).
  const writePositions = useCallback((positions: ProjectedAnchorMap) => {
    for (const id of idsRef.current) {
      const anchor = plateRefs.current[id]
      if (!anchor) continue
      const point = positions[id]
      if (!point) continue
      if (!point.visible) {
        anchor.style.visibility = "hidden"
        continue
      }
      anchor.style.visibility = "visible"
      anchor.style.transform = `translate3d(${point.x}px, ${point.y}px, 0)`
    }
  }, [])

  const handleUpdate = useCallback(
    (positions: ProjectedAnchorMap) => {
      latestPositionsRef.current = positions
      writePositions(positions)
    },
    [writePositions]
  )

  const anchors = useProjectedAnchors({
    ids,
    enabled,
    onUpdate: handleUpdate,
  })

  // Re-apply after the id set changes (shelf-3 / shelf-4 appearing) or on enable.
  useEffect(() => {
    if (!enabled) return
    const positions = anchors.refresh()
    latestPositionsRef.current = positions
    writePositions(positions)
  }, [anchors, enabled, idsKey, writePositions])

  const setAnchor = useCallback(
    (id: HotspotId, element: HTMLDivElement | null) => {
      plateRefs.current[id] = element
      if (!element) return
      if (id === "banner") {
        // BannerPlaque owns the real button; tag it for the roving group.
        element
          .querySelector("button")
          ?.setAttribute("data-hotspot-id", "banner")
      }
      const point = latestPositionsRef.current[id]
      if (point) {
        element.style.visibility = point.visible ? "visible" : "hidden"
        element.style.transform = `translate3d(${point.x}px, ${point.y}px, 0)`
      }
    },
    []
  )

  if (!enabled) return null

  const bannerModel = modelById.get("banner")
  const bannerActive = bannerModel?.active === true
  const visibleModels = models.filter(
    (model) =>
      model.id !== "banner" && !(model.id === "chest" && layer.kind === "chest")
  )

  function handleActivate(model: HotspotPlateModel) {
    if (inert) return
    onAction(model.action, model)
  }

  /** Legacy (no `reveal`): always visible. Reveal mode: hovered or focused only. */
  function isRevealed(id: HotspotId): boolean {
    if (reveal === undefined) return true
    if (inert) return false
    return reveal.hoveredId === id || focusedId === id
  }

  /**
   * Plate self-hover keeps the label visible while the cursor is on the label
   * (clickable), even outside the 3D object's hover ellipse. Touch has no
   * hover → ignored (world object clicks open stations on touch).
   */
  function plateHoverHandlers(id: HotspotId) {
    if (reveal === undefined) return {}
    return {
      onPointerEnter: (event: ReactPointerEvent<HTMLDivElement>) => {
        if (event.pointerType === "touch") return
        // Hidden plates are `pointer-events-none`; guard anyway so a stray
        // event during the fade-out can never latch a hidden plate.
        if (!isRevealed(id)) return
        reveal.onPlateHover(id)
      },
      onPointerLeave: (event: ReactPointerEvent<HTMLDivElement>) => {
        if (event.pointerType === "touch") return
        // Only clear our own hover (leaving a focus-revealed plate must not
        // clear another plate's hover).
        if (reveal.hoveredId !== id) return
        reveal.onPlateHover(null)
      },
    }
  }

  const bannerRevealed = bannerModel ? isRevealed("banner") : false

  return (
    <div
      id={SKIP_LINK_TARGET_ID}
      ref={groupRef}
      role="group"
      aria-label="Workshop stations"
      tabIndex={-1}
      data-slot="hotspot-group"
      data-inert={inert ? "true" : undefined}
      data-reveal-mode={reveal !== undefined ? "true" : undefined}
      inert={inert}
      onKeyDown={onGroupKeyDown}
      onFocus={handleGroupFocus}
      onBlur={handleGroupBlur}
      className="pointer-events-none absolute inset-0 z-10 outline-none"
    >
      {bannerModel ? (
        <div
          ref={(element) => setAnchor("banner", element)}
          data-hotspot-anchor="banner"
          className="absolute top-0 left-0 will-change-transform"
          style={{ transform: OFFSCREEN_TRANSFORM }}
        >
          <div className="pointer-events-none relative -translate-x-1/2 -translate-y-1/2">
            <div
              data-slot="hotspot-reveal"
              data-revealed={bannerRevealed ? "true" : "false"}
              className={cn(REVEAL_BASE, revealStateClasses(bannerRevealed))}
              {...plateHoverHandlers("banner")}
            >
              <BannerPlaque
                profile={profile}
                levelUpLevel={levelUpLevel}
                updating={bannerUpdating}
                onOpen={() => handleActivate(bannerModel)}
                className={cn(
                  "pointer-events-auto w-44 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cf-potion sm:w-52 lg:w-60",
                  bannerActive && "outline-2 outline-offset-2 outline-cf-amber",
                  inert && "pointer-events-none opacity-70",
                  !bannerRevealed && "pointer-events-none"
                )}
              />
            </div>
          </div>
        </div>
      ) : null}

      {visibleModels.map((model) => {
        const revealed = isRevealed(model.id)
        return (
          <div
            key={model.id}
            ref={(element) => setAnchor(model.id, element)}
            data-hotspot-anchor={model.id}
            className="absolute top-0 left-0 will-change-transform"
            style={{ transform: OFFSCREEN_TRANSFORM }}
          >
            <div className="pointer-events-none relative -translate-x-1/2 -translate-y-1/2">
              <div
                data-slot="hotspot-reveal"
                data-revealed={revealed ? "true" : "false"}
                className={cn(REVEAL_BASE, revealStateClasses(revealed))}
                {...plateHoverHandlers(model.id)}
              >
                <PlateButton
                  model={model}
                  active={model.active}
                  inert={inert}
                  revealed={revealed}
                  onActivate={handleActivate}
                />
              </div>
            </div>
          </div>
        )
      })}
    </div>
  )
}

export default HotspotPlates
