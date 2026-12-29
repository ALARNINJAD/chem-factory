/**
 * Anchored popover bodies of `WorldMixerCloseUp` (dark glass `WorldPopover`
 * bubbles, one per 3D object):
 *
 * - {@link MixerWellPickerPanel} — compact ingredient picker beside an
 *   offering vessel (favorites first, `In A`/`In B` markers, owned counts,
 *   optional text filter when the shelves are long, "Clear well", bare-shelf
 *   "Visit the market" recovery).
 * - {@link MixerBrewPanel} — the lever's bubble: usage line, amount `Stepper`
 *   + Max, coverable-batch hint, blocking reason, inline start error and the
 *   primary "Start brew" button.
 * - {@link MixerResultPanel} — the floating ready orb's bubble: preview,
 *   name, meta line, "Pick up" (`usePickUpMix`) or "Name & pick up"
 *   (`openMixNamingLayer`), inline pick feedback.
 * - {@link MixerLegacyPanel} — legacy brews (`mixer_id === null`) with their
 *   own status and Pick / Name actions.
 *
 * Purely presentational around hooks owned elsewhere (`useMixDraft`,
 * `usePickUpMix`); the parent keeps one popover open at a time.
 */
import { useId, useMemo, useState } from "react"
import { cn } from "cn"
import {
  CheckIcon,
  CircleAlertIcon,
  FlaskConicalIcon,
  HistoryIcon,
  HourglassIcon,
  PackageOpenIcon,
  SearchIcon,
  ShoppingBasketIcon,
  SparklesIcon,
  StarIcon,
  StoreIcon,
  XIcon,
} from "lucide-react"

import type { Mix, MixerSlot } from "@/api/types"
import { AlertBanner } from "@/components/game/AlertBanner"
import { ContainerPreview } from "@/components/game/ContainerPreview"
import { LogoBadge } from "@/components/game/LogoBadge"
import { PendingButton } from "@/components/game/PendingButton"
import { Stepper } from "@/components/game/Stepper"
import {
  legacyMixLabel,
  legacyStatusText,
} from "@/features/hub/stations/mixer/LegacyMixStrip"
import {
  displayMixName,
  isUnnamedMix,
  mixerStationId,
  openMixNamingLayer,
  usePickUpMix,
  type PickErrorInfo,
} from "@/features/hub/stations/mixer/ReadyResult"
import {
  MIX_MAX_AMOUNT,
  MIX_MIN_AMOUNT,
  type MixMaterial,
  type MixStartError,
  type WellKey,
} from "@/features/hub/stations/mixer/useMixDraft"
import type { MixJobPhase } from "@/queries/useMixClockSync"
import { useMixClockSync } from "@/queries/useMixClockSync"
import { formatNumber } from "@/lib/format"
import { useGameStore } from "@/stores/game.store"
import {
  filterMixerMaterials,
  MIXER_PICKER_FILTER_MIN,
  mixerAmountText,
  mixerMaxHint,
  mixerPickerMarker,
  mixerPickerRowLabel,
  mixerResultMetaLine,
  mixerStepperMax,
} from "./mixerCloseUpModel"
import {
  WORLD_FOCUS_RING,
  WORLD_OVERLINE,
  WORLD_PRIMARY_BUTTON,
  WORLD_SUBTLE_BUTTON,
} from "./styles"
import { WorldPopover, type WorldPopoverSide } from "./WorldPopover"
import { WorldTag } from "./WorldTag"

/** Quiet dark-glass pill (Max / Clear search / Open market / Dismiss). */
const SMALL_ACTION = "inline-flex min-h-11 shrink-0 items-center justify-center px-3 font-body text-xs font-bold"
/** Gold primary button, full width of the compact popover body. */
const PRIMARY_ACTION = "min-h-11 w-full justify-center gap-2 px-4 font-body text-base hover:bg-cf-amber"

const ROW_CLASS =
  "flex min-h-11 w-full items-center gap-2 rounded-xl border border-cf-brass/25 bg-cf-deepwood/50 px-2.5 py-1.5 text-left transition-colors duration-150 hover:border-cf-brass/60 hover:bg-cf-deepwood/80 active:scale-[0.99] disabled:pointer-events-none disabled:opacity-50 motion-reduce:transition-none"

const MARKER_CLASS =
  "inline-flex items-center rounded-md border border-cf-amber/50 bg-cf-amber/15 px-1.5 py-0.5 font-body text-[10px] leading-none font-bold text-cf-amber"

function smallActionClass(extra?: string): string {
  return cn(WORLD_SUBTLE_BUTTON, WORLD_FOCUS_RING, SMALL_ACTION, extra)
}

function primaryActionClass(extra?: string): string {
  return cn(WORLD_PRIMARY_BUTTON, PRIMARY_ACTION, extra)
}

/* -------------------------------------------------------------------------- */
/* Ingredient picker popover                                                  */
/* -------------------------------------------------------------------------- */

export interface MixerWellPickerPanelProps {
  /** Well being filled (`a` or `b`). */
  well: WellKey
  /** Aggregated inventory materials, favorites first then name. */
  materials: readonly MixMaterial[]
  draft: {
    readonly a: number | null
    readonly b: number | null
    readonly amount: number
  }
  /** Shelves are still loading and no materials are cached yet. */
  loading: boolean
  /** Which side of the bubble the vessel anchor sits on (pointer stem). */
  side: WorldPopoverSide
  focusKey: string | number
  /** Picks a material for `well` (the parent applies hook return semantics). */
  onPick: (materialId: number) => void
  /** Empties the well (stays open so another ingredient can be picked). */
  onClearWell: () => void
  onClose: () => void
  /** "Visit the market" of the bare-shelves state. */
  onOpenMarket?: () => void
}

export function MixerWellPickerPanel({
  well,
  materials,
  draft,
  loading,
  side,
  focusKey,
  onPick,
  onClearWell,
  onClose,
  onOpenMarket,
}: MixerWellPickerPanelProps) {
  const [query, setQuery] = useState("")
  const letter = well === "a" ? "A" : "B"
  const otherId = well === "a" ? draft.b : draft.a
  const currentId = well === "a" ? draft.a : draft.b
  const current = materials.find((material) => material.id === currentId) ?? null
  // The well can hold a drafted id that is no longer on the shelves (the hook
  // falls back to a synthetic "Missing ingredient"): it must still be clearable.
  const filled = currentId != null
  const filtered = useMemo(
    () => filterMixerMaterials(materials, query),
    [materials, query]
  )
  const trimmedQuery = query.trim()

  const title = current ? `Ingredient ${letter} · ${current.name}` : `Ingredient ${letter}`
  const footer =
    filled ? (
      <WorldTag
        data-part="clear-well"
        tone="default"
        size="sm"
        icon={<XIcon aria-hidden="true" className="size-4" />}
        label="Clear well"
        title={`Clear Ingredient ${letter}`}
        onClick={onClearWell}
        className="min-h-11 flex-1 justify-center"
      />
    ) : undefined

  return (
    <WorldPopover
      title={title}
      label={`Ingredient ${letter} picker`}
      icon={<FlaskConicalIcon aria-hidden="true" className="size-4" />}
      side={side}
      focusKey={focusKey}
      onClose={onClose}
      footer={footer}
    >
      {loading && materials.length === 0 ? (
        <p
          role="status"
          data-part="picker-loading"
          className="rounded-xl border border-dashed border-cf-brass/30 bg-cf-deepwood/40 px-3 py-4 text-center font-body text-sm font-semibold text-cf-parchment/80"
        >
          Opening your shelves…
        </p>
      ) : materials.length === 0 ? (
        <div
          data-part="picker-empty"
          className="flex flex-col items-center gap-2 rounded-xl border border-dashed border-cf-brass/30 bg-cf-deepwood/40 px-3 py-4 text-center"
        >
          <span
            aria-hidden="true"
            className="inline-flex size-10 items-center justify-center rounded-full border border-cf-brass/35 bg-cf-deepwood/70 text-cf-amber"
          >
            <ShoppingBasketIcon aria-hidden="true" className="size-5" />
          </span>
          <p className="font-body text-sm leading-snug font-bold text-cf-parchment">
            Your shelves are bare.
          </p>
          <p className="font-body text-xs leading-snug font-semibold text-cf-parchment/75">
            Visit the market to stock up on ingredients.
          </p>
          {onOpenMarket ? (
            <PendingButton
              type="button"
              data-part="visit-market"
              icon={<StoreIcon aria-hidden="true" />}
              onClick={onOpenMarket}
              className={primaryActionClass("w-full")}
            >
              Visit the market
            </PendingButton>
          ) : null}
        </div>
      ) : (
        <>
          {materials.length > MIXER_PICKER_FILTER_MIN ? (
            <div className="relative">
              <SearchIcon
                aria-hidden="true"
                className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-cf-parchment/55"
              />
              <input
                type="search"
                data-part="picker-filter"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Filter ingredients"
                aria-label="Filter ingredients"
                autoComplete="off"
                className={cn(
                  WORLD_FOCUS_RING,
                  "h-11 w-full rounded-xl border border-cf-brass/30 bg-cf-deepwood/60 pr-3 pl-8 font-body text-sm font-semibold text-cf-parchment placeholder:text-cf-parchment/50"
                )}
              />
            </div>
          ) : null}

          {otherId != null ? (
            <p
              data-part="same-ingredient-helper"
              className="rounded-lg border border-cf-brass/25 bg-cf-deepwood/45 px-2.5 py-1.5 font-body text-[11px] leading-snug font-semibold text-cf-parchment/85"
            >
              Using the same ingredient twice? This uses 2× the amount.
            </p>
          ) : null}

          {filtered.length === 0 ? (
            <div
              data-part="picker-no-results"
              className="flex flex-col items-center gap-2 rounded-xl border border-dashed border-cf-brass/30 bg-cf-deepwood/40 px-3 py-3 text-center"
            >
              <p className="font-body text-sm font-bold text-cf-parchment">
                No ingredients match “{trimmedQuery}”.
              </p>
              <button
                type="button"
                data-part="clear-search"
                onClick={() => setQuery("")}
                className={smallActionClass()}
              >
                Clear search
              </button>
            </div>
          ) : (
            <ul
              aria-label="Ingredients on your shelves"
              data-part="picker-list"
              className="flex max-h-[min(46vh,15rem)] flex-col gap-1 overflow-y-auto overscroll-contain pr-0.5"
            >
              {filtered.map((material) => {
                const noneLeft = material.amount <= 0
                const marker = mixerPickerMarker(material.id, draft)
                const isCurrent = material.id === currentId
                return (
                  <li key={material.id}>
                    <button
                      type="button"
                      data-part="picker-row"
                      data-material-id={material.id}
                      data-current={isCurrent ? "true" : undefined}
                      data-favorite={material.favorite ? "true" : "false"}
                      disabled={noneLeft}
                      aria-label={mixerPickerRowLabel(material, draft)}
                      onClick={() => onPick(material.id)}
                      className={cn(ROW_CLASS, WORLD_FOCUS_RING)}
                    >
                      <LogoBadge
                        logo={material.logo}
                        materialId={material.id}
                        type={material.type || null}
                        size="sm"
                        decorative
                      />
                      <span className="flex min-w-0 flex-1 flex-col leading-tight">
                        <span className="flex min-w-0 items-center gap-1.5">
                          <span
                            data-part="name"
                            className="truncate font-body text-sm font-bold text-cf-parchment"
                          >
                            {material.name}
                          </span>
                          {material.favorite ? (
                            <StarIcon
                              data-part="favorite-mark"
                              aria-hidden="true"
                              className="size-3.5 shrink-0 fill-cf-amber text-cf-amber"
                            />
                          ) : null}
                        </span>
                        <span className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 font-body text-[11px] leading-none font-semibold text-cf-parchment/75">
                          <span data-part="owned" className="tabular-nums">
                            {formatNumber(Math.max(0, material.amount))} owned
                          </span>
                          {marker != null ? (
                            <span data-part="marker" className={MARKER_CLASS}>
                              {marker}
                            </span>
                          ) : null}
                          {noneLeft ? (
                            <span data-part="none-left" className="text-cf-alert">
                              None left
                            </span>
                          ) : null}
                        </span>
                      </span>
                      {isCurrent ? (
                        <CheckIcon
                          data-part="current-mark"
                          aria-hidden="true"
                          className="size-4 shrink-0 text-cf-amber"
                        />
                      ) : null}
                    </button>
                  </li>
                )
              })}
            </ul>
          )}
        </>
      )}
    </WorldPopover>
  )
}

/* -------------------------------------------------------------------------- */
/* Brew popover (lever)                                                       */
/* -------------------------------------------------------------------------- */

export interface MixerBrewPanelProps {
  /** "Uses 2 × Glowmoss and 1 × Dewroot" (null until both wells are set). */
  usageLine: string | null
  amount: number
  /** Largest batch the shelves cover (0 until both wells are set / covered). */
  maxMix: number
  /** Both wells hold an ingredient. */
  bothWellsSet: boolean
  canStart: boolean
  disabledReason: string | null
  pending: boolean
  pendingLabel: string
  error: MixStartError | null
  focusKey: string | number
  onAmountChange: (amount: number) => void
  onMax: () => void
  onStart: () => void
  onClearError: () => void
  onClose: () => void
}

export function MixerBrewPanel({
  usageLine,
  amount,
  maxMix,
  bothWellsSet,
  canStart,
  disabledReason,
  pending,
  pendingLabel,
  error,
  focusKey,
  onAmountChange,
  onMax,
  onStart,
  onClearError,
  onClose,
}: MixerBrewPanelProps) {
  const reasonId = useId()
  const stepperMax = mixerStepperMax(maxMix, MIX_MAX_AMOUNT)
  const maxReachable = bothWellsSet && maxMix >= MIX_MIN_AMOUNT
  const hint = mixerMaxHint({ bothWellsSet, maxMix })

  return (
    <WorldPopover
      title="Start brew"
      label="Start brew"
      icon={<FlaskConicalIcon aria-hidden="true" className="size-4" />}
      side="left"
      focusKey={focusKey}
      onClose={onClose}
    >
      {usageLine != null ? (
        <p
          data-part="usage"
          className="font-body text-sm leading-snug font-bold text-cf-parchment"
        >
          {usageLine}
        </p>
      ) : null}

      {error != null ? (
        <AlertBanner
          tone="error"
          data-slot="mixer-brew-error"
          title={error.title}
          action={
            <button
              type="button"
              data-part="dismiss-error"
              onClick={onClearError}
              className={smallActionClass()}
            >
              Dismiss
            </button>
          }
        >
          {error.detail ?? null}
        </AlertBanner>
      ) : null}

      <div
        data-part="amount-row"
        className="flex flex-col gap-1.5 rounded-xl border border-cf-brass/25 bg-cf-deepwood/45 px-2.5 py-2"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className={WORLD_OVERLINE}>Amount</span>
          <div className="flex items-center gap-2">
            <Stepper
              value={amount}
              onChange={onAmountChange}
              min={MIX_MIN_AMOUNT}
              max={stepperMax}
              disabled={pending}
              label="Amount"
              decrementLabel="Decrease amount"
              incrementLabel="Increase amount"
            />
            <button
              type="button"
              data-part="max"
              onClick={onMax}
              disabled={pending || !maxReachable || amount === maxMix}
              className={smallActionClass()}
            >
              Max
            </button>
          </div>
        </div>
        {hint != null ? (
          <p
            data-part="max-hint"
            className="font-body text-[11px] leading-snug font-semibold text-cf-parchment/70"
          >
            {hint}
          </p>
        ) : null}
      </div>

      {disabledReason != null ? (
        <p
          id={reasonId}
          data-part="disabled-reason"
          className="flex items-start gap-1.5 font-body text-xs leading-snug font-bold text-cf-alert"
        >
          <CircleAlertIcon
            aria-hidden="true"
            className="mt-0.5 size-3.5 shrink-0"
          />
          <span>{disabledReason}</span>
        </p>
      ) : null}

      <PendingButton
        type="button"
        data-part="start-brew"
        pending={pending}
        pendingLabel={pendingLabel}
        disabled={!canStart || pending}
        aria-describedby={disabledReason != null ? reasonId : undefined}
        icon={<FlaskConicalIcon aria-hidden="true" />}
        onClick={onStart}
        className={primaryActionClass()}
      >
        Start brew
      </PendingButton>
    </WorldPopover>
  )
}

/* -------------------------------------------------------------------------- */
/* Pick-up feedback (shared by result + legacy rows)                          */
/* -------------------------------------------------------------------------- */

function PickFeedbackAlert({
  feedback,
  slot,
  onOpenMarket,
}: {
  feedback: PickErrorInfo
  slot: MixerSlot
  onOpenMarket?: (materialId?: number) => void
}) {
  function handleOpenMarket() {
    if (onOpenMarket) {
      onOpenMarket()
      return
    }
    useGameStore.getState().openLayer({
      kind: "market",
      tab: "sell",
      invoker: mixerStationId(slot),
    })
  }

  return (
    <AlertBanner
      tone={feedback.tone}
      data-slot="mixer-pick-feedback"
      data-kind={feedback.kind}
      title={feedback.title}
      action={
        feedback.kind === "inventory-full" ? (
          <button
            type="button"
            data-part="open-market"
            onClick={handleOpenMarket}
            className={smallActionClass()}
          >
            Open market
          </button>
        ) : undefined
      }
    >
      {feedback.detail}
    </AlertBanner>
  )
}

/* -------------------------------------------------------------------------- */
/* Ready result popover                                                       */
/* -------------------------------------------------------------------------- */

export interface MixerResultPanelProps {
  mix: Mix
  slot: MixerSlot
  focusKey: string | number
  onClose: () => void
  onOpenMarket?: (materialId?: number) => void
}

export function MixerResultPanel({
  mix,
  slot,
  focusKey,
  onClose,
  onOpenMarket,
}: MixerResultPanelProps) {
  const unnamed = isUnnamedMix(mix)
  const name = displayMixName(mix)
  const metaLine = mixerResultMetaLine(mix)
  const invoker = mixerStationId(slot)
  const { pending, feedback, pickUp } = usePickUpMix(mix, {
    slot,
    onNeedsNaming: () => openMixNamingLayer(mix.id, "pick", invoker),
  })

  function handleNameAndPickUp() {
    openMixNamingLayer(mix.id, "pick", invoker)
    onClose()
  }

  return (
    <WorldPopover
      title={unnamed ? "A new material!" : name}
      label={unnamed ? "New material" : `Ready brew: ${name}`}
      icon={<SparklesIcon aria-hidden="true" className="size-4" />}
      side="left"
      focusKey={focusKey}
      onClose={onClose}
    >
      {unnamed ? (
        <div className="flex items-center gap-3">
          <span
            data-part="mystery-vessel"
            className="relative inline-flex size-16 shrink-0 items-center justify-center rounded-full border border-cf-brass/35 bg-cf-deepwood/60"
          >
            <ContainerPreview empty size="md" decorative />
            <span
              aria-hidden="true"
              data-part="mystery-seal"
              className="absolute -right-0.5 -bottom-0.5 inline-flex size-6 items-center justify-center rounded-full border border-cf-walnut/20 bg-cf-brass font-pixel text-sm leading-none font-bold text-cf-walnut shadow-sm"
            >
              ?
            </span>
          </span>
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <p className="font-body text-sm leading-snug font-bold text-cf-parchment">
              Something new is bubbling.
            </p>
            <p className="font-body text-xs leading-snug font-semibold text-cf-parchment/80">
              Name it and pick it up.{" "}
              <span data-part="mystery-amount" className="font-bold text-cf-amber">
                Mystery brew {mixerAmountText(mix.amount)}
              </span>
            </p>
          </div>
        </div>
      ) : (
        <div className="flex items-center gap-3">
          <ContainerPreview
            type={mix.material_type}
            logo={mix.material_logo}
            materialId={mix.material_id}
            size="md"
            decorative
          />
          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <p
              data-part="result-name"
              className="font-display text-base leading-tight font-bold break-words text-cf-parchment"
            >
              {name}
            </p>
            {metaLine !== "" ? (
              <p
                data-part="result-meta"
                className="font-body text-xs leading-snug font-semibold text-cf-parchment/80"
              >
                {metaLine}
              </p>
            ) : null}
          </div>
        </div>
      )}

      {feedback != null ? (
        <PickFeedbackAlert
          feedback={feedback}
          slot={slot}
          onOpenMarket={onOpenMarket}
        />
      ) : null}

      {unnamed ? (
        <>
          <PendingButton
            type="button"
            data-part="name-and-pick-up"
            icon={<SparklesIcon aria-hidden="true" />}
            onClick={handleNameAndPickUp}
            className={primaryActionClass()}
          >
            Name &amp; pick up
          </PendingButton>
          <p
            data-part="naming-note"
            className="font-body text-[11px] leading-snug font-semibold text-cf-parchment/70"
          >
            Naming doesn&apos;t free the cauldron until you pick it up.
          </p>
        </>
      ) : (
        <PendingButton
          type="button"
          data-part="pick-up"
          pending={pending}
          pendingLabel="Picking up…"
          icon={<PackageOpenIcon aria-hidden="true" />}
          onClick={pickUp}
          className={primaryActionClass()}
        >
          Pick up
        </PendingButton>
      )}
    </WorldPopover>
  )
}

/* -------------------------------------------------------------------------- */
/* Legacy brews popover                                                       */
/* -------------------------------------------------------------------------- */

export interface MixerLegacyPanelProps {
  /** Legacy mixes (`mixer_id === null`). */
  mixes: readonly Mix[]
  slot: MixerSlot
  focusKey: string | number
  onClose: () => void
  onOpenMarket?: (materialId?: number) => void
}

export function MixerLegacyPanel({
  mixes,
  slot,
  focusKey,
  onClose,
  onOpenMarket,
}: MixerLegacyPanelProps) {
  const clock = useMixClockSync({ mixers: [], mixes })
  return (
    <WorldPopover
      title={`Legacy brews (${mixes.length})`}
      label="Legacy brews"
      icon={<HistoryIcon aria-hidden="true" className="size-4" />}
      side="left"
      focusKey={focusKey}
      onClose={onClose}
    >
      <p className="font-body text-xs leading-snug font-semibold text-cf-parchment/75">
        Old brews from before cauldrons. They don&apos;t use a cauldron —
        collect them here.
      </p>
      <ul
        aria-label="Legacy brews"
        data-part="legacy-list"
        className="flex max-h-[min(44vh,15rem)] flex-col gap-1.5 overflow-y-auto overscroll-contain pr-0.5"
      >
        {mixes.map((mix) => (
          <LegacyPanelRow
            key={mix.id}
            mix={mix}
            slot={slot}
            phase={clock.statusFor(mix.id)}
            countdown={clock.countdownFor(mix.id)}
            checkFailed={clock.checkFailedIds.includes(mix.id)}
            onRetryCheck={() => clock.retryCheck(mix.id)}
            onOpenMarket={onOpenMarket}
          />
        ))}
      </ul>
    </WorldPopover>
  )
}

function LegacyPanelRow({
  mix,
  slot,
  phase,
  countdown,
  checkFailed,
  onRetryCheck,
  onOpenMarket,
}: {
  mix: Mix
  slot: MixerSlot
  phase: MixJobPhase
  countdown: string
  checkFailed: boolean
  onRetryCheck: () => void
  onOpenMarket?: (materialId?: number) => void
}) {
  const unnamed = isUnnamedMix(mix)
  const label = legacyMixLabel(mix)
  const ready = phase === "ready"
  const invoker = mixerStationId(slot)
  const { pending, feedback, pickUp } = usePickUpMix(mix, {
    slot,
    onNeedsNaming: () => openMixNamingLayer(mix.id, "pick", invoker),
  })

  return (
    <li
      data-part="legacy-row"
      data-mix-id={mix.id}
      data-phase={phase}
      className="flex flex-col gap-2 rounded-xl border border-cf-brass/25 bg-cf-deepwood/45 px-2.5 py-2"
    >
      <div className="flex items-center gap-2">
        {unnamed ? (
          <span
            aria-hidden="true"
            className="relative inline-flex size-7 shrink-0 items-center justify-center rounded-full border border-cf-brass/35 bg-cf-deepwood/70 text-sm font-bold text-cf-amber"
          >
            ?
          </span>
        ) : (
          <LogoBadge
            logo={mix.material_logo}
            materialId={mix.material_id}
            type={mix.material_type}
            size="sm"
            decorative
          />
        )}
        <div className="flex min-w-0 flex-1 flex-col leading-tight">
          <p
            data-part="legacy-name"
            className="truncate font-body text-sm font-bold text-cf-parchment"
          >
            {label}{" "}
            <span className="text-cf-amber">{mixerAmountText(mix.amount)}</span>
          </p>
          <p
            data-part="legacy-status"
            className="mt-0.5 flex items-center gap-1 font-body text-[11px] leading-none font-semibold text-cf-parchment/75"
          >
            {ready ? (
              <SparklesIcon
                aria-hidden="true"
                className="size-3 shrink-0 text-cf-amber"
              />
            ) : (
              <HourglassIcon
                aria-hidden="true"
                className="size-3 shrink-0 text-cf-amber"
              />
            )}
            {legacyStatusText(phase, countdown)}
          </p>
        </div>
      </div>

      {checkFailed ? (
        <div
          data-part="legacy-check-failed"
          className="flex items-center justify-between gap-2 font-body text-[11px] leading-snug font-semibold text-cf-alert"
        >
          <span>Couldn&rsquo;t confirm yet.</span>
          <button
            type="button"
            data-part="legacy-retry"
            onClick={onRetryCheck}
            className={smallActionClass()}
          >
            Retry
          </button>
        </div>
      ) : null}

      {feedback != null ? (
        <PickFeedbackAlert
          feedback={feedback}
          slot={slot}
          onOpenMarket={onOpenMarket}
        />
      ) : null}

      {ready && unnamed ? (
        <PendingButton
          type="button"
          data-part="legacy-name-and-pick-up"
          icon={<SparklesIcon aria-hidden="true" />}
          onClick={() => openMixNamingLayer(mix.id, "pick", invoker)}
          className={primaryActionClass()}
        >
          Name &amp; pick up
        </PendingButton>
      ) : null}
      {ready && !unnamed ? (
        <PendingButton
          type="button"
          data-part="legacy-pick-up"
          pending={pending}
          pendingLabel="Picking up…"
          icon={<PackageOpenIcon aria-hidden="true" />}
          onClick={pickUp}
          className={primaryActionClass()}
        >
          Pick up
        </PendingButton>
      ) : null}
    </li>
  )
}
