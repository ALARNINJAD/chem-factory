/**
 * Mix draft footer: amount, Max, usage line, disabled reason, Start + Clear
 * (cozy UX §4.1 steps 4–5, §7 "Mixer card"; design 04 §12.2; FE-4b).
 *
 * Purely presentational — `MixerCard` wires it to `useMixDraft(slot)`:
 * - Amount (`Stepper`, always 1..10, 44 px −/+) + **Max** appear as soon as
 *   Ingredient A is set. Max jumps to the hook's `maxMix` (the largest batch
 *   the shelves cover) and is disabled until both wells are full and a batch
 *   of at least 1 fits; the helper line always states why.
 * - Usage line: "Uses 2 × Glowmoss and 1 × Dewroot" / "Uses 4 × Glowmoss"
 *   once both wells are set.
 * - Start (`PendingButton`, "Start mix" → pending "Mixing…" or "Checking
 *   what happened…") is disabled until `canStart`; the hook's
 *   `disabledReason` stays visible beside it ("Add a second ingredient.",
 *   "You only have N of …."). While pending every control is disabled.
 * - Server errors render as an inline `AlertBanner` (`role="alert"`).
 * - Clear empties both wells and resets the amount (disabled while pending
 *   or when there is nothing to clear).
 */

import * as React from "react"
import { cn } from "cn"
import { CircleAlertIcon } from "lucide-react"

import { AlertBanner } from "@/components/game/AlertBanner"
import { PendingButton } from "@/components/game/PendingButton"
import { Stepper } from "@/components/game/Stepper"
import { MIX_MAX_AMOUNT, MIX_MIN_AMOUNT } from "./useMixDraft"

export interface MixDraftFooterError {
  title: string
  detail?: string
}

export interface MixDraftFooterProps {
  /** Ingredient A has a material (shows the Amount row). */
  hasA: boolean
  /** Ingredient B has a material (enables Max + usage line). */
  hasB: boolean
  /** Current batch amount (1..10). */
  amount: number
  /** Largest batch the shelves cover (0..10; 0 until both wells are filled). */
  maxMix: number
  /** Usage line from the availability rules; shown once both wells are filled. */
  usageLine: string | null
  /** `true` only when both wells are filled, amount fits and nothing is pending. */
  canStart: boolean
  /** Visible reason beside the disabled Start button. */
  disabledReason: string | null
  /** Start request (or its post-error resync) in flight. */
  pending?: boolean
  /** Pending button label. Default "Mixing…". */
  pendingLabel?: string
  /** Server error from the last start attempt. */
  error?: MixDraftFooterError | null
  /** Disables every control regardless of `canStart` (e.g. offline). */
  disabled?: boolean
  onAmountChange: (amount: number) => void
  onMax: () => void
  onStart: () => void
  onClear: () => void
  className?: string
}

const OUTLINE_BUTTON_CLASSES =
  "border-2 border-cf-frame/20 bg-cf-parchment text-foreground shadow-sm transition-all duration-150 hover:bg-muted active:scale-[0.98]"

/**
 * Amount / usage / Start / Clear footer of the Mixer card's idle draft.
 */
export function MixDraftFooter({
  hasA,
  hasB,
  amount,
  maxMix,
  usageLine,
  canStart,
  disabledReason,
  pending = false,
  pendingLabel = "Mixing…",
  error = null,
  disabled = false,
  onAmountChange,
  onMax,
  onStart,
  onClear,
  className,
}: MixDraftFooterProps) {
  const reasonId = React.useId()
  const locked = disabled || pending
  const maxReachable = hasB && maxMix >= MIX_MIN_AMOUNT
  const hasDraft = hasA || hasB

  return (
    <section
      aria-label="Mix batch"
      data-slot="mix-draft-footer"
      data-can-start={canStart ? "true" : "false"}
      data-pending={pending ? "true" : undefined}
      className={cn("flex flex-col gap-3", className)}
    >
      {hasA ? (
        <div
          data-slot="mix-amount"
          className="flex flex-col gap-2 rounded-xl border border-cf-deepwood/15 bg-muted/50 px-3 py-2.5"
        >
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
            <span className="font-pixel text-xs leading-[1.6] font-bold tracking-wide text-cf-oak uppercase">
              Amount
            </span>
            <div className="flex items-center gap-2">
              <Stepper
                value={amount}
                onChange={onAmountChange}
                min={MIX_MIN_AMOUNT}
                max={MIX_MAX_AMOUNT}
                disabled={locked}
                label="Amount"
                decrementLabel="Decrease amount"
                incrementLabel="Increase amount"
              />
              <PendingButton
                type="button"
                variant="outline"
                onClick={onMax}
                disabled={locked || !maxReachable || amount === maxMix}
                className={OUTLINE_BUTTON_CLASSES}
              >
                Max
              </PendingButton>
            </div>
          </div>
          {hasB && usageLine ? (
            <p
              data-slot="mix-usage"
              className="font-body text-sm leading-snug font-bold text-foreground"
            >
              {usageLine}
            </p>
          ) : null}
          <p
            data-slot="mix-limit"
            className="font-body text-xs leading-snug font-semibold text-muted-foreground"
          >
            {!hasB
              ? "Add a second ingredient to set the Max and preview the batch."
              : maxMix >= MIX_MIN_AMOUNT
                ? `Largest batch your shelves cover right now: ${maxMix}.`
                : "Your shelves don't cover a batch of 1 yet — add more or pick another ingredient."}
          </p>
        </div>
      ) : null}

      {error != null ? (
        <AlertBanner
          data-slot="mix-error"
          tone="error"
          title={error.title}
        >
          {error.detail ?? null}
        </AlertBanner>
      ) : null}

      <div className="flex flex-col gap-2">
        {disabledReason != null ? (
          <p
            id={reasonId}
            data-slot="mix-disabled-reason"
            className="flex items-start gap-1.5 font-body text-sm leading-snug font-bold text-cf-alert"
          >
            <CircleAlertIcon
              aria-hidden="true"
              className="mt-0.5 size-4 shrink-0"
            />
            <span>{disabledReason}</span>
          </p>
        ) : null}
        <div className="flex items-stretch gap-2">
          <PendingButton
            type="button"
            variant="outline"
            onClick={onClear}
            disabled={locked || !hasDraft}
            className={OUTLINE_BUTTON_CLASSES}
          >
            Clear
          </PendingButton>
          <PendingButton
            type="button"
            pending={pending}
            pendingLabel={pendingLabel}
            disabled={disabled || !canStart}
            aria-describedby={disabledReason != null ? reasonId : undefined}
            onClick={onStart}
            className="flex-1"
          >
            Start mix
          </PendingButton>
        </div>
      </div>
    </section>
  )
}

export default MixDraftFooter
