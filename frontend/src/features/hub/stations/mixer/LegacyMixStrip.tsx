/**
 * Legacy brews strip (design 04 §12.1, §16 FE-4c; cozy UX §4.6; FE-4c).
 *
 * Legacy mixes (`mixer_id === null`) appear in `GET /api/mixer` but never in a
 * mixer's `active_mix`, so they occupy no cauldron and would otherwise be
 * invisible. Every owned Mixer tab shows this compact strip (hidden when
 * there are none) with the same rules as any other brew:
 *
 * - **brewing**: `Brewing mm:ss` countdown from the mix's own `ready_at`
 *   (1 s tick, not a live region), `Finishing… · Checking…` while the
 *   crossing `POST /mixer/check` runs, and a Retry button if that check fails;
 * - **ready + unnamed** (`is_new` / `material_id <= 0` / blank name): row
 *   titled "New discovery" with **Name & pick up** (opens the naming layer in
 *   `mode:'pick'`, or `onName(mix, mode)`);
 * - **ready + named**: row with the material name, amount and **Pick up**
 *   (`usePickMix({ id })`, toast `Picked up {a} × {name}.`, full-shelf alert
 *   with Open market / Unlock shelf, §12.2 human error copy + refetch).
 *
 * Reads the legacy rows from the `mixes` cache by default (the parent
 * `MixerCard` passes the filtered list via `renderLegacy(legacyMixes)`; the
 * optional `mixes` prop overrides the cache, e.g. for tests). Renders `null`
 * when there are no legacy mixes. No Three.js imports.
 */

import * as React from "react"
import { cn } from "cn"
import {
  HourglassIcon,
  LockOpenIcon,
  PackageOpenIcon,
  ShoppingBasketIcon,
  SparklesIcon,
} from "lucide-react"

import type { Mix } from "@/api/types"
import { AlertBanner } from "@/components/game/AlertBanner"
import { ContainerPreview } from "@/components/game/ContainerPreview"
import { PendingButton } from "@/components/game/PendingButton"
import { RetryButton } from "@/components/game/RetryButton"
import { formatNumber } from "@/lib/format"
import { useMixClockSources, useMixClockSync } from "@/queries/useMixClockSync"
import type { MixJobPhase } from "@/queries/useMixClockSync"
import { useGameStore } from "@/stores/game.store"
import {
  displayMixName,
  isUnnamedMix,
  openMixNamingLayer,
  resolveNameInvoker,
  usePickUpMix,
} from "./ReadyResult"
import type { MixNameMode, PickErrorInfo } from "./ReadyResult"

/** Row title: "New discovery" for unnamed rows, otherwise the material name. */
export function legacyMixLabel(
  mix: Pick<Mix, "is_new" | "material_id" | "material_name">
): string {
  return isUnnamedMix(mix) ? "New discovery" : displayMixName(mix)
}

/** Status line of a legacy row: `Ready` / `Brewing mm:ss` / `Finishing…`. */
export function legacyStatusText(
  phase: MixJobPhase,
  countdown: string
): string {
  if (phase === "mixing") return `Brewing ${countdown}`
  if (phase === "finishing") return "Finishing…"
  if (phase === "ready") return "Ready"
  return "Brewing"
}

const SECONDARY_BUTTON_CLASS =
  "border-2 border-cf-frame/20 bg-cf-parchment text-foreground shadow-sm transition-all duration-150 hover:bg-muted active:scale-[0.98]"

export interface LegacyMixStripProps {
  /**
   * Override the legacy mixes shown (defaults to cached `mixes` rows with
   * `mixer_id === null`). Rows with a mixer id are ignored.
   */
  mixes?: readonly Mix[]
  /** Override for opening the naming layer (default: `openMixNamingLayer(mix.id, mode)`). */
  onName?: (mix: Mix, mode: MixNameMode) => void
  /** Called after a successful pick of a named legacy row. */
  onPicked?: (mix: Mix) => void
  /** Full shelves → "Open market" (default: open the market layer on the Sell tab). */
  onOpenMarket?: () => void
  /** Full shelves → "Unlock shelf"; rendered only when provided (`next_shelf_cost !== null`). */
  onUnlockShelf?: () => void
  /** Tighter rows. */
  compact?: boolean
  className?: string
}

interface LegacyMixRowProps {
  mix: Mix
  phase: MixJobPhase
  countdown: string
  checkFailed: boolean
  onRetryCheck: () => void
  onName?: (mix: Mix, mode: MixNameMode) => void
  onPicked?: (mix: Mix) => void
  onOpenMarket?: () => void
  onUnlockShelf?: () => void
  compact: boolean
}

function LegacyMixRow({
  mix,
  phase,
  countdown,
  checkFailed,
  onRetryCheck,
  onName,
  onPicked,
  onOpenMarket,
  onUnlockShelf,
  compact,
}: LegacyMixRowProps) {
  const unnamed = isUnnamedMix(mix)
  const label = legacyMixLabel(mix)
  const ready = phase === "ready"
  const { pending, feedback, pickUp } = usePickUpMix(mix, {
    onPicked,
    onNeedsNaming: () => openName("pick"),
  })

  function openName(mode: MixNameMode) {
    if (onName) onName(mix, mode)
    else openMixNamingLayer(mix.id, mode)
  }

  function handleOpenMarket() {
    if (onOpenMarket) {
      onOpenMarket()
      return
    }
    useGameStore.getState().openLayer({
      kind: "market",
      tab: "sell",
      invoker: resolveNameInvoker(),
    })
  }

  const feedbackAlert: PickErrorInfo | null = feedback

  return (
    <li
      data-slot="legacy-mix-row"
      data-mix-id={mix.id}
      data-status={phase}
      data-state={unnamed ? "unnamed" : "named"}
      className={cn(
        "flex flex-col gap-2 rounded-xl border border-cf-oak/25 bg-cf-parchment px-2.5 py-2",
        compact && "gap-1.5 py-1.5"
      )}
    >
      <div className="flex flex-wrap items-center gap-2.5">
        {unnamed ? (
          <span className="relative inline-flex size-12 shrink-0 items-center justify-center rounded-full border border-cf-oak/30 bg-cf-frost/70">
            <ContainerPreview empty size="sm" decorative />
            <span
              aria-hidden="true"
              className="absolute -right-0.5 -bottom-0.5 inline-flex size-5 items-center justify-center rounded-full border border-cf-walnut/20 bg-cf-brass font-pixel text-xs leading-none font-bold text-foreground"
            >
              ?
            </span>
          </span>
        ) : (
          <ContainerPreview
            type={mix.material_type}
            logo={mix.material_logo}
            materialId={mix.material_id}
            size="sm"
            decorative
          />
        )}
        <span className="min-w-0 flex-1">
          <span
            data-slot="legacy-mix-name"
            className="block font-pixel text-sm leading-snug font-semibold break-words text-foreground"
          >
            {label}{" "}
            <span data-slot="legacy-mix-amount" className="text-cf-oak">
              ×{formatNumber(mix.amount)}
            </span>
          </span>
          <span
            data-slot="legacy-mix-status"
            className="mt-0.5 inline-flex items-center gap-1 font-body text-xs leading-snug font-bold text-muted-foreground"
          >
            {ready ? (
              <SparklesIcon
                aria-hidden="true"
                className="size-3.5 shrink-0 text-cf-oak"
              />
            ) : (
              <HourglassIcon
                aria-hidden="true"
                className="size-3.5 shrink-0 text-cf-oak"
              />
            )}
            <span>
              {legacyStatusText(phase, countdown)}
              {phase === "finishing" && !checkFailed ? " · Checking…" : null}
            </span>
          </span>
        </span>
        {ready && unnamed ? (
          <PendingButton
            icon={<SparklesIcon aria-hidden="true" />}
            aria-label={`Name & pick up: ${label}`}
            onClick={() => openName("pick")}
            className="w-full sm:w-auto"
          >
            Name &amp; pick up
          </PendingButton>
        ) : null}
        {ready && !unnamed ? (
          <PendingButton
            icon={<PackageOpenIcon aria-hidden="true" />}
            aria-label={`Pick up ${label}`}
            pending={pending}
            pendingLabel="Picking up…"
            onClick={pickUp}
            className="w-full sm:w-auto"
          >
            Pick up
          </PendingButton>
        ) : null}
      </div>

      {checkFailed ? (
        <AlertBanner
          tone="error"
          data-slot="legacy-mix-check-failed"
          title="We couldn’t confirm this brew yet."
          action={
            <RetryButton
              onRetry={onRetryCheck}
              label="Retry"
              pendingLabel="Checking…"
            />
          }
        >
          The workshop is offline or busy. Your brew is still here — try again.
        </AlertBanner>
      ) : null}

      {feedbackAlert !== null ? (
        <AlertBanner
          tone={feedbackAlert.tone}
          data-slot="legacy-mix-feedback"
          data-kind={feedbackAlert.kind}
          title={feedbackAlert.title}
          action={
            feedbackAlert.kind === "inventory-full" ? (
              <>
                <PendingButton
                  variant="outline"
                  icon={<ShoppingBasketIcon aria-hidden="true" />}
                  onClick={handleOpenMarket}
                  className={SECONDARY_BUTTON_CLASS}
                >
                  Open market
                </PendingButton>
                {onUnlockShelf !== undefined ? (
                  <PendingButton
                    variant="outline"
                    icon={<LockOpenIcon aria-hidden="true" />}
                    onClick={onUnlockShelf}
                    className={SECONDARY_BUTTON_CLASS}
                  >
                    Unlock shelf
                  </PendingButton>
                ) : null}
              </>
            ) : undefined
          }
        >
          {feedbackAlert.detail}
        </AlertBanner>
      ) : null}
    </li>
  )
}

/**
 * Legacy brews section: compact list of `mixer_id === null` mixes with their
 * own timer and Pick / Name actions. Renders `null` when there are none.
 */
export function LegacyMixStrip({
  mixes,
  onName,
  onPicked,
  onOpenMarket,
  onUnlockShelf,
  compact = false,
  className,
}: LegacyMixStripProps) {
  const cached = useMixClockSources()
  const source = mixes ?? cached.mixes
  const legacyMixes = React.useMemo(
    () => source.filter((mix) => mix.mixer_id === null),
    [source]
  )
  // Track only the legacy rows here; mixer jobs belong to MixJobStatus.
  const clock = useMixClockSync({ mixers: [], mixes: legacyMixes })

  if (legacyMixes.length === 0) return null

  return (
    <section
      aria-label="Legacy brews"
      data-slot="legacy-mix-strip"
      className={cn(
        "flex flex-col gap-2 rounded-xl border border-cf-deepwood/15 bg-muted/50 p-3",
        compact && "gap-1.5 p-2",
        className
      )}
    >
      <div className="flex flex-col gap-0.5">
        <h3 className="font-pixel text-xs leading-[1.6] font-bold tracking-wide text-cf-oak uppercase">
          Legacy brews
        </h3>
        {!compact ? (
          <p className="font-body text-xs leading-snug font-semibold text-muted-foreground">
            Old brews from before cauldrons. They don&apos;t use a mixer —
            collect them here.
          </p>
        ) : null}
      </div>
      <ul className="flex flex-col gap-2">
        {legacyMixes.map((mix) => (
          <LegacyMixRow
            key={mix.id}
            mix={mix}
            phase={clock.statusFor(mix.id)}
            countdown={clock.countdownFor(mix.id)}
            checkFailed={clock.checkFailedIds.includes(mix.id)}
            onRetryCheck={() => clock.retryCheck(mix.id)}
            onName={onName}
            onPicked={onPicked}
            onOpenMarket={onOpenMarket}
            onUnlockShelf={onUnlockShelf}
            compact={compact}
          />
        ))}
      </ul>
    </section>
  )
}

export default LegacyMixStrip
