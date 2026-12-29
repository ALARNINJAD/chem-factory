/**
 * Inventory station card (design 04 §2 C1/C2/C17/C20, §5.5–5.6, §7.4, §8.2,
 * §12.4, §16 FE-4f; cozy UX §4.5; FE-4f).
 *
 * Parchment `PixelPanel` that works anywhere in the DOM layer (3D docked card,
 * mobile bottom sheet, 2D Workbench dialog): no Three.js imports, no
 * drag-only actions.
 *
 * - Title bar `Inventory` with an optional 44 px close button.
 * - Summary bar: `{slots_used} of {slots_total} slots used · {free} free` and
 *   the owned shelf-section count (`planShelfBays` owned bays: 1 shelf fresh,
 *   4 shelves when all four are owned — matches the tabs). Balance is never
 *   shown here — the chest owns the purse.
 * - Shelf section tabs from `planShelfBays` (`Shelf 1`, locked `Shelf 2 ·
 *   300`, locked `Shelf 3 · 600`, locked `Shelf 4 · 1,200`, legacy sections
 *   ≥ 5 owned, no locked tab once `next_shelf_cost` is `null`). Tabs are
 *   proper `tablist`/`tab`/
 *   `tabpanel` controls: Left/Right/Home/End roving focus, 44 px+ targets,
 *   locked tabs stay selectable to show their locked panel.
 * - Owned section: 2×5 grid of physical `SlotTile`s in exact `slot_index`
 *   order (`slotIndexAt(section, row, col)` — never sorted by favorite/type,
 *   C20). Selecting a tile opens `SlotInspector` inline beside the grid on
 *   desktop (`lg`) and below it on mobile, mirrors the selection into
 *   `game.store.selection` (`setSelection`) and clears it on close/tab switch.
 * - Locked section: cozy padlock panel. The next purchasable shelf shows an
 *   `UpgradeRow` built from the live shelf offer ("Unlock Shelf 2 — 300
 *   coins" … "Unlock Shelf 4 — 1,200 coins" from `next_shelf_cost`, purse
 *   preview, shortfall copy) → `onOpenUpgrade({kind:'shelf'})`; later dimmed
 *   shelves only show their reference price. Once every shelf is owned no
 *   unlock CTA exists.
 * - Empty / low-space states: "Your shelves are bare." + "Visit the market"
 *   when nothing is stored (tiles stay visible so empty slots can still be
 *   upgraded), a low-space warning when `freeSlots <= LOW_FREE_SLOTS`, and a
 *   full empty state when the server sends no slots at all.
 * - Loading: skeleton tabs + 10 skeleton tiles ("Opening your shelves…").
 *   Error: inline `AlertBanner` + `RetryButton` (other stations stay usable).
 * - Favorites: one `useToggleFavorite` mutation for the whole card, shared
 *   between tiles and the inspector (optimistic cache patch, rollback +
 *   inline error, one pending request per material at a time).
 *
 * Uncontrolled like the Mixer card: the initial section comes from
 * `initialSection`, else the open `{kind:'inventory', section}` layer, else
 * the slot already selected in the game store, else Shelf 1. Switching tabs
 * keeps the layer's invoker (Esc/close still restores focus to the hotspot).
 */

import * as React from "react"
import {
  BoxesIcon,
  LockIcon,
  LockOpenIcon,
  PackageOpenIcon,
  ShoppingBasketIcon,
  XIcon,
} from "lucide-react"
import { cn } from "cn"

import type { SlotItem } from "@/api/types"
import { AlertBanner } from "@/components/game/AlertBanner"
import { CoinAmount } from "@/components/game/CoinAmount"
import { PendingButton } from "@/components/game/PendingButton"
import { PixelPanel } from "@/components/game/PixelPanel"
import { RetryButton } from "@/components/game/RetryButton"
import { UpgradeRow } from "@/components/game/UpgradeRow"
import { Skeleton } from "@/components/ui/skeleton"
import {
  upgradeBlockedCopy,
  upgradeCopy,
  useUpgradeOffer,
} from "@/features/hub/stations/upgrades/upgradeSpecs"
import {
  SHELF_GRID_COLS,
  SHELF_GRID_ROWS,
  SLOTS_PER_SECTION,
  planShelfBays,
  sectionOfSlot,
  slotIndexAt,
} from "@/lib/container"
import type { BayPlan } from "@/lib/container"
import { formatNumber, pluralize } from "@/lib/format"
import type { UpgradeTarget } from "@/lib/upgrades"
import { SLOTS_PER_SHELF } from "@/lib/upgrades"
import { useToggleFavorite } from "@/queries/mutations/social"
import { useInventory } from "@/queries/queries"
import { selectLayer, selectSelection, useGameStore } from "@/stores/game.store"
import { SlotInspector } from "./SlotInspector"
import { FAVORITE_ERROR_MESSAGE, SlotTile, isFilledSlot } from "./SlotTile"

/** Free slots at or below which the card nudges the player to sell or unlock a shelf. */
export const LOW_FREE_SLOTS = 2

const EMPTY_SLOTS: readonly SlotItem[] = []

const SECONDARY_BUTTON_CLASS =
  "border-2 border-cf-frame/20 bg-cf-parchment text-foreground shadow-sm transition-all duration-150 hover:bg-muted active:scale-[0.98]"

/** DOM id of a shelf section tab under a shared id prefix. */
export function inventoryTabId(base: string, section: number): string {
  return `${base}-tab-${section}`
}

/** DOM id of the card's single tabpanel under a shared id prefix. */
export function inventoryPanelId(base: string): string {
  return `${base}-panel`
}

/** Display facts for one shelf tab. */
export interface ShelfTabEntry {
  readonly plan: BayPlan
  readonly section: number
  readonly locked: boolean
  readonly label: string
  readonly statusText: string
  readonly ariaLabel: string
  readonly cost: number | null
}

/**
 * Tab copy from the shelf plan: owned sections show `used of total used`
 * (physical `slot_index` range, filled slots only); locked sections show
 * `Locked · cost` and how many coins unlock them.
 */
export function buildShelfTabEntries(
  plans: readonly BayPlan[],
  slots: readonly SlotItem[],
  slotsTotal: number
): ShelfTabEntry[] {
  return plans.map((plan) => {
    if (plan.owned) {
      const first = (plan.section - 1) * SLOTS_PER_SECTION + 1
      const last = first + SLOTS_PER_SECTION - 1
      const total = Math.min(
        SLOTS_PER_SECTION,
        Math.max(
          0,
          Math.trunc(slotsTotal) - (plan.section - 1) * SLOTS_PER_SECTION
        )
      )
      const used = slots.filter(
        (slot) =>
          slot.slot_index >= first &&
          slot.slot_index <= last &&
          isFilledSlot(slot)
      ).length
      return {
        plan,
        section: plan.section,
        locked: false,
        label: `Shelf ${plan.section}`,
        statusText: `${formatNumber(used)} of ${formatNumber(total)} used`,
        ariaLabel: `Shelf ${plan.section}, ${formatNumber(used)} of ${formatNumber(total)} slots used`,
        cost: null,
      }
    }
    const cost = plan.cost
    const costText = cost != null ? formatNumber(cost) : null
    return {
      plan,
      section: plan.section,
      locked: true,
      label: `Shelf ${plan.section}`,
      statusText: costText != null ? `Locked · ${costText}` : "Locked",
      ariaLabel:
        costText != null
          ? `Shelf ${plan.section}, locked, ${costText} coins to unlock`
          : `Shelf ${plan.section}, locked`,
      cost,
    }
  })
}

/* -------------------------------------------------------------------------- */
/* Shelf section tabs                                                         */
/* -------------------------------------------------------------------------- */

const TAB_BASE =
  "relative flex min-h-12 min-w-[7rem] flex-1 shrink-0 flex-col items-start justify-center gap-0.5 rounded-xl border-2 px-2.5 py-1.5 text-left transition-colors focus-visible:z-10 focus-visible:border-cf-oak focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-cf-potion"
const TAB_SELECTED =
  "border-cf-amber/70 bg-cf-frost text-foreground shadow-sm"
const TAB_IDLE =
  "border-cf-oak/20 bg-cf-parchment/70 text-foreground hover:bg-cf-frost/80"

interface SectionTabsProps {
  entries: readonly ShelfTabEntry[]
  value: number
  onChange: (section: number) => void
  idBase: string
  panelId: string
}

/** Accessible controlled tab strip for the shelf sections (roving tabindex). */
function SectionTabs({
  entries,
  value,
  onChange,
  idBase,
  panelId,
}: SectionTabsProps) {
  const tabRefs = React.useRef<Array<HTMLButtonElement | null>>([])

  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const currentIndex = entries.findIndex((entry) => entry.section === value)
    if (currentIndex < 0 || entries.length === 0) return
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
    onChange(entries[nextIndex].section)
    tabRefs.current[nextIndex]?.focus()
  }

  return (
    <div
      role="tablist"
      aria-label="Shelf sections"
      aria-orientation="horizontal"
      data-slot="inventory-tabs"
      className="flex w-full min-w-0 items-stretch gap-1.5 overflow-x-auto rounded-2xl border border-cf-deepwood/10 bg-cf-oak/15 px-2 py-2"
      onKeyDown={handleKeyDown}
    >
      {entries.map((entry, index) => {
        const selected = entry.section === value
        return (
          <button
            key={entry.section}
            ref={(node) => {
              tabRefs.current[index] = node
            }}
            type="button"
            role="tab"
            id={inventoryTabId(idBase, entry.section)}
            aria-selected={selected}
            aria-controls={panelId}
            aria-label={entry.ariaLabel}
            tabIndex={selected ? 0 : -1}
            data-slot="inventory-tab"
            data-section={entry.section}
            data-locked={entry.locked ? "true" : "false"}
            data-selected={selected ? "true" : undefined}
            onClick={() => onChange(entry.section)}
            className={cn(TAB_BASE, selected ? TAB_SELECTED : TAB_IDLE)}
          >
            <span className="flex max-w-full items-center gap-1.5 font-pixel text-xs leading-[1.6] font-bold tracking-wide text-foreground uppercase">
              {entry.locked ? (
                <LockIcon
                  aria-hidden="true"
                  className="size-3.5 shrink-0 text-cf-oak"
                />
              ) : null}
              <span className="truncate">{entry.label}</span>
            </span>
            <span
              data-part="status"
              className="inline-flex max-w-full items-center gap-1 font-body text-xs leading-tight font-bold text-cf-oak"
            >
              <span className="truncate">{entry.statusText}</span>
            </span>
          </button>
        )
      })}
    </div>
  )
}

/* -------------------------------------------------------------------------- */
/* Locked shelf section                                                       */
/* -------------------------------------------------------------------------- */

interface LockedShelfPanelProps {
  plan: BayPlan
  onUnlock?: () => void
  onOpenChest?: () => void
}

/**
 * Cozy padlock panel for a locked shelf. The next purchasable shelf renders a
 * live `UpgradeRow` (`Unlock Shelf n — cost coins`); later dimmed shelves only
 * show their reference price and which shelf to unlock first.
 */
function LockedShelfPanel({
  plan,
  onUnlock,
  onOpenChest,
}: LockedShelfPanelProps) {
  const shelfOffer = useUpgradeOffer(
    plan.interactive ? { kind: "shelf" } : null
  )
  const section = plan.section
  const cost = shelfOffer?.cost ?? plan.cost

  if (!plan.interactive) {
    return (
      <div
        data-slot="shelf-locked"
        data-locked-shelf={section}
        data-interactive="false"
        className="flex flex-col items-center gap-3 rounded-2xl border-2 border-dashed border-cf-oak/35 bg-muted/40 px-4 py-6 text-center"
      >
        <span
          aria-hidden="true"
          className="inline-flex size-14 items-center justify-center rounded-full border border-cf-oak/30 bg-cf-parchment text-cf-oak shadow-sm"
        >
          <LockIcon aria-hidden="true" className="size-7" />
        </span>
        <h3 className="font-pixel text-base leading-snug font-semibold text-foreground">
          Shelf {section} is locked
        </h3>
        <p className="font-body text-sm leading-snug font-semibold text-muted-foreground">
          Unlock Shelf {section - 1} first to open this shelf.
        </p>
        {cost != null ? (
          <p
            data-slot="shelf-locked-price"
            className="inline-flex items-center gap-2 font-body text-sm font-bold text-foreground"
          >
            <span>Price:</span>
            <CoinAmount value={cost} size="md" label="coins" />
          </p>
        ) : null}
      </div>
    )
  }

  const offerMatches =
    shelfOffer == null ||
    shelfOffer.section == null ||
    shelfOffer.section === section
  const maxed = shelfOffer?.status === "maxed"
  const copy = shelfOffer != null ? upgradeCopy(shelfOffer) : null
  const blockedReason =
    shelfOffer != null && !maxed ? upgradeBlockedCopy(shelfOffer) : null
  const insufficient = !maxed && shelfOffer?.blocked === "insufficient-balance"
  const maxedLabel = copy?.maxedLabel ?? "All shelves are unlocked."
  const fallbackLabel = `Unlock Shelf ${section}${
    cost != null ? ` — ${formatNumber(cost)} coins` : ""
  }`
  const actionLabel = maxed
    ? maxedLabel
    : offerMatches && copy != null
      ? copy.actionLabel
      : fallbackLabel
  const reason =
    offerMatches && blockedReason != null
      ? blockedReason
      : onUnlock == null
        ? "Unlocking isn't available here."
        : undefined

  return (
    <div
      data-slot="shelf-locked"
      data-locked-shelf={section}
      data-interactive="true"
      className="flex flex-col gap-4"
    >
      <div className="flex flex-col items-center gap-2 text-center">
        <span
          aria-hidden="true"
          className="inline-flex size-14 items-center justify-center rounded-full border border-cf-oak/30 bg-cf-parchment text-cf-oak shadow-sm"
        >
          <LockIcon aria-hidden="true" className="size-7" />
        </span>
        <h3 className="font-pixel text-base leading-snug font-semibold text-foreground">
          Shelf {section} is locked
        </h3>
        <p className="max-w-md font-body text-sm leading-snug font-semibold text-muted-foreground">
          Unlock this shelf to add {SLOTS_PER_SHELF} fresh slots for your
          ingredients.
        </p>
      </div>

      <UpgradeRow
        data-slot="shelf-unlock"
        titleAs="h4"
        icon={<LockOpenIcon aria-hidden="true" />}
        title={`Unlock Shelf ${section}`}
        description={`Adds ${SLOTS_PER_SHELF} empty slots to Shelf ${section}.`}
        cost={maxed ? null : (cost ?? undefined)}
        balance={maxed ? undefined : shelfOffer?.balance}
        affordable={shelfOffer?.affordable ?? true}
        actionLabel={actionLabel}
        onAction={onUnlock}
        disabled={
          onUnlock == null ||
          (!maxed && shelfOffer != null && shelfOffer.blocked === "unavailable")
        }
        disabledReason={maxed ? undefined : reason}
        maxed={maxed}
        maxedLabel={maxedLabel}
      />

      {insufficient && offerMatches && onOpenChest ? (
        <PendingButton
          type="button"
          variant="outline"
          data-slot="shelf-open-chest"
          onClick={onOpenChest}
          className={cn(SECONDARY_BUTTON_CLASS, "w-full sm:w-auto sm:self-end")}
        >
          Open chest
        </PendingButton>
      ) : null}
    </div>
  )
}

/* -------------------------------------------------------------------------- */
/* Loading / error / empty states                                             */
/* -------------------------------------------------------------------------- */

function InventoryLoadingState() {
  return (
    <div
      role="status"
      data-slot="inventory-loading"
      className="flex flex-col gap-3 p-4 sm:p-5"
    >
      <div
        className="flex items-center justify-between gap-3"
        aria-hidden="true"
      >
        <Skeleton className="h-4 w-48" />
        <Skeleton className="h-6 w-20" />
      </div>
      <div className="flex gap-1.5" aria-hidden="true">
        <Skeleton className="h-12 w-28 rounded-xl" />
        <Skeleton className="h-12 w-28 rounded-xl" />
        <Skeleton className="h-12 w-28 rounded-xl" />
      </div>
      <div
        className="grid grid-cols-5 gap-1.5 sm:gap-2"
        aria-hidden="true"
        data-slot="inventory-skeleton-grid"
      >
        {Array.from({ length: SLOTS_PER_SECTION }, (_, index) => (
          <Skeleton
            key={index}
            data-slot="slot-skeleton"
            className="h-[8.5rem] rounded-2xl border-2 border-dashed border-cf-oak/25 bg-muted/40"
          />
        ))}
      </div>
      <p className="text-center font-body text-sm font-semibold text-muted-foreground">
        Opening your shelves…
      </p>
    </div>
  )
}

interface InventoryErrorStateProps {
  pending: boolean
  onRetry: () => void
}

function InventoryErrorState({ pending, onRetry }: InventoryErrorStateProps) {
  return (
    <div data-slot="inventory-error" className="p-4 sm:p-5">
      <AlertBanner
        tone="error"
        title="The workshop lamp flickered. Nothing was lost — try again."
        action={<RetryButton pending={pending} onRetry={onRetry} />}
      >
        Your shelves couldn&apos;t be loaded. Your other stations still work.
      </AlertBanner>
    </div>
  )
}

interface EmptyShelvesStateProps {
  onOpenMarket?: () => void
  onClose?: () => void
}

function EmptyShelvesState({ onOpenMarket, onClose }: EmptyShelvesStateProps) {
  return (
    <div
      data-slot="inventory-empty"
      className="flex flex-col items-center gap-3 px-4 py-8 text-center"
    >
      <span
        aria-hidden="true"
        className="inline-flex size-14 items-center justify-center rounded-full border border-cf-oak/30 bg-cf-parchment text-cf-oak shadow-sm"
      >
        <PackageOpenIcon aria-hidden="true" className="size-7" />
      </span>
      <p className="max-w-sm font-pixel text-lg leading-snug font-semibold text-foreground">
        Your shelves are bare.
      </p>
      <p className="font-body text-sm font-semibold text-muted-foreground">
        Buy a few ingredients from the market to start mixing.
      </p>
      {onOpenMarket != null || onClose != null ? (
        <div className="flex flex-wrap justify-center gap-2">
          {onOpenMarket ? (
            <PendingButton
              type="button"
              onClick={onOpenMarket}
              icon={<ShoppingBasketIcon aria-hidden="true" />}
            >
              Visit the market
            </PendingButton>
          ) : null}
          {onClose ? (
            <PendingButton
              type="button"
              variant="outline"
              onClick={onClose}
              className={SECONDARY_BUTTON_CLASS}
            >
              Back
            </PendingButton>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}

/* -------------------------------------------------------------------------- */
/* Inventory card                                                             */
/* -------------------------------------------------------------------------- */

export interface InventoryCardProps {
  /**
   * Shelf section to show first. Defaults to the open `inventory` layer's
   * section, else the section of the slot selected in the game store, else 1.
   */
  initialSection?: number
  /**
   * Opens the upgrade confirm dialog with the exact target: `{kind:'slot',
   * slotIndex}` from the inspector, `{kind:'shelf'}` from a locked shelf CTA.
   */
  onOpenUpgrade?: (target: UpgradeTarget) => void
  /** "Open chest" recovery when a slot upgrade is short on coins. */
  onOpenChest?: () => void
  /** "Visit the market" / "Open market" CTAs. Without it those buttons are hidden. */
  onOpenMarket?: () => void
  /** Renders the 44 px close button and the empty-state "Back" action. */
  onClose?: () => void
  /** Extra classes for the outer `PixelPanel`. */
  className?: string
}

/**
 * Inventory station overlay card: summary, shelf tabs, 2×5 physical slot
 * grid, inline slot inspector, locked shelf panels and empty/loading/error
 * states. Must render under `QueryClientProvider` (hub layer).
 */
export function InventoryCard({
  initialSection,
  onOpenUpgrade,
  onOpenChest,
  onOpenMarket,
  onClose,
  className,
}: InventoryCardProps) {
  const inventoryQuery = useInventory()
  const layer = useGameStore(selectLayer)
  const storeSelection = useGameStore(selectSelection)
  const { mutateAsync: mutateFavorite } = useToggleFavorite()
  const reactId = React.useId()
  const idBase = `inventory-${reactId.replace(/[^a-zA-Z0-9_-]/g, "")}`

  const layerSection = layer.kind === "inventory" ? layer.section : undefined

  const [sectionState, setSection] = React.useState<number>(
    () =>
      initialSection ??
      (storeSelection != null
        ? (sectionOfSlot(storeSelection.slotIndex) ?? 1)
        : undefined) ??
      layerSection ??
      1
  )
  const [selectedIndex, setSelectedIndex] = React.useState<number | null>(
    () => storeSelection?.slotIndex ?? null
  )
  const [favoritePendingIds, setFavoritePendingIds] = React.useState<
    ReadonlySet<number>
  >(() => new Set())
  const [favoriteError, setFavoriteError] = React.useState<string | null>(null)

  const pendingIdsRef = React.useRef<Set<number>>(new Set())
  const inspectorRef = React.useRef<HTMLDivElement | null>(null)
  const lastSelectedIndexRef = React.useRef<number | null>(null)
  const gridWrapRef = React.useRef<HTMLDivElement | null>(null)

  // Move focus to the inspector when a slot is selected (click, Enter/Space
  // or the initial store selection) so keyboard users land on its actions.
  React.useEffect(() => {
    if (selectedIndex != null) {
      inspectorRef.current?.focus({ preventScroll: true })
    }
  }, [selectedIndex])

  const markFavoritePending = React.useCallback(
    (materialId: number, pending: boolean) => {
      if (pending) pendingIdsRef.current.add(materialId)
      else pendingIdsRef.current.delete(materialId)
      setFavoritePendingIds(new Set(pendingIdsRef.current))
    },
    []
  )

  const handleToggleFavorite = React.useCallback(
    (slot: SlotItem, next: boolean) => {
      const materialId = slot.material_id
      if (materialId == null || pendingIdsRef.current.has(materialId)) return
      setFavoriteError(null)
      markFavoritePending(materialId, true)
      // Per-call promise (not mutate callbacks) so two materials toggled in
      // quick succession each clear their own pending flag.
      void mutateFavorite({ material_id: materialId, favorite: next })
        .catch(() => {
          setFavoriteError(FAVORITE_ERROR_MESSAGE)
        })
        .finally(() => {
          markFavoritePending(materialId, false)
        })
    },
    [markFavoritePending, mutateFavorite]
  )

  const inventory = inventoryQuery.data
  const slots: readonly SlotItem[] = inventory?.slots ?? EMPTY_SLOTS
  const slotsTotal = inventory
    ? Math.max(0, Math.trunc(inventory.slots_total))
    : 0
  const plans = inventory
    ? planShelfBays({
        slotsTotal: inventory.slots_total,
        nextShelfCost: inventory.next_shelf_cost,
        shelvesOwned: inventory.shelves_owned,
      })
    : []
  const activePlan =
    plans.find((plan) => plan.section === sectionState) ?? plans[0] ?? null
  const activeSection = activePlan?.section ?? sectionState

  const slotsUsed = inventory
    ? Math.max(0, Math.min(slotsTotal, Math.trunc(inventory.slots_used)))
    : 0
  const freeSlots = Math.max(0, slotsTotal - slotsUsed)
  // Owned sections (1..4, derived from `slots_total` via `planShelfBays`) —
  // NOT `inventory.shelves_owned`, which counts only the shelves *bought*
  // beyond the starter shelf (10 → 0, 20 → 1, …) and reads one too low next
  // to the section tabs ("3 shelves" beside 4 owned tabs).
  const ownedSectionCount = plans.filter((plan) => plan.owned).length
  const nextLockedShelf =
    plans.find((plan) => plan.locked && plan.interactive) ?? null
  const tabs = buildShelfTabEntries(plans, slots, slotsTotal)

  const bySlotIndex = new Map<number, SlotItem>(
    slots.map((slot) => [slot.slot_index, slot])
  )

  function closeInspector(restoreFocus: boolean) {
    const previous = lastSelectedIndexRef.current
    lastSelectedIndexRef.current = null
    setSelectedIndex(null)
    const state = useGameStore.getState()
    if (state.selection !== null) state.setSelection(null)
    if (restoreFocus && previous != null) {
      const tile = gridWrapRef.current?.querySelector<HTMLButtonElement>(
        `[data-slot="slot-tile"][data-slot-index="${previous}"] [data-slot="slot-tile-select"]`
      )
      tile?.focus({ preventScroll: true })
    }
  }

  function handleSelectSlot(slot: SlotItem) {
    lastSelectedIndexRef.current = slot.slot_index
    setSelectedIndex(slot.slot_index)
    const state = useGameStore.getState()
    if (slot.material_id != null) {
      state.setSelection({
        slotIndex: slot.slot_index,
        materialId: slot.material_id,
      })
    } else if (state.selection !== null) {
      state.setSelection(null)
    }
  }

  function handleSectionChange(next: number) {
    if (next === activeSection) return
    setSection(next)
    closeInspector(false)
    setFavoriteError(null)
    if (layer.kind === "inventory") {
      // Keep the invoker so Esc/close still restores focus to the hotspot
      // (or plate) that opened the Inventory card.
      useGameStore
        .getState()
        .openLayer({ kind: "inventory", section: next, invoker: layer.invoker })
    }
  }

  // ── body ────────────────────────────────────────────────────────────────
  let content: React.ReactNode
  let cardState: "loading" | "error" | "empty" | "owned" | "locked"

  if (inventoryQuery.isPending && inventory == null) {
    cardState = "loading"
    content = <InventoryLoadingState />
  } else if (inventory == null) {
    cardState = "error"
    content = (
      <InventoryErrorState
        pending={inventoryQuery.isFetching}
        onRetry={() => {
          void inventoryQuery.refetch()
        }}
      />
    )
  } else if (slots.length === 0) {
    cardState = "empty"
    content = (
      <EmptyShelvesState onOpenMarket={onOpenMarket} onClose={onClose} />
    )
  } else {
    cardState = activePlan?.locked ? "locked" : "owned"
    const selectedSlot =
      selectedIndex != null && sectionOfSlot(selectedIndex) === activeSection
        ? (bySlotIndex.get(selectedIndex) ?? null)
        : null
    const selectedMaterialId = selectedSlot?.material_id ?? null
    const available =
      selectedSlot != null && selectedMaterialId != null
        ? slots.reduce(
            (sum, slot) =>
              slot.material_id === selectedMaterialId
                ? sum + Math.max(0, slot.amount)
                : sum,
            0
          )
        : undefined

    const sectionCells: Array<{ slotIndex: number; slot: SlotItem | null }> = []
    if (activePlan?.owned) {
      for (let row = 0; row < SHELF_GRID_ROWS; row++) {
        for (let col = 0; col < SHELF_GRID_COLS; col++) {
          const slotIndex = slotIndexAt(activeSection, row, col)
          if (slotIndex == null) continue
          if (slotsTotal > 0 && slotIndex > slotsTotal) continue
          sectionCells.push({
            slotIndex,
            slot: bySlotIndex.get(slotIndex) ?? null,
          })
        }
      }
    }

    const showEmptyNote = slotsUsed === 0
    const showLowSpaceNote = slotsUsed > 0 && freeSlots <= LOW_FREE_SLOTS
    const canUnlockNextShelf = nextLockedShelf != null && onOpenUpgrade != null

    content = (
      <>
        <div
          data-slot="inventory-summary"
          className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 border-b border-cf-deepwood/30 bg-cf-oak/10 px-4 py-2.5"
        >
          <p
            data-part="slots-summary"
            className="font-body text-sm font-bold text-foreground"
          >
            {formatNumber(slotsUsed)} of {formatNumber(slotsTotal)} slots used ·{" "}
            {formatNumber(freeSlots)} free
          </p>
          <span
            data-part="shelf-count"
            className="inline-flex items-center gap-1.5 rounded-full border border-cf-oak/25 bg-cf-parchment px-2.5 py-0.5 font-pixel text-xs leading-[1.5] font-bold text-foreground"
          >
            <BoxesIcon aria-hidden="true" className="size-3.5 text-cf-oak" />
            {formatNumber(ownedSectionCount)}{" "}
            {pluralize(ownedSectionCount, "shelf", "shelves")}
          </span>
        </div>

        <SectionTabs
          entries={tabs}
          value={activeSection}
          onChange={handleSectionChange}
          idBase={idBase}
          panelId={inventoryPanelId(idBase)}
        />

        <div
          role="tabpanel"
          id={inventoryPanelId(idBase)}
          aria-labelledby={inventoryTabId(idBase, activeSection)}
          data-slot="inventory-panel"
          className="flex flex-col gap-4 p-4 outline-none sm:p-5"
        >
          {showEmptyNote ? (
            <AlertBanner
              tone="info"
              data-slot="inventory-empty-note"
              title="Your shelves are bare."
              action={
                onOpenMarket ? (
                  <PendingButton
                    type="button"
                    variant="outline"
                    onClick={onOpenMarket}
                    icon={<ShoppingBasketIcon aria-hidden="true" />}
                    className={SECONDARY_BUTTON_CLASS}
                  >
                    Visit the market
                  </PendingButton>
                ) : undefined
              }
            >
              Buy a few ingredients from the market to start mixing.
            </AlertBanner>
          ) : null}

          {showLowSpaceNote ? (
            <AlertBanner
              tone="warning"
              data-slot="inventory-low-space"
              title={
                freeSlots === 0
                  ? canUnlockNextShelf
                    ? "Your shelves are full — sell something or unlock a shelf."
                    : "Your shelves are full — sell something at the market to make room."
                  : `Only ${freeSlots} free ${pluralize(freeSlots, "slot")} left on your shelves.`
              }
              action={
                onOpenMarket != null || canUnlockNextShelf ? (
                  <>
                    {onOpenMarket ? (
                      <PendingButton
                        type="button"
                        variant="outline"
                        data-part="open-market"
                        onClick={onOpenMarket}
                        icon={<ShoppingBasketIcon aria-hidden="true" />}
                        className={SECONDARY_BUTTON_CLASS}
                      >
                        Open market
                      </PendingButton>
                    ) : null}
                    {canUnlockNextShelf ? (
                      <PendingButton
                        type="button"
                        variant="outline"
                        data-part="unlock-shelf"
                        onClick={() => onOpenUpgrade?.({ kind: "shelf" })}
                        icon={<LockOpenIcon aria-hidden="true" />}
                        className={SECONDARY_BUTTON_CLASS}
                      >
                        Unlock shelf
                      </PendingButton>
                    ) : null}
                  </>
                ) : undefined
              }
            >
              {freeSlots === 0
                ? "Sell something at the market or unlock a shelf to make room."
                : "Sell something at the market or unlock a shelf before your shelves fill up."}
            </AlertBanner>
          ) : null}

          {favoriteError != null ? (
            <AlertBanner
              tone="error"
              data-slot="inventory-favorite-error"
              title={favoriteError}
            />
          ) : null}

          {activePlan?.owned ? (
            <>
              {/* Container query: the inspector sits beside the grid only when
                  the card itself is wide enough (≥ 50rem content box); narrower
                  cards stack it below, so the 2×5 grid never needs to scroll
                  next to the inspector. */}
              <div className="@container">
                <div
                  className={cn(
                    "grid gap-4",
                    selectedSlot != null &&
                      "@min-[50rem]:grid-cols-[minmax(0,1fr)_16rem] @min-[50rem]:items-start"
                  )}
                >
                  <div ref={gridWrapRef} className="min-w-0">
                    {/* The grid always fits all 5 columns inside the card (no
                        fixed min-width): on narrow 390 px dialogs the tiles
                        shrink to ~64 px with compact padding, logo and chips.
                        `overflow-x-auto` stays only as a safety fallback. */}
                    <div className="-m-1.5 overflow-x-auto p-1.5">
                      <ul
                        role="list"
                        aria-label={`Shelf ${activeSection} slots`}
                        data-slot="slot-grid"
                        className="cf-stagger grid w-full min-w-0 grid-cols-5 gap-1 sm:gap-2"
                      >
                        {sectionCells.map(({ slotIndex, slot }) => (
                          <li key={slotIndex} className="min-w-0">
                            {slot != null ? (
                              <SlotTile
                                slot={slot}
                                selected={selectedIndex === slotIndex}
                                onSelect={handleSelectSlot}
                                favoritePending={
                                  slot.material_id != null &&
                                  favoritePendingIds.has(slot.material_id)
                                }
                                onToggleFavorite={handleToggleFavorite}
                                favoriteError={null}
                              />
                            ) : (
                              <div
                                data-slot="slot-missing"
                                data-slot-index={slotIndex}
                                aria-hidden="true"
                                className="flex min-h-[8.5rem] items-center justify-center rounded-2xl border-2 border-dashed border-cf-oak/25 bg-muted/30 font-body text-xs font-semibold text-muted-foreground"
                              >
                                —
                              </div>
                            )}
                          </li>
                        ))}
                      </ul>
                    </div>
                  </div>

                  {selectedSlot != null ? (
                    <SlotInspector
                      ref={inspectorRef}
                      slot={selectedSlot}
                      available={available}
                      onUpgrade={onOpenUpgrade}
                      onClose={() => closeInspector(true)}
                      onOpenChest={onOpenChest}
                      favoritePending={
                        selectedMaterialId != null &&
                        favoritePendingIds.has(selectedMaterialId)
                      }
                      onToggleFavorite={handleToggleFavorite}
                      favoriteError={null}
                    />
                  ) : null}
                </div>
              </div>

              {selectedSlot == null ? (
                <p
                  data-slot="inventory-hint"
                  className="text-center font-body text-sm font-semibold text-muted-foreground"
                >
                  Select a slot to see its details, favorite it, or make it
                  bigger.
                </p>
              ) : null}
            </>
          ) : activePlan?.locked ? (
            <LockedShelfPanel
              plan={activePlan}
              onUnlock={
                onOpenUpgrade
                  ? () => {
                      onOpenUpgrade({ kind: "shelf" })
                    }
                  : undefined
              }
              onOpenChest={onOpenChest}
            />
          ) : null}
        </div>
      </>
    )
  }

  return (
    <PixelPanel
      tone="parchment"
      title="Inventory"
      titleAs="h2"
      titleIcon={<BoxesIcon aria-hidden="true" />}
      titleRight={
        onClose ? (
          <button
            type="button"
            onClick={onClose}
            aria-label="Close inventory"
            className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-xl border border-cf-parchment/20 bg-cf-deepwood/40 px-2.5 text-cf-parchment transition-colors hover:bg-cf-walnut/70 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cf-potion"
          >
            <XIcon aria-hidden="true" className="size-5" />
          </button>
        ) : undefined
      }
      bodyClassName="flex flex-col p-0"
      className={cn("w-full max-w-[54rem]", className)}
      data-slot="inventory-card"
      data-state={cardState}
      data-section={activeSection}
      data-shelves={ownedSectionCount}
    >
      {content}
    </PixelPanel>
  )
}

export default InventoryCard
