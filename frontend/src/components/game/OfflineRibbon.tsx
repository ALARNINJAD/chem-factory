import * as React from "react"
import { WifiOffIcon } from "lucide-react"
import { cn } from "@/lib/utils"
import { RetryButton } from "@/components/game/RetryButton"

export type OfflineRibbonProps = Omit<React.ComponentProps<"div">, "children"> & {
  /** When false the ribbon renders nothing. */
  offline: boolean
  /** Retry handler — when omitted the ribbon shows only the notice. */
  onRetry?: () => void
  /** Shows the retry button disabled with "Trying again…". */
  retrying?: boolean
  /** Notice copy override. Default `"The workshop is offline. We’ll reconnect when we can."` */
  message?: React.ReactNode
}

export const OFFLINE_RIBBON_MESSAGE = "The workshop is offline. We’ll reconnect when we can."

/**
 * Persistent parchment ribbon that sits under the top bar while the workshop
 * is unreachable (design 04 §12.3, UX §6.1). The notice is a polite
 * `role="status"` live region (the retry button sits outside it so focus and
 * names stay stable); "Try again" re-runs the queries via `onRetry`.
 */
function OfflineRibbon({
  offline,
  onRetry,
  retrying = false,
  message = OFFLINE_RIBBON_MESSAGE,
  className,
  ...props
}: OfflineRibbonProps) {
  if (!offline) return null

  return (
    <div
      data-slot="offline-ribbon"
      data-state="offline"
      className={cn(
        "flex flex-wrap items-center justify-between gap-x-3 gap-y-2 border-b border-cf-deepwood/15 bg-cf-parchment px-3 py-2 text-foreground",
        className
      )}
      {...props}
    >
      <p
        role="status"
        aria-live="polite"
        aria-atomic="true"
        className="flex min-w-0 items-center gap-2 text-sm leading-snug font-semibold"
      >
        <WifiOffIcon
          data-icon="inline-start"
          aria-hidden="true"
          className="size-4 shrink-0 text-cf-alert"
        />
        <span>{message}</span>
      </p>
      {onRetry ? (
        <RetryButton
          label="Try again"
          pending={retrying}
          pendingLabel="Trying again…"
          onRetry={onRetry}
          className="shrink-0"
        />
      ) : null}
    </div>
  )
}

export { OfflineRibbon }
