/**
 * The hub's single polite live region (design 04 §8.3, UX §5/§8): one
 * `role="status" aria-live="polite" aria-atomic="true"` element fed by
 * `announce(text)`. Mount exactly once (HubShell or PlayPage).
 *
 * Identical consecutive messages still re-announce: an invisible zero-width
 * space is alternated so the DOM text actually changes.
 */
import { useEffect, useState } from "react"
import { cn } from "cn"

import { subscribeAnnounce } from "./announce"

export interface LiveRegionProps {
  className?: string
}

export function LiveRegion({ className }: LiveRegionProps) {
  const [message, setMessage] = useState("")

  useEffect(
    () =>
      subscribeAnnounce((text) => {
        setMessage((previous) => {
          const base = previous.replace(/\u200B+$/, "")
          if (base !== text) return text
          // Same text again: toggle the invisible marker to force a DOM mutation.
          return previous.endsWith("\u200B") ? text : `${text}\u200B`
        })
      }),
    []
  )

  return (
    <p
      role="status"
      aria-live="polite"
      aria-atomic="true"
      data-slot="hub-live-region"
      className={cn("sr-only", className)}
    >
      {message}
    </p>
  )
}

export default LiveRegion
