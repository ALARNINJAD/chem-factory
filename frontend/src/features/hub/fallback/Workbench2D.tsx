/**
 * 2D Workshop — the full non-3D playable fallback (design 04 §13.3, §16
 * FE-2i; cozy UX §3.4, §5 "2D fallback", §9).
 *
 * Rendered by `PlayPage` under `QueryClientProvider` (auth session + router)
 * for `/play?mode=2d`: missing WebGL2, Save-Data, manual "Switch to 2D view",
 * or a 3D chunk failure. It reuses the **same** station components, dialogs,
 * queries and mutations as the 3D hub — no operation exists only in 3D:
 *
 * - Top bar: flask + "Chem Factory — 2D Workshop", compact `BannerPlaque`
 *   (opens the player menu), `Try 3D` (only when WebGL2 works), Help,
 *   `PlayerMenu` (Help / Pickup notices / Try 3D / Sound / Log out) and
 *   `NoticesButton`.
 * - `RobotLaneStatus` strip for pending pickups (no robot travel in 2D).
 * - Responsive Workbench grid of `StationCards`: Mixers 1–4 (live phase,
 *   timer, lock prices), Inventory summary + Shelf sections (owned tiles,
 *   locked prices), Market stall, Chest, Discoveries, Pickup notices, Help.
 * - Opening a card renders the full station in an accessible centred Dialog:
 *   `MixerCard` (with `MixJobStatus` / `ReadyResult` / `LegacyMixStrip` /
 *   tier `UpgradeRow`), `InventoryCard`, `MarketCard`, `DiscoveriesCard`,
 *   `NoticePanel`, and a DOM-only chest panel (static coin heap +
 *   `ChestPlaque`, no physics) — plus one `NamingDialog` and one
 *   `UpgradeDialog`, the `HelpSheet`, and the `IngredientPicker` inside
 *   `MixerCard`.
 *
 * State: server data lives in TanStack Query only; the open station, naming
 * flow and upgrade target are local component state. The game store is used
 * only for `mode`, the market card's initial Buy/Sell tab (it reads the
 * `market` layer) and default layer actions of reused components; any layer
 * this screen sets is cleared on close and on unmount so switching to 3D
 * never inherits a 2D overlay.
 *
 * Zero imports of `three`, `@react-three/*` or rapier (guarded by test).
 */

import * as React from "react"
import { useNavigate } from "react-router-dom"
import { cn } from "cn"
import {
  BoxesIcon,
  CircleHelpIcon,
  CoinsIcon,
  CuboidIcon,
  FlaskConicalIcon,
  SparklesIcon,
  XIcon,
} from "lucide-react"

import type { Mix, MixerState, Profile } from "@/api/types"
import { PendingButton } from "@/components/game/PendingButton"
import { PixelPanel } from "@/components/game/PixelPanel"
import { RetryButton } from "@/components/game/RetryButton"
import { UpgradeRow } from "@/components/game/UpgradeRow"
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog"
import { ChestPlaque } from "@/features/hub/stations/chest/ChestPlaque"
import { DiscoveriesCard } from "@/features/hub/stations/discoveries/DiscoveriesCard"
import { InventoryCard } from "@/features/hub/stations/inventory/InventoryCard"
import { LegacyMixStrip } from "@/features/hub/stations/mixer/LegacyMixStrip"
import { MixerCard } from "@/features/hub/stations/mixer/MixerCard"
import { MixJobStatus } from "@/features/hub/stations/mixer/MixJobStatus"
import type { MixNameMode } from "@/features/hub/stations/mixer/ReadyResult"
import { NamingDialog } from "@/features/hub/stations/naming/NamingDialog"
import { MarketCard } from "@/features/hub/stations/market/MarketCard"
import type { MarketTab } from "@/features/hub/stations/market/MarketCard"
import { BannerPlaque } from "@/features/hub/stations/player/BannerPlaque"
import { HelpSheet } from "@/features/hub/stations/player/HelpSheet"
import { NoticePanel } from "@/features/hub/stations/player/NoticePanel"
import { NoticesButton } from "@/features/hub/stations/player/NoticesButton"
import { PlayerMenu } from "@/features/hub/stations/player/PlayerMenu"
import { UpgradeDialog } from "@/features/hub/stations/upgrades/UpgradeDialog"
import { useUpgradeOffer } from "@/features/hub/stations/upgrades/upgradeSpecs"
import { useDiscoveriesRecorder } from "@/features/hub/useDiscoveriesRecorder"
import { planShelfBays, sectionSlots } from "@/lib/container"
import { readDiscoveries, subscribe } from "@/lib/discoveries"
import { formatNumber } from "@/lib/format"
import type { UpgradeTarget } from "@/lib/upgrades"
import { hasWebGL2 } from "@/lib/webgl"
import {
  useInventory,
  useMarket,
  useMixes,
  useMixers,
  useProfile,
  useRobotEvents,
} from "@/queries/queries"
import { useMixClockSync } from "@/queries/useMixClockSync"
import { useGameStore } from "@/stores/game.store"
import type { MixerSlot } from "@/stores/game.store"
import { RobotLaneStatus } from "./RobotLaneStatus"
import {
  ChestStationCard,
  DiscoveriesStationCard,
  HelpStationCard,
  InventoryStationCard,
  MarketStationCard,
  MixerSlotCard,
  NoticesStationCard,
  ShelfSectionCard,
  WORKBENCH_MIXER_SLOTS,
  buildMixerCardModel,
} from "./StationCards"

/* -------------------------------------------------------------------------- */
/* Public props + local types                                                 */
/* -------------------------------------------------------------------------- */

export interface Workbench2DProps {
  /** Extra classes for the root element. */
  className?: string
}

type WorkbenchStation =
  | { kind: "mixer"; slot: MixerSlot }
  | { kind: "inventory"; section?: number }
  | { kind: "market" }
  | { kind: "discoveries" }
  | { kind: "chest" }
  | { kind: "notices" }

interface NamingState {
  mix: Mix
  mode: MixNameMode
}

/* -------------------------------------------------------------------------- */
/* Shared class strings                                                       */
/* -------------------------------------------------------------------------- */

const DARK_BUTTON_CLASS =
  "inline-flex min-h-11 min-w-11 items-center justify-center gap-2 rounded-xl border border-cf-walnut/40 bg-cf-deepwood px-3 py-2 text-cf-parchment shadow-md shadow-black/15 transition-all duration-150 hover:bg-cf-oak active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cf-potion"

const AMBER_BUTTON_CLASS =
  "inline-flex min-h-11 min-w-11 items-center justify-center gap-2 rounded-xl border-2 border-cf-frame/20 bg-cf-amber px-3 py-2 font-pixel text-sm leading-none font-bold text-cf-walnut shadow-md shadow-black/15 transition-all duration-150 hover:bg-cf-brass active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cf-potion"

const SECONDARY_BUTTON_CLASS =
  "border-2 border-cf-frame/20 bg-cf-parchment text-foreground shadow-sm transition-all duration-150 hover:bg-muted active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cf-potion"

const STATION_DIALOG_CLASS =
  "block max-h-[92dvh] w-[min(96vw,55rem)] max-w-[min(96vw,55rem)] gap-0 overflow-y-auto rounded-2xl bg-transparent p-0 ring-0 outline-none sm:max-w-[min(96vw,55rem)]"

/* -------------------------------------------------------------------------- */
/* Helpers                                                                    */
/* -------------------------------------------------------------------------- */

/** Maximum coin bodies drawn in the 2D static heap (same clamp as 3D, C23). */
export const CHEST_HEAP_MAX_COINS = 28
const CHEST_COIN_STEP = 25
const CHEST_HEAP_ROW = 7

/** Number of static coins drawn for `profile.balance`: `clamp(round(b/25), 0, 28)`. */
export function chestHeapCount(balance: number): number {
  if (
    typeof balance !== "number" ||
    !Number.isFinite(balance) ||
    balance <= 0
  ) {
    return 0
  }
  return Math.min(
    CHEST_HEAP_MAX_COINS,
    Math.max(0, Math.round(balance / CHEST_COIN_STEP))
  )
}

/** Clears any layer this screen opened in the game store (e.g. market tab). */
function clearStoreLayer(): void {
  const state = useGameStore.getState()
  if (state.layer.kind !== "none" || state.robot.noticesOpen) {
    state.backToHub()
    state.clearPendingFocus()
  }
}

/* -------------------------------------------------------------------------- */
/* Station dialog wrapper                                                     */
/* -------------------------------------------------------------------------- */

function StationDialog({
  open,
  onOpenChange,
  title,
  children,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Accessible name of the dialog (visually hidden; the card has its own bar). */
  title: string
  children: React.ReactNode
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        showCloseButton={false}
        data-slot="workbench-dialog"
        className={STATION_DIALOG_CLASS}
      >
        <DialogTitle className="sr-only">{title}</DialogTitle>
        <div className="flex w-full justify-center">{children}</div>
      </DialogContent>
    </Dialog>
  )
}

/* -------------------------------------------------------------------------- */
/* Mixer tier upgrade row (inside MixerCard's idle draft)                     */
/* -------------------------------------------------------------------------- */

function MixerTierUpgradeRow({
  mixer,
  balance,
  onUpgrade,
  onOpenChest,
}: {
  mixer: MixerState
  balance: number | null
  onUpgrade: (target: UpgradeTarget) => void
  onOpenChest: () => void
}) {
  const nextTierName = mixer.next_tier?.name?.trim() || null
  const cost =
    typeof mixer.upgrade_cost === "number" &&
    Number.isFinite(mixer.upgrade_cost)
      ? mixer.upgrade_cost
      : null

  if (nextTierName === null) {
    return (
      <div data-slot="mixer-tier-upgrade" data-state="maxed">
        <UpgradeRow
          title={
            mixer.tier_name
              ? `${mixer.tier_name} · top tier`
              : "Top tier reached"
          }
          description="This cauldron is fully upgraded."
          icon={<SparklesIcon aria-hidden="true" />}
          maxed
          maxedLabel="Top tier reached"
        />
      </div>
    )
  }

  const unaffordable = cost != null && balance != null && balance < cost

  return (
    <div
      data-slot="mixer-tier-upgrade"
      data-state={unaffordable ? "blocked" : "ready"}
      className="flex flex-col gap-2"
    >
      <UpgradeRow
        title={`Upgrade to ${nextTierName}`}
        description="Future batches brew faster at the next tier."
        icon={<SparklesIcon aria-hidden="true" />}
        cost={cost}
        balance={balance}
        actionLabel={
          cost != null
            ? `Upgrade to ${nextTierName} — ${formatNumber(cost)} coins`
            : `Upgrade to ${nextTierName}`
        }
        onAction={() =>
          onUpgrade({
            kind: "mixerTier",
            slot: mixer.slot,
            mixerId: mixer.mixer_id ?? undefined,
          })
        }
        disabled={mixer.mixer_id == null}
      />
      {unaffordable ? (
        <PendingButton
          type="button"
          variant="outline"
          onClick={onOpenChest}
          icon={<CoinsIcon aria-hidden="true" />}
          className={cn(SECONDARY_BUTTON_CLASS, "w-full sm:w-auto sm:self-end")}
        >
          Open chest
        </PendingButton>
      ) : null}
    </div>
  )
}

/* -------------------------------------------------------------------------- */
/* Chest panel (DOM only — static heap + ChestPlaque, no physics)             */
/* -------------------------------------------------------------------------- */

function ChestHeap({ balance }: { balance: number }) {
  const count = chestHeapCount(balance)
  const rows: number[][] = []
  for (let start = 0; start < count; start += CHEST_HEAP_ROW) {
    rows.push(
      Array.from(
        { length: Math.min(CHEST_HEAP_ROW, count - start) },
        (_, i) => start + i
      )
    )
  }

  return (
    <div
      data-slot="chest-heap"
      data-coins={count}
      aria-hidden="true"
      className="relative flex h-36 w-full items-end justify-center overflow-hidden rounded-2xl border border-cf-walnut/60 bg-cf-stage px-4 pt-4 pb-5 shadow-md shadow-black/15"
    >
      <span className="pointer-events-none absolute inset-x-0 bottom-0 h-9 border-t border-cf-oak/60 bg-cf-deepwood" />
      {count === 0 ? (
        <span className="relative z-10 pb-2 font-pixel text-sm font-bold text-cf-parchment/75">
          Empty chest
        </span>
      ) : (
        <span className="relative z-10 flex flex-col-reverse items-center">
          {rows.map((row, rowIndex) => (
            <span
              key={rowIndex}
              className="flex items-center justify-center"
              style={{ marginTop: rowIndex === 0 ? 0 : -7 }}
            >
              {row.map((coin, coinIndex) => (
                <span
                  key={coin}
                  data-slot="chest-heap-coin"
                  className="block size-5 rounded-full border border-cf-oak bg-cf-brass shadow-inner"
                  style={{
                    marginLeft: coinIndex === 0 ? 0 : -5,
                    transform: `translateY(${coinIndex % 2 === 0 ? 0 : 2}px)`,
                  }}
                />
              ))}
            </span>
          ))}
        </span>
      )}
    </div>
  )
}

function ChestPanel({
  profile,
  loading,
  failed,
  retrying,
  onRetry,
  onClose,
}: {
  profile: Profile | null
  loading: boolean
  failed: boolean
  retrying: boolean
  onRetry: () => void
  onClose: () => void
}) {
  if (profile === null) {
    return (
      <PixelPanel
        tone="wood"
        title="Chest"
        data-slot="chest-panel"
        data-state={failed ? "error" : "loading"}
        className="w-full max-w-lg"
        bodyClassName="flex flex-col items-center gap-3 p-5 text-center"
      >
        <CoinsIcon aria-hidden="true" className="size-8 text-cf-brass" />
        <p
          role="status"
          className="font-body text-base leading-snug font-semibold text-cf-parchment"
        >
          {failed
            ? "The chest couldn’t be opened. Your coins are safe — try again."
            : loading
              ? "Opening the chest…"
              : "The chest is waiting for your profile."}
        </p>
        <div className="flex flex-wrap items-center justify-center gap-2">
          {failed ? <RetryButton pending={retrying} onRetry={onRetry} /> : null}
          <PendingButton
            type="button"
            variant="outline"
            onClick={onClose}
            icon={<XIcon aria-hidden="true" />}
            className={SECONDARY_BUTTON_CLASS}
          >
            Back to workshop
          </PendingButton>
        </div>
      </PixelPanel>
    )
  }

  return (
    <div
      data-slot="chest-panel"
      data-state="open"
      className="flex w-[min(19rem,calc(100vw-1.5rem))] max-w-full flex-col items-center gap-3"
    >
      <ChestHeap balance={profile.balance} />
      <ChestPlaque
        balance={profile.balance}
        open
        onClose={onClose}
        className="w-full"
      />
    </div>
  )
}

/* -------------------------------------------------------------------------- */
/* Section heading                                                            */
/* -------------------------------------------------------------------------- */

function SectionHeading({
  id,
  icon,
  title,
  hint,
}: {
  id: string
  icon: React.ReactNode
  title: string
  hint?: string
}) {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
      <span
        aria-hidden="true"
        className="inline-flex size-8 shrink-0 items-center justify-center rounded-lg border border-cf-walnut/40 bg-cf-oak text-cf-brass [&_svg]:size-4"
      >
        {icon}
      </span>
      <h2
        id={id}
        className="font-pixel text-xl leading-tight font-bold text-cf-parchment"
      >
        {title}
      </h2>
      <span
        aria-hidden="true"
        className="hidden h-0.5 min-w-6 flex-1 bg-cf-oak/60 sm:block"
      />
      {hint != null ? (
        <p className="w-full font-body text-sm font-semibold text-cf-parchment/75 sm:w-auto">
          {hint}
        </p>
      ) : null}
    </div>
  )
}

/* -------------------------------------------------------------------------- */
/* Workbench2D                                                                */
/* -------------------------------------------------------------------------- */

/**
 * Full 2D playable workshop. Must render under `QueryClientProvider` with an
 * authenticated session and a Router (PlayPage owns both).
 */
export function Workbench2D({ className }: Workbench2DProps = {}) {
  const navigate = useNavigate()
  const playerMenuRef = React.useRef<HTMLDivElement | null>(null)

  // Server state — the same six query hooks as the 3D hub.
  const profileQuery = useProfile()
  const inventoryQuery = useInventory()
  const mixersQuery = useMixers()
  const mixesQuery = useMixes()
  const robotQuery = useRobotEvents({ visible: true })
  const [station, setStation] = React.useState<WorkbenchStation | null>(null)
  const [naming, setNaming] = React.useState<NamingState | null>(null)
  const [upgradeTarget, setUpgradeTarget] =
    React.useState<UpgradeTarget | null>(null)
  const [helpOpen, setHelpOpen] = React.useState(false)
  // Market polls every 20 s only while its station dialog is open (§5.5).
  const marketQuery = useMarket({ active: station?.kind === "market" })

  // Live brew clock for the station card timers (also runs the check edge).
  const clock = useMixClockSync()
  // Mirrors inventory/market/mixes/robot events into the discoveries cache.
  useDiscoveriesRecorder()
  const discoveries = React.useSyncExternalStore(
    subscribe,
    readDiscoveries,
    readDiscoveries
  )
  const upgradeOffer = useUpgradeOffer(upgradeTarget)

  const [canTry3d] = React.useState(() => hasWebGL2())

  // Entering 2D clears any 3D overlay; leaving 2D (Try 3D, logout) resets the
  // layer this screen may have set for the market tab.
  React.useEffect(() => {
    const state = useGameStore.getState()
    state.setMode("2d")
    state.backToHub()
    state.clearPendingFocus()
    return () => {
      const leaving = useGameStore.getState()
      leaving.backToHub()
      leaving.clearPendingFocus()
    }
  }, [])

  const profile = profileQuery.data ?? null
  const inventory = inventoryQuery.data ?? null
  const mixers = React.useMemo(
    () => mixersQuery.data?.mixers ?? [],
    [mixersQuery.data]
  )
  const mixes = React.useMemo(
    () => mixesQuery.data?.mixes ?? [],
    [mixesQuery.data]
  )
  const robotEvents = robotQuery.data?.events
  const pendingNotices = React.useMemo(
    () =>
      (robotEvents ?? []).filter((event) => event.acknowledged_at == null)
        .length,
    [robotEvents]
  )
  const nextShelfCost = inventory?.next_shelf_cost ?? null

  /* ----------------------------- navigation ----------------------------- */

  function openStation(next: WorkbenchStation) {
    if (next.kind !== "market") clearStoreLayer()
    setStation(next)
  }

  function closeStation() {
    setStation(null)
    clearStoreLayer()
  }

  /**
   * Opens the market dialog. The market card takes its initial Buy/Sell tab
   * from the game store `market` layer, so set that layer first; it is
   * cleared again when the dialog closes or the screen unmounts.
   */
  function openMarket(tab: MarketTab = "buy") {
    useGameStore
      .getState()
      .openLayer({ kind: "market", tab, invoker: "market" })
    setStation({ kind: "market" })
  }

  function openNotices() {
    openStation({ kind: "notices" })
  }

  function openPlayerMenu() {
    playerMenuRef.current
      ?.querySelector<HTMLButtonElement>('[data-slot="player-menu-trigger"]')
      ?.click()
  }

  function try3D() {
    if (!hasWebGL2()) return
    useGameStore.getState().setMode("3d")
    navigate("/play", { replace: true })
  }

  /* ------------------------------ derived data ----------------------------- */

  const mixerModels = WORKBENCH_MIXER_SLOTS.map((slot) => {
    const mixer = mixers.find((row) => row.slot === slot) ?? null
    const activeId =
      mixer?.owned === true ? (mixer.active_mix?.mix_id ?? null) : null
    return buildMixerCardModel({
      slot,
      mixer,
      loading: mixersQuery.isPending && mixer === null,
      phase: activeId != null ? clock.statusFor(activeId) : "idle",
      remainingSeconds:
        activeId != null ? clock.remainingSecondsFor(activeId) : 0,
      progress: activeId != null ? clock.progressFor(activeId) : 0,
      mix:
        activeId != null
          ? (clock.mixFor(activeId) ??
            mixes.find((row) => row.id === activeId) ??
            null)
          : null,
    })
  })

  const shelfPlans = React.useMemo(
    () =>
      inventory !== null
        ? planShelfBays({
            slotsTotal: inventory.slots_total,
            nextShelfCost: inventory.next_shelf_cost,
            shelvesOwned: inventory.shelves_owned,
          })
        : [],
    [inventory]
  )

  const unlockShelfAction =
    nextShelfCost != null
      ? () => setUpgradeTarget({ kind: "shelf" })
      : undefined
  const openChest = () => openStation({ kind: "chest" })

  const isMixerOpen = station?.kind === "mixer"
  const isInventoryOpen = station?.kind === "inventory"
  const isMarketOpen = station?.kind === "market"
  const isDiscoveriesOpen = station?.kind === "discoveries"
  const isChestOpen = station?.kind === "chest"
  const isNoticesOpen = station?.kind === "notices"

  return (
    <div
      data-slot="workbench-2d"
      data-mode="2d"
      className={cn(
        "relative flex min-h-svh flex-col bg-cf-stage font-body text-cf-parchment",
        className
      )}
    >
      <a
        href="#workshop-stations"
        className="sr-only focus:not-sr-only focus:absolute focus:top-2 focus:left-2 focus:z-50 focus:inline-flex focus:min-h-11 focus:items-center focus:rounded-xl focus:border-2 focus:border-cf-frame/20 focus:bg-cf-amber focus:px-4 focus:font-pixel focus:text-sm focus:font-bold focus:text-cf-walnut focus:shadow-md focus:outline-2 focus:outline-offset-2 focus:outline-cf-potion"
      >
        Skip to workshop stations
      </a>

      {/* Static CSS vignette (no canvas, no animation). */}
      <div
        aria-hidden="true"
        data-slot="workbench-vignette"
        className="pointer-events-none fixed inset-0 bg-[radial-gradient(ellipse_at_center,transparent_40%,rgba(18,11,7,0.6)_100%)]"
      />

      <header
        data-slot="workbench-topbar"
        className="sticky top-0 z-30 border-b border-cf-walnut/60 bg-cf-deepwood/95 px-3 py-3 shadow-md shadow-black/20 backdrop-blur-xs sm:px-5"
      >
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-3 gap-y-3">
          <div className="flex min-w-0 items-center gap-2.5">
            <span
              aria-hidden="true"
              className="inline-flex size-11 shrink-0 items-center justify-center rounded-xl border border-cf-walnut/50 bg-cf-oak text-cf-brass shadow-sm"
            >
              <FlaskConicalIcon aria-hidden="true" className="size-5" />
            </span>
            <h1 className="min-w-0 font-pixel text-base leading-tight font-bold text-cf-parchment sm:text-xl">
              Chem Factory <span className="text-cf-brass">— 2D Workshop</span>
            </h1>
          </div>

          <div className="order-3 w-full min-w-0 sm:order-2 sm:flex-1 sm:basis-64">
            <BannerPlaque compact onOpen={openPlayerMenu} />
          </div>

          <div className="order-2 ml-auto flex flex-wrap items-center justify-end gap-2 sm:order-3">
            {canTry3d ? (
              <button
                type="button"
                data-slot="try-3d-button"
                onClick={try3D}
                className={AMBER_BUTTON_CLASS}
              >
                <CuboidIcon aria-hidden="true" className="size-5" />
                <span>Try 3D</span>
              </button>
            ) : null}
            <button
              type="button"
              data-slot="workbench-help-button"
              aria-label="Help"
              title="Help"
              onClick={() => setHelpOpen(true)}
              className={DARK_BUTTON_CLASS}
            >
              <CircleHelpIcon aria-hidden="true" className="size-5" />
            </button>
            <div ref={playerMenuRef} className="inline-flex">
              <PlayerMenu
                mode="2d"
                pendingNotices={pendingNotices}
                onOpenHelp={() => setHelpOpen(true)}
                onOpenNotices={openNotices}
              />
            </div>
            <NoticesButton events={robotEvents ?? []} onOpen={openNotices} />
          </div>
        </div>
      </header>

      <main
        id="workshop-stations"
        data-slot="workbench-grid"
        className="relative z-10 mx-auto flex w-full max-w-6xl flex-1 flex-col gap-6 px-3 py-5 sm:gap-8 sm:px-5 sm:py-7"
      >
        <RobotLaneStatus
          events={robotEvents ?? []}
          onOpenNotices={openNotices}
        />

        <section
          aria-labelledby="workbench-mixers-heading"
          className="flex flex-col gap-3"
        >
          <SectionHeading
            id="workbench-mixers-heading"
            icon={<FlaskConicalIcon aria-hidden="true" />}
            title="Mixers"
            hint="Open a cauldron to brew, collect or upgrade its tier."
          />
          <div className="grid grid-cols-1 gap-3 min-[420px]:grid-cols-2 xl:grid-cols-4">
            {mixerModels.map((model) => (
              <MixerSlotCard
                key={model.slot}
                model={model}
                onOpen={(slot) => openStation({ kind: "mixer", slot })}
                onUnlock={(slot) =>
                  setUpgradeTarget({ kind: "mixerSlot", slot })
                }
              />
            ))}
          </div>
        </section>

        <section
          aria-labelledby="workbench-shelves-heading"
          className="flex flex-col gap-3"
        >
          <SectionHeading
            id="workbench-shelves-heading"
            icon={<BoxesIcon aria-hidden="true" />}
            title="Shelves"
            hint="Unlock more shelves or open the inventory to upgrade a slot."
          />
          <div className="grid grid-cols-1 gap-3 min-[420px]:grid-cols-2 xl:grid-cols-4">
            <InventoryStationCard
              inventory={inventory}
              loading={inventoryQuery.isPending}
              onOpen={() => openStation({ kind: "inventory" })}
            />
            {shelfPlans.map((plan) => (
              <ShelfSectionCard
                key={plan.section}
                plan={plan}
                slots={
                  inventory !== null
                    ? sectionSlots(inventory.slots, plan.section).map(
                        (entry) => entry.item
                      )
                    : []
                }
                onOpen={(section) =>
                  openStation({ kind: "inventory", section })
                }
                onUnlock={() => setUpgradeTarget({ kind: "shelf" })}
              />
            ))}
          </div>
        </section>

        <section
          aria-labelledby="workbench-stations-heading"
          className="flex flex-col gap-3"
        >
          <SectionHeading
            id="workbench-stations-heading"
            icon={<SparklesIcon aria-hidden="true" />}
            title="Around the workshop"
            hint="Every station works here exactly as it does in 3D."
          />
          <div className="grid grid-cols-1 gap-3 min-[420px]:grid-cols-2 xl:grid-cols-3">
            <MarketStationCard
              market={marketQuery.data ?? null}
              loading={marketQuery.isPending && marketQuery.data === undefined}
              pendingNotices={pendingNotices}
              onOpen={() => openMarket("buy")}
            />
            <ChestStationCard onOpen={openChest} />
            <DiscoveriesStationCard
              count={discoveries.length}
              onOpen={() => openStation({ kind: "discoveries" })}
            />
            <NoticesStationCard
              pendingCount={pendingNotices}
              loading={robotQuery.isPending}
              onOpen={openNotices}
            />
            <HelpStationCard onOpen={() => setHelpOpen(true)} />
          </div>
        </section>
      </main>

      <footer className="relative z-10 mx-auto w-full max-w-6xl px-3 pb-6 sm:px-5">
        <p className="font-body text-sm leading-snug font-semibold text-cf-parchment/70">
          You’re in the 2D workshop — every station, dialog and upgrade works
          here. Switch to 3D any time from the player menu.
        </p>
      </footer>

      {/* ------------------------------ Station dialogs ------------------------------ */}

      <StationDialog
        open={isMixerOpen}
        onOpenChange={(open) => {
          if (!open) closeStation()
        }}
        title={station?.kind === "mixer" ? `Mixer ${station.slot}` : "Mixer"}
      >
        {station?.kind === "mixer" ? (
          <MixerCard
            slot={station.slot}
            onSlotChange={(slot) => setStation({ kind: "mixer", slot })}
            onClose={closeStation}
            onOpenMarket={() => openMarket("sell")}
            onBuyMixer={(slot) => setUpgradeTarget({ kind: "mixerSlot", slot })}
            renderJob={(mixer) => (
              <MixJobStatus
                mixer={mixer}
                onName={(mix, mode) => setNaming({ mix, mode })}
                onOpenMarket={() => openMarket("sell")}
                onUnlockShelf={unlockShelfAction}
              />
            )}
            renderLegacy={(legacyMixes) => (
              <LegacyMixStrip
                mixes={legacyMixes}
                onName={(mix, mode) => setNaming({ mix, mode })}
                onOpenMarket={() => openMarket("sell")}
                onUnlockShelf={unlockShelfAction}
              />
            )}
            renderUpgrade={(mixer) => (
              <MixerTierUpgradeRow
                mixer={mixer}
                balance={profile?.balance ?? null}
                onUpgrade={setUpgradeTarget}
                onOpenChest={openChest}
              />
            )}
          />
        ) : null}
      </StationDialog>

      <StationDialog
        open={isInventoryOpen}
        onOpenChange={(open) => {
          if (!open) closeStation()
        }}
        title="Inventory"
      >
        {station?.kind === "inventory" ? (
          <InventoryCard
            initialSection={station.section}
            onClose={closeStation}
            onOpenUpgrade={setUpgradeTarget}
            onOpenChest={openChest}
            onOpenMarket={() => openMarket("sell")}
          />
        ) : null}
      </StationDialog>

      <StationDialog
        open={isMarketOpen}
        onOpenChange={(open) => {
          if (!open) closeStation()
        }}
        title="Market"
      >
        {isMarketOpen ? (
          <MarketCard
            open
            onClose={closeStation}
            onOpenUpgrade={setUpgradeTarget}
            onOpenChest={openChest}
            onOpenInventory={() => openStation({ kind: "inventory" })}
          />
        ) : null}
      </StationDialog>

      <StationDialog
        open={isDiscoveriesOpen}
        onOpenChange={(open) => {
          if (!open) closeStation()
        }}
        title="Discoveries"
      >
        {isDiscoveriesOpen ? (
          <div className="flex w-full max-w-xl flex-col items-center gap-3">
            <DiscoveriesCard
              className="w-full"
              onOpenMixers={() => openStation({ kind: "mixer", slot: 1 })}
            />
            <PendingButton
              type="button"
              variant="outline"
              onClick={closeStation}
              icon={<XIcon aria-hidden="true" />}
              className={SECONDARY_BUTTON_CLASS}
            >
              Back to workshop
            </PendingButton>
          </div>
        ) : null}
      </StationDialog>

      <StationDialog
        open={isChestOpen}
        onOpenChange={(open) => {
          if (!open) closeStation()
        }}
        title="Chest"
      >
        {isChestOpen ? (
          <ChestPanel
            profile={profile}
            loading={profileQuery.isPending}
            failed={profileQuery.isError && profile === null}
            retrying={profileQuery.isFetching}
            onRetry={() => {
              void profileQuery.refetch()
            }}
            onClose={closeStation}
          />
        ) : null}
      </StationDialog>

      <StationDialog
        open={isNoticesOpen}
        onOpenChange={(open) => {
          if (!open) closeStation()
        }}
        title="Pickup notices"
      >
        {isNoticesOpen ? <NoticePanel onClose={closeStation} /> : null}
      </StationDialog>

      {/* --------------------- Shared naming / upgrade / help --------------------- */}

      <NamingDialog
        open={naming !== null}
        onOpenChange={(open) => {
          if (!open) setNaming(null)
        }}
        mix={naming?.mix ?? null}
        mode={naming?.mode ?? "pick"}
        onSuccess={() => setNaming(null)}
        onOpenMarket={() => {
          setNaming(null)
          openMarket("sell")
        }}
        onUnlockShelf={
          nextShelfCost != null
            ? () => {
                setNaming(null)
                setUpgradeTarget({ kind: "shelf" })
              }
            : undefined
        }
      />

      <UpgradeDialog
        open={upgradeTarget !== null}
        offer={upgradeOffer}
        onOpenChange={(open) => {
          if (!open) setUpgradeTarget(null)
        }}
        onSuccess={() => setUpgradeTarget(null)}
        onOpenChest={() => {
          setUpgradeTarget(null)
          openChest()
        }}
      />

      <HelpSheet open={helpOpen} onOpenChange={setHelpOpen} mode="2d" />
    </div>
  )
}

export default Workbench2D
