/**
 * Mix job status panel for one owned mixer (design 04 §7.5, §12.1, §16
 * FE-4c; cozy UX §3.2, §4.1 steps 6–9, §4.6; FE-4c).
 *
 * Renders the live state of `mixer.active_mix` using the shared state machine
 * in `useMixClockSync` (fake-timer friendly 1 s tick, no `useFrame`):
 *
 * - **mixing**: `Brewing {material}` / `Brewing mystery brew` (+ "Mystery
 *   brew" for unnamed rows), `mm:ss` countdown (`MIXING mm:ss` equivalent),
 *   elapsed-fraction progress bar, tier/speed/batch/ingredients meta line.
 * - **finishing** (local clock passed `ready_at`, server still says mixing):
 *   `Finishing…` + `Checking…` while `POST /mixer/check` is on its way; if
 *   the check fails the brew stays here with a "Retry" button (never Ready
 *   without server confirmation).
 * - **ready** (server-confirmed): `Ready!` heading and, unless `readySlot` /
 *   `children` override it, the built-in `<ReadyResult>` with all collect
 *   actions ("Name & pick up" / "Pick up", full-shelf actions, error copy).
 *
 * Integration (MixerCard extension point, FE-4ab):
 *
 * ```tsx
 * <MixerCard
 *   renderJob={(mixer) => (
 *     <MixJobStatus
 *       mixer={mixer}
 *       mix={mixes.find((m) => m.id === mixer.active_mix?.mix_id)}
 *       onOpenMarket={openMarketSell}
 *       onUnlockShelf={nextShelfCost !== null ? openUnlockShelf : undefined}
 *     />
 *   )}
 *   renderLegacy={() => <LegacyMixStrip … />}
 * />
 * ```
 *
 * `mix` is optional: when omitted the matching row is read from the `mixes`
 * query cache (`clock.mixFor`). The component renders `null` for a locked or
 * idle mixer (no `active_mix`). No Three.js imports.
 */

import * as React from "react"
import { cn } from "cn"
import { HourglassIcon, SparklesIcon } from "lucide-react"

import type { Mix, MixerState } from "@/api/types"
import { AlertBanner } from "@/components/game/AlertBanner"
import { RetryButton } from "@/components/game/RetryButton"
import { formatNumber } from "@/lib/format"
import { useMixClockSync } from "@/queries/useMixClockSync"
import type { MixJobPhase } from "@/queries/useMixClockSync"
import {
  displayMixName,
  isUnnamedMix,
  mixerStationId,
  ReadyResult,
} from "./ReadyResult"
import type { MixNameMode } from "./ReadyResult"

/** `"×1.00"` style speed label from the server `speed_factor`, or `null` when invalid. */
export function formatSpeedFactor(
  speedFactor: number | null | undefined
): string | null {
  if (
    typeof speedFactor !== "number" ||
    !Number.isFinite(speedFactor) ||
    speedFactor <= 0
  ) {
    return null
  }
  return `×${speedFactor.toFixed(2)}`
}

/**
 * What is brewing / the state headline:
 * - mixing: `Brewing {material_name}` for a named mix, `Brewing mystery brew`
 *   for unnamed rows (`is_new`, blank name) or unresolved mixes;
 * - finishing: `Finishing…`;
 * - ready: `Ready!`.
 */
export function jobHeadline(
  phase: MixJobPhase,
  mix?: Pick<Mix, "is_new" | "material_id" | "material_name"> | null
): string {
  if (phase === "ready") return "Ready!"
  if (phase === "finishing") return "Finishing…"
  if (phase === "mixing") {
    const named = mix != null && !isUnnamedMix(mix)
    return `Brewing ${named && mix != null ? displayMixName(mix) : "mystery brew"}`
  }
  return "Idle"
}

/**
 * Meta line pieces: server tier name, `×{speed} speed`, batch amount and the
 * two ingredients (when both are known). Empty pieces are omitted.
 */
export function jobMetaParts(
  mixer: Pick<MixerState, "tier_name" | "speed_factor">,
  mix?: Pick<
    Mix,
    "amount" | "first_ingredient_name" | "second_ingredient_name"
  > | null
): string[] {
  const parts: string[] = []
  const tier = mixer.tier_name?.trim() ?? ""
  if (tier !== "") parts.push(tier)
  const speed = formatSpeedFactor(mixer.speed_factor)
  if (speed !== null) parts.push(`${speed} speed`)
  if (mix != null) {
    parts.push(`Batch ×${formatNumber(mix.amount)}`)
    const first = mix.first_ingredient_name?.trim() ?? ""
    const second = mix.second_ingredient_name?.trim() ?? ""
    if (first !== "" && second !== "") parts.push(`${first} + ${second}`)
  }
  return parts
}

export interface MixJobStatusProps {
  /** Owned or locked mixer row (`GET /mixers`). Locked/idle rows render `null`. */
  mixer: MixerState
  /** Mix row matching `active_mix.mix_id`; read from the `mixes` cache when omitted. */
  mix?: Mix | null
  /** Override for opening the naming layer (forwarded to `ReadyResult`). */
  onName?: (mix: Mix, mode: MixNameMode) => void
  /** Called after a successful pick on the ready result. */
  onPick?: (mix: Mix) => void
  /** Full shelves → "Open market" action of the ready result. */
  onOpenMarket?: () => void
  /** Full shelves → "Unlock shelf" action (render only when `next_shelf_cost !== null`). */
  onUnlockShelf?: () => void
  /** Tighter layout for compact cards/sheets. */
  compact?: boolean
  /** Custom ready content; wins over `children` and the built-in `ReadyResult`. */
  readySlot?: React.ReactNode
  /** Custom ready content (alias of `readySlot`). */
  children?: React.ReactNode
  className?: string
}

/**
 * Live job panel for a busy/ready mixer. Must render under
 * `QueryClientProvider` (hub layer).
 */
export function MixJobStatus({
  mixer,
  mix,
  onName,
  onPick,
  onOpenMarket,
  onUnlockShelf,
  compact = false,
  readySlot,
  children,
  className,
}: MixJobStatusProps) {
  // Explicit mix props keep prop-driven usage deterministic; without them the
  // hook tracks this mixer against the cached mixes (so `mixFor` resolves the
  // details once they land).
  const clock = useMixClockSync(
    mix != null ? { mixers: [mixer], mixes: [mix] } : { mixers: [mixer] }
  )

  const activeMix = mixer.owned ? mixer.active_mix : null
  if (activeMix === null) return null

  const mixId = activeMix.mix_id
  const phase = clock.statusFor(mixId)
  const resolvedMix = mix ?? clock.mixFor(mixId) ?? null
  const ready = phase === "ready"
  const brewing = phase === "mixing" || phase === "finishing"
  const failedCheck =
    phase === "finishing" && clock.checkFailedIds.includes(mixId)
  const percent = Math.round(
    Math.min(1, Math.max(0, clock.progressFor(mixId))) * 100
  )
  const headline = jobHeadline(phase, resolvedMix)
  const metaParts = jobMetaParts(mixer, resolvedMix)
  const invoker = mixerStationId(mixer.slot)

  let readyContent: React.ReactNode
  if (readySlot !== undefined) {
    readyContent = readySlot
  } else if (children !== undefined) {
    readyContent = children
  } else if (resolvedMix !== null) {
    readyContent = (
      <ReadyResult
        mix={resolvedMix}
        invoker={invoker}
        onName={onName}
        onPicked={onPick}
        onOpenMarket={onOpenMarket}
        onUnlockShelf={onUnlockShelf}
        compact={compact}
      />
    )
  } else {
    readyContent = (
      <div
        data-slot="ready-pending-details"
        className="rounded-2xl border-2 border-dashed border-cf-oak/35 bg-muted/40 px-3 py-3"
      >
        <p className="font-body text-sm leading-snug font-semibold text-foreground">
          Loading the result details…
        </p>
      </div>
    )
  }

  return (
    <section
      data-slot="mix-job-status"
      data-state={phase}
      data-mix-id={mixId}
      data-mixer-slot={mixer.slot}
      aria-label={`Mixer ${mixer.slot} brew status`}
      className={cn(
        "flex flex-col gap-3 rounded-xl border border-cf-oak/25 bg-cf-parchment/80 p-3",
        compact && "gap-2 p-2.5",
        className
      )}
    >
      <div className="flex items-start gap-3">
        <span
          aria-hidden="true"
          data-slot="mix-job-icon"
          className={cn(
            "inline-flex size-11 shrink-0 items-center justify-center rounded-full border border-cf-oak/30 shadow-sm",
            ready
              ? "bg-cf-brass text-foreground"
              : "bg-cf-parchment text-cf-oak"
          )}
        >
          {ready ? (
            <SparklesIcon aria-hidden="true" className="size-5" />
          ) : (
            <HourglassIcon
              aria-hidden="true"
              className={cn(
                "size-5",
                phase === "finishing" && "motion-safe:animate-pulse"
              )}
            />
          )}
        </span>
        <div className="min-w-0 flex-1">
          <h3
            data-slot="mix-job-headline"
            className="font-pixel text-base leading-snug font-bold break-words text-foreground"
          >
            {headline}
          </h3>
          {phase === "mixing" ? (
            <p
              data-slot="mix-job-sub"
              className="font-body text-sm leading-snug font-semibold text-muted-foreground"
            >
              Mixing
            </p>
          ) : null}
          {phase === "finishing" && !failedCheck ? (
            <p
              data-slot="mix-check-status"
              role="status"
              className="font-body text-sm leading-snug font-semibold text-muted-foreground"
            >
              Checking…
            </p>
          ) : null}
          {phase === "ready" ? (
            <p
              data-slot="mix-job-sub"
              className="font-body text-sm leading-snug font-semibold text-muted-foreground"
            >
              Your brew is ready to collect.
            </p>
          ) : null}
        </div>
        {phase === "mixing" ? (
          <span
            data-slot="mix-countdown"
            className={cn(
              "shrink-0 rounded-full border border-cf-deepwood/15 bg-cf-frost px-2.5 py-1 font-pixel text-base leading-none font-bold text-foreground tabular-nums",
              compact && "text-sm"
            )}
          >
            {clock.countdownFor(mixId)}
          </span>
        ) : null}
      </div>

      {brewing ? (
        <span
          role="progressbar"
          aria-label="Brew progress"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={percent}
          aria-valuetext={`${percent}% brewed`}
          data-slot="mix-progress"
          data-value={percent}
          className={cn(
            "relative block h-3 w-full overflow-hidden rounded-full border border-cf-parchment/15 bg-cf-deepwood/90",
            compact && "h-2.5"
          )}
        >
          <span
            aria-hidden="true"
            data-slot="mix-progress-fill"
            className="absolute inset-y-0 left-0 block rounded-full bg-cf-brass"
            style={{ width: `${percent}%` }}
          >
            <span className="absolute inset-x-0 top-0 block h-0.5 bg-cf-coin" />
          </span>
        </span>
      ) : null}

      {metaParts.length > 0 ? (
        <p
          data-slot="mix-job-meta"
          className="font-body text-xs leading-snug font-semibold break-words text-muted-foreground"
        >
          {metaParts.join(" · ")}
        </p>
      ) : null}

      {failedCheck ? (
        <AlertBanner
          tone="error"
          data-slot="mix-check-failed"
          title="We couldn’t confirm your brew yet."
          action={
            <RetryButton
              onRetry={() => clock.retryCheck(mixId)}
              label="Retry"
              pendingLabel="Checking…"
            />
          }
        >
          The workshop is offline or busy. Your brew is still here — try again.
        </AlertBanner>
      ) : null}

      {ready ? (
        <div
          data-slot="mix-job-ready"
          className="relative flex flex-col gap-2 overflow-hidden"
        >
          {readyContent}
          <span
            data-slot="mix-job-shimmer"
            aria-hidden="true"
            className="pointer-events-none absolute inset-y-0 left-0 w-1/2 bg-gradient-to-r from-transparent via-cf-coin/25 to-transparent animate-cf-shimmer motion-reduce:hidden"
          />
        </div>
      ) : null}
    </section>
  )
}

export default MixJobStatus
