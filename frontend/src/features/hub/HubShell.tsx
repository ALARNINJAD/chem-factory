/**
 * HubShell — the 3D hub composition (design 04 §4.1, §6–§10, §13.3–13.5;
 * UX §3–§6; FE-2h + FE-5a). Lazy-loaded by `PlayPage` only in 3D mode, so a
 * `/play?mode=2d` visit never downloads three/R3F (Rapier stays in its own
 * lazy coin island).
 *
 * Data: `useProfile`, `useInventory`, `useMarket({active})`, `useMixers`,
 * `useMixes`, `useRobotEvents({visible:true})`, `useMixClockSync()` (finishing
 * flags + status transitions) and `useRobotCue()` (FE-4l queue → robot props
 * and notice callbacks). Server payloads stay in the query cache.
 *
 * Layout (no-menu close-up architecture): `GameCanvas` fills the stage and
 * stays live while a close-up is open (the camera flies to the object);
 * `FogVignette` sits above the canvas and below `HotspotPlates` — DOM buttons
 * projected from the live camera, shown ONLY on hover (3D object or plate) or
 * keyboard focus (`useHotspotHover` → `reveal`). Top-right HUD = NoticesButton
 * + PlayerMenu. Station layers (inventory / mixer / market / chest /
 * discoveries / player) render as world-anchored close-ups via
 * `WorldCloseUps`; `LayerStack` hosts only the modal layers (`name` NamingDialog
 * and `notices` NoticePanel). The single `UpgradeDialog`, `NamingDialog`
 * (inside LayerStack) and `HelpSheet` sit above. SkipLink + one polite
 * LiveRegion complete the a11y surface.
 */
import { useQueryClient } from "@tanstack/react-query"
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react"

import type {
  InventoryExport,
  MixerSlot,
  MixersResponse,
  Profile,
} from "@/api/types"
import { playSfx } from "@/audio/sfx"
import { HelpSheet } from "@/features/hub/stations/player/HelpSheet"
import { NoticesButton, pendingRobotEvents } from "@/features/hub/stations/player/NoticesButton"
import { PlayerMenu } from "@/features/hub/stations/player/PlayerMenu"
import { chestOpenAnnouncement } from "@/features/hub/stations/chest/ChestPlaque"
import { UpgradeDialog } from "@/features/hub/stations/upgrades/UpgradeDialog"
import { useUpgradeOffer } from "@/features/hub/stations/upgrades/upgradeSpecs"
import { readDiscoveries, subscribe as subscribeDiscoveries } from "@/lib/discoveries"
import { prefersReducedMotion, subscribeReducedMotion } from "@/lib/motion"
import type { UpgradeTarget } from "@/lib/upgrades"
import { qk } from "@/queries/keys"
import { invalidateResources } from "@/queries/mutations/invalidation"
import { useMixClockSync, type MixJobPhase } from "@/queries/useMixClockSync"
import {
  useInventory,
  useMarket,
  useMixers,
  useMixes,
  useProfile,
  useRobotEvents,
} from "@/queries/queries"
import {
  selectLayer,
  useGameStore,
  type LayerKind,
  type StationId,
} from "@/stores/game.store"
import { CoinChest } from "@/three/coin-physics/CoinChest"
import GameCanvas from "@/three/GameCanvas"
import { FogVignette } from "@/three/props/FogVignette"
import {
  getMixerSlot,
  visibleHotspotIds,
  type HotspotId,
} from "@/three/anchors"
import type { CameraViewport } from "@/three/cameraPoses"
import { announce } from "./a11y/announce"
import { LiveRegion } from "./a11y/LiveRegion"
import { SkipLink } from "./a11y/SkipLink"
import DragLayer from "./drag/DragLayer"
import LayerStack from "./layers/LayerStack"
import HotspotPlates from "./plates/HotspotPlates"
import { useHotspotHover } from "./plates/useHotspotHover"
import PickArc from "./world/PickArc"
import { WorldCloseUps } from "./world/WorldCloseUps"
import { mixerWellsFor } from "./world/mixerWells"
import {
  hasShelf3Hotspot,
  hasShelf4Hotspot,
  isNamedReadyMix,
  mixerForSlot,
  shelfPlansFor,
  type HotspotAction,
} from "./plates/hotspotModel"
import { useHotkeys } from "./useHotkeys"
import { useLevelUpWatcher } from "./useLevelUpWatcher"
import { useRobotCue } from "./useRobotCue"

/* -------------------------------------------------------------------------- */
/* Pure helpers                                                               */
/* -------------------------------------------------------------------------- */

/** Viewport bucket from window dimensions (design 04 §13.5). */
export function computeViewportMode(width: number, height: number): CameraViewport {
  if (
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    width <= 0 ||
    height <= 0
  ) {
    return "desktop"
  }
  if (height <= 520 && width > height) return "landscape"
  if (width <= 640) return "mobile"
  if (width < 1024 || height < 640) return "compact"
  return "desktop"
}

/** `finishing` override map for `GameCanvas` from the mix clock's finishing ids. */
export function finishingMapFor(
  mixers: MixersResponse | null | undefined,
  finishingIds: readonly number[]
): Partial<Record<MixerSlot, boolean>> {
  const map: Partial<Record<MixerSlot, boolean>> = {}
  if (!mixers || finishingIds.length === 0) return map
  const finishing = new Set(finishingIds)
  for (const mixer of mixers.mixers ?? []) {
    const active = mixer.owned ? mixer.active_mix : null
    if (active && finishing.has(active.mix_id)) map[mixer.slot] = true
  }
  return map
}

/** Station invoker used for "Open chest" shortcuts from inside a layer. */
export function chestInvokerFor(layerKind: LayerKind, currentInvoker: StationId | null): StationId {
  if (currentInvoker !== null && layerKind !== "none" && layerKind !== "notices") {
    return currentInvoker
  }
  return "chest"
}

/* -------------------------------------------------------------------------- */
/* Live browser hooks                                                         */
/* -------------------------------------------------------------------------- */

const subscribeVisibility = (onChange: () => void): (() => void) => {
  if (typeof document === "undefined") return () => {}
  document.addEventListener("visibilitychange", onChange)
  return () => document.removeEventListener("visibilitychange", onChange)
}
const getDocumentHidden = (): boolean =>
  typeof document !== "undefined" && document.hidden === true
const getServerHidden = (): boolean => false

const getServerReducedMotion = (): boolean => false

/** Live viewport bucket via window size + ResizeObserver on the root element. */
export function useViewportMode(): CameraViewport {
  const [size, setSize] = useState(() => ({
    width: typeof window !== "undefined" ? window.innerWidth : 1280,
    height: typeof window !== "undefined" ? window.innerHeight : 720,
  }))

  useEffect(() => {
    const read = () => {
      const root = typeof document !== "undefined" ? document.documentElement : null
      const width = window.innerWidth || root?.clientWidth || 0
      const height = window.innerHeight || root?.clientHeight || 0
      setSize((previous) =>
        previous.width === width && previous.height === height
          ? previous
          : { width, height }
      )
    }
    read()
    window.addEventListener("resize", read)
    let observer: ResizeObserver | null = null
    if (typeof ResizeObserver === "function" && typeof document !== "undefined") {
      const root = document.documentElement
      if (root) {
        observer = new ResizeObserver(read)
        observer.observe(root)
      }
    }
    return () => {
      window.removeEventListener("resize", read)
      observer?.disconnect()
    }
  }, [])

  return computeViewportMode(size.width, size.height)
}

/* -------------------------------------------------------------------------- */
/* Component                                                                  */
/* -------------------------------------------------------------------------- */

export interface HubShellProps {
  /** Switch the whole hub to the 2D workbench (`?mode=2d`, replace). */
  onSwitch2D: () => void
}

export function HubShell({ onSwitch2D }: HubShellProps) {
  /* ----------------------------- store ---------------------------------- */
  const layer = useGameStore(selectLayer)
  const openLayer = useGameStore((state) => state.openLayer)
  const closeLayer = useGameStore((state) => state.closeLayer)
  const levelUp = useGameStore((state) => state.levelUp)
  const drafts = useGameStore((state) => state.drafts)

  /* --------------------------- live prefs ------------------------------- */
  const reducedMotion = useSyncExternalStore(
    subscribeReducedMotion,
    prefersReducedMotion,
    getServerReducedMotion
  )
  const documentHidden = useSyncExternalStore(
    subscribeVisibility,
    getDocumentHidden,
    getServerHidden
  )
  const viewport = useViewportMode()

  /* ----------------------------- queries -------------------------------- */
  const queryClient = useQueryClient()
  const profileQuery = useProfile()
  const inventoryQuery = useInventory()
  const marketQuery = useMarket({ active: layer.kind === "market" })
  const mixersQuery = useMixers()
  const mixesQuery = useMixes()
  const robotEventsQuery = useRobotEvents({ visible: true })
  const clock = useMixClockSync()

  const profile: Profile | null = profileQuery.data ?? null
  const inventory: InventoryExport | null = inventoryQuery.data ?? null
  const mixers = mixersQuery.data ?? null
  const mixes = mixesQuery.data ?? null

  /* ---------------------------- discoveries ----------------------------- */
  const discoveryEntries = useSyncExternalStore(
    subscribeDiscoveries,
    readDiscoveries,
    readDiscoveries
  )
  const discoveryCount = discoveryEntries.length

  /* ------------------------------ notices ------------------------------- */
  const pendingEvents = useMemo(
    () => pendingRobotEvents(robotEventsQuery.data?.events),
    [robotEventsQuery.data]
  )
  const noticeCount = pendingEvents.length

  // Drop played ids that were acknowledged elsewhere (first events payload).
  const resetPlayedRef = useRef(false)
  useEffect(() => {
    const data = robotEventsQuery.data
    if (!data || resetPlayedRef.current) return
    resetPlayedRef.current = true
    useGameStore
      .getState()
      .robotResetIfUnknown((data.events ?? []).map((event) => event.id))
  }, [robotEventsQuery.data])

  // Refresh market / profile / inventory when a new robot event arrives: the
  // ~20 s Workshop buyout of an unsold listing is announced by the robot, but
  // the market ("Yours" tag, free-space text), balance and shelves would stay
  // stale until the next 20 s market poll. Seeded on the first payload (never
  // invalidates on initial load); only genuinely new event ids trigger it, and
  // robotEvents itself is left untouched so this cannot loop.
  const seenRobotEventIdsRef = useRef<Set<number> | null>(null)
  const robotEvents = robotEventsQuery.data?.events
  useEffect(() => {
    if (!robotEvents) return
    const seen = seenRobotEventIdsRef.current
    if (seen === null) {
      seenRobotEventIdsRef.current = new Set(robotEvents.map((event) => event.id))
      return
    }
    let hasNewEvent = false
    for (const event of robotEvents) {
      if (seen.has(event.id)) continue
      seen.add(event.id)
      hasNewEvent = true
    }
    if (hasNewEvent) {
      void invalidateResources(queryClient, [qk.market, qk.profile, qk.inventory])
    }
  }, [queryClient, robotEvents])

  // Announce the first pickup notice once ("Pickup notices, 1 unread.").
  const previousNoticeCountRef = useRef(0)
  useEffect(() => {
    const previous = previousNoticeCountRef.current
    previousNoticeCountRef.current = noticeCount
    if (previous === 0 && noticeCount > 0) {
      announce(`Pickup notices, ${noticeCount} unread.`)
    }
  }, [noticeCount])

  /* ------------------------------ robot cue ----------------------------- */
  const cue = useRobotCue({ reducedMotion, announce })

  /* ---------------------------- level-up -------------------------------- */
  useLevelUpWatcher(profileQuery.data ?? null)

  /* ------------------------- overlays (local) --------------------------- */
  const [upgradeTarget, setUpgradeTarget] = useState<UpgradeTarget | null>(null)
  const upgradeOffer = useUpgradeOffer(upgradeTarget)
  const [helpOpen, setHelpOpen] = useState(false)
  const [activeHotspotId, setActiveHotspotId] = useState<HotspotId | null>("banner")

  const openUpgrade = useCallback((target: UpgradeTarget) => {
    setUpgradeTarget(target)
  }, [])

  const openChest = useCallback(() => {
    setUpgradeTarget(null)
    const state = useGameStore.getState()
    const current = state.layer
    const invoker = chestInvokerFor(
      current.kind,
      current.kind === "none" || current.kind === "notices"
        ? null
        : current.invoker
    )
    state.openLayer({ kind: "chest", invoker })
  }, [])

  // Keep the most recent invoker for chest shortcuts without stale closures.
  const openChestRef = useRef(openChest)
  useEffect(() => {
    openChestRef.current = openChest
  }, [openChest])

  /* -------------------------- chest announce ---------------------------- */
  const previousLayerKindRef = useRef<LayerKind>(layer.kind)
  const balance = profile?.balance ?? 0
  useEffect(() => {
    const previous = previousLayerKindRef.current
    previousLayerKindRef.current = layer.kind
    if (layer.kind === "chest" && previous !== "chest") {
      announce(chestOpenAnnouncement(balance))
      playSfx("chest-open")
    }
  }, [layer.kind, balance])

  /* ------------------------ mix ready announce -------------------------- */
  const mixStatusRef = useRef<Map<number, MixJobPhase>>(new Map())
  const announcedReadyRef = useRef<Set<number>>(new Set())
  useEffect(() => {
    const previous = mixStatusRef.current
    const next = new Map<number, MixJobPhase>()
    for (const slot of [1, 2, 3, 4] as const) {
      const mixer = mixerForSlot(mixers, slot)
      const active = mixer?.owned === true ? mixer.active_mix : null
      if (!active) continue
      const mixId = active.mix_id
      const status = clock.statusFor(mixId)
      next.set(mixId, status)
      const before = previous.get(mixId)
      if (
        before !== undefined &&
        before !== "ready" &&
        status === "ready" &&
        !announcedReadyRef.current.has(mixId)
      ) {
        announcedReadyRef.current.add(mixId)
        const resolved = clock.mixFor(mixId) ?? null
        announce(
          isNamedReadyMix(resolved)
            ? `Mixer ${slot} is ready: ${resolved.material_name}.`
            : `Mixer ${slot} is ready.`
        )
        playSfx("mix-ready")
      }
    }
    mixStatusRef.current = next
  }, [mixers, clock])

  /* --------------------- hotspots + keyboard system --------------------- */
  const groupRef = useRef<HTMLDivElement | null>(null)
  const hotspotIds = useMemo(
    () =>
      visibleHotspotIds(
        hasShelf3Hotspot(inventory),
        hasShelf4Hotspot(inventory)
      ),
    [inventory]
  )

  const namingMixMissing =
    layer.kind === "name" &&
    !(mixes?.mixes ?? []).some((mix) => mix.id === layer.mixId)
  const namingDialogOpen = layer.kind === "name" && !namingMixMissing
  const upgradeDialogOpen = upgradeTarget !== null && upgradeOffer !== null
  const dialogOpen = upgradeDialogOpen || helpOpen || namingDialogOpen
  const layersOpen = layer.kind !== "none" || upgradeDialogOpen || helpOpen

  // Hover-only hotspot labels: plates stay hidden at rest and appear only
  // while the cursor is over the matching 3D object / plate or a plate has
  // keyboard focus. Disabled while a layer or dialog is open.
  const rootRef = useRef<HTMLDivElement | null>(null)
  const { hoveredId, setPlateHovered } = useHotspotHover({
    ids: hotspotIds,
    enabled: layer.kind === "none" && !dialogOpen,
    containerRef: rootRef,
  })

  const hotkeys = useHotkeys({
    enabled: true,
    dialogOpen,
    activeId: activeHotspotId,
    onActiveIdChange: setActiveHotspotId,
    groupRef,
    hotspotIds,
  })

  const handleHotspotAction = useCallback(
    (action: HotspotAction) => {
      if (action.type === "openUpgrade") {
        openUpgrade(action.target)
        return
      }
      openLayer(action.layer)
    },
    [openLayer, openUpgrade]
  )

  /* --------------------------- world clicks ----------------------------- */
  const handleBayHotspot = useCallback(
    (section: number) => {
      // Modal semantics: world clicks are inert while a layer/dialog is open.
      if (layersOpen) return
      const safeSection =
        Number.isFinite(section) && section >= 1 ? Math.floor(section) : 1
      const plans = shelfPlansFor(inventory)
      const plan = plans.find((entry) => entry.section === safeSection)
      if (plan && !plan.owned && plan.interactive) {
        openUpgrade({ kind: "shelf" })
        return
      }
      const invoker: StationId =
        safeSection >= 4
          ? "shelf-4"
          : safeSection === 3
            ? "shelf-3"
            : safeSection === 2
              ? "shelf-2"
              : "shelf-1"
      openLayer({ kind: "inventory", section: safeSection, invoker })
    },
    [inventory, layersOpen, openLayer, openUpgrade]
  )

  const handleChestOpen = useCallback(() => {
    if (layersOpen) return
    openChestRef.current()
  }, [layersOpen])

  // Direct 3D object clicks (no-menu close-ups): same targets as the plates,
  // inert while any layer/dialog is open. Locked mixers also open the mixer
  // close-up, which shows the unlock tag.
  const handleMixerHotspot = useCallback(
    (slot: MixerSlot) => {
      if (layer.kind !== "none" || dialogOpen) return
      openLayer({
        kind: "mixer",
        slot,
        invoker: getMixerSlot(slot).hotspotId,
      })
    },
    [dialogOpen, layer.kind, openLayer]
  )

  const handleMarketHotspot = useCallback(() => {
    if (layer.kind !== "none" || dialogOpen) return
    openLayer({ kind: "market", tab: "buy", invoker: "market" })
  }, [dialogOpen, layer.kind, openLayer])

  const handleDiscoveryHotspot = useCallback(() => {
    if (layer.kind !== "none" || dialogOpen) return
    openLayer({ kind: "discoveries", invoker: "discoveries" })
  }, [dialogOpen, layer.kind, openLayer])

  const handleBannerHotspot = useCallback(() => {
    if (layer.kind !== "none" || dialogOpen) return
    openLayer({ kind: "player", invoker: "banner" })
  }, [dialogOpen, layer.kind, openLayer])

  /* -------------------- close-up navigation callbacks ------------------- */
  const openMarketSell = useCallback(
    (materialId?: number) => {
      openLayer({
        kind: "market",
        tab: "sell",
        ...(materialId !== undefined ? { materialId } : {}),
        invoker: "market",
      })
    },
    [openLayer]
  )

  const openGoMixer = useCallback(
    (slot: MixerSlot = 1) => {
      openLayer({ kind: "mixer", slot, invoker: getMixerSlot(slot).hotspotId })
    },
    [openLayer]
  )

  const openInventory = useCallback(() => {
    openLayer({ kind: "inventory", section: 1, invoker: "shelf-1" })
  }, [openLayer])

  /* ------------------------------ canvas -------------------------------- */
  const finishing = useMemo(
    () => finishingMapFor(mixers, clock.finishingIds),
    [mixers, clock.finishingIds]
  )
  const mixerWells = useMemo(
    () => mixerWellsFor(drafts, inventory),
    [drafts, inventory]
  )
  const dragging = useGameStore((state) => state.drag !== null && state.drag.active)
  // Station close-ups need the live scene/camera (camera flights to the 3D
  // object), so only modals that cover the stage pause the canvas.
  const overlayCoversStage =
    upgradeDialogOpen || helpOpen || layer.kind === "name"
  const paused = documentHidden || overlayCoversStage
  const chestOpen = layer.kind === "chest"
  const modalLayerOpen = layer.kind === "name" || layer.kind === "notices"

  return (
    <div
      ref={rootRef}
      data-slot="hub-shell"
      data-mode="3d"
      data-viewport={viewport}
      className="relative h-dvh w-full overflow-hidden bg-cf-stage"
    >
      <LiveRegion />
      <SkipLink />

      <GameCanvas
        layer={layer}
        reducedMotion={reducedMotion}
        paused={paused}
        viewport={viewport}
        dragging={dragging}
        inventory={inventory}
        market={marketQuery.data ?? null}
        mixers={mixers}
        mixes={mixes}
        finishing={finishing}
        robotPlaying={cue.robotPlaying}
        robotKey={cue.robotKey}
        robotVisible={cue.robotVisible}
        onRobotEnd={cue.onRobotEnd}
        onBayHotspot={handleBayHotspot}
        onChestOpen={handleChestOpen}
        mixerWells={mixerWells}
        onMixerHotspot={handleMixerHotspot}
        onMarketHotspot={handleMarketHotspot}
        onDiscoveryHotspot={handleDiscoveryHotspot}
        onBannerHotspot={handleBannerHotspot}
        chestCoins={Math.max(0, Math.round(balance))}
        chestChildren={
          chestOpen ? (
            <CoinChest
              balance={balance}
              open
              reducedMotion={reducedMotion}
            />
          ) : undefined
        }
        onSwitch2D={onSwitch2D}
      />

      <FogVignette zIndex={5} />

      <HotspotPlates
        layer={layer}
        profile={profile}
        inventory={inventory}
        mixers={mixers}
        mixes={mixes}
        market={marketQuery.data ?? null}
        notices={noticeCount}
        discoveryCount={discoveryCount}
        finishingIds={clock.finishingIds}
        enabled
        inert={layersOpen}
        levelUpLevel={levelUp?.level ?? null}
        bannerUpdating={profileQuery.isFetching}
        onAction={handleHotspotAction}
        onGroupKeyDown={hotkeys.onGroupKeyDown}
        onGroupFocus={hotkeys.onGroupFocus}
        groupRef={groupRef}
        reveal={{ hoveredId, onPlateHover: setPlateHovered }}
      />

      {/* Cursor drag/drop (FE-3b/FE-3c): grab chips over containers + ready
          results, drop-zone rings and the ghost. Hidden outside the 3D hub pose
          (layer/dialog open, paused/hidden) so overlays, plates and 2D stay
          untouched. */}
      <DragLayer
        layer={layer}
        paused={paused}
        reducedMotion={reducedMotion}
        inventory={inventory}
        market={marketQuery.data ?? null}
        mixers={mixers}
        mixes={mixes}
      />

      <PickArc />

      <div
        data-slot="hub-hud"
        inert={dialogOpen || layer.kind === "notices"}
        className="absolute top-0 right-0 z-30 flex items-center gap-2 p-2 sm:p-3"
      >
        <NoticesButton
          events={robotEventsQuery.data?.events}
          onOpen={() => openLayer({ kind: "notices", invoker: "notices" })}
        />
        <PlayerMenu
          mode="3d"
          pendingNotices={noticeCount}
          onOpenHelp={() => setHelpOpen(true)}
          onToggleMode={onSwitch2D}
        />
      </div>

      {/* No station menus in 3D: station layers are world close-ups
          (`WorldCloseUps`). `LayerStack` hosts only the modal layers. */}
      {modalLayerOpen ? (
        <LayerStack
          layer={layer}
          viewport={viewport}
          profile={profile}
          inventory={inventory}
          mixers={mixers}
          mixes={mixes}
          notices={noticeCount}
          onClose={closeLayer}
          onOpenUpgrade={openUpgrade}
          onOpenChest={openChest}
          onOpenHelp={() => setHelpOpen(true)}
          canDismiss={cue.canDismiss}
          onDismissed={cue.onDismissed}
          onSwitch2D={onSwitch2D}
        />
      ) : null}

      <WorldCloseUps
        layer={layer}
        profile={profile}
        inventory={inventory}
        mixers={mixers}
        mixes={mixes}
        market={marketQuery.data ?? null}
        discoveryEntries={discoveryEntries}
        onClose={closeLayer}
        onOpenUpgrade={openUpgrade}
        onOpenMarket={openMarketSell}
        onGoMixer={openGoMixer}
        onOpenHelp={() => setHelpOpen(true)}
        onSwitch2D={onSwitch2D}
        onOpenChest={openChest}
        onOpenInventory={openInventory}
      />

      <UpgradeDialog
        open={upgradeTarget !== null && upgradeOffer !== null}
        onOpenChange={(open) => {
          if (!open) setUpgradeTarget(null)
        }}
        offer={upgradeOffer}
        onOpenChest={() => {
          setUpgradeTarget(null)
          openChest()
        }}
      />

      <HelpSheet open={helpOpen} onOpenChange={setHelpOpen} mode="3d" />
    </div>
  )
}

export default HubShell
