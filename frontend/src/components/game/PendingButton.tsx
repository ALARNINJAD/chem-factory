import * as React from "react"
import { cn } from "cn"

import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"

export type PendingButtonProps = React.ComponentProps<typeof Button> & {
  /** While true the button is disabled, `aria-busy`, and shows a leading Spinner. */
  pending?: boolean
  /** Label shown while pending instead of `children` (e.g. "Saving…"). */
  pendingLabel?: React.ReactNode
  /** Optional leading icon shown when not pending (rendered `aria-hidden`, `data-icon="inline-start"`). */
  icon?: React.ReactNode
}

/**
 * Game control button: shadcn `Button` + pending state, minimum 44px target
 * (`min-h-11`). The default variant is the primary amber pill: rounded-xl, a
 * soft warm border, a soft drop shadow, hover brightness and a subtle
 * active-scale press. Other variants keep their palette and only gain the
 * rounded shape, 44px target and pending behaviour.
 */
function PendingButton({
  pending = false,
  pendingLabel,
  icon,
  children,
  disabled,
  variant = "default",
  type = "button",
  className,
  ...props
}: PendingButtonProps) {
  return (
    <Button
      type={type}
      variant={variant}
      disabled={disabled || pending}
      aria-busy={pending || undefined}
      data-pending={pending ? "true" : undefined}
      className={cn(
        "min-h-11 min-w-11 gap-2 rounded-xl px-4 text-center font-body text-base font-bold whitespace-normal",
        "focus-visible:border-cf-walnut focus-visible:ring-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cf-potion",
        variant === "default" &&
          "border-2 border-cf-frame/20 bg-primary text-primary-foreground shadow-md shadow-black/15 transition-all duration-150 hover:brightness-105 active:scale-[0.98] active:shadow-sm",
        className
      )}
      {...props}
    >
      {pending ? (
        <Spinner
          data-icon="inline-start"
          role={undefined}
          aria-hidden="true"
          className="size-4"
        />
      ) : icon ? (
        <span
          data-icon="inline-start"
          aria-hidden="true"
          className="inline-flex shrink-0 items-center [&_svg]:size-4"
        >
          {icon}
        </span>
      ) : null}
      {pending && pendingLabel != null ? pendingLabel : children}
    </Button>
  )
}

export { PendingButton }
