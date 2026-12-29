/**
 * Pure world anchors for the object-interaction layer (DOM object tags,
 * close-up hotspots) on top of the real-3D hub.
 *
 * Every function returns finite, distinct world-space points that match the
 * exact transforms used by the rendered 3D props:
 *
 * - **Mixer stations** — `mixerWellAnchor(slot, 'a' | 'b')` (two offering
 *   vessels flanking the cauldron), `mixerLeverAnchor(slot)` (brass start
 *   lever / rune plinth in front of the pedestal), `mixerUpgradeAnchor(slot)`
 *   (rune tablet beside the pedestal) and `mixerResultAnchor(slot)` (already
 *   in `hearthLayout.ts`).
 * - **Market stall** — `marketBuyItemWorldPositions()` (up to 10 BUY listings
 *   on the two-tier display shelf mounted on the stall front) and
 *   `marketSellItemWorldPositions()` (up to 8 aggregated owned materials on
 *   the alchemist's side table next to the stall), plus
 *   `aggregateSellTray(slots)` for the SELL tray data order.
 *
 * Pure TypeScript (no React / Three / DOM imports).
 */
import type { MixerSlot, SlotItem } from "@/api/types"
import { MARKET_STALL, type Vec3 } from "../anchors"
import { MIXER_STATIONS } from "../hearthLayout"

const round3 = (value: number): number =>
  Math.round(value * 1000) / 1000

// ── Mixer close-up props ─────────────────────────────────────────────────────

/** Maximum number of ingredient wells per cauldron (A / B). */
export type MixerWellSide = "a" | "b"

/** Station-local transforms of the mixer close-up props (scale 1). */
export const MIXER_PROP_LAYOUT = {
  /** Offering vessel A (left of the cauldron), base centre. */
  wellA: { position: [-0.98, 0, 0.36] as const, anchorY: 0.46 },
  /** Offering vessel B (right of the cauldron), base centre. */
  wellB: { position: [0.98, 0, 0.36] as const, anchorY: 0.46 },
  /** Brass start lever on a rune plinth in front of the pedestal. */
  lever: { position: [0, 0, 0.9] as const, anchorY: 0.36 },
  /** Tier-upgrade rune tablet, back-right of the pedestal. */
  upgrade: { position: [0.66, 0, -0.5] as const, anchorY: 0.56 },
  /** Offering vessel rim height / bowl centre. */
  wellTopY: 0.44,
} as const

function stationOffsetToWorld(
  slot: MixerSlot,
  offset: readonly [number, number, number]
): Vec3 {
  const station = MIXER_STATIONS[slot].position
  return [
    round3(station[0] + offset[0]),
    round3(offset[1]),
    round3(station[2] + offset[2]),
  ]
}

/** World anchor (visual centre) of offering vessel A or B beside a cauldron. */
export function mixerWellAnchor(slot: MixerSlot, side: MixerWellSide): Vec3 {
  const layout = side === "a" ? MIXER_PROP_LAYOUT.wellA : MIXER_PROP_LAYOUT.wellB
  return stationOffsetToWorld(slot, [
    layout.position[0],
    layout.anchorY,
    layout.position[2],
  ])
}

/** World anchor of the brass start lever / rune plinth of a station. */
export function mixerLeverAnchor(slot: MixerSlot): Vec3 {
  const layout = MIXER_PROP_LAYOUT.lever
  return stationOffsetToWorld(slot, [layout.position[0], layout.anchorY, layout.position[2]])
}

/** World anchor of the tier-upgrade rune tablet of a station. */
export function mixerUpgradeAnchor(slot: MixerSlot): Vec3 {
  const layout = MIXER_PROP_LAYOUT.upgrade
  return stationOffsetToWorld(slot, [layout.position[0], layout.anchorY, layout.position[2]])
}

/** All close-up prop anchors of one mixer station (world space). */
export function mixerStationAnchors(slot: MixerSlot): {
  readonly station: Vec3
  readonly wellA: Vec3
  readonly wellB: Vec3
  readonly lever: Vec3
  readonly upgrade: Vec3
  readonly result: Vec3
  readonly ring: Vec3
  readonly anchor: Vec3
} {
  const s = MIXER_STATIONS[slot]
  return {
    station: s.position,
    wellA: mixerWellAnchor(slot, "a"),
    wellB: mixerWellAnchor(slot, "b"),
    lever: mixerLeverAnchor(slot),
    upgrade: mixerUpgradeAnchor(slot),
    result: s.resultAnchor,
    ring: s.ringAnchor,
    anchor: s.dropAnchor,
  }
}

// ── Market stall display ─────────────────────────────────────────────────────

/** Maximum BUY listings shown on the stall display shelf. */
export const MARKET_BUY_MAX = 10
/** Maximum aggregated SELL materials shown on the side table. */
export const MARKET_SELL_MAX = 8
/** Vessel reference size (Container `size`) for BUY items. */
export const MARKET_BUY_ITEM_SIZE = 0.36
/** Vessel reference size (Container `size`) for SELL items. */
export const MARKET_SELL_ITEM_SIZE = 0.3

/** Two-tier display shelf mounted on the stall front (stall-local, +Z = customer). */
export const MARKET_BUY_SHELF = {
  cols: 5,
  colSpacing: 0.45,
  /** Upper row (back, closer to the counter): plank top y = 1.40, z = 0.80. */
  upper: { surfaceY: 1.4, z: 0.8 },
  /** Lower row (front, closest to the customer): plank top y = 1.14, z = 0.98. */
  lower: { surfaceY: 1.14, z: 0.98 },
  /** Anchor lift above the vessel base (approx. visual centre). */
  anchorLift: 0.17,
  plankWidth: 2.46,
  plankDepth: 0.2,
} as const

/** Market-local base pose of BUY listing `index` (0–9): upper row first. */
export function marketBuyItemBaseLocal(
  index: number
): { readonly x: number; readonly y: number; readonly z: number } | null {
  if (!Number.isInteger(index) || index < 0 || index >= MARKET_BUY_MAX) return null
  const row = Math.floor(index / MARKET_BUY_SHELF.cols)
  const col = index % MARKET_BUY_SHELF.cols
  const x =
    (col - (MARKET_BUY_SHELF.cols - 1) / 2) * MARKET_BUY_SHELF.colSpacing
  const shelf = row === 0 ? MARKET_BUY_SHELF.upper : MARKET_BUY_SHELF.lower
  return { x: round3(x), y: shelf.surfaceY, z: shelf.z }
}

/** World anchors (visual centre) of up to 10 BUY items on the stall shelf. */
export function marketBuyItemWorldPositions(
  count: number = MARKET_BUY_MAX,
  origin: Vec3 = MARKET_STALL.ground
): Vec3[] {
  const total = Number.isFinite(count)
    ? Math.min(MARKET_BUY_MAX, Math.max(0, Math.floor(count)))
    : MARKET_BUY_MAX
  const points: Vec3[] = []
  for (let i = 0; i < total; i++) {
    const local = marketBuyItemBaseLocal(i)
    if (!local) break
    points.push([
      round3(origin[0] + local.x),
      round3(origin[1] + local.y + MARKET_BUY_SHELF.anchorLift),
      round3(origin[2] + local.z),
    ])
  }
  return points
}

/** Alchemist's SELL side table beside the stall (world transform). */
export const MARKET_SELL_TABLE = {
  center: [2.42, 0, -0.68] as const,
  rotationY: 0.24,
  width: 1.46,
  depth: 0.76,
  /** Front row table top (base of SELL items). */
  topY: 0.74,
  /** Back row riser top. */
  riserTopY: 0.94,
  cols: 4,
  colSpacing: 0.32,
  frontZ: 0.17,
  backZ: -0.17,
  anchorLift: 0.14,
} as const

export interface MarketSellItemTransform {
  /** World base-centre position of the vessel. */
  readonly position: Vec3
  /** World yaw for the vessel. */
  readonly rotationY: number
  /** World anchor (visual centre) for DOM tags. */
  readonly anchor: Vec3
}

function rotateY(
  point: readonly [number, number, number],
  center: readonly [number, number, number],
  angle: number
): readonly [number, number, number] {
  const dx = point[0] - center[0]
  const dz = point[2] - center[2]
  const cos = Math.cos(angle)
  const sin = Math.sin(angle)
  // Three.js rotation +angle about Y: (x, z) → (x cos + z sin, −x sin + z cos)
  return [
    center[0] + dx * cos + dz * sin,
    point[1],
    center[2] - dx * sin + dz * cos,
  ]
}

/**
 * World transforms of up to 8 SELL-tray vessels (index 0–3 front row, 4–7 on
 * the back riser). Positions are distinct and deterministic.
 */
export function marketSellItemTransforms(
  count: number = MARKET_SELL_MAX
): MarketSellItemTransform[] {
  const total = Number.isFinite(count)
    ? Math.min(MARKET_SELL_MAX, Math.max(0, Math.floor(count)))
    : MARKET_SELL_MAX
  const table = MARKET_SELL_TABLE
  const out: MarketSellItemTransform[] = []
  for (let i = 0; i < total; i++) {
    const row = Math.floor(i / table.cols)
    const col = i % table.cols
    const localX = (col - (table.cols - 1) / 2) * table.colSpacing
    const baseY = row === 0 ? table.topY : table.riserTopY
    const localZ = row === 0 ? table.frontZ : table.backZ
    const local: [number, number, number] = [
      table.center[0] + localX,
      baseY,
      table.center[2] + localZ,
    ]
    const world = rotateY(local, table.center, table.rotationY)
    const anchorLocal: [number, number, number] = [
      table.center[0] + localX,
      baseY + table.anchorLift,
      table.center[2] + localZ,
    ]
    const anchor = rotateY(anchorLocal, table.center, table.rotationY)
    const yaw = table.rotationY + (i % 2 === 0 ? 0.18 : -0.16)
    out.push({
      position: [round3(world[0]), round3(world[1]), round3(world[2])],
      rotationY: round3(yaw),
      anchor: [round3(anchor[0]), round3(anchor[1]), round3(anchor[2])],
    })
  }
  return out
}

/** World anchors (visual centres) of up to 8 SELL items on the side table. */
export function marketSellItemWorldPositions(
  count: number = MARKET_SELL_MAX
): Vec3[] {
  return marketSellItemTransforms(count).map((item) => item.anchor)
}

/** One aggregated material row of the SELL tray. */
export interface SellTrayItem {
  readonly materialId: number
  readonly amount: number
  /** Representative slot metadata (logo / type / favorite / name). */
  readonly item: SlotItem
}

/**
 * Aggregates owned inventory slots into SELL-tray rows: one row per
 * `material_id` with summed `amount`, favorites first, then material name
 * (case-insensitive), then lowest `slot_index`; capped at `max` (≤ 8).
 */
export function aggregateSellTray(
  slots: readonly SlotItem[],
  max: number = MARKET_SELL_MAX
): SellTrayItem[] {
  const cap = Number.isFinite(max)
    ? Math.min(MARKET_SELL_MAX, Math.max(0, Math.floor(max)))
    : MARKET_SELL_MAX
  if (cap === 0) return []
  const byMaterial = new Map<
    number,
    { amount: number; item: SlotItem; favorite: boolean; firstSlot: number }
  >()
  for (const slot of slots) {
    if (slot.material_id === null || slot.material_id <= 0) continue
    const amount = Number.isFinite(slot.amount) ? Math.max(0, slot.amount) : 0
    const existing = byMaterial.get(slot.material_id)
    if (existing) {
      existing.amount += amount
      existing.favorite = existing.favorite || slot.favorite === true
      if (slot.slot_index < existing.firstSlot) {
        existing.firstSlot = slot.slot_index
        existing.item = slot
      }
    } else {
      byMaterial.set(slot.material_id, {
        amount,
        item: slot,
        favorite: slot.favorite === true,
        firstSlot: slot.slot_index,
      })
    }
  }
  return [...byMaterial.entries()]
    .map(([materialId, entry]) => ({
      materialId,
      amount: entry.amount,
      favorite: entry.favorite,
      name: (entry.item.material_name ?? "").toLowerCase(),
      firstSlot: entry.firstSlot,
      item: entry.item,
    }))
    .sort((a, b) => {
      if (a.favorite !== b.favorite) return a.favorite ? -1 : 1
      if (a.name !== b.name) return a.name < b.name ? -1 : 1
      return a.firstSlot - b.firstSlot
    })
    .slice(0, cap)
    .map(({ materialId, amount, item, favorite }) => ({
      materialId,
      amount,
      // A material is a favorite when ANY of its slots is starred.
      item: item.favorite === favorite ? item : { ...item, favorite },
    }))
}
