/**
 * `useSfxBridge` — one hook that connects the app to the procedural sound
 * engine. Mount it ONCE at app or hub level (e.g. `HubShell`, above the 3D/2D
 * branch in `PlayPage`, or in `App`). It renders nothing and cleans up every
 * listener on unmount.
 *
 * What it does:
 * 1. **First-gesture unlock** — `pointerdown`, `keydown` and `touchstart`
 *    (`{ once: true, capture: true, passive: true }` on `window`) call
 *    `ensureAudioUnlocked()`, then sync the ambience.
 * 2. **Delegated click sounds** — a capture-phase `click` listener on
 *    `document` plays `ui-click` for interactive elements (`button`,
 *    `a[href]`, `[role=button|tab|switch|checkbox|menuitem]`,
 *    `input[type=checkbox|radio]`, `label[for]`, `[data-sfx]`). Skipped when
 *    disabled, `aria-disabled="true"`, inside `[data-sfx="none"]`, or while a
 *    drag is armed/active. `data-sfx="<SfxName>"` on the element or an
 *    ancestor overrides the sound (`data-sfx="unlock"` → unlock sound).
 * 3. **Store-driven cues** (via `useGameStore.subscribe`):
 *    - station layer opened from `none` (or switched station→station) →
 *      `camera-whoosh`; station (or `name`) closing back to `none` →
 *      `camera-return`.
 *    - `robot.playingId` becomes non-null (new cue) → `robot-beep` once.
 *    - `soundOn` false→true → confirmation chime (`success`); ambience is
 *      stopped while sound is off.
 * 4. **Ambience lifecycle** — runs only while `soundOn && !document.hidden`
 *    and after the first gesture; `visibilitychange` pauses/resumes it.
 */

import { useEffect } from "react"

import {
  useGameStore,
  type LayerKind,
} from "@/stores/game.store"
import {
  ensureAudioUnlocked,
  isSfxName,
  playSfx,
  startAmbience,
  stopAmbience,
  type SfxName,
} from "./sfx"

/** Layer kinds that count as opening a station (camera flies in). */
export const STATION_LAYER_KINDS: ReadonlySet<LayerKind> = new Set<LayerKind>([
  "inventory",
  "market",
  "mixer",
  "chest",
  "discoveries",
  "player",
])

/** Elements that click like a control (delegated `ui-click`). */
export const INTERACTIVE_SELECTOR = [
  "button",
  "a[href]",
  '[role="button"]',
  '[role="tab"]',
  '[role="switch"]',
  '[role="checkbox"]',
  '[role="menuitem"]',
  'input[type="checkbox"]',
  'input[type="radio"]',
  "label[for]",
  "[data-sfx]",
].join(",")

/** Pure transition table: which camera sound (if any) a layer change plays. */
export function layerTransitionSfx(
  previous: LayerKind,
  next: LayerKind
): SfxName | null {
  if (previous === next) return null
  const prevStation = STATION_LAYER_KINDS.has(previous)
  const nextStation = STATION_LAYER_KINDS.has(next)
  if (previous === "none" && nextStation) return "camera-whoosh"
  if (prevStation && nextStation) return "camera-whoosh"
  if (prevStation && next === "none") return "camera-return"
  if (previous === "name" && next === "none") return "camera-return"
  return null
}

function isDisabled(el: Element): boolean {
  try {
    if (el.matches(":disabled")) return true
  } catch {
    // Selector unsupported: fall through to attribute checks.
  }
  if (el.getAttribute("aria-disabled") === "true") return true
  return el.closest('[disabled], [aria-disabled="true"]') !== null
}

/**
 * Resolve which sound (if any) a click on `target` should play. Pure DOM read;
 * exported for tests.
 */
export function resolveClickSfx(target: EventTarget | null): SfxName | null {
  if (!(target instanceof Element)) return null
  if (useGameStore.getState().drag !== null) return null

  const overrideEl = target.closest("[data-sfx]")
  const override = overrideEl?.getAttribute("data-sfx") ?? null
  if (override === "none") return null

  const interactiveEl = target.closest(INTERACTIVE_SELECTOR)
  if (override !== null && isSfxName(override)) {
    const anchor = overrideEl ?? interactiveEl
    if (anchor === null || isDisabled(anchor)) return null
    return override
  }
  if (interactiveEl === null || isDisabled(interactiveEl)) return null
  return "ui-click"
}

/**
 * Mount once (hub shell / play page / app root). Installs the gesture, click
 * and visibility listeners plus the game-store subscription; safe to mount in
 * tests and environments without Web Audio (everything no-ops silently).
 */
export function useSfxBridge(): void {
  useEffect(() => {
    if (typeof window === "undefined" || typeof document === "undefined") {
      return
    }

    let disposed = false

    const syncAmbience = () => {
      const { soundOn } = useGameStore.getState()
      if (soundOn && !document.hidden) startAmbience()
      else stopAmbience()
    }

    const onGesture = () => {
      ensureAudioUnlocked()
      syncAmbience()
    }

    const onClick = (event: MouseEvent) => {
      const name = resolveClickSfx(event.target)
      if (name !== null) playSfx(name)
    }

    const onVisibility = () => {
      syncAmbience()
    }

    const gestureOptions: AddEventListenerOptions = {
      once: true,
      capture: true,
      passive: true,
    }
    window.addEventListener("pointerdown", onGesture, gestureOptions)
    window.addEventListener("keydown", onGesture, gestureOptions)
    window.addEventListener("touchstart", onGesture, gestureOptions)
    document.addEventListener("click", onClick, true)
    document.addEventListener("visibilitychange", onVisibility)

    const unsubscribe = useGameStore.subscribe((state, prev) => {
      if (disposed) return

      if (state.soundOn !== prev.soundOn) {
        if (state.soundOn) playSfx("success")
        syncAmbience()
      }

      if (state.layer.kind !== prev.layer.kind) {
        const cameraSfx = layerTransitionSfx(prev.layer.kind, state.layer.kind)
        if (cameraSfx !== null) playSfx(cameraSfx)
      }

      if (
        state.robot.playingId !== prev.robot.playingId &&
        state.robot.playingId !== null
      ) {
        playSfx("robot-beep")
      }
    })

    // Already unlocked from an earlier mount: (re)sync ambience right away.
    syncAmbience()

    return () => {
      disposed = true
      unsubscribe()
      window.removeEventListener("pointerdown", onGesture, true)
      window.removeEventListener("keydown", onGesture, true)
      window.removeEventListener("touchstart", onGesture, true)
      document.removeEventListener("click", onClick, true)
      document.removeEventListener("visibilitychange", onVisibility)
      stopAmbience()
    }
  }, [])
}

export default useSfxBridge
