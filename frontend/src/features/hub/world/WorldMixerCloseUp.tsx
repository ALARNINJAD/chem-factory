/**
 * WorldMixerCloseUp — no-menu 3D close-up interaction for one cauldron
 * (owned idle / mixing / ready, or locked). No bottom sheet, no card: every
 * interaction is a compact dark-glass `WorldTag` pinned above the real 3D
 * props rendered by `RealMixerStation` and anchored through
 * `mixerStationAnchors(slot)`:
 *
 * - **Well A / Well B** tags (lifted above the two offering vessels) →
 *   anchored ingredient picker popover (`useMixDraft` → `selectIngredient`).
 * - **Lever** tag (above the brass lever / rune plinth) → anchored "Start
 *   brew" popover: usage line, amount `Stepper` + Max, coverable-batch hint,
 *   blocking reason, inline start error, primary Start (`useMixDraft.start`).
 * - **Upgrade rune** tag (above the tier rune tablet) → `onOpenUpgrade({kind:
 *   'mixerTier', mixerId, slot})`; live offer from `useUpgradeOffer`.
 * - **Ready result** tag (above the floating result orb) → anchored result
 *   popover: named → "Pick up" (`usePickUpMix`), unnamed → "Name & pick up"
 *   (`openMixNamingLayer`).
 * - **Mixing**: non-interactive "Brewing …" countdown pill with progress bar
 *   driven by `useMixClockSync` (`Finishing…` while the server confirms).
 * - **Locked**: one anchored "Unlock mixer · {cost} coins" tag →
 *   `onOpenUpgrade({kind: 'mixerSlot', slot})`.
 * - **Loading** (`mixers` null and no cached row): subtle "Opening the
 *   cauldron…" pill.
 * - **Legacy brews** (`mixer_id === null` in `mixes`): ghost tag "Legacy
 *   brews (N)" with a popover listing status + Pick / Name actions.
 *
 * Only one popover is open at a time (`open` is scoped to the current
 * slot/mode/mix so state changes close it). Escape closes the open popover
 * first (handled on the tags group and popover wrapper, stopping the native
 * event before the window-level `useWorldEscape` listeners), otherwise the
 * close-up layer closes through `onClose`.
 */
import { useCallback, useMemo, useState } from "react"
import type { KeyboardEvent as ReactKeyboardEvent, ReactNode } from "react"
import { cn } from "cn"
import {
  FlaskConicalIcon,
  HistoryIcon,
  HourglassIcon,
  Loader2Icon,
  LockIcon,
  LockOpenIcon,
  SparklesIcon,
  TrendingUpIcon,
} from "lucide-react"

import type {
  InventoryExport,
  Mix,
  MixerSlot,
  MixerState,
  MixersResponse,
  MixesResponse,
} from "@/api/types"
import { LogoBadge } from "@/components/game/LogoBadge"
import {
  useMixDraft,
  type WellKey,
} from "@/features/hub/stations/mixer/useMixDraft"
import { upgradeCopy, useUpgradeOffer } from "@/features/hub/stations/upgrades/upgradeSpecs"
import { formatCoins } from "@/lib/format"
import type { UpgradeTarget } from "@/lib/upgrades"
import type { MixJobPhase } from "@/queries/useMixClockSync"
import { useMixClockSync } from "@/queries/useMixClockSync"
import { mixerStateForSlot } from "@/three/real/realSceneState"
import {
  buildMixerPoints,
  MIXER_POINTS,
  mixerAmountText,
  mixerBrewingLabel,
  mixerLeverAriaLabel,
  mixerLeverCaption,
  mixerLockedAriaLabel,
  mixerLockedLabel,
  mixerResultTagCopy,
  mixerUnlockAriaLabel,
  mixerUnlockLabel,
  mixerUpgradeTagCopy,
  mixerWellAriaLabel,
  mixerWellCaption,
  mixerWellLabel,
} from "./mixerCloseUpModel"
import {
  MixerBrewPanel,
  MixerLegacyPanel,
  MixerResultPanel,
  MixerWellPickerPanel,
} from "./mixerCloseUpPanels"
import { WORLD_FOCUS_RING, WORLD_PANEL, WORLD_SUBTLE_BUTTON } from "./styles"
import { useWorldAnnounce } from "./useWorldAnnounce"
import { useWorldAnchors } from "./useWorldAnchors"
import { shouldCloseWorldOnEscape, useWorldEscape } from "./useWorldEscape"
import { WorldBackChip } from "./WorldBackChip"
import { WorldSpot } from "./WorldSpot"
import { WorldTag } from "./WorldTag"

/* -------------------------------------------------------------------------- */
/* Props & constants                                                          */
/* -------------------------------------------------------------------------- */

export interface WorldMixerCloseUpProps {
  /** Mixer pedestal 1..4 shown in the close-up. */
  slot: MixerSlot
  inventory: InventoryExport | null | undefined
  mixers: MixersResponse | null | undefined
  mixes: MixesResponse | null | undefined
  /** Closes the close-up layer (`closeLayer()`). */
  onClose: () => void
  /** Opens the shared UpgradeDialog (unlock mixer / tier upgrade). */
  onOpenUpgrade: (target: UpgradeTarget) => void
  /** "Visit the market" (bare shelves) and full-shelf "Open market". */
  onOpenMarket?: (materialId?: number) => void
  /**
   * Accepted for API parity with the other world close-ups; the unlock and
   * tier dialogs opened through `onOpenUpgrade` own the "Open chest"
   * recovery for an empty purse.
   */
  onOpenChest?: () => void
}

/** Only one anchored popover is open at a time. */
type MixerPanel = "wellA" | "wellB" | "lever" | "result" | "legacy"

/**
 * Effective open popover: the stored panel only counts while it is scoped to
 * the current state (`scoped`) and still makes sense for it (e.g. the result
 * popover closes by itself once the brew is picked, the picker closes while
 * mixing).
 */
function resolveOpenPanel(
  scoped: MixerPanel | null,
  state: { owned: boolean; idle: boolean; ready: boolean; hasLegacy: boolean }
): MixerPanel | null {
  if (scoped === null) return null
  if (scoped === "legacy") return state.owned && state.hasLegacy ? "legacy" : null
  if (scoped === "result") return state.owned && state.ready ? "result" : null
  return state.owned && state.idle ? scoped : null
}

const TAG_ESTIMATE = { width: 150, height: 44 } as const
const RESULT_TAG_ESTIMATE = { width: 190, height: 48 } as const
const BREWING_TAG_ESTIMATE = { width: 200, height: 60 } as const
const CLUSTER_ESTIMATE = { width: 240, height: 52 } as const
const PICKER_POPOVER_ESTIMATE = { width: 300, height: 320 } as const
const BREW_POPOVER_ESTIMATE = { width: 300, height: 300 } as const
const RESULT_POPOVER_ESTIMATE = { width: 300, height: 210 } as const
const LEGACY_POPOVER_ESTIMATE = { width: 300, height: 260 } as const

/** Pixel gaps between a prop's popover anchor and the bubble. */
const WELL_A_POPOVER_OFFSET = [-20, 0] as const
const WELL_B_POPOVER_OFFSET = [20, 0] as const
const LEVER_POPOVER_OFFSET = [26, -8] as const
const RESULT_POPOVER_OFFSET = [22, 12] as const
const LEGACY_POPOVER_OFFSET = [22, 0] as const

/** Small dark-glass action inside the brewing pill (failed finish check retry). */
const PILL_ACTION = cn(
  WORLD_SUBTLE_BUTTON,
  WORLD_FOCUS_RING,
  "inline-flex min-h-11 shrink-0 items-center justify-center px-3 font-body text-xs font-bold"
)

/**
 * Informational locked tag (pedestal not next in line, QA D4): solid
 * dark-glass panel with full-opacity parchment text so it stays legible on
 * the dark scene even while `disabled` (no ghost fade).
 */
const LOCKED_TAG_CLASS =
  "border-solid border-cf-brass/45 bg-cf-walnut/90 text-cf-parchment opacity-100 shadow-[0_10px_26px_-14px_rgba(0,0,0,0.9)] backdrop-blur-md disabled:opacity-100"

/* -------------------------------------------------------------------------- */
/* Close-up                                                                   */
/* -------------------------------------------------------------------------- */

export function WorldMixerCloseUp({
  slot,
  inventory,
  mixers,
  mixes,
  onClose,
  onOpenUpgrade,
  onOpenMarket,
}: WorldMixerCloseUpProps) {
  /* ── State sources ─────────────────────────────────────────────────────── */

  // The draft hook reads the live mixers/inventory query caches (and owns
  // draft, start-mix, toasts and error copy). Its mixer row wins so cache
  // refetches (e.g. right after starting a brew) show up immediately; the
  // `mixers` prop is the fallback for prop-driven hosts.
  const draft = useMixDraft(slot)
  const propRow = useMemo(() => mixerStateForSlot(mixers, slot), [mixers, slot])
  const row: MixerState | null = draft.mixer ?? propRow
  const loading = row == null && mixers == null
  const owned = row?.owned === true
  const locked = !loading && !owned
  const activeMix = owned ? (row?.active_mix ?? null) : null

  const mixList = useMemo<readonly Mix[]>(() => mixes?.mixes ?? [], [mixes])
  const legacyMixes = useMemo(
    () => mixList.filter((mix) => mix.mixer_id === null),
    [mixList]
  )
  const resolvedMix = useMemo<Mix | null>(
    () =>
      activeMix == null
        ? null
        : (mixList.find((mix) => mix.id === activeMix.mix_id) ?? null),
    [activeMix, mixList]
  )

  /* ── Brew clock (same state machine as MixJobStatus) ───────────────────── */

  const clockMixers = useMemo<readonly MixerState[]>(
    () => (row ? [row] : []),
    [row]
  )
  const clockMixes = useMemo<readonly Mix[]>(
    () => (resolvedMix ? [resolvedMix] : []),
    [resolvedMix]
  )
  const clock = useMixClockSync({ mixers: clockMixers, mixes: clockMixes })
  const clockPhase: MixJobPhase = activeMix
    ? clock.statusFor(activeMix.mix_id)
    : "idle"
  const phase: MixJobPhase =
    activeMix == null
      ? "idle"
      : clockPhase === "idle"
        ? activeMix.status === "ready"
          ? "ready"
          : "mixing"
        : clockPhase
  const countdown = activeMix ? clock.countdownFor(activeMix.mix_id) : "00:00"
  const brewPercent = activeMix
    ? Math.round(Math.min(1, Math.max(0, clock.progressFor(activeMix.mix_id))) * 100)
    : 0
  // Crossing `ready_at` fires POST /mixer/check once; if that fails the brew
  // stays "Finishing…" until the player retries (never Ready without the server).
  const activeMixId = activeMix?.mix_id ?? null
  const checkFailed =
    activeMixId != null && clock.checkFailedIds.includes(activeMixId)

  /* ── Live upgrade offers ───────────────────────────────────────────────── */

  const lockOffer = useUpgradeOffer(locked ? { kind: "mixerSlot", slot } : null)
  const lockCopy = lockOffer ? upgradeCopy(lockOffer) : null
  const lockCost = lockOffer?.cost ?? row?.purchase_cost ?? null
  const unlockable =
    lockOffer != null &&
    lockOffer.status !== "maxed" &&
    lockOffer.blocked !== "unavailable"

  const mixerId = row?.mixer_id ?? null
  const tierTarget = useMemo<UpgradeTarget | null>(
    () =>
      owned && mixerId != null
        ? { kind: "mixerTier", mixerId, slot }
        : null,
    [owned, mixerId, slot]
  )
  const tierOffer = useUpgradeOffer(tierTarget)
  const tierCopy = useMemo(() => mixerUpgradeTagCopy(tierOffer), [tierOffer])

  /* ── Projection ────────────────────────────────────────────────────────── */

  const points = useMemo(() => buildMixerPoints(slot), [slot])
  const anchors = useWorldAnchors(points)

  /* ── Panel (popover) state, scoped to the current state ────────────────── */

  const mode =
    loading || locked
      ? loading
        ? "loading"
        : "locked"
      : activeMix == null
        ? "idle"
        : phase === "idle"
          ? "mixing"
          : phase
  const stateKey = `${slot}:${mode}:${activeMix?.mix_id ?? "none"}:${resolvedMix?.id ?? "none"}`

  const [panel, setPanel] = useState<{ key: string; panel: MixerPanel } | null>(
    null
  )
  const scoped = panel !== null && panel.key === stateKey ? panel.panel : null
  const open = resolveOpenPanel(scoped, {
    owned,
    idle: activeMix == null,
    ready: activeMix != null && phase === "ready" && resolvedMix != null,
    hasLegacy: legacyMixes.length > 0,
  })

  const closePanel = useCallback(() => setPanel(null), [])
  const togglePanel = useCallback(
    (next: MixerPanel) => {
      setPanel((current) =>
        current !== null && current.key === stateKey && current.panel === next
          ? null
          : { key: stateKey, panel: next }
      )
    },
    [stateKey]
  )

  /* ── Keyboard: Escape closes the popover before the close-up ───────────── */

  const handleEscapeKeyDown = useCallback(
    (event: ReactKeyboardEvent<HTMLElement>) => {
      if (open == null) return
      if (
        !shouldCloseWorldOnEscape({
          key: event.key,
          defaultPrevented: event.defaultPrevented,
          target: event.target,
        })
      ) {
        return
      }
      event.preventDefault()
      event.stopPropagation()
      setPanel(null)
    },
    [open]
  )
  // Root-level Escape closes the close-up layer (idempotent with the host's
  // own `useWorldEscape`); an open popover stops the event before it lands.
  useWorldEscape(onClose, true)

  /* ── Announcement ──────────────────────────────────────────────────────── */

  useWorldAnnounce(loading ? "Opening the cauldron." : `Cauldron ${slot} closeup.`)

  /* ── Actions ───────────────────────────────────────────────────────────── */

  const selectIngredient = draft.selectIngredient
  const handlePick = useCallback(
    (well: WellKey, materialId: number) => {
      const target = selectIngredient(materialId, well)
      if (target === null) return
      if (target === well) {
        // The requested well was filled → picker closes.
        setPanel(null)
        return
      }
      // The hook filled the other well → keep the picker open targeting it.
      setPanel({ key: stateKey, panel: target === "a" ? "wellA" : "wellB" })
    },
    [selectIngredient, stateKey]
  )

  const start = draft.start
  const handleStart = useCallback(() => {
    void start().then((mix) => {
      if (mix != null) setPanel(null)
    })
  }, [start])

  /* ── Derived copy ──────────────────────────────────────────────────────── */

  const pickerWell: WellKey | null =
    open === "wellA" ? "a" : open === "wellB" ? "b" : null
  const shelvesPending =
    draft.materials.length === 0 && (draft.loading || inventory == null)

  const leverPrimary =
    draft.canStart || (draft.pending && draft.disabledReason == null)
  const leverCaption =
    draft.pending && draft.disabledReason == null
      ? mixerAmountText(draft.amount)
      : mixerLeverCaption({
          canStart: draft.canStart,
          amount: draft.amount,
          disabledReason: draft.disabledReason,
        })
  const leverAriaLabel = mixerLeverAriaLabel({
    canStart: leverPrimary,
    amount: draft.amount,
    disabledReason: draft.disabledReason,
  })

  const readyCopy = mixerResultTagCopy(
    phase === "ready" ? resolvedMix : null
  )
  const brewingLabel = mixerBrewingLabel(phase, resolvedMix, countdown)
  const bothWellsSet = draft.draft.a != null && draft.draft.b != null

  const stateName =
    loading
      ? "loading"
      : locked
        ? "locked"
        : activeMix == null
          ? "idle"
          : phase === "idle"
            ? "mixing"
            : phase

  /* ── Shared tags (upgrade rune + legacy brews) ─────────────────────────── */

  let upgradeTag: ReactNode = null
  if (tierCopy != null && tierTarget != null) {
    const target = tierTarget
    upgradeTag = (
      <WorldSpot
        anchors={anchors}
        anchorId={MIXER_POINTS.upgrade}
        placement="center-bottom"
        estimate={TAG_ESTIMATE}
      >
        <WorldTag
          data-part="upgrade-tag"
          data-state={tierCopy.state}
          icon={<TrendingUpIcon aria-hidden="true" className="size-4" />}
          label={tierCopy.label}
          caption={tierCopy.caption}
          tone={tierCopy.disabled ? "ghost" : "default"}
          size="sm"
          disabled={tierCopy.disabled}
          title={tierCopy.title || undefined}
          aria-label={tierCopy.ariaLabel}
          onClick={() => onOpenUpgrade(target)}
        />
      </WorldSpot>
    )
  }

  const legacyTag =
    owned && legacyMixes.length > 0 ? (
      <WorldSpot
        anchors={anchors}
        anchorId={MIXER_POINTS.legacy}
        placement="center-bottom"
        estimate={TAG_ESTIMATE}
      >
        <WorldTag
          data-part="legacy-tag"
          icon={<HistoryIcon aria-hidden="true" className="size-4" />}
          label={`Legacy brews (${legacyMixes.length})`}
          tone={open === "legacy" ? "selected" : "ghost"}
          size="sm"
          pressed={open === "legacy"}
          title="Old brews from before cauldrons"
          onClick={() => togglePanel("legacy")}
        />
      </WorldSpot>
    ) : null

  /* ── Idle tags (wells + lever) ─────────────────────────────────────────── */

  const wellTag = (well: WellKey, point: string) => {
    const material = well === "a" ? draft.materialA : draft.materialB
    const panelId: MixerPanel = well === "a" ? "wellA" : "wellB"
    const selected = open === panelId
    const letter = well === "a" ? "A" : "B"
    return (
      <WorldSpot
        anchors={anchors}
        anchorId={point}
        placement="center-bottom"
        estimate={TAG_ESTIMATE}
      >
        <WorldTag
          data-part="well-tag"
          data-well={well}
          data-filled={material != null ? "true" : "false"}
          icon={
            material != null ? (
              <LogoBadge
                logo={material.logo}
                materialId={material.id}
                type={material.type || null}
                size="sm"
                decorative
              />
            ) : undefined
          }
          label={mixerWellLabel(well, material)}
          caption={mixerWellCaption(material, draft.sameIngredient)}
          tone={selected ? "selected" : material != null ? "default" : "ghost"}
          size="sm"
          pressed={selected}
          aria-label={mixerWellAriaLabel(
            well,
            material,
            draft.sameIngredient
          )}
          title={
            material?.missing === true
              ? `${material.name} is no longer on your shelves — clear Ingredient ${letter} or pick another.`
              : undefined
          }
          onClick={() => togglePanel(panelId)}
        />
      </WorldSpot>
    )
  }

  return (
    <div
      data-slot="world-mixer-closeup"
      data-slot-number={slot}
      data-state={stateName}
      className="pointer-events-none absolute inset-0 overflow-hidden"
    >
      <WorldBackChip
        backLabel="Back to workshop"
        label={`Cauldron ${slot}`}
        onBack={onClose}
      />

      {loading ? (
        <WorldSpot
          anchors={anchors}
          anchorId={MIXER_POINTS.station}
          placement="center-bottom"
          estimate={CLUSTER_ESTIMATE}
        >
          <span
            data-part="loading"
            role="status"
            className={cn(
              WORLD_PANEL,
              "inline-flex min-h-11 animate-pulse items-center gap-2 px-3.5 font-body text-sm font-semibold motion-reduce:animate-none"
            )}
          >
            <Loader2Icon aria-hidden="true" className="size-4 animate-spin" />
            Opening the cauldron…
          </span>
        </WorldSpot>
      ) : locked ? (
        <WorldSpot
          anchors={anchors}
          anchorId={MIXER_POINTS.station}
          placement="center-bottom"
          estimate={CLUSTER_ESTIMATE}
        >
          {unlockable ? (
            <WorldTag
              data-part="unlock"
              tone="primary"
              size="md"
              icon={<LockOpenIcon aria-hidden="true" className="size-4" />}
              label={mixerUnlockLabel(lockCost)}
              caption={`Cauldron ${slot} is locked`}
              aria-label={mixerUnlockAriaLabel(slot, lockCost)}
              title={lockCopy?.body}
              onClick={() => onOpenUpgrade({ kind: "mixerSlot", slot })}
            />
          ) : (
            <WorldTag
              data-part="locked"
              tone="default"
              size="md"
              disabled
              icon={
                <LockIcon
                  aria-hidden="true"
                  className="size-4 text-cf-brass"
                />
              }
              label={
                lockCost != null ? (
                  <>
                    Locked ·{" "}
                    <span data-part="locked-cost" className="text-cf-brass">
                      {formatCoins(lockCost)} coins
                    </span>
                  </>
                ) : (
                  mixerLockedLabel(lockCost)
                )
              }
              caption={`Cauldron ${slot} is locked`}
              aria-label={mixerLockedAriaLabel(slot, lockCost)}
              title={
                lockOffer ? upgradeCopy(lockOffer).body : "Unlock earlier cauldrons first."
              }
              className={LOCKED_TAG_CLASS}
            />
          )}
        </WorldSpot>
      ) : (
        <>
          <div
            role="group"
            aria-label={`Cauldron ${slot} objects`}
            onKeyDown={handleEscapeKeyDown}
            className="pointer-events-none absolute inset-0"
          >
            {activeMix == null ? (
              <>
                {wellTag("a", MIXER_POINTS.wellA)}
                {wellTag("b", MIXER_POINTS.wellB)}

                <WorldSpot
                  anchors={anchors}
                  anchorId={MIXER_POINTS.lever}
                  placement="center-bottom"
                  estimate={TAG_ESTIMATE}
                >
                  <WorldTag
                    data-part="lever-tag"
                    data-can-start={draft.canStart ? "true" : "false"}
                    icon={
                      <FlaskConicalIcon
                        aria-hidden="true"
                        className="size-4"
                      />
                    }
                    label="Start brew"
                    caption={leverCaption}
                    tone={
                      open === "lever"
                        ? "selected"
                        : leverPrimary
                          ? "primary"
                          : "default"
                    }
                    size="md"
                    pressed={open === "lever"}
                    aria-label={leverAriaLabel}
                    title={
                      !draft.canStart && draft.disabledReason != null
                        ? draft.disabledReason
                        : undefined
                    }
                    onClick={() => togglePanel("lever")}
                  />
                </WorldSpot>

                {upgradeTag}
                {legacyTag}
              </>
            ) : phase === "ready" ? (
              <>
                <WorldSpot
                  anchors={anchors}
                  anchorId={MIXER_POINTS.result}
                  placement="center-bottom"
                  estimate={RESULT_TAG_ESTIMATE}
                >
                  {readyCopy.state === "loading" || resolvedMix == null ? (
                    <WorldTag
                      data-part="result-tag"
                      data-state="loading"
                      tone="ghost"
                      size="md"
                      disabled
                      icon={<SparklesIcon aria-hidden="true" className="size-4" />}
                      label="Ready"
                    />
                  ) : readyCopy.state === "named" ? (
                    <WorldTag
                      data-part="result-tag"
                      data-state="named"
                      data-mix-id={resolvedMix.id}
                      icon={
                        <LogoBadge
                          logo={resolvedMix.material_logo}
                          materialId={resolvedMix.material_id}
                          type={resolvedMix.material_type}
                          size="sm"
                          decorative
                        />
                      }
                      label={readyCopy.label}
                      caption={readyCopy.caption}
                      tone={open === "result" ? "selected" : "primary"}
                      size="md"
                      pressed={open === "result"}
                      aria-label={readyCopy.ariaLabel}
                      onClick={() => togglePanel("result")}
                    />
                  ) : (
                    <WorldTag
                      data-part="result-tag"
                      data-state="unnamed"
                      data-mix-id={resolvedMix.id}
                      icon={<SparklesIcon aria-hidden="true" className="size-4" />}
                      label={readyCopy.label}
                      caption={readyCopy.caption}
                      tone={open === "result" ? "selected" : "primary"}
                      size="md"
                      pressed={open === "result"}
                      aria-label={readyCopy.ariaLabel}
                      onClick={() => togglePanel("result")}
                    />
                  )}
                </WorldSpot>
                {upgradeTag}
                {legacyTag}
              </>
            ) : (
              <>
                <WorldSpot
                  anchors={anchors}
                  anchorId={MIXER_POINTS.result}
                  placement="center-bottom"
                  estimate={BREWING_TAG_ESTIMATE}
                >
                  <div
                    data-part="brewing-tag"
                    data-phase={phase}
                    aria-live="off"
                    className={cn(
                      WORLD_PANEL,
                      "inline-flex min-w-[10rem] max-w-[min(17rem,calc(100vw-24px))] flex-col gap-1.5 px-3.5 py-2"
                    )}
                  >
                    <span className="flex items-center gap-2 font-body text-sm leading-tight font-bold text-cf-parchment">
                      <HourglassIcon
                        aria-hidden="true"
                        className={cn(
                          "size-4 shrink-0 text-cf-amber",
                          phase === "finishing" && "motion-safe:animate-pulse"
                        )}
                      />
                      <span data-part="brewing-label" className="min-w-0 truncate">
                        {brewingLabel}
                      </span>
                    </span>
                    <span
                      role="progressbar"
                      aria-label="Brew progress"
                      aria-valuemin={0}
                      aria-valuemax={100}
                      aria-valuenow={brewPercent}
                      aria-valuetext={`${brewPercent}% brewed`}
                      data-part="brewing-progress"
                      className="block h-1.5 w-full overflow-hidden rounded-full bg-cf-deepwood/90"
                    >
                      <span
                        aria-hidden="true"
                        className="block h-full rounded-full bg-cf-amber"
                        style={{ width: `${brewPercent}%` }}
                      />
                    </span>
                    {checkFailed ? (
                      <span
                        data-part="brewing-check-failed"
                        className="flex items-center justify-between gap-2 font-body text-[11px] leading-snug font-semibold text-cf-alert"
                      >
                        <span>Couldn&rsquo;t confirm yet.</span>
                        <button
                          type="button"
                          data-part="brewing-retry"
                          onClick={() => {
                            if (activeMixId != null) clock.retryCheck(activeMixId)
                          }}
                          className={PILL_ACTION}
                        >
                          Retry
                        </button>
                      </span>
                    ) : null}
                  </div>
                </WorldSpot>
                {upgradeTag}
                {legacyTag}
              </>
            )}
          </div>

          {/* ── Anchored popovers (one at a time) ─────────────────────────── */}

          {pickerWell != null ? (
            <WorldSpot
              key={`mixer-pop-${pickerWell}`}
              anchors={anchors}
              anchorId={
                pickerWell === "a"
                  ? MIXER_POINTS.wellAPopover
                  : MIXER_POINTS.wellBPopover
              }
              placement={pickerWell === "a" ? "left" : "right"}
              offset={
                pickerWell === "a"
                  ? WELL_A_POPOVER_OFFSET
                  : WELL_B_POPOVER_OFFSET
              }
              estimate={PICKER_POPOVER_ESTIMATE}
              className="z-20"
            >
              <div onKeyDown={handleEscapeKeyDown}>
                <MixerWellPickerPanel
                  well={pickerWell}
                  materials={draft.materials}
                  draft={draft.draft}
                  loading={shelvesPending}
                  side={pickerWell === "a" ? "right" : "left"}
                  focusKey={`well-${pickerWell}`}
                  onPick={(materialId) => handlePick(pickerWell, materialId)}
                  onClearWell={() => draft.clearWell(pickerWell)}
                  onClose={closePanel}
                  onOpenMarket={onOpenMarket ? () => onOpenMarket() : undefined}
                />
              </div>
            </WorldSpot>
          ) : null}

          {open === "lever" ? (
            <WorldSpot
              key="mixer-pop-lever"
              anchors={anchors}
              anchorId={MIXER_POINTS.leverPopover}
              placement="right"
              offset={LEVER_POPOVER_OFFSET}
              estimate={BREW_POPOVER_ESTIMATE}
              className="z-20"
            >
              <div onKeyDown={handleEscapeKeyDown}>
                <MixerBrewPanel
                  usageLine={draft.usageLine}
                  amount={draft.amount}
                  maxMix={draft.maxMix}
                  bothWellsSet={bothWellsSet}
                  canStart={draft.canStart}
                  disabledReason={draft.disabledReason}
                  pending={draft.pending}
                  pendingLabel={draft.pendingLabel}
                  error={draft.error}
                  focusKey="lever"
                  onAmountChange={draft.setAmount}
                  onMax={draft.setMax}
                  onStart={handleStart}
                  onClearError={draft.clearError}
                  onClose={closePanel}
                />
              </div>
            </WorldSpot>
          ) : null}

          {open === "result" && resolvedMix != null ? (
            <WorldSpot
              key={`mixer-pop-result-${resolvedMix.id}`}
              anchors={anchors}
              anchorId={MIXER_POINTS.resultPopover}
              placement="right"
              offset={RESULT_POPOVER_OFFSET}
              estimate={RESULT_POPOVER_ESTIMATE}
              className="z-20"
            >
              <div onKeyDown={handleEscapeKeyDown}>
                <MixerResultPanel
                  mix={resolvedMix}
                  slot={slot}
                  focusKey={`result-${resolvedMix.id}`}
                  onClose={closePanel}
                  onOpenMarket={onOpenMarket}
                />
              </div>
            </WorldSpot>
          ) : null}

          {open === "legacy" ? (
            <WorldSpot
              key="mixer-pop-legacy"
              anchors={anchors}
              anchorId={MIXER_POINTS.legacyPopover}
              placement="right"
              offset={LEGACY_POPOVER_OFFSET}
              estimate={LEGACY_POPOVER_ESTIMATE}
              className="z-20"
            >
              <div onKeyDown={handleEscapeKeyDown}>
                <MixerLegacyPanel
                  mixes={legacyMixes}
                  slot={slot}
                  focusKey="legacy"
                  onClose={closePanel}
                  onOpenMarket={onOpenMarket}
                />
              </div>
            </WorldSpot>
          ) : null}
        </>
      )}
    </div>
  )
}

export default WorldMixerCloseUp
