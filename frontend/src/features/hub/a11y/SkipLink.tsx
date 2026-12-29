/**
 * Skip link for the 3D hub (design 04 §8.3, §13.6, UX §5): visually hidden
 * until focused, then jumps keyboard users straight to the workshop station
 * group (or the 2D workbench fallback). Default label: "Skip to workshop
 * stations".
 */
import type { MouseEvent, ReactNode } from "react"
import { cn } from "cn"

export const SKIP_LINK_TARGET_ID = "workshop-stations"
export const SKIP_LINK_LABEL = "Skip to workshop stations"

export interface SkipLinkProps {
  /** Target element id (default {@link SKIP_LINK_TARGET_ID}). */
  targetId?: string
  children?: ReactNode
  className?: string
}

export function SkipLink({
  targetId = SKIP_LINK_TARGET_ID,
  children = SKIP_LINK_LABEL,
  className,
}: SkipLinkProps) {
  function handleClick(event: MouseEvent<HTMLAnchorElement>) {
    if (typeof document === "undefined") return
    const target = document.getElementById(targetId)
    if (!target) return
    // Move focus as well as the scroll position (the target is tabIndex -1).
    event.preventDefault()
    target.focus({ preventScroll: false })
    target.scrollIntoView?.({ block: "start" })
  }

  return (
    <a
      href={`#${targetId}`}
      data-slot="skip-link"
      onClick={handleClick}
      className={cn(
        "sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-[80] focus:inline-flex focus:min-h-11 focus:items-center focus:rounded-xl focus:border-2 focus:border-cf-frame/20 focus:bg-cf-amber focus:px-4 focus:font-pixel focus:text-sm focus:leading-none focus:font-bold focus:text-cf-walnut focus:shadow-md focus:shadow-black/15 focus:outline-2 focus:outline-offset-2 focus:outline-cf-potion",
        className
      )}
    >
      {children}
    </a>
  )
}

export default SkipLink
