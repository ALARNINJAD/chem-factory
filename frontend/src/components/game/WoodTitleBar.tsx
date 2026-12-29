import * as React from "react"

import { cn } from "cn"

export type WoodTitleBarProps = Omit<React.ComponentProps<"div">, "title"> & {
  /** Title text — rendered in serif display caps (>= 12px), parchment on oak. */
  title: React.ReactNode
  /** Heading element for the title. Use `"p"` when the parent already has a heading. Default `"h2"`. */
  as?: "h2" | "h3" | "h4" | "p"
  /** Optional leading icon (decorative; rendered `aria-hidden`). */
  icon?: React.ReactNode
  /** Optional right-aligned slot (close button, badge, counter…). */
  right?: React.ReactNode
}

/**
 * Wood title bar for cozy panels: oak-to-deep-walnut gradient, 1px deep-wood
 * bottom edge and serif display caps in parchment text (≥ 6.4:1 on oak and
 * deep walnut). Top corners inherit the rounded panel surface.
 */
function WoodTitleBar({
  title,
  as: Heading = "h2",
  icon,
  right,
  className,
  ...props
}: WoodTitleBarProps) {
  return (
    <div
      data-slot="wood-title-bar"
      className={cn(
        "flex min-h-11 items-center justify-between gap-3 border-b border-cf-deepwood/70 bg-linear-to-b from-cf-oak to-cf-deepwood px-3 py-2.5 text-cf-parchment",
        className
      )}
      {...props}
    >
      <div className="flex min-w-0 items-center gap-2">
        {icon ? (
          <span
            data-icon="inline-start"
            aria-hidden="true"
            className="inline-flex shrink-0 items-center text-cf-brass [&_svg]:size-4"
          >
            {icon}
          </span>
        ) : null}
        <Heading className="min-w-0 font-display text-xs leading-[1.6] font-semibold tracking-[0.12em] break-words text-cf-parchment uppercase">
          {title}
        </Heading>
      </div>
      {right != null ? (
        <div
          data-slot="wood-title-bar-right"
          className="flex shrink-0 items-center gap-2"
        >
          {right}
        </div>
      ) : null}
    </div>
  )
}

export { WoodTitleBar }
