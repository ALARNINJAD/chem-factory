/**
 * WorldBackChip — fixed top-left floating "← Back" chip of a world close-up
 * (`data-slot="world-back-chip"`).
 *
 * One 44 px pill button: back label + station label (e.g. "Back to workshop ·
 * Shelf 1 closeup") + a desktop-only `Esc` hint. Accessible name defaults to
 * "Back to workshop"; `onBack` closes the close-up layer.
 */
import { ArrowLeftIcon } from "lucide-react"
import { cn } from "cn"

import { WORLD_BACK_CHIP, WORLD_FOCUS_RING, WORLD_KBD } from "./styles"

export interface WorldBackChipProps {
  /** Back label, e.g. "Back to workshop" / "Leave shelves". Default "Back". */
  backLabel?: string
  /** Station label shown after a dot, e.g. "Shelf 1 closeup". */
  label?: string
  /** Close request (calls `onClose` → `closeLayer()`). */
  onBack: () => void
  /** Accessible name override. Default "Back to workshop". */
  ariaLabel?: string
  className?: string
}

export function WorldBackChip({
  backLabel = "Back",
  label,
  onBack,
  ariaLabel = "Back to workshop",
  className,
}: WorldBackChipProps) {
  return (
    <button
      type="button"
      data-slot="world-back-chip"
      aria-label={ariaLabel}
      onClick={onBack}
      className={cn(WORLD_BACK_CHIP, WORLD_FOCUS_RING, className)}
    >
      <ArrowLeftIcon aria-hidden="true" className="size-4 shrink-0" />
      <span className="shrink-0 font-display text-sm leading-none font-bold">
        {backLabel}
      </span>
      {label ? (
        <>
          <span aria-hidden="true" className="shrink-0 text-cf-brass/70">
            ·
          </span>
          <span
            data-part="station-label"
            className="min-w-0 truncate font-body text-xs leading-none font-semibold text-cf-parchment/85"
          >
            {label}
          </span>
        </>
      ) : null}
      <kbd aria-hidden="true" className={WORLD_KBD}>
        Esc
      </kbd>
    </button>
  )
}
