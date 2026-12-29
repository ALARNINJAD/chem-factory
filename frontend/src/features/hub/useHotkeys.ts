/**
 * Hub keyboard system (design 04 §8.3–8.4, §13.6; UX §5; FE-3d, hosted in
 * FE-2h's hub shell).
 *
 * - **Roving hotspot group**: the station group is ONE Tab stop. Arrow keys
 *   move focus in §8.4 order (wrapping), Home/End jump first/last; Enter/Space
 *   activate the focused plate button natively. Only `[data-hotspot-id]`
 *   elements inside the group take part, in DOM order (`banner` is the
 *   BannerPlaque button tagged by `HotspotPlates`).
 * - **Escape layering**: a Base UI modal (Naming, Upgrade, Help, Player menu)
 *   owns Escape first; otherwise Esc closes the open card/sheet layer via
 *   `closeLayer()`, which records `pendingFocus = invoker`.
 * - **Focus restore**: when the layer closes (`layer.kind === 'none'`) and
 *   `pendingFocus` is set, focus returns to the invoking hotspot plate (or the
 *   notices button) and `pendingFocus` is cleared.
 * - Typing targets (inputs, textareas, selects, contenteditable) are never
 *   hijacked by the roving handler.
 */
import { useCallback, useEffect, useRef } from "react"
import type { FocusEvent, KeyboardEvent, RefObject } from "react"

import {
  useGameStore,
  type FocusTarget,
  type LayerKind,
} from "@/stores/game.store"
import { isHotspotId, type HotspotId } from "@/three/anchors"

/* -------------------------------------------------------------------------- */
/* Pure helpers (unit-tested)                                                 */
/* -------------------------------------------------------------------------- */

export const ROVING_KEYS = [
  "ArrowRight",
  "ArrowLeft",
  "ArrowUp",
  "ArrowDown",
  "Home",
  "End",
] as const

export type RovingKey = (typeof ROVING_KEYS)[number]

export function isRovingKey(key: string): key is RovingKey {
  return (ROVING_KEYS as readonly string[]).includes(key)
}

/**
 * Next focused index for a roving group of `count` items. Arrows wrap around
 * (Right/Down forward, Left/Up backward), Home/End jump to the ends. Returns
 * `-1` for an empty group; an out-of-range `current` clamps to the ends.
 */
export function nextHotspotIndex(
  current: number,
  count: number,
  key: RovingKey
): number {
  if (!Number.isInteger(count) || count <= 0) return -1
  const safeCurrent = Number.isFinite(current)
    ? Math.min(count - 1, Math.max(0, Math.trunc(current)))
    : 0
  switch (key) {
    case "ArrowRight":
    case "ArrowDown":
      return (safeCurrent + 1) % count
    case "ArrowLeft":
    case "ArrowUp":
      return (safeCurrent - 1 + count) % count
    case "Home":
      return 0
    case "End":
      return count - 1
  }
}

/** True for text-entry targets whose keys must never be hijacked. */
export function isTypingTarget(target: EventTarget | null): boolean {
  if (target === null || typeof target !== "object") return false
  const element = target as {
    tagName?: string
    isContentEditable?: boolean
    getAttribute?: (name: string) => string | null
  }
  const tag = (element.tagName ?? "").toUpperCase()
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true
  if (element.isContentEditable === true) return true
  const editable = element.getAttribute?.("contenteditable")
  return editable === "" || editable === "true" || editable === "plaintext-only"
}

export interface EscapeDecisionInput {
  key: string
  layerKind: LayerKind
  /** A modal dialog or popup menu is open and owns Escape itself. */
  dialogOpen: boolean
  /** A Base UI menu popup (`player-menu`) is present in the DOM. */
  menuOpen?: boolean
  defaultPrevented?: boolean
}

/**
 * Whether the global Escape handler should close the active layer. Dialogs
 * (Naming with its dirty-check, Upgrade, Help) and open menus handle Escape
 * themselves, so the hub handler stays out of the way in those states.
 */
export function shouldCloseLayerOnEscape(input: EscapeDecisionInput): boolean {
  if (input.key !== "Escape" || input.defaultPrevented === true) return false
  if (input.dialogOpen || input.menuOpen === true) return false
  return input.layerKind !== "none"
}

/** Finds the hotspot element for a pending focus target (or a safe fallback). */
export function findPendingFocusTarget(
  root: ParentNode,
  pendingFocus: FocusTarget
): HTMLElement | null {
  if (pendingFocus === "notices") {
    return (
      root.querySelector<HTMLElement>('[data-slot="notices-button"]') ??
      (typeof document !== "undefined"
        ? document.querySelector<HTMLElement>('[data-slot="notices-button"]')
        : null)
    )
  }
  const selector = `[data-hotspot-id="${pendingFocus}"]`
  return (
    root.querySelector<HTMLElement>(selector) ??
    (typeof document !== "undefined"
      ? document.querySelector<HTMLElement>(selector)
      : null) ??
    root.querySelector<HTMLElement>("[data-hotspot-id]")
  )
}

/** Hotspot buttons inside the group in DOM (visual + read) order. */
export function hotspotButtons(
  root: ParentNode | null,
  hotspotIds?: readonly HotspotId[]
): HTMLElement[] {
  if (!root) return []
  const allowed = hotspotIds ? new Set<string>(hotspotIds) : null
  return Array.from(
    root.querySelectorAll<HTMLElement>("[data-hotspot-id]")
  ).filter((element) => {
    const id = element.dataset.hotspotId
    if (!isHotspotId(id)) return false
    return allowed ? allowed.has(id) : true
  })
}

/* -------------------------------------------------------------------------- */
/* Hook                                                                       */
/* -------------------------------------------------------------------------- */

export interface UseHotkeysOptions {
  /** Master switch (default true). */
  enabled?: boolean
  /** A Base UI modal/popup currently owns Escape (Upgrade dialog, Help sheet). */
  dialogOpen?: boolean
  /** Currently selected hotspot (single Tab stop), controlled by HubShell. */
  activeId: HotspotId | null
  onActiveIdChange: (id: HotspotId) => void
  /** Ref to the hotspot group (`#workshop-stations`). */
  groupRef: RefObject<HTMLDivElement | null>
  /** Hotspots currently in the group, in §8.4 order. */
  hotspotIds: readonly HotspotId[]
}

export interface HotkeysApi {
  onGroupKeyDown: (event: KeyboardEvent<HTMLElement>) => void
  onGroupFocus: (event: FocusEvent<HTMLElement>) => void
}

/**
 * Installs the roving hotspot keyboard behaviour, Escape-to-close and
 * invoker focus restore. Call once from `HubShell` (3D).
 */
export function useHotkeys({
  enabled = true,
  dialogOpen = false,
  activeId,
  onActiveIdChange,
  groupRef,
  hotspotIds,
}: UseHotkeysOptions): HotkeysApi {
  const layerKind = useGameStore((state) => state.layer.kind)
  const pendingFocus = useGameStore((state) => state.pendingFocus)

  // Latest values for the long-lived document keydown listener.
  const latest = useRef({ enabled, dialogOpen, layerKind })
  useEffect(() => {
    latest.current = { enabled, dialogOpen, layerKind }
  }, [enabled, dialogOpen, layerKind])

  const onActiveIdRef = useRef(onActiveIdChange)
  useEffect(() => {
    onActiveIdRef.current = onActiveIdChange
  }, [onActiveIdChange])

  const hotspotKey = hotspotIds.join("|")

  // Roving tabindex: exactly one hotspot button in the Tab order.
  useEffect(() => {
    if (!enabled) return
    const root = groupRef.current
    if (!root) return
    const buttons = hotspotButtons(root, hotspotIds)
    if (buttons.length === 0) return
    const ids = buttons
      .map((button) => button.dataset.hotspotId)
      .filter((id): id is HotspotId => isHotspotId(id))
    let targetId: HotspotId | null =
      activeId !== null && ids.includes(activeId) ? activeId : null
    if (targetId === null) {
      // If the layer is open, keep the current stop; otherwise pick the invoker
      // when it is a hotspot, else the first station.
      if (
        pendingFocus !== null &&
        pendingFocus !== "notices" &&
        ids.includes(pendingFocus)
      ) {
        targetId = pendingFocus
      } else {
        targetId = ids[0]
      }
    }
    // While a layer is open (hotspot group inert) keep a valid stop ready for
    // the return; the focus-restore effect selects the invoker on close.
    for (const button of buttons) {
      button.tabIndex =
        button.dataset.hotspotId === targetId && layerKind === "none" ? 0 : -1
    }
    if (layerKind === "none" && targetId !== null && targetId !== activeId) {
      onActiveIdRef.current(targetId)
    }
    // `hotspotKey` stands in for the hotspotIds array contents.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, activeId, layerKind, pendingFocus, hotspotKey, groupRef])

  const onGroupKeyDown = useCallback(
    (event: KeyboardEvent<HTMLElement>) => {
      if (!enabled) return
      if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) {
        return
      }
      if (isTypingTarget(event.target)) return
      if (!isRovingKey(event.key)) return
      const buttons = hotspotButtons(groupRef.current, hotspotIds)
      if (buttons.length === 0) return
      const focusedIndex = buttons.indexOf(
        document.activeElement as HTMLElement
      )
      const fallbackIndex = buttons.findIndex(
        (button) => button.dataset.hotspotId === activeId
      )
      const current = focusedIndex >= 0 ? focusedIndex : Math.max(0, fallbackIndex)
      const next = nextHotspotIndex(current, buttons.length, event.key)
      if (next < 0) return
      event.preventDefault()
      const nextButton = buttons[next]
      nextButton.focus()
      const nextId = nextButton.dataset.hotspotId
      if (isHotspotId(nextId)) onActiveIdRef.current(nextId)
    },
    [enabled, groupRef, hotspotIds, activeId]
  )

  const onGroupFocus = useCallback(
    (event: FocusEvent<HTMLElement>) => {
      const target = event.target as HTMLElement | null
      const button = target?.closest?.(
        "[data-hotspot-id]"
      ) as HTMLElement | null
      const id = button?.dataset.hotspotId
      if (isHotspotId(id) && id !== activeId) onActiveIdRef.current(id)
    },
    [activeId]
  )

  // Escape closes the topmost layer (Base UI dialogs/menus handle their own).
  useEffect(() => {
    if (!enabled) return
    if (typeof document === "undefined") return
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      const state = latest.current
      if (!state.enabled) return
      const menuOpen =
        document.querySelector('[data-slot="player-menu"]') !== null
      if (
        !shouldCloseLayerOnEscape({
          key: event.key,
          layerKind: state.layerKind,
          dialogOpen: state.dialogOpen,
          menuOpen,
          defaultPrevented: event.defaultPrevented,
        })
      ) {
        return
      }
      event.preventDefault()
      useGameStore.getState().closeLayer()
    }
    document.addEventListener("keydown", onKeyDown)
    return () => document.removeEventListener("keydown", onKeyDown)
  }, [enabled])

  // Focus restore once the layer has closed.
  useEffect(() => {
    if (!enabled) return
    if (layerKind !== "none" || pendingFocus === null) return
    const root = groupRef.current
    let target = root ? findPendingFocusTarget(root, pendingFocus) : null
    // Fallback (e.g. the last notice was cleared so NoticesButton unmounted):
    // focus the first hotspot so focus is never lost on <body>.
    if (target === null && root) {
      target = hotspotButtons(root, hotspotIds)[0] ?? null
    }
    if (target) {
      target.focus({ preventScroll: true })
      if (pendingFocus !== "notices") {
        onActiveIdRef.current(pendingFocus)
      } else {
        const fallbackId = target.dataset.hotspotId
        if (isHotspotId(fallbackId)) onActiveIdRef.current(fallbackId)
      }
    }
    useGameStore.getState().clearPendingFocus()
  }, [enabled, layerKind, pendingFocus, groupRef, hotspotIds])

  return { onGroupKeyDown, onGroupFocus }
}

export default useHotkeys
