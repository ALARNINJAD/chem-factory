/**
 * Escape handling for a world close-up layer.
 *
 * Window `keydown` listener: Escape calls `onClose` (→ `closeLayer()`), except
 * when
 * - the event was already handled (`defaultPrevented`), or
 * - the event target is inside an open modal / menu popup
 *   (`[role="dialog"][aria-modal="true"]`, `[role="menu"]`) — so Naming,
 *   Upgrade, Help and the Player menu get Escape first.
 */
import { useEffect, useRef } from "react"

/** Selector of popups that own Escape before the close-up layer. */
export const MODAL_POPUP_SELECTOR =
  '[role="dialog"][aria-modal="true"], [role="menu"]'

/** True when `target` is inside a modal dialog or menu popup. */
export function isInsideModalPopup(target: EventTarget | null): boolean {
  if (target === null || typeof target !== "object") return false
  const candidate = target as {
    closest?: (selector: string) => unknown
  }
  if (typeof candidate.closest !== "function") return false
  return candidate.closest(MODAL_POPUP_SELECTOR) !== null
}

/** Pure Escape decision for tests and the hook. */
export function shouldCloseWorldOnEscape(input: {
  key: string
  defaultPrevented?: boolean
  target: EventTarget | null
}): boolean {
  if (input.key !== "Escape" || input.defaultPrevented === true) return false
  if (isInsideModalPopup(input.target)) return false
  return true
}

/**
 * Calls `onClose` when Escape is pressed anywhere in the window, unless a
 * modal dialog / menu popup owns the key. Disabled when `enabled` is false.
 */
export function useWorldEscape(onClose: () => void, enabled = true): void {
  const onCloseRef = useRef(onClose)

  useEffect(() => {
    onCloseRef.current = onClose
  }, [onClose])

  useEffect(() => {
    if (!enabled || typeof window === "undefined") return
    const handleKeyDown = (event: KeyboardEvent) => {
      if (
        !shouldCloseWorldOnEscape({
          key: event.key,
          defaultPrevented: event.defaultPrevented,
          target: event.target,
        })
      ) {
        return
      }
      onCloseRef.current()
    }
    window.addEventListener("keydown", handleKeyDown)
    return () => {
      window.removeEventListener("keydown", handleKeyDown)
    }
  }, [enabled])
}
