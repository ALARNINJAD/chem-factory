import * as React from "react"
import { cn } from "cn"

import { WoodTitleBar } from "@/components/game/WoodTitleBar"

export type PixelPanelTone = "parchment" | "wood"

export type PixelPanelProps = Omit<React.ComponentProps<"div">, "title"> & {
  /**
   * Surface tone:
   * - `"parchment"` (default): warm parchment surface, espresso text, soft warm-neutral rim.
   * - `"wood"`: deep-wood plaque, parchment text, dark walnut rim (dark plaques, chest balance).
   */
  tone?: PixelPanelTone
  /** Optional heading; when set, a `WoodTitleBar` is rendered at the top of the panel. */
  title?: React.ReactNode
  /** Heading element for the title bar. Default `"h2"`. */
  titleAs?: "h2" | "h3" | "h4" | "p"
  /** Optional leading icon for the title bar. */
  titleIcon?: React.ReactNode
  /** Optional right slot for the title bar. */
  titleRight?: React.ReactNode
  /** Class names for the inner body wrapper (e.g. `p-0` for full-bleed lists). */
  bodyClassName?: string
  children?: React.ReactNode
}

/**
 * Cozy panel card (legacy `PixelPanel` name/API kept): a softly rounded frame
 * with a 2px warm rim, layered soft elevation (`pixel-notch`) and an optional
 * oak-to-walnut title bar. The hidden `pixel-panel-shadow` span is kept only
 * for backwards-compatible markup/tests — the elevation now lives on the frame.
 */
function PixelPanel({
  tone = "parchment",
  title,
  titleAs = "h2",
  titleIcon,
  titleRight,
  bodyClassName,
  className,
  children,
  ...props
}: PixelPanelProps) {
  return (
    <div
      data-slot="pixel-panel"
      data-tone={tone}
      className={cn("relative isolate flex flex-col", className)}
      {...props}
    >
      <span
        aria-hidden="true"
        data-slot="pixel-panel-shadow"
        className="pointer-events-none absolute inset-0 translate-x-1 translate-y-1 bg-cf-shadow pixel-notch"
      />
      <div
        data-slot="pixel-panel-frame"
        className={cn(
          "relative flex flex-1 flex-col p-0.5 pixel-notch",
          tone === "wood" ? "bg-cf-walnut/70" : "bg-cf-frame/25"
        )}
      >
        <div
          data-slot="pixel-panel-surface"
          className={cn(
            "flex flex-1 flex-col pixel-notch-inner",
            tone === "wood"
              ? "bg-cf-deepwood text-cf-parchment"
              : "bg-cf-parchment text-foreground"
          )}
        >
          {title != null ? (
            <WoodTitleBar
              title={title}
              as={titleAs}
              icon={titleIcon}
              right={titleRight}
            />
          ) : null}
          <div
            data-slot="pixel-panel-body"
            className={cn("flex-1 p-4", bodyClassName)}
          >
            {children}
          </div>
        </div>
      </div>
    </div>
  )
}

export { PixelPanel }
