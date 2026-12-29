/**
 * Station summary cards for the 2D Workbench fallback (design 04 §13.3,
 * FE-2i; cozy UX §3.4, §5, §9).
 *
 * Presentational only: no data hooks, no mutations, no `three` /
 * `@react-three/*` / rapier imports. `Workbench2D` owns the queries and hands
 * each card its typed data + callbacks; every card is one 44 px+ button built
 * on `PixelPanel` with a stateful accessible name from UX §5.
 *
 * Cards:
 * - `MixerSlotCard`     — Mixers 1–4 (locked · price / idle tier + speed /
 *                         mixing timer / finishing / ready brew).
 * - `InventoryStationCard` — overall shelf usage, free slots and a peek at
 *                         the first owned materials.
 * - `ShelfSectionCard`  — one shelf section: owned (2×5 mini logo tiles),
 *                         next locked (price → UpgradeDialog) or dimmed.
 * - `MarketStationCard` — stall spaces used/free + pickup notice badge.
 * - `ChestStationCard`  — "Open chest" only; never a balance at rest (C22).
 * - `DiscoveriesStationCard` — `{n} discovered` (no denominator, C6).
 * - `NoticesStationCard` — pending robot pickups → NoticePanel.
 * - `HelpStationCard`   — how-to-play HelpSheet.
 *
 * `buildMixerCardModel` is a pure helper exported for tests and Workbench2D.
 */

import type { ReactNode } from "react"
import { cn } from "cn"
import {
  BellRingIcon,
  BookOpenIcon,
  BoxesIcon,
  ChevronRightIcon,
  CircleHelpIcon,
  FlaskConicalIcon,
  HourglassIcon,
  LockIcon,
  PackageOpenIcon,
  SparklesIcon,
  StoreIcon,
} from "lucide-react"

import type {
  InventoryExport,
  MarketExport,
  Mix,
  MixerState,
  SlotItem,
} from "@/api/types"
import { CoinAmount } from "@/components/game/CoinAmount"
import { LogoBadge } from "@/components/game/LogoBadge"
import { PixelPanel } from "@/components/game/PixelPanel"
import type { BayPlan } from "@/lib/container"
import { formatMmss, formatNumber, pluralize } from "@/lib/format"
import { marketSpaceUsage } from "@/lib/market"
import type { MixJobPhase } from "@/queries/useMixClockSync"
import type { MixerSlot } from "@/stores/game.store"

/** Slots always shown on the 2D Workbench, in order. */
export const WORKBENCH_MIXER_SLOTS: readonly MixerSlot[] = [1, 2, 3, 4]

/** Shelf sections always render 2×5 mini tiles. */
const TILES_PER_SHELF = 10

/* -------------------------------------------------------------------------- */
/* Shared card frame                                                          */
/* -------------------------------------------------------------------------- */

interface StationCardFrameProps {
  /** Station id used for `data-station` (e.g. `mixer-1`, `shelf-2`). */
  station: string
  /** Card state used for `data-state`. */
  state: string
  /** Stateful accessible name (UX §5). */
  ariaLabel: string
  icon: ReactNode
  title: ReactNode
  chip?: ReactNode
  /** CTA label rendered in the amber bottom strip. */
  cta: ReactNode
  /** When omitted (or disabled) the card is a non-interactive group. */
  onActivate?: () => void
  disabled?: boolean
  className?: string
  children?: ReactNode
}

function StationCardFrame({
  station,
  state,
  ariaLabel,
  icon,
  title,
  chip,
  cta,
  onActivate,
  disabled = false,
  className,
  children,
}: StationCardFrameProps) {
  const interactive = onActivate != null && !disabled

  const inner = (
    <>
      <span className="flex w-full items-start gap-2.5">
        <span
          aria-hidden="true"
          className="inline-flex size-10 shrink-0 items-center justify-center rounded-xl border border-cf-walnut/40 bg-cf-deepwood text-cf-brass shadow-sm [&_svg]:size-5"
        >
          {icon}
        </span>
        <span className="min-w-0 flex-1 font-pixel text-base leading-tight font-bold break-words text-foreground">
          {title}
        </span>
        {chip != null ? (
          <span className="inline-flex min-h-6 shrink-0 items-center rounded-full border border-cf-frame/15 bg-cf-frost px-2 py-0.5 font-pixel text-xs leading-none font-bold text-foreground">
            {chip}
          </span>
        ) : null}
      </span>
      <span className="flex w-full flex-1 flex-col gap-1.5">{children}</span>
      <span
        className={cn(
          "mt-auto inline-flex min-h-11 w-full items-center justify-between gap-2 rounded-xl border-2 px-3 py-2 font-pixel text-sm leading-snug font-bold",
          interactive
            ? "border-cf-frame/20 bg-cf-amber text-cf-walnut shadow-sm transition-colors group-hover:bg-cf-brass"
            : "border-cf-frame/10 bg-muted text-muted-foreground"
        )}
      >
        <span className="min-w-0 break-words">{cta}</span>
        {interactive ? (
          <ChevronRightIcon aria-hidden="true" className="size-4 shrink-0" />
        ) : null}
      </span>
    </>
  )

  const bodyClass = cn(
    "flex min-h-36 w-full flex-1 flex-col gap-2.5 rounded-xl p-3.5 text-left font-body text-sm text-foreground",
    interactive &&
      "group cursor-pointer transition-colors hover:bg-cf-frost/60 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-cf-potion active:translate-y-px"
  )

  return (
    <PixelPanel
      tone="parchment"
      data-station={station}
      data-state={state}
      className={cn("h-full", className)}
      bodyClassName="flex p-0"
    >
      {interactive ? (
        <button
          type="button"
          data-slot="station-card"
          data-station={station}
          data-state={state}
          aria-label={ariaLabel}
          onClick={onActivate}
          className={bodyClass}
        >
          {inner}
        </button>
      ) : (
        <div
          data-slot="station-card"
          data-station={station}
          data-state={state}
          role="group"
          aria-label={ariaLabel}
          className={cn(bodyClass, "opacity-80")}
        >
          {inner}
        </div>
      )}
    </PixelPanel>
  )
}

/* -------------------------------------------------------------------------- */
/* Mixer cards                                                                */
/* -------------------------------------------------------------------------- */

export type MixerCardState =
  "unknown" | "locked" | "idle" | "mixing" | "finishing" | "ready"

/** Everything one Workbench mixer card renders, derived from server rows. */
export interface MixerCardModel {
  slot: MixerSlot
  state: MixerCardState
  /** Owned tier name (`null` when locked/unknown). */
  tierName: string | null
  /** `×1.00` style speed from the server `speed_factor`. */
  speedLabel: string | null
  /** Lock price (`purchase_cost`) for a locked slot. */
  lockCost: number | null
  nextTierName: string | null
  upgradeCost: number | null
  /** Known name of the active brew; `null` for unnamed/unresolved mixes. */
  mixName: string | null
  amount: number | null
  remainingSeconds: number
  /** Brew progress in `[0, 1]`. */
  progress: number
  /** Stateful accessible name (UX §5). */
  ariaLabel: string
}

export interface MixerCardInput {
  slot: MixerSlot
  /** Mixer row, or `null` while loading / after a failed load. */
  mixer: MixerState | null
  /** `true` while the mixers query is pending (differentiates loading from error). */
  loading?: boolean
  /** Live clock phase for the active mix (`idle` when none). */
  phase?: MixJobPhase
  remainingSeconds?: number
  progress?: number
  /** Mix row for the active mix, when known (name + batch amount). */
  mix?: Mix | null
}

/** `×1.00` speed label from the server `speed_factor`. */
export function mixerSpeedLabel(
  speedFactor: number | null | undefined
): string {
  if (
    typeof speedFactor !== "number" ||
    !Number.isFinite(speedFactor) ||
    speedFactor <= 0
  ) {
    return "×1.00"
  }
  return `×${speedFactor.toFixed(2)}`
}

function brewDisplayName(mix: Mix | null | undefined): string | null {
  if (mix == null) return null
  const name = mix.material_name?.trim() ?? ""
  if (mix.is_new || name === "") return null
  return name
}

function clampUnit(value: number): number {
  return Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0
}

/**
 * Derives the 2D mixer card model from one `GET /mixers` row + the live clock
 * phase and (optional) active mix row. Mirrors the `mixerSlotStatus` rules
 * used by the docked 3D card, plus the ready/finishing/mixing split.
 */
export function buildMixerCardModel({
  slot,
  mixer,
  loading = false,
  phase = "idle",
  remainingSeconds = 0,
  progress = 0,
  mix = null,
}: MixerCardInput): MixerCardModel {
  const base: Omit<MixerCardModel, "state" | "ariaLabel"> = {
    slot,
    tierName: null,
    speedLabel: null,
    lockCost: null,
    nextTierName: null,
    upgradeCost: null,
    mixName: null,
    amount: null,
    remainingSeconds: 0,
    progress: 0,
  }

  if (mixer === null) {
    return {
      ...base,
      state: "unknown",
      ariaLabel: loading
        ? `Mixer ${slot}, loading.`
        : `Mixer ${slot}, status unavailable. Open mixer to retry.`,
    }
  }

  if (!mixer.owned) {
    const cost =
      typeof mixer.purchase_cost === "number" &&
      Number.isFinite(mixer.purchase_cost) &&
      mixer.purchase_cost >= 0
        ? mixer.purchase_cost
        : null
    return {
      ...base,
      state: "locked",
      lockCost: cost,
      ariaLabel:
        cost != null
          ? `Mixer ${slot}, locked. ${formatNumber(cost)} ${pluralize(cost, "coin")} to unlock.`
          : `Mixer ${slot}, locked.`,
    }
  }

  const tierName = mixer.tier_name?.trim() || null
  const speedLabel = mixerSpeedLabel(mixer.speed_factor)
  const nextTierName = mixer.next_tier?.name?.trim() || null
  const upgradeCost =
    typeof mixer.upgrade_cost === "number" &&
    Number.isFinite(mixer.upgrade_cost)
      ? mixer.upgrade_cost
      : null
  const owned: Omit<MixerCardModel, "state" | "ariaLabel"> = {
    ...base,
    tierName,
    speedLabel,
    nextTierName,
    upgradeCost,
  }

  const active = mixer.active_mix
  if (active === null) {
    return {
      ...owned,
      state: "idle",
      ariaLabel: `Mixer ${slot}, idle. ${tierName ?? "Cauldron"}, ${speedLabel} speed. Open mixer.`,
    }
  }

  // Server-confirmed ready, or the local clock confirmed it via check.
  const state: "mixing" | "finishing" | "ready" =
    active.status === "ready" || phase === "ready"
      ? "ready"
      : phase === "finishing"
        ? "finishing"
        : "mixing"
  const name = brewDisplayName(mix)
  const amount = mix != null && Number.isFinite(mix.amount) ? mix.amount : null

  if (state === "ready") {
    const brew =
      name !== null
        ? `${name}${amount != null ? ` ×${formatNumber(amount)}` : ""}`
        : "Mystery brew"
    return {
      ...owned,
      state,
      mixName: name,
      amount,
      progress: 1,
      ariaLabel: `Mixer ${slot}, ready. ${brew}. Open to collect.`,
    }
  }

  if (state === "finishing") {
    return {
      ...owned,
      state,
      mixName: name,
      amount,
      progress: 1,
      ariaLabel: `Mixer ${slot}, finishing. Checking the brew. Open timer.`,
    }
  }

  const seconds = Math.max(
    0,
    Math.ceil(Number.isFinite(remainingSeconds) ? remainingSeconds : 0)
  )
  return {
    ...owned,
    state,
    mixName: name,
    amount,
    remainingSeconds: seconds,
    progress: clampUnit(progress),
    ariaLabel: `Mixer ${slot}, mixing. Ready in ${seconds} ${pluralize(seconds, "second")}. Open timer.`,
  }
}

export interface MixerSlotCardProps {
  model: MixerCardModel
  /** Opens the full `MixerCard` for an owned or unknown slot. */
  onOpen: (slot: MixerSlot) => void
  /** Opens the unlock `UpgradeDialog` for a locked slot. */
  onUnlock: (slot: MixerSlot) => void
  className?: string
}

const STATE_CHIP: Record<MixerCardState, string> = {
  unknown: "…",
  locked: "Locked",
  idle: "Idle",
  mixing: "Brewing",
  finishing: "Finishing",
  ready: "Ready",
}

/** One Workbench mixer card: locked price, idle tier, live timer or Ready. */
export function MixerSlotCard({
  model,
  onOpen,
  onUnlock,
  className,
}: MixerSlotCardProps) {
  const { slot, state } = model
  const locked = state === "locked"
  const activate = () => {
    if (locked) onUnlock(slot)
    else onOpen(slot)
  }
  const icon = locked ? (
    <LockIcon aria-hidden="true" />
  ) : state === "ready" ? (
    <SparklesIcon aria-hidden="true" />
  ) : state === "mixing" || state === "finishing" ? (
    <HourglassIcon aria-hidden="true" />
  ) : (
    <FlaskConicalIcon aria-hidden="true" />
  )

  let cta: string
  let body: ReactNode

  if (locked) {
    cta =
      model.lockCost != null
        ? `Unlock Mixer ${slot} — ${formatNumber(model.lockCost)} coins`
        : `Unlock Mixer ${slot}`
    body = (
      <>
        <span className="flex flex-wrap items-center gap-x-2 gap-y-1 font-body text-sm font-semibold text-foreground">
          <span>Locked for</span>
          {model.lockCost != null ? (
            <CoinAmount value={model.lockCost} size="md" label="coins" />
          ) : (
            <span>a price set by the mixer bank</span>
          )}
        </span>
        <span className="font-body text-sm leading-snug text-muted-foreground">
          Unlock this cauldron to brew another batch at the same time.
        </span>
      </>
    )
  } else if (state === "unknown") {
    cta = "Open mixer"
    body = (
      <span className="font-body text-sm font-semibold text-muted-foreground">
        Checking the cauldron… open it to retry if nothing appears.
      </span>
    )
  } else if (state === "idle") {
    cta = "Open mixer"
    body = (
      <>
        <span className="font-body text-sm font-semibold text-foreground">
          {model.tierName ?? "Cauldron"} · {model.speedLabel} speed
        </span>
        <span className="font-body text-sm leading-snug text-muted-foreground">
          {model.nextTierName != null && model.upgradeCost != null
            ? `Idle and ready. Next tier: ${model.nextTierName} for ${formatNumber(model.upgradeCost)} coins.`
            : "Idle and ready — top tier reached."}
        </span>
      </>
    )
  } else if (state === "ready") {
    cta = "Collect brew"
    body = (
      <>
        <span className="font-body text-sm font-semibold break-words text-foreground">
          {model.mixName ?? "Mystery brew"}
          {model.amount != null ? ` ×${formatNumber(model.amount)}` : ""}
        </span>
        <span className="font-body text-sm leading-snug text-muted-foreground">
          {model.mixName == null
            ? "Name your discovery and collect it."
            : "Ready! Collect it into your shelves."}
        </span>
      </>
    )
  } else {
    cta = state === "finishing" ? "Check brew" : "View timer"
    body = (
      <>
        <span className="font-body text-sm font-semibold break-words text-foreground">
          {model.mixName ?? "Mystery brew"}
        </span>
        {state === "mixing" ? (
          <span className="flex items-center gap-2">
            <span
              data-slot="mixer-card-timer"
              className="shrink-0 font-pixel text-base leading-none font-bold text-foreground tabular-nums"
            >
              {formatMmss(model.remainingSeconds)}
            </span>
            <span
              aria-hidden="true"
              className="block h-2.5 min-w-0 flex-1 overflow-hidden rounded-full border border-cf-walnut/30 bg-cf-deepwood"
            >
              <span
                className="block h-full bg-cf-amber"
                style={{ width: `${Math.round(model.progress * 100)}%` }}
              />
            </span>
          </span>
        ) : (
          <span className="font-body text-sm leading-snug text-muted-foreground">
            Finishing… checking the brew with the workshop.
          </span>
        )}
      </>
    )
  }

  return (
    <StationCardFrame
      station={`mixer-${slot}`}
      state={state}
      ariaLabel={model.ariaLabel}
      icon={icon}
      title={`Mixer ${slot}`}
      chip={STATE_CHIP[state]}
      cta={cta}
      onActivate={activate}
      className={className}
    >
      {body}
    </StationCardFrame>
  )
}

/* -------------------------------------------------------------------------- */
/* Inventory + shelf section cards                                            */
/* -------------------------------------------------------------------------- */

export interface InventoryStationCardProps {
  inventory: InventoryExport | null
  loading?: boolean
  /** Opens the full `InventoryCard` dialog. */
  onOpen: () => void
  className?: string
}

/** Overall shelf summary: used/free slots, next shelf price, owned materials. */
export function InventoryStationCard({
  inventory,
  loading = false,
  onOpen,
  className,
}: InventoryStationCardProps) {
  if (inventory === null) {
    return (
      <StationCardFrame
        station="inventory"
        state="unknown"
        ariaLabel={
          loading
            ? "Inventory, loading."
            : "Inventory, status unavailable. Open shelves to retry."
        }
        icon={<BoxesIcon aria-hidden="true" />}
        title="Inventory"
        chip={loading ? "…" : "Unavailable"}
        cta="Open shelves"
        onActivate={onOpen}
        className={className}
      >
        <span className="font-body text-sm leading-snug text-muted-foreground">
          {loading
            ? "Checking your shelves…"
            : "Your shelves couldn’t be loaded. Open to try again."}
        </span>
      </StationCardFrame>
    )
  }

  const rawTotal = Number.isFinite(inventory.slots_total)
    ? Math.max(0, Math.trunc(inventory.slots_total))
    : 0
  const rawUsed = Number.isFinite(inventory.slots_used)
    ? Math.max(0, Math.trunc(inventory.slots_used))
    : 0
  const used = Math.min(rawTotal, rawUsed)
  const free = Math.max(0, rawTotal - rawUsed)
  const nextCost =
    typeof inventory.next_shelf_cost === "number" &&
    Number.isFinite(inventory.next_shelf_cost)
      ? inventory.next_shelf_cost
      : null
  const items = (inventory.inventory_list ?? [])
    .filter((item) => item.amount > 0)
    .slice(0, 4)
  const percent = rawTotal > 0 ? Math.round((used / rawTotal) * 100) : 0

  return (
    <StationCardFrame
      station="inventory"
      state="owned"
      ariaLabel={`Inventory, ${used} of ${rawTotal} slots used. Open shelves.`}
      icon={<BoxesIcon aria-hidden="true" />}
      title="Inventory"
      chip={`${used}/${rawTotal}`}
      cta="Open shelves"
      onActivate={onOpen}
      className={className}
    >
      <span className="font-body text-sm font-semibold text-muted-foreground">
        {used} of {rawTotal} slots used · {free} free
      </span>
      <span
        aria-hidden="true"
        className="block h-2.5 w-full overflow-hidden rounded-full border border-cf-walnut/30 bg-cf-deepwood"
      >
        <span
          className="block h-full bg-cf-moss"
          style={{ width: `${percent}%` }}
        />
      </span>
      {items.length > 0 ? (
        <span className="flex flex-wrap gap-1.5">
          {items.map((item) => (
            <span
              key={item.material_id}
              className="inline-flex min-w-0 items-center gap-1.5 rounded-sm border-2 border-cf-oak/40 bg-cf-parchment px-1.5 py-1 font-body text-xs leading-none font-bold text-foreground"
            >
              <LogoBadge
                logo={item.material_logo}
                materialId={item.material_id}
                type={item.material_type}
                size="sm"
                decorative
              />
              <span className="min-w-0 truncate">
                {item.material_name} ×{formatNumber(item.amount)}
              </span>
            </span>
          ))}
        </span>
      ) : (
        <span className="font-body text-sm leading-snug text-muted-foreground">
          Empty shelves — brew something new.
        </span>
      )}
      <span className="font-body text-sm leading-snug text-muted-foreground">
        {nextCost != null
          ? `Next shelf: ${formatNumber(nextCost)} coins.`
          : "All shelves unlocked."}
      </span>
    </StationCardFrame>
  )
}

export interface ShelfSectionCardProps {
  /** Bay plan from `planShelfBays` (owned / next locked / dimmed). */
  plan: BayPlan
  /** Physical slots of this section (owned sections; ignored for locked). */
  slots?: readonly SlotItem[]
  /** Opens the Inventory dialog at this shelf section. */
  onOpen?: (section: number) => void
  /** Opens the UpgradeDialog for the next locked shelf. */
  onUnlock?: (section: number) => void
  className?: string
}

/** One shelf section summary: owned (mini logo tiles) or locked with its price. */
export function ShelfSectionCard({
  plan,
  slots = [],
  onOpen,
  onUnlock,
  className,
}: ShelfSectionCardProps) {
  const { section } = plan

  if (plan.owned) {
    const byOffset = new Map<number, SlotItem>()
    const firstIndex = (section - 1) * TILES_PER_SHELF + 1
    for (const slot of slots) {
      const offset = slot.slot_index - firstIndex + 1
      if (offset >= 1 && offset <= TILES_PER_SHELF) byOffset.set(offset, slot)
    }
    const tiles = Array.from(
      { length: TILES_PER_SHELF },
      (_, index) => byOffset.get(index + 1) ?? null
    )
    const used = slots.filter((slot) => slot.material_id != null).length
    const total = slots.length > 0 ? slots.length : TILES_PER_SHELF
    const activate = onOpen ? () => onOpen(section) : undefined
    return (
      <StationCardFrame
        station={`shelf-${section}`}
        state="owned"
        ariaLabel={`Shelf ${section}, ${used} of ${total} slots used. Open shelves.`}
        icon={<BoxesIcon aria-hidden="true" />}
        title={`Shelf ${section}`}
        chip={`${used}/${total}`}
        cta="Open shelves"
        onActivate={activate}
        className={className}
      >
        <span className="font-body text-sm font-semibold text-muted-foreground">
          {used} of {total} slots used · {Math.max(0, total - used)} free
        </span>
        <span aria-hidden="true" className="grid w-full grid-cols-5 gap-1">
          {tiles.map((slot, index) =>
            slot != null && slot.material_id != null ? (
              <span
                key={index}
                className="flex h-8 min-w-0 items-center justify-center rounded-sm border border-cf-frame/20 bg-cf-parchment"
              >
                <LogoBadge
                  logo={slot.material_logo}
                  materialId={slot.material_id}
                  type={slot.material_type}
                  size="sm"
                  decorative
                />
              </span>
            ) : (
              <span
                key={index}
                className="block h-8 rounded-sm border-2 border-dashed border-cf-oak/40 bg-muted/50"
              />
            )
          )}
        </span>
      </StationCardFrame>
    )
  }

  const cost =
    typeof plan.cost === "number" && Number.isFinite(plan.cost)
      ? plan.cost
      : null
  const interactive = plan.interactive && !plan.dimmed
  const activate = interactive
    ? cost != null && onUnlock != null
      ? () => onUnlock(section)
      : onOpen
        ? () => onOpen(section)
        : undefined
    : undefined
  const cta = interactive
    ? cost != null
      ? `Unlock Shelf ${section} — ${formatNumber(cost)} coins`
      : "Open shelves"
    : `Unlock Shelf ${Math.max(1, section - 1)} first`
  const ariaLabel =
    cost != null
      ? `Shelf ${section}, locked. ${formatNumber(cost)} ${pluralize(cost, "coin")} to unlock.`
      : `Shelf ${section}, locked.`

  return (
    <StationCardFrame
      station={`shelf-${section}`}
      state={interactive ? "locked" : "locked-dimmed"}
      ariaLabel={ariaLabel}
      icon={<LockIcon aria-hidden="true" />}
      title={`Shelf ${section}`}
      chip="Locked"
      cta={cta}
      onActivate={activate}
      className={className}
    >
      {cost != null ? (
        <span className="flex flex-wrap items-center gap-x-2 gap-y-1 font-body text-sm font-semibold text-foreground">
          <span>Price:</span>
          <CoinAmount value={cost} size="md" label="coins" />
        </span>
      ) : null}
      <span className="font-body text-sm leading-snug text-muted-foreground">
        {interactive
          ? `Adds ${TILES_PER_SHELF} empty slots to Shelf ${section}.`
          : `Unlock Shelf ${Math.max(1, section - 1)} first to open this shelf.`}
      </span>
    </StationCardFrame>
  )
}

/* -------------------------------------------------------------------------- */
/* Market, chest, discoveries, notices, help                                  */
/* -------------------------------------------------------------------------- */

export interface MarketStationCardProps {
  market: MarketExport | null
  loading?: boolean
  /** Unread robot pickup notices (badge + accessible name). */
  pendingNotices?: number
  /** Opens the full `MarketCard` dialog. */
  onOpen: () => void
  className?: string
}

/** Market stall summary: listing spaces used/free + pending pickup badge. */
export function MarketStationCard({
  market,
  loading = false,
  pendingNotices = 0,
  onOpen,
  className,
}: MarketStationCardProps) {
  const notices = Number.isFinite(pendingNotices)
    ? Math.max(0, Math.floor(pendingNotices))
    : 0

  if (market === null) {
    return (
      <StationCardFrame
        station="market"
        state="unknown"
        ariaLabel={
          loading
            ? "Market stall, loading."
            : "Market stall, status unavailable. Open market to retry."
        }
        icon={<StoreIcon aria-hidden="true" />}
        title="Market stall"
        chip={loading ? "…" : "Unavailable"}
        cta="Open market"
        onActivate={onOpen}
        className={className}
      >
        <span className="font-body text-sm leading-snug text-muted-foreground">
          {loading
            ? "Opening the stall…"
            : "The market couldn’t be loaded. Open to try again."}
        </span>
      </StationCardFrame>
    )
  }

  const usage = marketSpaceUsage(market)
  const rows = market.market_list?.length ?? 0
  const noticePart =
    notices > 0 ? ` ${notices} ${pluralize(notices, "pickup notice")}.` : ""

  return (
    <StationCardFrame
      station="market"
      state={usage.full ? "full" : "open"}
      ariaLabel={`Market stall. ${usage.used} of ${usage.total} stall spaces used.${noticePart} Open market.`}
      icon={<StoreIcon aria-hidden="true" />}
      title="Market stall"
      chip={`${usage.used}/${usage.total}`}
      cta="Open market"
      onActivate={onOpen}
      className={className}
    >
      <span className="font-body text-sm font-semibold text-muted-foreground">
        {usage.used} of {usage.total} stall spaces used · {usage.free} free
      </span>
      <span
        aria-hidden="true"
        className="block h-2.5 w-full overflow-hidden rounded-full border border-cf-walnut/30 bg-cf-deepwood"
      >
        <span
          className="block h-full bg-cf-brass"
          style={{ width: `${Math.round(usage.ratio * 100)}%` }}
        />
      </span>
      <span className="font-body text-sm leading-snug text-muted-foreground">
        {rows} {pluralize(rows, "listing")} on the stall
        {usage.full ? " · stall full" : ""}
      </span>
      {notices > 0 ? (
        <span className="inline-flex items-center gap-1.5 self-start rounded-full border border-cf-walnut/20 bg-cf-brass px-2.5 py-1 font-pixel text-xs leading-none font-bold text-cf-walnut">
          <BellRingIcon aria-hidden="true" className="size-4" />
          {notices} {pluralize(notices, "pickup notice")} waiting
        </span>
      ) : null}
    </StationCardFrame>
  )
}

export interface ChestStationCardProps {
  /** Opens the 2D chest panel (static coin heap + `ChestPlaque`). */
  onOpen: () => void
  className?: string
}

/** Chest card at rest: "Open chest" only — never a balance (C22). */
export function ChestStationCard({ onOpen, className }: ChestStationCardProps) {
  return (
    <StationCardFrame
      station="chest"
      state="closed"
      ariaLabel="Chest. Open to count your coins."
      icon={<PackageOpenIcon aria-hidden="true" />}
      title="Chest"
      cta="Open chest"
      onActivate={onOpen}
      className={className}
    >
      <span className="font-body text-sm leading-snug text-muted-foreground">
        Open the chest to count your coins.
      </span>
    </StationCardFrame>
  )
}

export interface DiscoveriesStationCardProps {
  /** Number of entries in the client-side discoveries cache. */
  count: number
  onOpen: () => void
  className?: string
}

/** Discovery board summary: `{n} discovered` (no denominator, C6). */
export function DiscoveriesStationCard({
  count,
  onOpen,
  className,
}: DiscoveriesStationCardProps) {
  const n = Number.isFinite(count) ? Math.max(0, Math.floor(count)) : 0
  return (
    <StationCardFrame
      station="discoveries"
      state={n > 0 ? "has-notes" : "empty"}
      ariaLabel={`Discovery board. ${n} ${pluralize(n, "discovery", "discoveries")}. Open discoveries.`}
      icon={<BookOpenIcon aria-hidden="true" />}
      title="Discoveries"
      chip={String(n)}
      cta="Open discoveries"
      onActivate={onOpen}
      className={className}
    >
      <span className="font-pixel text-sm font-bold text-foreground">
        {n} {pluralize(n, "discovery", "discoveries")}
      </span>
      <span className="font-body text-sm leading-snug text-muted-foreground">
        {n > 0
          ? "Pinned recipe notes from your named brews."
          : "Keep mixing to discover more."}
      </span>
    </StationCardFrame>
  )
}

export interface NoticesStationCardProps {
  /** Unread (unacknowledged) robot pickup events. */
  pendingCount: number
  loading?: boolean
  /** Opens `NoticePanel`. */
  onOpen: () => void
  className?: string
}

/** Pickup notices summary: pending robot pickups → NoticePanel. */
export function NoticesStationCard({
  pendingCount,
  loading = false,
  onOpen,
  className,
}: NoticesStationCardProps) {
  const count = Number.isFinite(pendingCount)
    ? Math.max(0, Math.floor(pendingCount))
    : 0

  if (loading) {
    return (
      <StationCardFrame
        station="notices"
        state="unknown"
        ariaLabel="Pickup notices, loading."
        icon={<BellRingIcon aria-hidden="true" />}
        title="Pickup notices"
        chip="…"
        cta="Open notices"
        onActivate={onOpen}
        className={className}
      >
        <span className="font-body text-sm leading-snug text-muted-foreground">
          Checking for robot pickups…
        </span>
      </StationCardFrame>
    )
  }

  return (
    <StationCardFrame
      station="notices"
      state={count > 0 ? "pending" : "empty"}
      ariaLabel={
        count > 0
          ? `Pickup notices, ${count} unread.`
          : "Pickup notices. Open notices."
      }
      icon={<BellRingIcon aria-hidden="true" />}
      title="Pickup notices"
      chip={count > 0 ? `· ${count}` : undefined}
      cta="Open notices"
      onActivate={onOpen}
      className={className}
    >
      <span className="font-body text-sm font-semibold text-foreground">
        {count > 0
          ? `${count} pickup ${pluralize(count, "notice")} waiting`
          : "No pickups waiting."}
      </span>
      <span className="font-body text-sm leading-snug text-muted-foreground">
        {count > 0
          ? "Your robot is fetching your crates. Open a notice and press Got it."
          : "Sold-out listings show up here with your coins."}
      </span>
    </StationCardFrame>
  )
}

export interface HelpStationCardProps {
  onOpen: () => void
  className?: string
}

/** Help card: opens the shared `HelpSheet` (how to play, controls, tips). */
export function HelpStationCard({ onOpen, className }: HelpStationCardProps) {
  return (
    <StationCardFrame
      station="help"
      state="ready"
      ariaLabel="Help. Open how to play."
      icon={<CircleHelpIcon aria-hidden="true" />}
      title="Help"
      cta="Open help"
      onActivate={onOpen}
      className={className}
    >
      <span className="font-body text-sm leading-snug text-muted-foreground">
        How to play, controls and cozy tips for the 2D workshop.
      </span>
    </StationCardFrame>
  )
}
