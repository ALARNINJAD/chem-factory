/**
 * WorldTag — compact pill button pinned over a 3D object (material on a
 * shelf, pinned discovery note, unlock / empty-board CTA).
 *
 * A real `<button type="button">` with `data-slot="world-tag"`, a 44 px
 * (`md`) or 40 px (`sm`) touch target, the shared brass focus-visible ring
 * and dark glass / amber tones. `aria-pressed` is only emitted when the
 * caller passes `pressed` (selectable tags).
 */
import type { ComponentProps, ReactNode } from "react"
import { cn } from "cn"

import { WORLD_FOCUS_RING, WORLD_TAG_BASE, WORLD_TAG_SIZES, WORLD_TAG_TONES } from "./styles"

export type WorldTagTone = "default" | "primary" | "ghost" | "selected" | "danger"
export type WorldTagSize = "sm" | "md"

export interface WorldTagProps
  extends Omit<ComponentProps<"button">, "children" | "color"> {
  /** Optional leading glyph / badge (decorative wrapper, hidden from AT). */
  icon?: ReactNode
  /** Short label (truncates inside the pill). */
  label: ReactNode
  /** Secondary line under the label (e.g. `×4`, `Locked shelf`). */
  caption?: ReactNode
  /** Trailing marker (e.g. favorite ★, count). Decorative. */
  badge?: ReactNode
  tone?: WorldTagTone
  size?: WorldTagSize
  /** Emits `aria-pressed` for selectable tags. */
  pressed?: boolean
  /** Native tooltip. */
  title?: string
  /**
   * Entrance rise (`animate-cf-rise`, default `true`). Set `false` when
   * `className` gives the element a different animation to avoid two
   * `animation` shorthands competing.
   */
  rise?: boolean
}

export function WorldTag({
  icon,
  label,
  caption,
  badge,
  tone = "default",
  size = "md",
  pressed,
  disabled,
  title,
  rise = true,
  className,
  type = "button",
  ...props
}: WorldTagProps) {
  return (
    <button
      {...props}
      type={type}
      data-slot="world-tag"
      data-tone={tone}
      data-size={size}
      aria-pressed={pressed}
      disabled={disabled}
      title={title}
      className={cn(
        rise && "animate-cf-rise motion-reduce:animate-none",
        WORLD_TAG_BASE,
        WORLD_FOCUS_RING,
        WORLD_TAG_SIZES[size],
        WORLD_TAG_TONES[tone],
        className
      )}
    >
      {icon !== undefined && icon !== null ? (
        <span
          aria-hidden="true"
          className="inline-flex shrink-0 items-center justify-center"
        >
          {icon}
        </span>
      ) : null}
      <span className="flex min-w-0 flex-col leading-tight">
        <span
          data-part="label"
          className={cn(
            "truncate font-body text-sm font-bold",
            typeof label === "string" && label.length <= 2 && "font-display text-lg leading-none"
          )}
        >
          {label}
        </span>
        {caption !== undefined && caption !== null && caption !== "" ? (
          <span
            data-part="caption"
            className="truncate font-body text-[11px] leading-tight font-semibold tabular-nums opacity-80"
          >
            {caption}
          </span>
        ) : null}
      </span>
      {badge !== undefined && badge !== null ? (
        <span
          data-part="badge"
          aria-hidden="true"
          className="ml-0.5 inline-flex shrink-0 items-center"
        >
          {badge}
        </span>
      ) : null}
    </button>
  )
}
