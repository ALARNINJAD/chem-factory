/**
 * RealMarketStall — the market cart at `MARKET_STALL.ground` (4.2, 0, −2.4),
 * dark-fantasy gothic edition.
 *
 * - `market_stall.glb` (aged burgundy / charcoal linen awning, sombre produce,
 *   blackened walnut + tarnished brass via the runtime dark-fantasy tints).
 * - **BUY display shelf** mounted on the stall front (two stone-and-walnut
 *   tiers, 2 × 5 slots): up to 10 listings from `market.market_list` as real
 *   3D containers (bowl / liquid flask / apothecary jar by `material_type`,
 *   coloured from each listing's logo), each at a stable world anchor from
 *   `marketBuyItemWorldPositions()`.
 * - **SELL side table** next to the stall (world `MARKET_SELL_TABLE`): up to
 *   8 aggregated owned materials (`aggregateSellTray(inventory.slots)`,
 *   favorites first, then name) as real 3D containers on two stepped rows;
 *   anchors from `marketSellItemWorldPositions()` / `marketSellItemTransforms()`.
 * - Stock crates (`crate.glb`, including stacked crates for an expanded
 *   market with `market_slots_total > 10`), embossed coins on the counter and
 *   a warm wash light when the Market layer is open.
 * - `onSelect` adds an invisible 3D hit volume for world-click close-ups.
 */
import { useMemo } from "react"
import * as THREE from "three"

import type { NormalizedMarketExport } from "@/api/endpoints"
import type {
  InventoryExport,
  MarketExport,
  MarketListing,
  SlotItem,
} from "@/api/types"
import { MARKET_STALL, type Vec3 } from "../anchors"
import { FallbackCoin, FallbackCrate, FallbackStall } from "./ProceduralFallbacks"
import { RealContainer } from "./RealContainer"
import { RealModel } from "./RealModel"
import {
  MARKET_BUY_ITEM_SIZE,
  MARKET_BUY_MAX,
  MARKET_BUY_SHELF,
  MARKET_SELL_MAX,
  MARKET_SELL_ITEM_SIZE,
  MARKET_SELL_TABLE,
  aggregateSellTray,
  marketBuyItemBaseLocal,
  marketSellItemTransforms,
} from "./realAnchors"
import {
  MARKET_SELL_HIT_BOX,
  MARKET_STALL_HIT_BOX,
} from "./realHitVolumes"
import { realStallCues } from "./realLayout"
import { sharedRealMaterial } from "./realMaterials"

// ── Local placement (stall-local: origin = ground centre, +Z = customer) ─────

/** Dressing crate poses: `[x, y, z, rotationY, scale]`. */
export const REAL_STALL_CRATES = {
  frontLeftA: [-1.42, 0, 0.74, 0.28, 0.8],
  frontLeftB: [-1.02, 0, 0.9, -0.22, 0.66],
  expandedA: [1.36, 0, 0.62, 0.2, 0.84],
  expandedB: [1.36, 0.378, 0.62, 0.52, 0.8],
} as const satisfies Record<
  string,
  readonly [number, number, number, number, number]
>

/** Coin poses on the counter top (`[x, y, z, rotationY]`, counter top 1.085). */
export const REAL_STALL_COINS: readonly (readonly [number, number, number, number])[] = [
  [0.2, 1.104, 0.46, 0.3],
  [0.3, 1.104, 0.4, -0.55],
  [0.25, 1.136, 0.43, 0.95],
]
const STALL_COIN_SCALE = 0.74

// ── Shared invisible hit material (world-click hotspot) ──────────────────────

let marketHitMaterial: THREE.MeshBasicMaterial | null = null
function getMarketHitMaterial(): THREE.MeshBasicMaterial {
  if (!marketHitMaterial) {
    marketHitMaterial = new THREE.MeshBasicMaterial({
      transparent: true,
      opacity: 0,
      depthWrite: false,
      toneMapped: false,
    })
    marketHitMaterial.name = "real-market-hit"
  }
  return marketHitMaterial
}

/** Counter top height of `market_stall.glb`. */
export const REAL_STALL_COUNTER_TOP_Y = 1.085

// ── Display shelf + SELL table procedural geometry ───────────────────────────

let displayWood: THREE.BufferGeometry | null = null
function getDisplayShelfGeometry(): THREE.BufferGeometry {
  if (displayWood) return displayWood
  // Two plank tiers on the stall front: upper (back) at y 1.40 / z 0.80,
  // lower (front) at y 1.14 / z 0.98; plank thickness 0.05.
  const parts: THREE.BufferGeometry[] = []
  const addBox = (w: number, h: number, d: number, x: number, y: number, z: number) => {
    const g = new THREE.BoxGeometry(w, h, d).toNonIndexed()
    g.translate(x, y, z)
    g.deleteAttribute("uv")
    parts.push(g)
  }
  const top = MARKET_BUY_SHELF.upper
  const front = MARKET_BUY_SHELF.lower
  const plankW = MARKET_BUY_SHELF.plankWidth
  // Upper plank (top surface at upper.surfaceY).
  addBox(plankW, 0.055, MARKET_BUY_SHELF.plankDepth + 0.08, 0, top.surfaceY - 0.0275, top.z)
  // Lower plank (top surface at lower.surfaceY).
  addBox(plankW, 0.055, MARKET_BUY_SHELF.plankDepth + 0.12, 0, front.surfaceY - 0.0275, front.z)
  // End brackets/supports (four vertical posts).
  for (const x of [-1.14, 1.14]) {
    addBox(0.07, front.surfaceY - 0.9, 0.07, x, (front.surfaceY - 0.9) / 2 + 0.9, front.z - 0.02)
    addBox(0.07, top.surfaceY - front.surfaceY + 0.02, 0.07, x, (top.surfaceY + front.surfaceY) / 2, top.z)
    addBox(0.07, 0.06, 0.3, x, top.surfaceY - 0.04, top.z + 0.06)
  }
  // Back riser under the upper plank.
  addBox(plankW - 0.2, top.surfaceY - 1.06, 0.05, 0, (top.surfaceY + 1.06) / 2, top.z - 0.08)
  const merged = parts.length > 0 ? parts : []
  // Merge manually (position + normal only).
  const nonIndexed = merged.map((g) => {
    if (!g.getAttribute("normal")) g.computeVertexNormals()
    return g
  })
  const total = nonIndexed.reduce((sum, g) => sum + (g.getAttribute("position")?.count ?? 0), 0)
  const positions = new Float32Array(total * 3)
  const normals = new Float32Array(total * 3)
  let offset = 0
  for (const g of nonIndexed) {
    const p = g.getAttribute("position")
    const n = g.getAttribute("normal")
    positions.set(p.array as Float32Array, offset * 3)
    normals.set(n.array as Float32Array, offset * 3)
    offset += p.count
  }
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3))
  geometry.setAttribute("normal", new THREE.BufferAttribute(normals, 3))
  geometry.computeBoundingSphere()
  geometry.computeBoundingBox()
  displayWood = geometry
  return geometry
}

// ── Component ────────────────────────────────────────────────────────────────

export interface RealMarketStallProps {
  /** Market export (BUY listings, expanded-market stock crates, layer wash). */
  market?: MarketExport | NormalizedMarketExport | null
  /** Inventory export (SELL tray aggregates owned materials, up to 8). */
  inventory?: InventoryExport | null
  /** World ground position override (default `MARKET_STALL.ground`). */
  position?: Vec3
  /** Accepted for API symmetry: dressing is static (identical when reduced). */
  reducedMotion?: boolean
  /** Market layer open: warm wash light over the stall. */
  selected?: boolean
  /** World-click handler (no-menu interaction layer): open market close-up. */
  onSelect?: () => void
}

function DressingCrate({
  pose,
}: {
  pose: readonly [number, number, number, number, number]
}) {
  const [x, y, z, rotationY, scale] = pose
  return (
    <group position={[x, y, z]} rotation={[0, rotationY, 0]} scale={scale} name="stall-crate">
      <RealModel model="crate" fallback={<FallbackCrate />} name="stall-crate-model" />
    </group>
  )
}

/** Real-3D market stall / cart with BUY display shelf + SELL side table. */
export function RealMarketStall({
  market,
  inventory,
  position,
  selected = false,
  onSelect,
}: RealMarketStallProps) {
  const origin = position ?? MARKET_STALL.ground
  const cues = useMemo(() => realStallCues(market), [market])
  const listings = useMemo<readonly MarketListing[]>(
    () => (market?.market_list ?? []).slice(0, MARKET_BUY_MAX),
    [market]
  )
  const sellItems = useMemo(
    () => aggregateSellTray(inventory?.slots ?? ([] as readonly SlotItem[]), MARKET_SELL_MAX),
    [inventory]
  )
  const sellTransforms = useMemo(
    () => marketSellItemTransforms(sellItems.length),
    [sellItems.length]
  )

  const displayGeometry = useMemo(() => getDisplayShelfGeometry(), [])
  const walnut = sharedRealMaterial("walnut")
  const iron = sharedRealMaterial("iron")
  const stone = sharedRealMaterial("stone")

  // Sell table geometry (procedural, local origin on floor):
  const table = MARKET_SELL_TABLE
  const sellTable = useMemo(
    () => (
      <group
        position={[table.center[0], table.center[1], table.center[2]]}
        rotation={[0, table.rotationY, 0]}
        name="market-sell-table"
      >
        {/* Table top (front row base y = topY). */}
        <mesh position={[0, table.topY - 0.03, 0]} material={walnut} castShadow receiveShadow>
          <boxGeometry args={[table.width, 0.06, table.depth]} />
        </mesh>
        {/* Back riser (back row base y = riserTopY). */}
        <mesh position={[0, table.riserTopY - 0.03, -0.2]} material={walnut} castShadow receiveShadow>
          <boxGeometry args={[table.width, 0.06, 0.32]} />
        </mesh>
        <mesh position={[0, (table.topY + table.riserTopY) / 2 - 0.06, -0.34]} material={walnut} castShadow>
          <boxGeometry args={[table.width, table.riserTopY - table.topY, 0.05]} />
        </mesh>
        {/* Legs + stretcher + iron corner brackets. */}
        {[
          [-0.64, 0.28],
          [0.64, 0.28],
          [-0.64, -0.28],
          [0.64, -0.28],
        ].map(([x, z]) => (
          <mesh key={`${x}:${z}`} position={[x, (table.topY - 0.06) / 2, z]} material={walnut} castShadow>
            <boxGeometry args={[0.075, table.topY - 0.06, 0.075]} />
          </mesh>
        ))}
        <mesh position={[0, 0.18, 0]} material={walnut}>
          <boxGeometry args={[1.24, 0.04, 0.5]} />
        </mesh>
        {[-0.64, 0.64].map((x) => (
          <mesh key={x} position={[x, table.topY - 0.085, 0.27]} material={iron}>
            <boxGeometry args={[0.09, 0.07, 0.09]} />
          </mesh>
        ))}
        {/* Dark cloth runner with a tarnished brass trim. */}
        <mesh position={[0, table.topY + 0.003, table.frontZ]} rotation={[-Math.PI / 2, 0, 0]} material={stone}>
          <planeGeometry args={[table.width - 0.1, 0.26]} />
        </mesh>
      </group>
    ),
    [table, walnut, iron, stone]
  )

  return (
    <>
    <group name="market-stall" position={[origin[0], origin[1], origin[2]]}>
      <RealModel
        model="market_stall"
        fallback={<FallbackStall />}
        name="market-stall-model"
      />

      {/* BUY display shelf mounted on the stall front (two stone/wood tiers). */}
      <mesh geometry={displayGeometry} material={walnut} castShadow receiveShadow name="market-buy-shelf" />

      {/* BUY listings as real 3D vessels (up to 10). */}
      {listings.map((listing, index) => {
        const base = marketBuyItemBaseLocal(index)
        if (!base) return null
        return (
          <RealContainer
            key={`buy-${listing.id}`}
            meta={listing}
            type={listing.material_type}
            materialName={listing.material_name}
            logo={listing.material_logo}
            materialId={listing.material_id}
            size={MARKET_BUY_ITEM_SIZE}
            position={[base.x, base.y, base.z]}
            rotation={[0, index % 2 === 0 ? 0.16 : -0.14, 0]}
            showLabel={false}
            name={`market-buy-item-${index}`}
          />
        )
      })}

      {/* Front-left dressing crates + expanded stock crates. */}
      <DressingCrate pose={REAL_STALL_CRATES.frontLeftA} />
      <DressingCrate pose={REAL_STALL_CRATES.frontLeftB} />
      {cues.expanded ? (
        <>
          <DressingCrate pose={REAL_STALL_CRATES.expandedA} />
          <DressingCrate pose={REAL_STALL_CRATES.expandedB} />
        </>
      ) : null}

      {/* Embossed coins resting on the counter top. */}
      {REAL_STALL_COINS.map(([x, y, z, rotationY], index) => (
        <group
          key={index}
          position={[x, y, z]}
          rotation={[0, rotationY, 0]}
          scale={STALL_COIN_SCALE}
          name="stall-coin"
        >
          <RealModel model="coin" fallback={<FallbackCoin />} name="stall-coin-model" />
        </group>
      ))}

      {/* Warm wash when the market layer is open. */}
      <pointLight
        position={[0, 1.75, 1.7]}
        color="#ffb45e"
        intensity={selected ? 13 : 0}
        distance={7}
        decay={2}
      />

      {onSelect ? (
        <mesh
          position={[
            MARKET_STALL_HIT_BOX.center[0],
            MARKET_STALL_HIT_BOX.center[1],
            MARKET_STALL_HIT_BOX.center[2],
          ]}
          material={getMarketHitMaterial()}
          onClick={(event) => {
            event.stopPropagation()
            onSelect()
          }}
          name="market-stall-hotspot"
        >
          <boxGeometry
            args={[
              MARKET_STALL_HIT_BOX.half[0] * 2,
              MARKET_STALL_HIT_BOX.half[1] * 2,
              MARKET_STALL_HIT_BOX.half[2] * 2,
            ]}
          />
        </mesh>
      ) : null}
    </group>

    {/* World-click hit volume of the SELL side table (table-local frame, so
        the box rotates with the table; gaps the stall box by ≥ 0.26). */}
    {onSelect ? (
      <group
        name="market-sell-hotspot-frame"
        position={[
          table.center[0],
          table.center[1],
          table.center[2],
        ]}
        rotation={[0, table.rotationY, 0]}
      >
        <mesh
          position={[
            MARKET_SELL_HIT_BOX.center[0],
            MARKET_SELL_HIT_BOX.center[1],
            MARKET_SELL_HIT_BOX.center[2],
          ]}
          material={getMarketHitMaterial()}
          onClick={(event) => {
            event.stopPropagation()
            onSelect()
          }}
          name="market-sell-hotspot"
        >
          <boxGeometry
            args={[
              MARKET_SELL_HIT_BOX.half[0] * 2,
              MARKET_SELL_HIT_BOX.half[1] * 2,
              MARKET_SELL_HIT_BOX.half[2] * 2,
            ]}
          />
        </mesh>
      </group>
    ) : null}

    {/* SELL tray: alchemist's side table (world-space transforms). */}
    <group name="market-sell-tray">
      {sellTable}
      {sellItems.map((sell, index) => {
        const transform = sellTransforms[index]
        if (!transform) return null
        return (
          <RealContainer
            key={`sell-${sell.materialId}`}
            meta={sell.item}
            type={sell.item.material_type}
            materialName={sell.item.material_name}
            logo={sell.item.material_logo}
            materialId={sell.materialId}
            size={MARKET_SELL_ITEM_SIZE}
            position={transform.position}
            rotation={[0, transform.rotationY, 0]}
            showLabel={false}
            name={`market-sell-item-${index}`}
          />
        )
      })}
    </group>
    </>
  )
}

export default RealMarketStall
