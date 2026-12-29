/**
 * WorldPopover — compact, non-modal bubble anchored next to a 3D object.
 *
 * - `role="dialog"` (no `aria-modal`: the 3D object stays visible and usable
 *   around it — there is no backdrop), `data-slot="world-popover"`.
 * - Header: optional icon + title + 44 px close button (`aria-label`
 *   `Close {label}`). Body slot + optional footer actions row.
 * - Width: `min(300px, 100vw − 24px)`, min width `min(220px, 100vw − 24px)`.
 * - Focuses itself (`tabIndex={-1}`) when opened and whenever `focusKey`
 *   changes (`null` disables). Esc is handled by the parent close-up root
 *   (`useWorldEscape`); clicking the close button calls `onClose` — clicks
 *   inside are never treated as "close" (no outside-click handler here).
 * - Optional decorative pointer stem (`side` = which side of the bubble the
 *   anchor is on) exposed as `data-side`.
 */
import { useEffect, useRef } from "react"
import type { ReactNode } from "react"
import { XIcon } from "lucide-react"
import { cn } from "cn"

import {
  WORLD_FOCUS_RING,
  WORLD_ICON_BUTTON,
  WORLD_POPOVER,
  WORLD_POPOVER_STEM,
} from "./styles"

export type WorldPopoverSide = "top" | "bottom" | "left" | "right"

export interface WorldPopoverProps {
  /** Header title (short, truncates). */
  title: ReactNode
  /** Accessible name of the dialog. Defaults to `title` when it is a string. */
  label?: string
  /** Optional decorative header glyph. */
  icon?: ReactNode
  /** Close button handler (closes the popover, not the close-up layer). */
  onClose?: () => void
  /** Close button accessible name. Default `Close {label}`. */
  closeLabel?: string
  /** Which side of the bubble the anchor sits on (renders the pointer stem). */
  side?: WorldPopoverSide
  /**
   * Focus trigger: the popover focuses itself when mounted and again whenever
   * this value changes. `undefined` = focus once on mount; `null` = never.
   */
  focusKey?: string | number | null
  /** Footer actions row (e.g. Sell at market / Upgrade slot). */
  footer?: ReactNode
  className?: string
  children: ReactNode
}

export function WorldPopover({
  title,
  label,
  icon,
  onClose,
  closeLabel,
  side,
  focusKey,
  footer,
  className,
  children,
}: WorldPopoverProps) {
  const rootRef = useRef<HTMLDivElement>(null)
  const resolvedLabel =
    label ?? (typeof title === "string" && title.trim() !== "" ? title : "Details")
  const resolvedCloseLabel = closeLabel ?? `Close ${resolvedLabel}`
  const resolvedFocusKey = focusKey === undefined ? "__open__" : focusKey

  useEffect(() => {
    if (resolvedFocusKey === null) return
    rootRef.current?.focus({ preventScroll: true })
  }, [resolvedFocusKey])

  return (
    <div
      ref={rootRef}
      role="dialog"
      aria-label={resolvedLabel}
      tabIndex={-1}
      data-slot="world-popover"
      data-side={side}
      className={cn(
        WORLD_POPOVER,
        WORLD_FOCUS_RING,
        "animate-cf-rise motion-reduce:animate-none",
        className
      )}
    >
      {side ? (
        <span
          aria-hidden="true"
          data-part="stem"
          className={WORLD_POPOVER_STEM[side]}
        />
      ) : null}
      <header className="flex min-h-11 items-center gap-2 border-b border-cf-brass/20 px-3 py-1.5">
        {icon !== undefined && icon !== null ? (
          <span
            aria-hidden="true"
            className="inline-flex size-7 shrink-0 items-center justify-center rounded-full border border-cf-brass/35 bg-cf-walnut text-cf-amber"
          >
            {icon}
          </span>
        ) : null}
        <h2
          data-part="title"
          className="min-w-0 flex-1 truncate font-display text-base leading-tight font-bold text-cf-parchment"
        >
          {title}
        </h2>
        {onClose ? (
          <button
            type="button"
            data-part="close"
            aria-label={resolvedCloseLabel}
            onClick={onClose}
            className={cn(WORLD_ICON_BUTTON, WORLD_FOCUS_RING, "-my-2 -mr-2")}
          >
            <XIcon aria-hidden="true" className="size-4" />
          </button>
        ) : null}
      </header>
      <div
        data-part="body"
        className="flex flex-col gap-2.5 px-3 py-3 font-body text-sm leading-snug"
      >
        {children}
      </div>
      {footer !== undefined && footer !== null ? (
        <footer
          data-part="footer"
          className="flex flex-wrap items-center gap-2 border-t border-cf-brass/20 px-3 py-2.5"
        >
          {footer}
        </footer>
      ) : null}
    </div>
  )
}
