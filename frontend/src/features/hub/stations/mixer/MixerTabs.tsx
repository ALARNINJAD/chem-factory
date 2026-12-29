/**
 * Mixer slot tab strip (design 04 §6.2, §8.3, §12.1; cozy UX §3.2, §4.5;
 * FE-4a).
 *
 * Controlled presentational tabs for the four mixer slots, driven by the
 * server `GET /mixers` rows:
 * - Owned slot: "Mixer 1" + tier name (`tier_name` from the server) + an
 *   icon-and-text state indicator — Idle / Mixing / Ready.
 * - Locked slot: "Mixer 2" + padlock + `Locked · 800` (`purchase_cost`,
 *   locale-grouped).
 * - Defensive fallback when a slot row is missing: "Slot 4" + `Locked`
 *   (aria "Slot 4 locked"), or `Loading…` while the query is still pending.
 *
 * Locked tabs stay selectable: selecting one shows the locked panel with the
 * Unlock CTA (the tab strip is one of the two Unlock Mixer 2/3/4 entry
 * points, UX §4.5). Each tab is a 44 px+ target; the strip scrolls
 * horizontally on narrow cards. Keyboard: Left/Right move + activate
 * (wrapping), Home/End jump to the first/last slot — the tablist is a single
 * Tab stop (roving `tabIndex`). The card owns the matching `tabpanel` and
 * passes `idBase` so `aria-controls` / `aria-labelledby` line up.
 */

import * as React from "react"
import { cn } from "cn"
import {
  FlaskConicalIcon,
  HourglassIcon,
  LockIcon,
  SparklesIcon,
} from "lucide-react"

import type { MixerState } from "@/api/types"
import { formatNumber } from "@/lib/format"
import type { MixerSlot } from "@/stores/game.store"

/** The four mixer slots in display order. */
export const MIXER_SLOTS: readonly MixerSlot[] = [1, 2, 3, 4]

/** UI state of one server mixer row (finishing/ready detail belongs to FE-4c). */
export type MixerSlotStatus = "unknown" | "locked" | "idle" | "mixing" | "ready"

/** Derives the tab/panel state from a server mixer row. */
export function mixerSlotStatus(
  mixer: Pick<MixerState, "owned" | "active_mix"> | null | undefined
): MixerSlotStatus {
  if (!mixer) return "unknown"
  if (!mixer.owned) return "locked"
  if (mixer.active_mix === null) return "idle"
  return mixer.active_mix.status === "ready" ? "ready" : "mixing"
}

/** DOM id of the tab button for `slot` under a shared id prefix. */
export function mixerTabId(idBase: string, slot: number): string {
  return `${idBase}-tab-${slot}`
}

/** DOM id of the card's single tabpanel under a shared id prefix. */
export function mixerPanelId(idBase: string): string {
  return `${idBase}-panel`
}

export interface MixerTabsProps {
  /** Server mixer rows (normally 4; missing slots fall back defensively). */
  mixers: readonly MixerState[]
  /** Active slot (controlled). */
  value: MixerSlot
  /** Called with the newly selected slot (click or arrow keys). */
  onChange: (slot: MixerSlot) => void
  /** Shared id prefix so the card's tabpanel references the active tab. */
  idBase?: string
  /** Id of the controlled tabpanel. Defaults to `mixerPanelId(idBase)`. */
  panelId?: string
  /** `true` while `mixers` is still loading → missing rows read "Loading…". */
  loading?: boolean
  className?: string
}

interface TabVisual {
  primary: string
  /** Tier name for owned slots; `null` for locked/unknown. */
  tier: string | null
  statusText: string
  icon: React.ReactNode
  ariaLabel: string
  status: MixerSlotStatus
  /** Chip look for the status line (icon + text, never colour alone). */
  chipClassName: string
}

function statusChipClassName(status: MixerSlotStatus): string {
  return status === "ready"
    ? "border border-cf-coin-rim bg-cf-brass/60 px-1 text-foreground"
    : "text-cf-oak"
}

function describeTab(
  slot: MixerSlot,
  mixer: MixerState | null,
  loading: boolean
): TabVisual {
  const status = mixerSlotStatus(mixer)
  if (mixer && mixer.owned) {
    const tier = mixer.tier_name?.trim() || "Mixer"
    const statusText =
      status === "ready" ? "Ready" : status === "mixing" ? "Mixing" : "Idle"
    const icon =
      status === "ready" ? (
        <SparklesIcon aria-hidden="true" className="size-3.5 shrink-0" />
      ) : status === "mixing" ? (
        <HourglassIcon aria-hidden="true" className="size-3.5 shrink-0" />
      ) : (
        <FlaskConicalIcon aria-hidden="true" className="size-3.5 shrink-0" />
      )
    return {
      primary: `Mixer ${slot}`,
      tier,
      statusText,
      icon,
      ariaLabel: `Mixer ${slot}, ${tier}, ${statusText.toLowerCase()}`,
      status,
      chipClassName: statusChipClassName(status),
    }
  }

  if (!mixer) {
    if (loading) {
      return {
        primary: `Slot ${slot}`,
        tier: null,
        statusText: "Loading…",
        icon: <HourglassIcon aria-hidden="true" className="size-3.5 shrink-0" />,
        ariaLabel: `Slot ${slot}, loading`,
        status: "unknown",
        chipClassName: "text-cf-oak",
      }
    }
    return {
      primary: `Slot ${slot}`,
      tier: null,
      statusText: "Locked",
      icon: <LockIcon aria-hidden="true" className="size-3.5 shrink-0" />,
      ariaLabel: `Slot ${slot} locked`,
      status: "unknown",
      chipClassName: "text-cf-oak",
    }
  }

  const cost = mixer.purchase_cost
  const hasCost = typeof cost === "number" && Number.isFinite(cost)
  return {
    primary: `Mixer ${slot}`,
    tier: null,
    statusText: hasCost ? `Locked · ${formatNumber(cost)}` : "Locked",
    icon: <LockIcon aria-hidden="true" className="size-3.5 shrink-0" />,
    ariaLabel: hasCost
      ? `Mixer ${slot}, locked, ${formatNumber(cost)} coins to unlock`
      : `Mixer ${slot}, locked`,
    status: "locked",
    chipClassName: "text-cf-oak",
  }
}

const TAB_BASE =
  "relative flex min-h-14 min-w-[6.75rem] flex-1 shrink-0 flex-col items-start justify-center gap-0.5 rounded-xl border-2 px-2.5 py-2 text-left transition-colors focus-visible:z-10 focus-visible:border-cf-oak focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-cf-potion"
const TAB_SELECTED =
  "border-cf-amber/70 bg-cf-frost text-foreground shadow-sm"
const TAB_IDLE =
  "border-cf-oak/20 bg-cf-parchment/70 text-foreground hover:bg-cf-frost/80"

/**
 * Accessible controlled tab strip for Mixer 1–4. Render it above the card's
 * `role="tabpanel"`; pass the same `idBase` to `mixerTabId` / `mixerPanelId`.
 */
export function MixerTabs({
  mixers,
  value,
  onChange,
  idBase,
  panelId,
  loading = false,
  className,
}: MixerTabsProps) {
  const reactId = React.useId()
  const base =
    idBase ?? `mixer-tabs-${reactId.replace(/[^a-zA-Z0-9_-]/g, "")}`
  const resolvedPanelId = panelId ?? mixerPanelId(base)
  const tabRefs = React.useRef<Array<HTMLButtonElement | null>>([])

  const entries = MIXER_SLOTS.map((slot) => {
    const mixer = mixers.find((row) => row.slot === slot) ?? null
    return { slot, mixer, visual: describeTab(slot, mixer, loading) }
  })

  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const currentIndex = entries.findIndex((entry) => entry.slot === value)
    if (currentIndex < 0) return
    let nextIndex: number
    switch (event.key) {
      case "ArrowRight":
        nextIndex = (currentIndex + 1) % entries.length
        break
      case "ArrowLeft":
        nextIndex = (currentIndex - 1 + entries.length) % entries.length
        break
      case "Home":
        nextIndex = 0
        break
      case "End":
        nextIndex = entries.length - 1
        break
      default:
        return
    }
    event.preventDefault()
    const next = entries[nextIndex]
    onChange(next.slot)
    tabRefs.current[nextIndex]?.focus()
  }

  return (
    <div
      role="tablist"
      aria-label="Mixer slots"
      aria-orientation="horizontal"
      data-slot="mixer-tabs"
      className={cn(
        "cf-stagger flex w-full min-w-0 items-stretch gap-1.5 overflow-x-auto rounded-2xl border border-cf-deepwood/10 bg-cf-oak/15 px-2 py-2",
        className
      )}
      onKeyDown={handleKeyDown}
    >
      {entries.map(({ slot, visual }, index) => {
        const selected = slot === value
        return (
          <button
            key={slot}
            ref={(node) => {
              tabRefs.current[index] = node
            }}
            type="button"
            role="tab"
            id={mixerTabId(base, slot)}
            aria-selected={selected}
            aria-controls={resolvedPanelId}
            aria-label={visual.ariaLabel}
            tabIndex={selected ? 0 : -1}
            data-slot="mixer-tab"
            data-mixer-slot={slot}
            data-state={visual.status}
            data-selected={selected ? "true" : undefined}
            onClick={() => onChange(slot)}
            className={cn(
              TAB_BASE,
              selected ? TAB_SELECTED : TAB_IDLE,
              selected &&
                "before:pointer-events-none before:absolute before:inset-x-0 before:top-0 before:h-1 before:bg-cf-brass"
            )}
          >
            <span className="block max-w-full font-pixel text-xs leading-[1.6] font-bold tracking-wide break-words text-foreground uppercase">
              {visual.primary}
            </span>
            {visual.tier != null ? (
              <span
                data-part="tier"
                title={visual.tier}
                className="block max-w-full truncate font-body text-xs leading-tight font-bold text-cf-oak"
              >
                {visual.tier}
              </span>
            ) : null}
            <span
              data-part="status"
              className={cn(
                "mt-0.5 inline-flex max-w-full items-center gap-1 rounded-md font-body text-xs leading-tight font-bold",
                visual.chipClassName
              )}
            >
              {visual.icon}
              <span className="truncate">{visual.statusText}</span>
            </span>
          </button>
        )
      })}
    </div>
  )
}

export default MixerTabs
