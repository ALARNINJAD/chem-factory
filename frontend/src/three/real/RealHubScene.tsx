/**
 * RealHubScene — the **dark-fantasy gothic alchemist laboratory** hub rendered
 * with true 3D objects (v2 GLB models + PBR textures + physical glass, ACES
 * lighting, shadow maps, PMREM environment reflections and procedural gothic
 * set dressing).
 *
 * Drop-in replacement for the legacy pixel `HubScene`: identical core props,
 * identical world coordinates for every station, container, result anchor,
 * stall, chest, robot path and wall piece (anchors.ts / hearthLayout.ts /
 * lib/container.ts are the shared single source of truth), so the DOM
 * hotspot plates, drag layer drop zones, chips, camera rig and coin-physics
 * island keep working unchanged.
 *
 * Object-interaction (no-menu) support: `RealCameraRig` flies to tight
 * close-up poses per pose id (`realCameraPoses.ts`, optionally refined via
 * `cameraOverrides`), and world-click callbacks (`onBayHotspot`,
 * `onMixerHotspot`, `onMarketHotspot`, `onDiscoveryHotspot`,
 * `onBannerHotspot`, `onChestOpen`) let the interaction layer open the
 * matching station layer. `mixerWells` feeds the offering-vessel contents.
 * World anchors for DOM object tags are exported from `realAnchors.ts`
 * (`mixerWellAnchor`, `mixerLeverAnchor`, `mixerUpgradeAnchor`,
 * `marketBuyItemWorldPositions`, `marketSellItemWorldPositions`, …) and
 * `mixerResultAnchor` in `hearthLayout.ts`.
 *
 * Rendered inside the R3F `<Canvas>` created by `GameCanvas`; never creates a
 * Canvas, never fetches game data, never imports Rapier (coin physics stays
 * in the lazy island passed through `chestChildren`).
 */
import type { ReactNode } from "react"

import type {
  InventoryExport,
  MarketExport,
  MixerSlot,
  MixersResponse,
  MixesResponse,
  SlotItem,
} from "@/api/types"
import type { DiscoveryEntry } from "@/lib/discoveries"
import type { Layer } from "@/stores/game.store"
import {
  CHEST,
  DISCOVERY_BOARD,
  MARKET_STALL,
  SHELF_BANK,
} from "../anchors"
import type { CameraPoseId, CameraViewport } from "../cameraPoses"
import { RealCameraRig } from "./RealCameraRig"
import type { RealPoseOverrides } from "./realCameraPoses"
import { RealChest } from "./RealChest"
import { RealDiscoveryBoard } from "./RealDiscoveryBoard"
import { RealMarketStall } from "./RealMarketStall"
import {
  RealMixerStation,
  READY_RESULT_SIZE,
  type RealMixerWells,
} from "./RealMixerStation"
import { RealRobot, RealRobotTrack } from "./RealRobot"
import { RealRoom } from "./RealRoom"
import { RealShelfBank } from "./RealShelfBank"
import { RealWallBanner } from "./RealWallBanner"
import {
  DEFAULT_NEXT_SHELF_COST,
  DEFAULT_SHELF_TOTAL,
  HUB_MIXER_SLOTS,
  hubPoseForLayer,
  isMixerFinishing,
  isNamedMix,
  mixerResultInfo,
  mixerStateForSlot,
  readyMixForSlot,
  selectedMixerSlotForLayer,
} from "./realSceneState"

export {
  DEFAULT_NEXT_SHELF_COST,
  DEFAULT_SHELF_TOTAL,
  HUB_MIXER_SLOTS,
  READY_RESULT_SIZE,
  hubPoseForLayer,
  isMixerFinishing,
  isNamedMix,
  mixerResultInfo,
  mixerStateForSlot,
  readyMixForSlot,
  selectedMixerSlotForLayer,
}

const EMPTY_SLOTS: readonly SlotItem[] = []

// ── Props (same contract as the legacy HubScene) ─────────────────────────────

/** Props of {@link RealHubScene}. All data is injected — never fetched. */
export interface RealHubSceneProps {
  /** Active overlay layer: drives camera pose, selection, chest open state. */
  layer: Layer
  /** Reduced motion: camera cuts, no sway / robot travel / bubbles / bob. */
  reducedMotion: boolean
  /** Frameloop paused (hidden tab / covered stage): CameraRig skips updates. */
  paused?: boolean
  /** Layout mode for responsive camera framing (default `desktop`). */
  viewport?: CameraViewport
  /** World drag in progress: pointer parallax is disabled (CameraRig). */
  dragging?: boolean

  /** `GET /api/inventory/export` (raw or normalized). */
  inventory?: InventoryExport | null
  /** `GET /api/market/export` (raw or normalized). */
  market?: MarketExport | null
  /** `GET /api/mixers`. */
  mixers?: MixersResponse | null
  /** `GET /api/mixer` (raw or normalized). */
  mixes?: MixesResponse | null
  /** Explicit per-slot finishing override; omitted → derived via the clock. */
  finishing?: Partial<Record<MixerSlot, boolean>>

  /** Robot walk active. */
  robotPlaying?: boolean
  /** Remount key for the robot so a new walk restarts from the hatch. */
  robotKey?: number | string
  /** Optional R3F clock start time (seconds) for the walk. */
  robotStartedAt?: number
  /** Playback speed multiplier (default 1 → 2.8 s). */
  robotSpeed?: number
  /** Hide the robot regardless of `robotPlaying` (default true → shown). */
  robotVisible?: boolean
  /** Fired once when the robot walk ends (or instantly under reduced motion). */
  onRobotEnd?: () => void

  /** World hotspot callback for interactive shelf bays. */
  onBayHotspot?: (section: number) => void
  /** World click on the chest; DOM plates stay primary. */
  onChestOpen?: () => void
  /** Lazy coin island / static heap mounted at the chest mouth. */
  chestChildren?: ReactNode
  /** Coin count hint for the open chest (0 = visibly empty; omitted = lit). */
  chestCoins?: number
  /** Discovery board override (hero/tests); omitted → subscribes to the cache. */
  discoveryEntries?: readonly DiscoveryEntry[]
  /** Explicit selected mixer override; omitted → derived from `layer`. */
  selectedMixerSlot?: MixerSlot | null
  /** Extra scene-space content (drop-zone rings, drag labels). */
  children?: ReactNode

  // ── Object-interaction layer (no-menu close-up architecture) ───────────────
  /** Offering-vessel contents (ingredient A / B) per owned mixer station. */
  mixerWells?: Partial<Record<MixerSlot, RealMixerWells>>
  /** World click on an owned/locked mixer station (pedestal, cauldron, wells, lever). */
  onMixerHotspot?: (slot: MixerSlot) => void
  /** World click on the market stall / display shelf / SELL table. */
  onMarketHotspot?: () => void
  /** World click on the discovery board. */
  onDiscoveryHotspot?: () => void
  /** World click on the wall banner / sign. */
  onBannerHotspot?: () => void
  /**
   * Optional close-up camera overrides per pose id (the interaction layer may
   * pass refined framing without editing `realCameraPoses.ts`).
   */
  cameraOverrides?: RealPoseOverrides
  /** Camera damping rate (1/s, default 5) — raise for snappier close-up flights. */
  cameraLambda?: number
}

// ── Component ────────────────────────────────────────────────────────────────

/** Full real-3D hub scene (without `<Canvas>`). Pure presentation. */
export function RealHubScene({
  layer,
  reducedMotion,
  paused = false,
  viewport = "desktop",
  dragging = false,
  inventory,
  market,
  mixers,
  mixes,
  finishing,
  robotPlaying = false,
  robotKey,
  robotStartedAt,
  robotSpeed,
  robotVisible = true,
  onRobotEnd,
  onBayHotspot,
  onChestOpen,
  chestChildren,
  chestCoins,
  discoveryEntries,
  selectedMixerSlot,
  children,
  mixerWells,
  onMixerHotspot,
  onMarketHotspot,
  onDiscoveryHotspot,
  onBannerHotspot,
  cameraOverrides,
  cameraLambda,
}: RealHubSceneProps) {
  const pose = hubPoseForLayer(layer)
  const selectedSlot =
    selectedMixerSlot !== undefined
      ? selectedMixerSlot
      : selectedMixerSlotForLayer(layer)

  const slots = inventory?.slots ?? EMPTY_SLOTS
  const slotsTotal = inventory?.slots_total ?? DEFAULT_SHELF_TOTAL
  const nextShelfCost =
    inventory == null ? DEFAULT_NEXT_SHELF_COST : inventory.next_shelf_cost

  return (
    <group name="real-hub-scene">
      <RealCameraRig
        pose={pose as CameraPoseId}
        reducedMotion={reducedMotion}
        paused={paused}
        dragging={dragging}
        viewport={viewport}
        overrides={cameraOverrides}
        lambda={cameraLambda}
      />

      <RealRoom reducedMotion={reducedMotion} />

      <RealShelfBank
        slots={slots}
        slotsTotal={slotsTotal}
        nextShelfCost={nextShelfCost}
        shelvesOwned={inventory?.shelves_owned}
        position={SHELF_BANK.groupPosition}
        onBayHotspot={onBayHotspot}
      />

      {HUB_MIXER_SLOTS.map((slot) => {
        const mixer = mixerStateForSlot(mixers, slot)
        const readyMix = readyMixForSlot(mixers, mixes, slot)
        const slotFinishing = finishing?.[slot] ?? isMixerFinishing(mixer)
        return (
          <RealMixerStation
            key={slot}
            slot={slot}
            mixer={mixer}
            reducedMotion={reducedMotion}
            selected={selectedSlot === slot}
            finishing={slotFinishing}
            result={mixerResultInfo(readyMix)}
            wells={mixerWells?.[slot] ?? null}
            onSelect={
              onMixerHotspot ? () => onMixerHotspot(slot) : undefined
            }
          />
        )
      })}

      <RealMarketStall
        market={market}
        inventory={inventory}
        position={MARKET_STALL.ground}
        reducedMotion={reducedMotion}
        selected={layer.kind === "market"}
        onSelect={onMarketHotspot}
      />

      <RealDiscoveryBoard
        entries={discoveryEntries}
        position={DISCOVERY_BOARD.center}
        onSelect={onDiscoveryHotspot}
      />

      <RealWallBanner
        reducedMotion={reducedMotion}
        onSelect={onBannerHotspot}
      />

      <RealChest
        open={layer.kind === "chest"}
        reducedMotion={reducedMotion}
        coins={chestCoins}
        onOpen={onChestOpen}
      >
        {chestChildren}
      </RealChest>

      <RealRobotTrack />
      <RealRobot
        key={robotKey ?? "robot"}
        playing={robotPlaying}
        reducedMotion={reducedMotion}
        startedAt={robotStartedAt}
        speed={robotSpeed}
        visible={robotVisible}
        onPlayEnd={onRobotEnd}
      />

      {children}
    </group>
  )
}

/** Ground anchor re-export for diagnostics/tests. */
export const REAL_SCENE_ANCHORS = {
  shelves: SHELF_BANK.groupPosition,
  chest: CHEST.ground,
  stall: MARKET_STALL.ground,
  board: DISCOVERY_BOARD.center,
} as const

export default RealHubScene
