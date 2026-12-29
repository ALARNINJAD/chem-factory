/**
 * CoinHeapStatic — non-physics coin heap for the open chest (design 04 §9,
 * HVR §6, UX §4.4; FE-3e).
 *
 * The safe fallback shown whenever the Rapier island must not or cannot run:
 * - reduced motion (HVR §6: "static pre-settled heap"),
 * - Save-Data / missing WebGL2 (capability gate in `CoinChest`),
 * - while the lazy Rapier chunk / WASM initialises (`Suspense` fallback),
 * - after any island failure (`CoinChest` error boundary).
 *
 * It renders inside the R3F scene at the same mouth-local origin as the
 * physics island (`Chest` children mount at `CHEST_COIN_ORIGIN`), as ONE
 * `InstancedMesh` of low-poly brass coins (`getCoinGeometry`: r 0.1, h 0.03,
 * 8 segments) — at most {@link COIN_HEAP_MAX_COINS} (14) instances, one draw
 * call, no physics, no timers, no external assets, no text on the canvas (F8).
 *
 * The layout is a pure, deterministic, seeded function
 * ({@link staticHeapLayout}) so it is unit-testable without WebGL: coins fill
 * a compact pile from the middle of the chest-mouth tray outwards (centre +
 * ring of 6, then 4, 2, 1 on top). `coins` is the cosmetic coin-body count
 * (`coinCountForBalance(balance)`); `0` renders nothing (empty chest).
 *
 * No `@react-three/rapier` / `@dimforge/*` import here: this module is part
 * of the regular hub chunk and the Suspense fallback must never pull physics
 * code into the page.
 */
import { useEffect, useLayoutEffect, useMemo, useRef } from "react"
import * as THREE from "three"

import { COIN_CYLINDER, getCoinGeometry } from "../materials/geometries"
import { PALETTE } from "../materials/palette"
import { mulberry32 } from "../materials/textures"

// ── Constants (exported for tests, docs & tuning) ────────────────────────────

/** HVR §6: the static fallback heap renders ≤ 14 pre-settled coin meshes. */
export const COIN_HEAP_MAX_COINS = 14
/** Default layout seed (same seed → identical heap). */
export const COIN_HEAP_DEFAULT_SEED = 0x51f15e
/** Material name shared by the static heap and the Rapier island coins. */
export const COIN_MATERIAL_NAME = "coin-brass"

/**
 * Centre height of the bottom coin layer: half thickness + 6 mm clearance, so
 * the flat faces rest on the chest-mouth plane (y = 0) like settled physics
 * coins do (`COIN_TRAY_FLOOR_Y` in `CoinChestIsland.tsx`); the 6 mm also
 * absorbs the ±4 mm layer jitter without dipping under the plane.
 */
const HEAP_BASE_Y = COIN_CYLINDER.height / 2 + 0.006
/** Extra height between pile layers (coin thickness 0.03 + visible overlap). */
const HEAP_LAYER_STEP = 0.05
/** Horizontal jitter amplitudes (stay well inside the 1.5 × 1.2 tray). */
const HEAP_JITTER_X = 0.036
const HEAP_JITTER_Z = 0.03
const HEAP_JITTER_Y = 0.008
/** Tilt amplitudes (radians): nearly flat at the base, looser on top. */
const HEAP_BASE_TILT = 0.05
const HEAP_TOP_TILT = 0.16

// ── Pure layout (testable without WebGL) ─────────────────────────────────────

/** One pre-settled static coin: mouth-local position + Euler rotation. */
export interface CoinHeapPose {
  position: [number, number, number]
  rotation: [number, number, number]
}

interface HeapSlot {
  readonly x: number
  readonly z: number
  readonly y: number
  /** Tilt amplitude in radians for this layer. */
  readonly tilt: number
}

/** Fixed pile skeleton, filled from index 0 outwards (14 slots). */
const HEAP_SLOTS: readonly HeapSlot[] = [
  // Layer 0 (7): centre coin then six around it on a slightly wide ellipse.
  { x: 0, z: 0, y: HEAP_BASE_Y, tilt: HEAP_BASE_TILT },
  ...Array.from({ length: 6 }, (_, k) => {
    const angle = (k * Math.PI) / 3
    return {
      x: Math.cos(angle) * 0.3,
      z: Math.sin(angle) * 0.24,
      y: HEAP_BASE_Y,
      tilt: HEAP_BASE_TILT,
    }
  }),
  // Layer 1 (4): rotated 45° against the base ring.
  ...Array.from({ length: 4 }, (_, k) => {
    const angle = Math.PI / 4 + (k * Math.PI) / 2
    return {
      x: Math.cos(angle) * 0.18,
      z: Math.sin(angle) * 0.145,
      y: HEAP_BASE_Y + HEAP_LAYER_STEP,
      tilt: HEAP_TOP_TILT,
    }
  }),
  // Layer 2 (2): pair straddling the centre.
  {
    x: -0.105,
    z: 0,
    y: HEAP_BASE_Y + 2 * HEAP_LAYER_STEP,
    tilt: HEAP_TOP_TILT,
  },
  {
    x: 0.105,
    z: 0,
    y: HEAP_BASE_Y + 2 * HEAP_LAYER_STEP,
    tilt: HEAP_TOP_TILT,
  },
  // Layer 3 (1): crown coin.
  { x: 0, z: 0, y: HEAP_BASE_Y + 3 * HEAP_LAYER_STEP, tilt: HEAP_TOP_TILT },
]

/** Clamp a coin count to the static heap capacity (`0..14`); non-finite → 0. */
export function staticHeapCount(coins: number): number {
  if (!Number.isFinite(coins) || coins <= 0) return 0
  return Math.min(COIN_HEAP_MAX_COINS, Math.floor(coins))
}

/**
 * Pure static heap layout: deterministic poses for `clamp(floor(coins), 0, 14)`
 * pre-settled coins inside the chest-mouth tray (local origin, floor at y = 0).
 * The seeded jitter only nudges position/tilt/yaw — every coin stays inside
 * the tray bounds and the same `(coins, seed)` always yields the same heap.
 */
export function staticHeapLayout(
  coins: number,
  seed: number = COIN_HEAP_DEFAULT_SEED
): CoinHeapPose[] {
  const count = staticHeapCount(coins)
  if (count === 0) return []
  const rand = mulberry32(Number.isFinite(seed) ? seed : COIN_HEAP_DEFAULT_SEED)
  const poses: CoinHeapPose[] = []
  for (let i = 0; i < count; i++) {
    const slot = HEAP_SLOTS[i]
    // Fixed draw order per coin → coin i is identical for every count > i.
    const jx = (rand() - 0.5) * HEAP_JITTER_X
    const jz = (rand() - 0.5) * HEAP_JITTER_Z
    const jy = (rand() - 0.5) * HEAP_JITTER_Y
    const yaw = rand() * Math.PI * 2
    const tiltX = (rand() - 0.5) * 2 * slot.tilt
    const tiltZ = (rand() - 0.5) * 2 * slot.tilt
    poses.push({
      position: [slot.x + jx, slot.y + jy, slot.z + jz],
      rotation: [tiltX, yaw, tiltZ],
    })
  }
  return poses
}

// ── Shared coin look (also used by the Rapier island) ────────────────────────

/**
 * Shared look of every 3D coin: low-poly brass (`#F2B33D`, HVR §6 coin body)
 * with a warm amber lift so the pile still reads inside the open chest under
 * the flat pixel pipeline (F5). One material per mount → one draw call for
 * the whole static heap; callers dispose it on unmount.
 */
export function createCoinMaterial(): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({
    color: PALETTE.brassGold,
    emissive: PALETTE.amber,
    emissiveIntensity: 0.3,
    metalness: 0.35,
    roughness: 0.42,
    flatShading: true,
    toneMapped: false,
  })
  material.name = COIN_MATERIAL_NAME
  return material
}

// ── Component ────────────────────────────────────────────────────────────────

/** Props of {@link CoinHeapStatic}. Rendered inside an R3F `<Canvas>`. */
export interface CoinHeapStaticProps {
  /** Cosmetic coin count (e.g. `coinCountForBalance(balance)`); clamped to 0..14. */
  coins: number
  /** Deterministic jitter seed (default {@link COIN_HEAP_DEFAULT_SEED}). */
  seed?: number
  /**
   * Accepted for API symmetry with DOM wrappers. R3F groups have no CSS
   * classes, so it is recorded on the group's `userData.className` only.
   */
  className?: string
}

/**
 * Pre-settled static coin heap (≤ 14 instanced low-poly coins) in the chest
 * mouth. Renders `null` for `coins <= 0` (empty chest). No physics, no timers,
 * no animation — safe under reduced motion and as Suspense/ErrorBoundary
 * fallback for the lazy Rapier island.
 */
export function CoinHeapStatic({
  coins,
  seed = COIN_HEAP_DEFAULT_SEED,
  className,
}: CoinHeapStaticProps) {
  const poses = useMemo(() => staticHeapLayout(coins, seed), [coins, seed])
  const meshRef = useRef<THREE.InstancedMesh>(null)
  const material = useMemo(() => createCoinMaterial(), [])

  // Own material → release GPU resources when the heap unmounts.
  useEffect(
    () => () => {
      material.dispose()
    },
    [material]
  )

  // Write instance matrices before paint (instanced meshes start as identity).
  useLayoutEffect(() => {
    const mesh = meshRef.current
    if (!mesh || poses.length === 0) return
    const dummy = new THREE.Object3D()
    for (let i = 0; i < poses.length; i++) {
      const pose = poses[i]
      dummy.position.set(pose.position[0], pose.position[1], pose.position[2])
      dummy.rotation.set(pose.rotation[0], pose.rotation[1], pose.rotation[2])
      dummy.updateMatrix()
      mesh.setMatrixAt(i, dummy.matrix)
    }
    mesh.count = poses.length
    mesh.instanceMatrix.needsUpdate = true
    mesh.computeBoundingSphere()
  }, [poses])

  if (poses.length === 0) return null

  return (
    <group
      name="coin-heap-static"
      userData={{ className: className ?? null, coins: poses.length }}
    >
      <instancedMesh
        ref={meshRef}
        // Shared cached geometry (disposed with the scene geometry cache) +
        // this mount's material; count changes recreate the instanced mesh.
        args={[getCoinGeometry(), material, poses.length]}
        frustumCulled={false}
      />
    </group>
  )
}

export default CoinHeapStatic
