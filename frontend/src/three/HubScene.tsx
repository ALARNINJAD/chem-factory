/**
 * HubScene — the Direction A "Alchemist's Workbench" scene graph (design 04
 * §7.1–7.2, §9, §10, FE-2f). Rendered **inside** the R3F `<Canvas>` created by
 * `GameCanvas` (FE-2g); this module never creates a Canvas, never fetches and
 * never decides game state.
 *
 * Assembly:
 * - `<CameraRig pose={hubPoseForLayer(layer)} …>` (damping, parallax in hub
 *   pose only, cut under reduced motion, responsive viewport framing).
 * - `<Room>` (shell + lanterns), `<Decor>`, `<ShelfBank position=SHELF_BANK.groupPosition>`.
 * - 4 × `<MixerStation>` from the injected `mixers` / `mixes` data: selected
 *   from the layer, `finishing` from an explicit override or the server clock,
 *   ready results as `<Container>` (named) or the mystery orb (unnamed).
 * - `<MarketStall>` (data cues from `market`), `<DiscoveryBoard>` (subscribes
 *   to the discoveries cache unless `discoveryEntries` is passed),
 *   `<WallBanner>`, `<Chest open={layer.kind === 'chest'}>` (+ `chestChildren`
 *   at `CHEST_COIN_ORIGIN`), blob shadows, `<RobotTrack>`, `<Robot>`.
 * - `children` render last in scene space (drop-zone rings / labels, FE-3c).
 *
 * Layer → pose (`hubPoseForLayer`, pure + unit-tested): none → hub · mixer slot
 * → mixer-n · inventory section 1/2/3/4+ → shelf-1/2/3/4 · market → market ·
 * discoveries → discoveries · chest → chest · player → banner (= hub frame) ·
 * notices → notices · name → the invoker station pose (upgrade dialogs sit on
 * top of the station layer and keep its pose). Unknown values fall back to hub.
 *
 * Data props are plain query results (raw or normalized wire types — the
 * normalized `*_list: []` variants are assignable), so HubScene is pure and
 * testable with fixtures. No `@react-three/rapier` import here or below: coin
 * physics stays in the lazy FE-3e island passed through `chestChildren`.
 */
import type { ReactNode } from "react"

import type {
  InventoryExport,
  MarketExport,
  Mix,
  MixerSlot,
  MixerState,
  MixersResponse,
  MixesResponse,
  SlotItem,
} from "@/api/types"
import { remainingMs, serverNow } from "@/lib/clock"
import type { DiscoveryEntry } from "@/lib/discoveries"
import type { Layer } from "@/stores/game.store"
import { CameraRig } from "./CameraRig"
import {
  CHEST,
  DISCOVERY_BOARD,
  MARKET_STALL,
  SHELF_BANK,
  getMixerSlot,
  isHotspotId,
} from "./anchors"
import type { CameraPoseId, CameraViewport } from "./cameraPoses"
import { isMixerSlot } from "./hearthLayout"
import { BLOB_SHADOW_Y, BlobShadow } from "./props/BlobShadow"
import { Chest } from "./props/Chest"
import { Container } from "./props/Container"
import { Decor } from "./props/Decor"
import { DiscoveryBoard } from "./props/DiscoveryBoard"
import { MarketStall } from "./props/MarketStall"
import { MixerStation, type MixerResultInfo } from "./props/MixerStation"
import { Robot } from "./props/Robot"
import { RobotTrack } from "./props/RobotTrack"
import { Room } from "./props/Room"
import { ShelfBank } from "./props/ShelfBank"
import { WallBanner } from "./props/WallBanner"

// ── Constants ────────────────────────────────────────────────────────────────

/** The four mixer slots in unlock order. */
export const HUB_MIXER_SLOTS = [
  1, 2, 3, 4,
] as const satisfies readonly MixerSlot[]

/** Ready-result `<Container>` edge floating above the cauldron rim (world units). */
export const READY_RESULT_SIZE = 0.5

/** Starter shelf layout when no inventory payload has arrived yet. */
export const DEFAULT_SHELF_TOTAL = 10
export const DEFAULT_NEXT_SHELF_COST = 300

const EMPTY_SLOTS: readonly SlotItem[] = []

// ── Pure helpers (unit-tested) ───────────────────────────────────────────────

/**
 * Camera pose id for the active layer (design 04 §7.1–7.2, FE-2b notes):
 * none → hub; mixer → mixer-n; inventory section 1/2/3/4+ → shelf-1/2/3/4;
 * market → market; discoveries → discoveries; chest → chest; player → banner
 * (hub framing); notices → notices; name → the invoking station pose (so
 * upgrades / naming keep the station framed). Unknown values → hub.
 */
export function hubPoseForLayer(layer: Layer): CameraPoseId {
  switch (layer.kind) {
    case "none":
      return "hub"
    case "mixer":
      return getMixerSlot(layer.slot).hotspotId
    case "inventory": {
      const section = Number.isFinite(layer.section)
        ? Math.floor(layer.section)
        : 1
      if (section <= 1) return "shelf-1"
      if (section === 2) return "shelf-2"
      if (section === 3) return "shelf-3"
      return "shelf-4"
    }
    case "market":
      return "market"
    case "discoveries":
      return "discoveries"
    case "chest":
      return "chest"
    case "player":
      return "banner"
    case "notices":
      return "notices"
    case "name":
      return isHotspotId(layer.invoker) ? layer.invoker : "hub"
    default:
      return "hub"
  }
}

/**
 * Mixer slot highlighted as selected for a layer: the open Mixer card slot,
 * or the mixer that invoked a Naming dialog (`invoker: 'mixer-n'`). `null`
 * for every other layer.
 */
export function selectedMixerSlotForLayer(layer: Layer): MixerSlot | null {
  if (layer.kind === "mixer") return isMixerSlot(layer.slot) ? layer.slot : null
  if (layer.kind === "name" && layer.invoker.startsWith("mixer-")) {
    const slot = Number(layer.invoker.slice("mixer-".length))
    return slot === 1 || slot === 2 || slot === 3 || slot === 4 ? slot : null
  }
  return null
}

/** Server mixer entry for a slot (by `slot` field, positional fallback, else null). */
export function mixerStateForSlot(
  mixers: MixersResponse | null | undefined,
  slot: MixerSlot
): MixerState | null {
  const list = mixers?.mixers ?? []
  return list.find((entry) => entry.slot === slot) ?? list[slot - 1] ?? null
}

/**
 * Resolved `Mix` row behind a mixer's ready `active_mix` (matched by
 * `active_mix.mix_id`), or `null` while idle / mixing / not yet resolved.
 */
export function readyMixForSlot(
  mixers: MixersResponse | null | undefined,
  mixes: MixesResponse | null | undefined,
  slot: MixerSlot
): Mix | null {
  const active = mixerStateForSlot(mixers, slot)?.active_mix
  if (!active || active.status !== "ready") return null
  return (mixes?.mixes ?? []).find((mix) => mix.id === active.mix_id) ?? null
}

/**
 * A ready result is "named" (renders a real `<Container>` + logo decal) only
 * when the mix is not new, has a positive `material_id` and a non-empty name;
 * unnamed / unresolved results keep the mystery orb (`READY · NAME ME`).
 */
export function isNamedMix(mix: Mix | null | undefined): mix is Mix {
  if (!mix) return false
  return (
    mix.is_new !== true &&
    typeof mix.material_id === "number" &&
    Number.isFinite(mix.material_id) &&
    mix.material_id > 0 &&
    typeof mix.material_name === "string" &&
    mix.material_name.trim() !== ""
  )
}

/** `MixerStation` `result` prop for a resolved ready mix (null when unresolved). */
export function mixerResultInfo(
  mix: Mix | null | undefined
): MixerResultInfo | null {
  if (!mix) return null
  return {
    materialName: mix.material_name,
    type: mix.material_type,
    logo: mix.material_logo,
    materialId: mix.material_id,
  }
}

/**
 * §7.5 finishing: server still reports `mixing` but the local server clock has
 * reached `ready_at` (bubbles stop, glow settles, plaque `FINISHING…`).
 * Unparseable `ready_at` is never treated as finishing.
 */
export function isMixerFinishing(
  mixer: MixerState | null | undefined,
  nowMs: number = serverNow()
): boolean {
  const active = mixer?.active_mix
  if (!active || active.status !== "mixing") return false
  if (!Number.isFinite(Date.parse(active.ready_at))) return false
  return remainingMs(active.ready_at, nowMs) <= 0
}

// ── Props ────────────────────────────────────────────────────────────────────

/** Props of {@link HubScene}. All data is injected — HubScene never fetches. */
export interface HubSceneProps {
  /** Active overlay layer: drives camera pose, selection, chest open state. */
  layer: Layer
  /** Reduced motion: camera cuts, no sway / robot travel / bubbles / shimmer. */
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
  /** Explicit per-slot finishing override; omitted → derived via `isMixerFinishing`. */
  finishing?: Partial<Record<MixerSlot, boolean>>

  /** Robot walk active (FE-4l queue sets this while `robot.playingId !== null`). */
  robotPlaying?: boolean
  /** Remount key for `<Robot>` so a new walk restarts from the hatch. */
  robotKey?: number | string
  /** Optional R3F clock start time (seconds) forwarded to `<Robot startedAt>`. */
  robotStartedAt?: number
  /** Playback speed multiplier forwarded to `<Robot speed>` (default 1 → 2.8 s). */
  robotSpeed?: number
  /** Hide the robot regardless of `robotPlaying` (default true → shown). */
  robotVisible?: boolean
  /** Fired once when the robot walk ends (or instantly under reduced motion). */
  onRobotEnd?: () => void

  /** World hotspot callback for interactive shelf bays (forwarded to ShelfBank). */
  onBayHotspot?: (section: number) => void
  /** World click on the chest (forwarded to `<Chest onOpen>`); DOM plates stay primary. */
  onChestOpen?: () => void
  /** Lazy coin island / static heap mounted at `CHEST_COIN_ORIGIN` (FE-3e). */
  chestChildren?: ReactNode
  /** Coin count hint for the open chest (0 = visibly empty; omitted = lit). */
  chestCoins?: number
  /** Discovery board override (tests); omitted → subscribes to the discoveries cache. */
  discoveryEntries?: readonly DiscoveryEntry[]
  /** Explicit selected mixer override; omitted → derived from `layer`. */
  selectedMixerSlot?: MixerSlot | null
  /** Extra scene-space content (drop-zone rings, drag labels — FE-3c). */
  children?: ReactNode
}

// ── Component ────────────────────────────────────────────────────────────────

/**
 * Full Direction A hub scene (without `<Canvas>`). Pure presentation over the
 * injected query data + layer; all interaction lives in DOM plates/overlays
 * and the optional callbacks.
 */
export function HubScene({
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
}: HubSceneProps) {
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
    <group name="hub-scene">
      <CameraRig
        pose={pose}
        reducedMotion={reducedMotion}
        paused={paused}
        dragging={dragging}
        viewport={viewport}
      />

      <Room reducedMotion={reducedMotion} />
      <Decor />

      <ShelfBank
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
        const named = isNamedMix(readyMix)
        const slotFinishing = finishing?.[slot] ?? isMixerFinishing(mixer)
        return (
          <MixerStation
            key={slot}
            slot={slot}
            mixer={mixer}
            reducedMotion={reducedMotion}
            selected={selectedSlot === slot}
            finishing={slotFinishing}
            result={mixerResultInfo(readyMix)}
            resultSlot={
              named ? (
                <Container
                  meta={readyMix}
                  type={readyMix.material_type}
                  materialName={readyMix.material_name}
                  logo={readyMix.material_logo}
                  materialId={readyMix.material_id}
                  size={READY_RESULT_SIZE}
                  showBadges={false}
                />
              ) : undefined
            }
          />
        )
      })}

      <MarketStall
        market={market}
        position={MARKET_STALL.ground}
        reducedMotion={reducedMotion}
        selected={layer.kind === "market"}
      />

      <DiscoveryBoard
        position={DISCOVERY_BOARD.center}
        entries={discoveryEntries}
      />

      <WallBanner reducedMotion={reducedMotion} />

      <Chest
        open={layer.kind === "chest"}
        reducedMotion={reducedMotion}
        coins={chestCoins}
        onOpen={onChestOpen}
      >
        {chestChildren}
      </Chest>

      {/* Flat contact shadows (no shadow maps anywhere, HVR §2). */}
      <BlobShadow
        position={[
          MARKET_STALL.ground[0],
          BLOB_SHADOW_Y + 0.001,
          MARKET_STALL.ground[2] + 0.35,
        ]}
        width={3.0}
        depth={1.7}
      />
      <BlobShadow
        position={[
          CHEST.ground[0],
          BLOB_SHADOW_Y + 0.001,
          CHEST.ground[2] + 0.05,
        ]}
        width={1.5}
        depth={1.1}
      />

      <RobotTrack />
      <Robot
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

export default HubScene
