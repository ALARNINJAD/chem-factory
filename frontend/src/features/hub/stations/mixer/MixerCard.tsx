/**
 * Mixer station card (design 04 §4.1, §5.6, §8.2, §8.3, §12.1, §12.4, §16
 * FE-4a/FE-4b; cozy UX §3.2, §4.1, §4.6; FE-4a + FE-4b).
 *
 * Parchment `PixelPanel` that works anywhere in the DOM layer (docked card on
 * desktop, bottom sheet on mobile, 2D Workbench dialog) — no Three.js
 * imports, no drag-only actions. It reads server state through the query
 * hooks (`useMixers`, `useMixes`, `useInventory` + `useMixDraft`) and owns:
 *
 * - Title bar `Mixer {n} · {tier_name}` with an optional 44 px close button.
 * - `MixerTabs` (Mixer 1–4 from `GET /mixers`; locked slots show
 *   `Locked · {purchase_cost}`). Uncontrolled, the card follows the
 *   `{kind:'mixer', slot, invoker}` layer in the game store and switching
 *   tabs calls `openLayer` with the same invoker (focus still returns to the
 *   original hotspot); a controlled `slot` + `onSlotChange` pair is also
 *   supported.
 * - Owned **idle** mixer: two `MixerWell`s → `IngredientPicker` dialog →
 *   `MixDraftFooter` (Amount/Max/usage/Start/Clear) wired to
 *   `useMixDraft(slot)`. Clear error alert + RetryButton when shelves fail
 *   to load.
 * - Owned **busy / ready** mixer: the job area comes from extension points
 *   so FE-4c (`MixJobStatus` / `ReadyResult` / `useMixClockSync`) can plug in
 *   without touching this file — see `MixerCardProps`.
 * - **Locked** slot: padlock, price (`purchase_cost`), and an "Unlock Mixer
 *   {n} — {cost} coins" CTA that delegates to `onBuyMixer(slot)` (HubShell
 *   opens `UpgradeDialog`).
 * - **Legacy brews** (`mixer_id === null`, §12.1): compact strip on every
 *   owned slot tab, hidden when empty, replaceable via `renderLegacy` /
 *   `legacySlot` (FE-4c supplies the Pick/Name actions).
 *
 * Extension points (all optional):
 * - `renderJob(mixer, activeMix)` → full FE-4c job UI for a mixing/ready
 *   mixer (wins over `jobSlot` and the built-in minimal summary).
 * - `jobSlot` → static node rendered as the job area instead.
 * - `renderLegacy(legacyMixes)` → full FE-4c legacy strip (wins over
 *   `legacySlot` and the built-in compact list).
 * - `legacySlot` → static node rendered in place of the built-in list.
 * - `renderUpgrade(mixer)` → FE-4i/5a tier-upgrade row under the idle draft.
 */

import * as React from "react"
import { cn } from "cn"
import {
  FlaskConicalIcon,
  HourglassIcon,
  InfoIcon,
  LockIcon,
  LockOpenIcon,
  SparklesIcon,
  XIcon,
} from "lucide-react"

import type { ActiveMix, Mix, MixerState } from "@/api/types"
import { AlertBanner } from "@/components/game/AlertBanner"
import { CoinAmount } from "@/components/game/CoinAmount"
import { PendingButton } from "@/components/game/PendingButton"
import { PixelPanel } from "@/components/game/PixelPanel"
import { RetryButton } from "@/components/game/RetryButton"
import { formatNumber } from "@/lib/format"
import { useInventory, useMixers, useMixes } from "@/queries/queries"
import { selectLayer, useGameStore } from "@/stores/game.store"
import type { MixerSlot } from "@/stores/game.store"
import { IngredientPicker } from "./IngredientPicker"
import { MixDraftFooter } from "./MixDraftFooter"
import {
  MIXER_SLOTS,
  MixerTabs,
  mixerPanelId,
  mixerSlotStatus,
  mixerTabId,
} from "./MixerTabs"
import { MixerWell } from "./MixerWell"
import { useMixDraft } from "./useMixDraft"
import type { WellKey } from "./useMixDraft"

export interface MixerCardProps {
  /**
   * Controlled active slot. When omitted the card follows the `mixer` layer
   * in the game store (falling back to an internal slot, default 1).
   */
  slot?: MixerSlot
  /** Called whenever a tab is chosen (controlled or uncontrolled). */
  onSlotChange?: (slot: MixerSlot) => void
  /** Renders a 44 px close button in the title bar (cards/sheets own Esc). */
  onClose?: () => void
  /** "Visit the market" recovery of the ingredient picker's empty state. */
  onOpenMarket?: () => void
  /**
   * Locked slot CTA: called with the locked slot (HubShell opens the
   * `UpgradeDialog` for `{kind:'mixerSlot', slot}`). Without it the locked
   * panel shows the price and how to unlock, but no buy button.
   */
  onBuyMixer?: (slot: MixerSlot) => void
  /**
   * FE-4c extension point: full job UI for a busy/ready mixer
   * (`MixJobStatus` / `ReadyResult`). Wins over `jobSlot` and the built-in
   * minimal summary.
   */
  renderJob?: (mixer: MixerState, activeMix: ActiveMix) => React.ReactNode
  /** Simpler FE-4c extension point: rendered as the job area of a busy/ready mixer. */
  jobSlot?: React.ReactNode
  /**
   * FE-4c extension point: full legacy brews strip with its own Pick/Name
   * actions. Wins over `legacySlot` and the built-in compact list.
   */
  renderLegacy?: (legacyMixes: Mix[]) => React.ReactNode
  /** Simpler legacy strip extension point (rendered in place of the built-in list). */
  legacySlot?: React.ReactNode
  /** FE-4i/5a extension point: tier-upgrade row under an owned idle mixer's draft. */
  renderUpgrade?: (mixer: MixerState) => React.ReactNode
  /** Extra classes for the outer `PixelPanel`. */
  className?: string
}

/* -------------------------------------------------------------------------- */
/* Locked slot panel                                                          */
/* -------------------------------------------------------------------------- */

function LockedMixerPanel({
  slot,
  mixer,
  onBuyMixer,
}: {
  slot: MixerSlot
  mixer: MixerState | null
  onBuyMixer?: (slot: MixerSlot) => void
}) {
  const cost = mixer?.purchase_cost ?? null
  const hasCost = typeof cost === "number" && Number.isFinite(cost)
  return (
    <div
      data-slot="mixer-locked"
      data-locked-slot={slot}
      className="flex flex-col items-center gap-3 rounded-2xl border-2 border-dashed border-cf-oak/35 bg-muted/40 px-4 py-6 text-center"
    >
      <span
        aria-hidden="true"
        className="inline-flex size-14 items-center justify-center rounded-full border border-cf-oak/30 bg-cf-parchment text-cf-oak shadow-sm"
      >
        <LockIcon aria-hidden="true" className="size-7" />
      </span>
      <div className="flex flex-col gap-1">
        <h3 className="font-pixel text-base leading-snug font-semibold text-foreground">
          Mixer {slot} is locked
        </h3>
        <p className="font-body text-sm leading-snug font-semibold text-muted-foreground">
          {hasCost
            ? "Unlock this cauldron to brew another batch at once."
            : "Unlock this cauldron from the mixer bank."}
        </p>
      </div>
      {hasCost ? (
        <p
          data-slot="mixer-locked-price"
          className="inline-flex items-center gap-2 font-body text-sm font-bold text-foreground"
        >
          <span>Price:</span>
          <CoinAmount value={cost} size="md" label="coins" />
        </p>
      ) : null}
      {hasCost && onBuyMixer ? (
        <PendingButton
          type="button"
          onClick={() => onBuyMixer(slot)}
          icon={<LockOpenIcon aria-hidden="true" />}
        >
          Unlock Mixer {slot} — {formatNumber(cost)} coins
        </PendingButton>
      ) : null}
    </div>
  )
}

/* -------------------------------------------------------------------------- */
/* Minimal job summary (replaced by FE-4c's jobSlot / renderJob)              */
/* -------------------------------------------------------------------------- */

function MinimalJobSummary({
  activeMix,
  mixes,
}: {
  activeMix: ActiveMix
  mixes: readonly Mix[]
}) {
  const ready = activeMix.status === "ready"
  const mix = mixes.find((row) => row.id === activeMix.mix_id) ?? null
  const knownName =
    mix && !mix.is_new && mix.material_name.trim() !== ""
      ? mix.material_name.trim()
      : null
  const detail = ready
    ? knownName && mix
      ? `${knownName} ×${formatNumber(mix.amount)} is ready to collect.`
      : "Your brew is ready to collect."
    : "Your cauldron is brewing. The brew timer will appear here."
  return (
    <div
      data-slot="mixer-job-fallback"
      data-ready={ready ? "true" : "false"}
      className="flex flex-col items-center gap-2 rounded-2xl border-2 border-dashed border-cf-oak/35 bg-muted/40 px-4 py-5 text-center"
    >
      <span
        aria-hidden="true"
        className={cn(
          "inline-flex size-12 items-center justify-center rounded-full border border-cf-oak/30 shadow-sm",
          ready ? "bg-cf-brass text-foreground" : "bg-cf-parchment text-cf-oak"
        )}
      >
        {ready ? (
          <SparklesIcon aria-hidden="true" className="size-6" />
        ) : (
          <HourglassIcon aria-hidden="true" className="size-6" />
        )}
      </span>
      <p className="font-pixel text-base leading-snug font-semibold text-foreground">
        {ready ? "Ready!" : "Mixing…"}
      </p>
      <p className="font-body text-sm leading-snug font-semibold text-muted-foreground">
        {detail}
      </p>
    </div>
  )
}

/* -------------------------------------------------------------------------- */
/* Built-in legacy brews strip (replaced by FE-4c's renderLegacy/legacySlot)  */
/* -------------------------------------------------------------------------- */

function LegacyBrewsStrip({ mixes }: { mixes: readonly Mix[] }) {
  return (
    <section
      aria-label="Legacy brews"
      data-slot="mixer-legacy"
      className="flex flex-col gap-2 rounded-xl border border-cf-deepwood/15 bg-muted/50 p-3"
    >
      <h3 className="font-pixel text-xs leading-[1.6] font-bold tracking-wide text-cf-oak uppercase">
        Legacy brews
      </h3>
      <ul className="cf-stagger flex flex-col gap-1.5">
        {mixes.map((mix) => {
          const ready = mix.remaining_seconds <= 0
          const rawName = mix.material_name?.trim() ?? ""
          const name =
            rawName !== ""
              ? rawName
              : mix.is_new
                ? "Unnamed brew"
                : "Mystery brew"
          return (
            <li
              key={mix.id}
              data-slot="legacy-brew"
              data-mix-id={mix.id}
              data-ready={ready ? "true" : "false"}
              className="flex items-center gap-2 rounded-xl border border-cf-oak/25 bg-cf-parchment px-2.5 py-1.5"
            >
              <span className="min-w-0 flex-1">
                <span className="block font-pixel text-sm leading-snug font-semibold break-words text-foreground">
                  {name}{" "}
                  <span className="text-cf-oak">
                    ×{formatNumber(mix.amount)}
                  </span>
                </span>
                <span className="mt-0.5 inline-flex items-center gap-1 font-body text-xs leading-snug font-bold text-muted-foreground">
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
                  {ready ? "Ready" : "Brewing"}
                </span>
              </span>
            </li>
          )
        })}
      </ul>
    </section>
  )
}

/* -------------------------------------------------------------------------- */
/* Mixer card                                                                 */
/* -------------------------------------------------------------------------- */

/**
 * Mixer overlay card: tabs, idle draft (wells + picker + footer), busy job
 * area, locked panel and legacy brews strip. Must render under
 * `QueryClientProvider` with an authenticated session (hub layer).
 */
export function MixerCard({
  slot,
  onSlotChange,
  onClose,
  onOpenMarket,
  onBuyMixer,
  renderJob,
  jobSlot,
  renderLegacy,
  legacySlot,
  renderUpgrade,
  className,
}: MixerCardProps) {
  const idBase = React.useId()
  const layer = useGameStore(selectLayer)
  const layerSlot = layer.kind === "mixer" ? layer.slot : null
  const [internalSlot, setInternalSlot] = React.useState<MixerSlot>(
    slot ?? layerSlot ?? 1
  )
  const activeSlot: MixerSlot = slot ?? layerSlot ?? internalSlot

  const mixersQuery = useMixers()
  const mixesQuery = useMixes()
  const inventoryQuery = useInventory()
  const draft = useMixDraft(activeSlot)

  const [pickerWell, setPickerWell] = React.useState<WellKey | null>(null)

  const mixers = React.useMemo(
    () => mixersQuery.data?.mixers ?? [],
    [mixersQuery.data]
  )
  const mixer = React.useMemo(
    () => mixers.find((row) => row.slot === activeSlot) ?? null,
    [mixers, activeSlot]
  )
  const mixes = React.useMemo(
    () => mixesQuery.data?.mixes ?? [],
    [mixesQuery.data]
  )
  const legacyMixes = React.useMemo(
    () => mixes.filter((mix) => mix.mixer_id === null),
    [mixes]
  )

  const status = mixerSlotStatus(mixer)
  const activeMix = mixer?.owned === true ? mixer.active_mix : null
  const titleTier =
    mixer?.owned === true && mixer.tier_name?.trim()
      ? mixer.tier_name.trim()
      : null
  const title = `Mixer ${activeSlot}${titleTier ? ` · ${titleTier}` : ""}`

  function handleSlotChange(next: MixerSlot) {
    if (!MIXER_SLOTS.includes(next)) return
    setPickerWell(null)
    if (next === activeSlot) return
    if (slot === undefined) {
      setInternalSlot(next)
      if (layer.kind === "mixer") {
        // Keep the invoker so Esc/close still restores focus to the hotspot
        // (or plate) that opened the Mixer card.
        useGameStore
          .getState()
          .openLayer({ kind: "mixer", slot: next, invoker: layer.invoker })
      }
    }
    onSlotChange?.(next)
  }

  const legacyArea =
    mixer?.owned === true ? (
      renderLegacy ? (
        renderLegacy(legacyMixes)
      ) : legacySlot != null ? (
        legacySlot
      ) : legacyMixes.length > 0 ? (
        <LegacyBrewsStrip mixes={legacyMixes} />
      ) : null
    ) : null

  const inventoryUnavailable =
    inventoryQuery.isError && inventoryQuery.data === undefined

  let panel: React.ReactNode
  if (mixersQuery.isPending && mixer === null) {
    panel = (
      <div
        role="status"
        data-slot="mixer-loading"
        className="flex min-h-32 flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-cf-oak/35 bg-muted/40 px-4 py-6 text-center"
      >
        <HourglassIcon aria-hidden="true" className="size-6 text-cf-oak" />
        <p className="font-body text-sm font-semibold text-foreground">
          Opening your cauldron…
        </p>
      </div>
    )
  } else if (mixer === null && mixersQuery.isError) {
    panel = (
      <AlertBanner
        tone="error"
        data-slot="mixer-load-error"
        title="The workshop lamp flickered. Nothing was lost — try again."
        action={
          <RetryButton
            pending={mixersQuery.isFetching || inventoryQuery.isFetching}
            onRetry={() => {
              void mixersQuery.refetch()
              void inventoryQuery.refetch()
            }}
          />
        }
      >
        Your mixers couldn&apos;t be loaded. Your other stations still work.
      </AlertBanner>
    )
  } else if (mixer === null || !mixer.owned) {
    panel = (
      <LockedMixerPanel slot={activeSlot} mixer={mixer} onBuyMixer={onBuyMixer} />
    )
  } else if (activeMix !== null) {
    panel = (
      <>
        {renderJob ? (
          renderJob(mixer, activeMix)
        ) : jobSlot != null ? (
          jobSlot
        ) : (
          <MinimalJobSummary activeMix={activeMix} mixes={mixes} />
        )}
        {legacyArea}
      </>
    )
  } else {
    const neededA =
      draft.materialA !== null
        ? draft.sameIngredient
          ? draft.amount * 2
          : draft.amount
        : undefined
    const neededB =
      draft.materialB !== null && !draft.sameIngredient
        ? draft.amount
        : undefined
    panel = (
      <>
        {inventoryUnavailable ? (
          <AlertBanner
            tone="error"
            data-slot="mixer-shelves-error"
            title="Your shelves couldn't be loaded."
            action={
              <RetryButton
                pending={inventoryQuery.isFetching}
                onRetry={() => {
                  void inventoryQuery.refetch()
                }}
              />
            }
          >
            Your ingredients are out of reach right now. Try again in a
            moment.
          </AlertBanner>
        ) : null}
        <div data-slot="mixer-draft" className="flex flex-col gap-4">
          <div
            data-slot="mixer-wells"
            className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] sm:items-stretch"
          >
            <MixerWell
              well="a"
              material={draft.materialA}
              needed={neededA}
              onPick={() => setPickerWell("a")}
              onClear={() => draft.clearWell("a")}
              disabled={draft.pending}
            />
            <span
              aria-hidden="true"
              className="hidden items-center justify-center px-0.5 font-pixel text-lg font-bold text-cf-oak sm:flex"
            >
              +
            </span>
            <MixerWell
              well="b"
              material={draft.materialB}
              needed={neededB}
              onPick={() => setPickerWell("b")}
              onClear={() => draft.clearWell("b")}
              disabled={draft.pending}
            />
          </div>
          {draft.sameIngredient ? (
            <p
              data-slot="mixer-same-helper"
              className="flex items-start gap-2 rounded-xl border border-cf-deepwood/15 bg-muted/60 px-3 py-2 font-body text-sm leading-snug font-semibold text-foreground"
            >
              <InfoIcon
                aria-hidden="true"
                className="mt-0.5 size-4 shrink-0 text-cf-oak"
              />
              <span>Using the same ingredient twice? This uses 2× the amount.</span>
            </p>
          ) : null}
          <MixDraftFooter
            hasA={draft.draft.a !== null}
            hasB={draft.draft.b !== null}
            amount={draft.amount}
            maxMix={draft.maxMix}
            usageLine={draft.usageLine}
            canStart={draft.canStart}
            disabledReason={draft.disabledReason}
            pending={draft.pending}
            pendingLabel={draft.pendingLabel}
            error={draft.error}
            onAmountChange={draft.setAmount}
            onMax={draft.setMax}
            onStart={() => {
              void draft.start()
            }}
            onClear={draft.clearDraft}
          />
          {renderUpgrade ? renderUpgrade(mixer) : null}
        </div>
        {legacyArea}
      </>
    )
  }

  return (
    <>
      <PixelPanel
        tone="parchment"
        title={title}
        titleAs="h2"
        titleIcon={<FlaskConicalIcon aria-hidden="true" />}
        titleRight={
          onClose ? (
            <button
              type="button"
              onClick={onClose}
              aria-label="Close mixer"
              className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-xl border border-cf-parchment/20 bg-cf-deepwood/40 px-2.5 text-cf-parchment transition-colors hover:bg-cf-walnut/70 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cf-potion"
            >
              <XIcon aria-hidden="true" className="size-5" />
            </button>
          ) : undefined
        }
        bodyClassName="flex flex-col p-0"
        className={cn("w-full max-w-2xl", className)}
        data-slot="mixer-card"
        data-mixer-slot={activeSlot}
        data-mixer-state={status}
      >
        <MixerTabs
          mixers={mixers}
          value={activeSlot}
          onChange={handleSlotChange}
          idBase={idBase}
          panelId={mixerPanelId(idBase)}
          loading={mixersQuery.isPending && mixers.length === 0}
          className="rounded-t-none"
        />
        <div
          key={activeSlot}
          role="tabpanel"
          id={mixerPanelId(idBase)}
          aria-labelledby={mixerTabId(idBase, activeSlot)}
          data-slot="mixer-panel"
          className="flex animate-cf-rise flex-col gap-4 p-4 outline-none motion-reduce:animate-none sm:p-5"
        >
          {panel}
        </div>
      </PixelPanel>

      <IngredientPicker
        open={pickerWell !== null}
        onOpenChange={(open) => {
          if (!open) setPickerWell(null)
        }}
        activeWell={pickerWell ?? "a"}
        materials={draft.materials}
        currentMaterialId={
          pickerWell === "a"
            ? draft.draft.a
            : pickerWell === "b"
              ? draft.draft.b
              : null
        }
        otherMaterialId={
          pickerWell === "a"
            ? draft.draft.b
            : pickerWell === "b"
              ? draft.draft.a
              : null
        }
        amount={draft.amount}
        loading={draft.loading}
        onPick={(materialId) => {
          if (pickerWell !== null) draft.selectIngredient(materialId, pickerWell)
        }}
        onOpenMarket={onOpenMarket}
      />
    </>
  )
}

export default MixerCard
