import * as React from "react"
import { CheckIcon, CircleAlertIcon } from "lucide-react"
import { cn } from "@/lib/utils"
import { CoinAmount, formatCoins } from "@/components/game/CoinAmount"
import { PendingButton } from "@/components/game/PendingButton"

export type UpgradeRowProps = Omit<React.ComponentProps<"div">, "title"> & {
  /** Visible row heading (e.g. `"Upgrade to Iron"`, `"Bigger slot"`). */
  title: React.ReactNode
  /** What changes, e.g. `"Future batches brew ×1.6 faster."` */
  description?: React.ReactNode
  /** Optional leading icon (decorative). */
  icon?: React.ReactNode
  /** Heading element. Default `"h3"`. */
  titleAs?: "h3" | "h4" | "p"
  /** Server cost in coins. `null`/`undefined` hides the cost and purse preview. */
  cost?: number | null
  /** Current balance in the chest (optional). Shows the `before → after` purse preview when affordable. */
  balance?: number | null
  /** Explicit purse after purchase; defaults to `balance - cost`. */
  balanceAfter?: number
  /** Affordability override; defaults to `balance >= cost` (or affordable when either is unknown). */
  affordable?: boolean
  /** Action button label (e.g. `"Upgrade for 400"`). Default `"Upgrade"`. */
  actionLabel?: React.ReactNode
  /** Fired on button activation. */
  onAction?: () => void
  /** Pending mutation: button shows `pendingLabel` + spinner and is disabled. */
  pending?: boolean
  /** Pending button label. Default `"Working…"`. */
  pendingLabel?: React.ReactNode
  /** Extra caller-side block (e.g. mixer not idle, offline). */
  disabled?: boolean
  /** Visible reason the action is blocked, e.g. `"Finish or collect the current brew first."` */
  disabledReason?: React.ReactNode
  /** Purchase finished/limit reached: replaces the button with a checked badge and hides cost. */
  maxed?: boolean
  /** Badge text for the maxed state. Default `"Top tier reached"`. */
  maxedLabel?: React.ReactNode
}

type RowState = "ready" | "pending" | "blocked" | "maxed"

/**
 * Presentational upgrade / purchase row (FE-2j, HVR §9): icon, title,
 * description, server cost (`CoinAmount`), optional purse preview
 * (`In your chest: 750 → 350 after purchase.`), and one `PendingButton`.
 * Blocked state shows the reason as visible text (never tooltip-only) with the
 * alert token; the unaffordable default spells out how many more coins are
 * needed. Maxed state swaps the button for a `Check` badge and is never
 * purchasable again.
 */
function UpgradeRow({
  title,
  description,
  icon,
  titleAs: Heading = "h3",
  cost,
  balance,
  balanceAfter,
  affordable,
  actionLabel = "Upgrade",
  onAction,
  pending = false,
  pendingLabel = "Working…",
  disabled = false,
  disabledReason,
  maxed = false,
  maxedLabel = "Top tier reached",
  className,
  ...props
}: UpgradeRowProps) {
  const id = React.useId()
  const descriptionId = description != null ? `${id}-description` : undefined
  const reasonId = `${id}-reason`

  const hasCost = !maxed && cost != null
  const isAffordable =
    affordable ?? (cost == null || balance == null ? true : balance >= cost)
  const shortfall = cost != null && balance != null && balance < cost ? cost - balance : 0

  const defaultReason =
    !isAffordable && shortfall > 0
      ? `Not enough coins in your chest — you need ${formatCoins(shortfall)} more.`
      : null
  const reason = maxed ? null : (disabledReason ?? defaultReason)
  const blocked = !maxed && (disabled || !isAffordable || reason != null)

  const state: RowState = maxed ? "maxed" : blocked ? "blocked" : pending ? "pending" : "ready"
  const showPurse = hasCost && balance != null && isAffordable
  const after = balanceAfter ?? (balance ?? 0) - (cost ?? 0)
  const describedBy =
    [descriptionId, reason != null ? reasonId : undefined].filter(Boolean).join(" ") || undefined

  return (
    <div
      data-slot="upgrade-row"
      data-state={state}
      className={cn(
        "flex flex-col gap-3 rounded-xl border border-cf-deepwood/15 bg-muted/50 p-3 text-foreground",
        maxed && "border-cf-moss/60 bg-cf-leaf/15",
        className
      )}
      {...props}
    >
      <div className="flex items-start gap-3">
        {icon != null ? (
          <span
            data-icon="inline-start"
            aria-hidden="true"
            className="inline-flex size-11 shrink-0 items-center justify-center rounded-xl border border-cf-deepwood/15 bg-cf-parchment text-cf-walnut shadow-sm [&_svg]:size-5"
          >
            {icon}
          </span>
        ) : null}
        <div className="min-w-0 flex-1">
          <Heading className="font-pixel text-base leading-snug font-bold break-words text-foreground">
            {title}
          </Heading>
          {description != null ? (
            <p id={descriptionId} className="mt-0.5 text-sm leading-relaxed text-muted-foreground">
              {description}
            </p>
          ) : null}
          {hasCost || showPurse ? (
            <div
              data-slot="upgrade-meta"
              className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-foreground"
            >
              {hasCost ? (
                <CoinAmount value={cost} affordable={isAffordable} size="sm" label="coins" />
              ) : null}
              {showPurse && balance != null ? (
                <p data-slot="upgrade-purse" className="text-sm text-muted-foreground">
                  In your chest:{" "}
                  <CoinAmount
                    value={balance}
                    after={after}
                    affordable={isAffordable}
                    size="sm"
                    hideIcon
                    className="text-foreground"
                  />{" "}
                  after purchase.
                </p>
              ) : null}
            </div>
          ) : null}
        </div>
      </div>
      {reason != null ? (
        <p
          id={reasonId}
          data-slot="upgrade-reason"
          className="flex items-start gap-2 text-sm leading-snug font-semibold text-cf-alert"
        >
          <CircleAlertIcon
            data-icon="inline-start"
            aria-hidden="true"
            className="mt-0.5 size-4 shrink-0"
          />
          <span>{reason}</span>
        </p>
      ) : null}
      <div className="flex flex-wrap items-center justify-end gap-2">
        {maxed ? (
          <span
            data-slot="upgrade-maxed"
            className="inline-flex min-h-11 items-center gap-2 rounded-full border border-cf-moss/50 bg-cf-leaf/25 px-3 font-pixel text-sm font-bold text-foreground"
          >
            <CheckIcon
              data-icon="inline-start"
              aria-hidden="true"
              className="size-4 shrink-0"
            />
            {maxedLabel}
          </span>
        ) : (
          <PendingButton
            type="button"
            pending={pending}
            pendingLabel={pendingLabel}
            disabled={disabled || blocked || onAction == null}
            aria-describedby={describedBy}
            onClick={onAction}
            className="w-full sm:w-auto"
          >
            {actionLabel}
          </PendingButton>
        )}
      </div>
    </div>
  )
}

export { UpgradeRow }
