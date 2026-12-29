import * as React from "react"
import { RotateCwIcon } from "lucide-react"
import { cn } from "@/lib/utils"
import { PendingButton, type PendingButtonProps } from "@/components/game/PendingButton"

export type RetryButtonProps = Omit<
  PendingButtonProps,
  "children" | "icon" | "onClick" | "pending" | "pendingLabel" | "variant"
> & {
  /** Called on activation; ignored while pending or disabled. */
  onRetry: () => void
  /** Visible label. Default `"Retry"`. */
  label?: React.ReactNode
  /** Label shown while pending. Default `"Retrying…"`. */
  pendingLabel?: React.ReactNode
  /** Disables the button, sets `aria-busy` and swaps the icon for a spinner. */
  pending?: boolean
}

const OUTLINE_CLASSES =
  "border-2 border-cf-frame/20 bg-cf-parchment text-foreground shadow-sm transition-all duration-150 hover:bg-muted active:scale-[0.98]"

/**
 * Outline retry control (FE-2j) with a rotate icon and pending state
 * ("Retrying…"). Used inside panels that failed to load and in the offline
 * ribbon ("Try again"). Never spins forever — the caller owns `pending`.
 */
function RetryButton({
  onRetry,
  label = "Retry",
  pendingLabel = "Retrying…",
  pending = false,
  disabled,
  className,
  ...props
}: RetryButtonProps) {
  return (
    <PendingButton
      type="button"
      variant="outline"
      {...props}
      data-slot="retry-button"
      pending={pending}
      pendingLabel={pendingLabel}
      disabled={disabled}
      icon={<RotateCwIcon aria-hidden="true" />}
      className={cn(OUTLINE_CLASSES, className)}
      onClick={() => {
        if (!pending && !disabled) onRetry()
      }}
    >
      {label}
    </PendingButton>
  )
}

export { RetryButton }
