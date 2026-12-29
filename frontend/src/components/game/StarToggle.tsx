import { StarIcon } from "lucide-react"
import { cn } from "@/lib/utils"
import { PendingButton, type PendingButtonProps } from "@/components/game/PendingButton"

export type StarToggleProps = Omit<
  PendingButtonProps,
  "children" | "icon" | "onClick" | "variant" | "pending" | "pendingLabel"
> & {
  /** Optimistic favorite state shown to the user (parent rolls back on failure). */
  pressed: boolean
  /** Requested next state; called with `!pressed` on activation. */
  onPressedChange: (pressed: boolean) => void
  /** While the PUT/DELETE is in flight: button stays disabled with `aria-busy` and keeps its optimistic look. */
  pending?: boolean
}

const STAR_CLASSES =
  "size-11 min-h-11 min-w-11 shrink-0 px-0 rounded-xl border-2 border-cf-frame/20 bg-cf-parchment text-cf-walnut shadow-sm transition-all duration-150 hover:bg-muted active:scale-[0.98]"

/**
 * Favorite toggle (design 04 §11.4, FE-2j, R12): a 44 px star button with
 * `aria-pressed`, an "Add to favorites" / "Remove from favorites" name and a
 * filled-vs-outline star (shape + `data-state`, never colour alone). Keep it
 * outside the `LogoBadge` — the star is never part of the logo.
 */
function StarToggle({
  pressed,
  onPressedChange,
  pending = false,
  disabled,
  className,
  "aria-label": ariaLabel,
  ...props
}: StarToggleProps) {
  return (
    <PendingButton
      type="button"
      variant="outline"
      size="icon"
      {...props}
      data-slot="star-toggle"
      data-state={pressed ? "on" : "off"}
      aria-pressed={pressed}
      aria-label={ariaLabel ?? (pressed ? "Remove from favorites" : "Add to favorites")}
      aria-busy={pending || undefined}
      disabled={disabled || pending}
      icon={
        <StarIcon
          aria-hidden="true"
          className="size-5!"
          fill={pressed ? "var(--cf-brass)" : "none"}
          strokeWidth={2}
        />
      }
      className={cn(STAR_CLASSES, pressed && "bg-cf-brass/40 hover:bg-cf-brass/50", className)}
      onClick={() => onPressedChange(!pressed)}
    />
  )
}

export { StarToggle }
