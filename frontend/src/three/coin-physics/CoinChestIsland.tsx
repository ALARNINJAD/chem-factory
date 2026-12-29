/**
 * CoinChestIsland — lazy Rapier coin-spill island for the open chest
 * (design 04 §9, §1 F6, §2 C23, §13.4; HVR §6; FE-3e).
 *
 * PHYSICS BOUNDARY: this is the ONLY module in the app that imports
 * `@react-three/rapier` (and therefore `@dimforge/rapier3d-compat`). It is
 * loaded exclusively through `React.lazy(() => import("./CoinChestIsland"))`
 * in `CoinChest.tsx`, so Rollup emits it as its own chunk that is requested
 * only when an eligible chest is opened. Never import it statically anywhere.
 *
 * Purely cosmetic: no sensors, no collision callbacks, no game logic — the
 * balance lives in `profile.balance` and is shown by the DOM `ChestPlaque`.
 * Coins can never become drag targets or a second wallet (C23).
 *
 * Mounting: `CoinChest` renders this inside `Chest`'s `children`, which
 * `Chest.tsx` places at the chest mouth (`CHEST_COIN_ORIGIN` = [3.4, 0.72,
 * 2.6] in world space, FE-2f). Local origin = chest mouth. The tray floor top
 * is sunken to `COIN_TRAY_FLOOR_Y` (≈ −0.086) so coin bodies — balls of
 * radius ≈ 0.101 drawn as 0.03-thick cylinders — show their flat faces
 * resting on the mouth plane (y ≈ 0), the same plane the static heap uses.
 *
 * Simulation:
 * - `<Physics gravity={[0,-9.81,0]} timeStep={1/30} paused={paused || frozen}>`
 *   with fixed primitive cuboid colliders only (no trimesh): a sunken tray
 *   floor, four low walls around `CHEST_TRAY_SIZE` (1.5 × 1.2, tops 0.30
 *   above the mouth plane — low enough that coins stay in the visible band)
 *   and a high containment lid so no coin can ever bounce out of the tray
 *   and fall through the scene.
 * - `N = chestCoinCount(balance) = clamp(round(balance / 25), 0, 28)` dynamic
 *   coin bodies (0 → renders nothing: empty chest). Each coin is a tiny
 *   low-poly brass cylinder (`getCoinGeometry`: r 0.1, h 0.03, 8 segments)
 *   with an auto `colliders="ball"` collider (radius ≈ 0.101 from the
 *   geometry bounding sphere), restitution 0.35, friction 0.7, linearDamping
 *   0.4, angularDamping 0.6 — coins tumble and settle quickly.
 * - Coins spawn stacked in layers above the mouth with seeded jitter and
 *   seeded launch velocities (pseudo-random outward/upward impulse + spin,
 *   mulberry32 seeded per coin index → the same spill every open).
 * - After 2.6 s of active simulation the island sets `paused` on `<Physics>`
 *   (coins freeze). `paused` from the parent (document hidden) suspends the
 *   simulation and the settle timer. Closing the chest unmounts the island:
 *   `<Physics>` frees the Rapier world and every body/collider; the coin
 *   material is disposed (geometry stays in the shared scene cache).
 *
 * Failure: dynamic-import rejections, WASM init failures and render errors
 * propagate to the ErrorBoundary + Suspense pair in `CoinChest.tsx`, which
 * swaps in `CoinHeapStatic`. This module never touches the DOM or the store.
 */
import { useEffect, useMemo, useRef, useState } from "react"
import { useFrame } from "@react-three/fiber"
import { CuboidCollider, Physics, RigidBody } from "@react-three/rapier"

import { mulberry32 } from "../materials/textures"
import { COIN_CYLINDER, getCoinGeometry } from "../materials/geometries"
import {
  CHEST_MAX_COINS,
  CHEST_TRAY_SIZE,
  chestCoinCount,
} from "../props/Chest"
import { createCoinMaterial } from "./CoinHeapStatic"

// ── Simulation constants (exported for docs & tuning) ────────────────────────

/** Fixed physics step (30 Hz; the accumulator interpolates on 60 fps screens). */
export const COIN_TIME_STEP = 1 / 30
/** Active simulation time before the spill freezes (HVR §6: 2.6 s then freeze). */
export const COIN_SETTLE_SECONDS = 2.6
/** Coin body bounciness (brief: 0.35). */
export const COIN_RESTITUTION = 0.35
/** Coin↔coin and coin↔tray friction (HVR §6: 0.7). */
export const COIN_FRICTION = 0.7
/** Tray bounciness (slightly deader than the coins so they settle). */
export const COIN_TRAY_RESTITUTION = 0.2
/** Linear / angular damping (design 04 §9: 0.4 / 0.6). */
export const COIN_LINEAR_DAMPING = 0.4
export const COIN_ANGULAR_DAMPING = 0.6
/** World gravity (m/s², mouth-local −Y). */
export const COIN_GRAVITY: [number, number, number] = [0, -9.81, 0]
/** Seed of the deterministic spawn/layout sequence. */
export const COIN_SPAWN_SEED = 0x0c01d

/**
 * Auto-ball collider radius Rapier derives from the coin cylinder's bounding
 * sphere (`getColliderArgsFromGeometry(…, "ball")`): hypot(r 0.1, h/2 0.015).
 */
export const COIN_BODY_RADIUS = Math.hypot(
  COIN_CYLINDER.radius,
  COIN_CYLINDER.height / 2
)
/**
 * Tray floor top, mouth-local (y = 0 is `CHEST_COIN_ORIGIN`). A coin body is
 * a ball of radius ≈ 0.101 drawn as a 0.03-thick cylinder, so the floor sits
 * `radius − halfThickness` (≈ 0.086) below the mouth plane: a settled coin
 * then shows its flat face resting exactly on the tray plane (y ≈ 0), the
 * same plane the static heap uses — no floating coins.
 */
export const COIN_TRAY_FLOOR_Y = -(COIN_BODY_RADIUS - COIN_CYLINDER.height / 2)

/** Invisible tray shell around the chest mouth (design 04 §9: low walls). */
export const COIN_TRAY_FLOOR_THICKNESS = 0.06
export const COIN_TRAY_WALL_THICKNESS = 0.06
/**
 * Wall tops stay low (0.30 above the mouth plane) so coins read inside the
 * visible chest band. Tuned with a Node/Rapier 0.19.2 dry run: counts 1–28 at
 * 30 Hz never escape and are nearly still at 2.6 s (max residual < 0.17 m/s).
 */
export const COIN_TRAY_WALL_HEIGHT = 0.3
/** Containment lid: bottom face at 1.15, well above the highest spawn. */
export const COIN_TRAY_CEILING_Y = 1.2
export const COIN_TRAY_CEILING_HALF = 0.05

// ── Pure tray + spawn plan (deterministic; no Rapier types) ──────────────────

/** One fixed cuboid collider of the tray, relative to the chest mouth. */
export interface CoinTrayCollider {
  position: [number, number, number]
  halfExtents: [number, number, number]
}

/**
 * Fixed cuboid colliders forming the coin tray for a `1.5 × 0.6 × 1.2` chest
 * mouth: floor (top face at `COIN_TRAY_FLOOR_Y`), four low walls just inside
 * the `CHEST_TRAY_SIZE` footprint, plus a high containment lid. No trimesh.
 */
export function coinTrayColliders(
  tray: { width: number; height: number; depth: number } = CHEST_TRAY_SIZE
): CoinTrayCollider[] {
  const halfW = tray.width / 2
  const halfD = tray.depth / 2
  const floorHalf = COIN_TRAY_FLOOR_THICKNESS / 2
  const wallHalfT = COIN_TRAY_WALL_THICKNESS / 2
  // Walls rise from the sunken floor to the low wall top (0.30).
  const wallTop = Math.min(COIN_TRAY_WALL_HEIGHT, tray.height)
  const wallHeight = wallTop - COIN_TRAY_FLOOR_Y
  const wallCenterY = (wallTop + COIN_TRAY_FLOOR_Y) / 2
  const wallHalfH = wallHeight / 2
  return [
    // Floor: top face at COIN_TRAY_FLOOR_Y.
    {
      position: [0, COIN_TRAY_FLOOR_Y - floorHalf, 0],
      halfExtents: [halfW, floorHalf, halfD],
    },
    // Low walls (x = ±, z = ±) just inside the tray footprint.
    {
      position: [-(halfW - wallHalfT), wallCenterY, 0],
      halfExtents: [wallHalfT, wallHalfH, halfD],
    },
    {
      position: [halfW - wallHalfT, wallCenterY, 0],
      halfExtents: [wallHalfT, wallHalfH, halfD],
    },
    {
      position: [0, wallCenterY, -(halfD - wallHalfT)],
      halfExtents: [halfW, wallHalfH, wallHalfT],
    },
    {
      position: [0, wallCenterY, halfD - wallHalfT],
      halfExtents: [halfW, wallHalfH, wallHalfT],
    },
    // Containment lid: catches any freak bounce so coins never leave the tray.
    {
      position: [0, COIN_TRAY_CEILING_Y, 0],
      halfExtents: [halfW, COIN_TRAY_CEILING_HALF, halfD],
    },
  ]
}

const TRAY_COLLIDERS: readonly CoinTrayCollider[] = coinTrayColliders()

/** One coin body's initial state at the chest mouth (mouth-local units). */
export interface CoinSpawn {
  position: [number, number, number]
  rotation: [number, number, number]
  /** Seeded launch impulse expressed as an initial velocity (m/s). */
  linearVelocity: [number, number, number]
  /** Seeded spin impulse expressed as angular velocity (rad/s). */
  angularVelocity: [number, number, number]
}

/** Spawn stack: 3 × 3 grid per layer, up to 4 layers for the 28-coin cap. */
const SPAWN_COLS = 3
const SPAWN_ROWS = 3
const SPAWN_PER_LAYER = SPAWN_COLS * SPAWN_ROWS
const SPAWN_SPACING_X = 0.34
const SPAWN_SPACING_Z = 0.25
const SPAWN_BASE_Y = 0.18
const SPAWN_LAYER_STEP = 0.225 // > ball diameter (≈ 0.202): layers start overlap-free
const SPAWN_JITTER_XZ = 0.025
const SPAWN_JITTER_Y = 0.01

/**
 * Deterministic coin spill plan for `clamp(0, floor(coins), 28)` bodies:
 * stacked layers above the mouth inside the tray footprint, each with seeded
 * jitter, a seeded outward/upward launch velocity and tumbling spin. Coin `i`
 * consumes a fixed number of RNG draws, so its pose is identical for every
 * count > i and every open with the same seed.
 */
export function coinSpawnPlan(
  coins: number,
  seed: number = COIN_SPAWN_SEED
): CoinSpawn[] {
  const count = Number.isFinite(coins)
    ? Math.min(CHEST_MAX_COINS, Math.max(0, Math.floor(coins)))
    : 0
  if (count === 0) return []
  const rand = mulberry32(seed)
  const spawns: CoinSpawn[] = []
  for (let i = 0; i < count; i++) {
    const layer = Math.floor(i / SPAWN_PER_LAYER)
    const cell = i % SPAWN_PER_LAYER
    const col = cell % SPAWN_COLS
    const row = Math.floor(cell / SPAWN_COLS)
    const baseX = (col - (SPAWN_COLS - 1) / 2) * SPAWN_SPACING_X
    const baseZ = (row - (SPAWN_ROWS - 1) / 2) * SPAWN_SPACING_Z
    const jx = (rand() - 0.5) * 2 * SPAWN_JITTER_XZ
    const jz = (rand() - 0.5) * 2 * SPAWN_JITTER_XZ
    const jy = (rand() - 0.5) * 2 * SPAWN_JITTER_Y
    const x = baseX + jx
    const z = baseZ + jz
    // Spawn heights are measured from the sunken tray floor.
    const y = COIN_TRAY_FLOOR_Y + SPAWN_BASE_Y + layer * SPAWN_LAYER_STEP + jy

    // Seeded launch: radial push away from the tray centre + a small seed
    // angle + a gentle forward (+z, toward the viewer) spill bias.
    const angle = rand() * Math.PI * 2
    const outX = x * 2 + Math.cos(angle) * 0.2
    const outZ = z * 2 + Math.sin(angle) * 0.2 + 0.1
    // Validated launch speed range (Rapier 0.19.2 dry run, 30 Hz, 2.6 s,
    // counts 1–28): 0 escapes, worst residual speed < 0.17 m/s at freeze.
    const speed = 0.1 + rand() * 0.4
    const lift = 0.3 + rand() * 0.6
    const spin = 4 + rand() * 6
    const tumble = 2 + rand() * 4

    spawns.push({
      position: [x, y, z],
      rotation: [
        (rand() - 0.5) * 0.9,
        rand() * Math.PI * 2,
        (rand() - 0.5) * 0.9,
      ],
      linearVelocity: [outX * speed, lift, outZ * speed],
      angularVelocity: [
        (rand() - 0.5) * 2 * spin,
        (rand() - 0.5) * 2 * tumble,
        (rand() - 0.5) * 2 * spin,
      ],
    })
  }
  return spawns
}

// ── Component ────────────────────────────────────────────────────────────────

/** Props of {@link CoinChestIsland}. */
export interface CoinChestIslandProps {
  /** Live `profile.balance`; only used for the cosmetic count at mount. */
  balance: number
  /** Parent pause (document hidden / chest not top layer). Freezes the spill. */
  paused?: boolean
  /** Reduced motion: never simulate — render nothing (parent shows the heap). */
  reducedMotion?: boolean
  /** Recorded on `userData.className` for debugging/e2e (R3F has no CSS). */
  className?: string
}

/**
 * Lazy Rapier island: up to 28 dynamic coin bodies spilling into the chest
 * tray, frozen after 2.6 s. Default export for `React.lazy`. Mount only via
 * `CoinChest` inside the R3F `<Canvas>`.
 */
export function CoinChestIsland({
  balance,
  paused = false,
  reducedMotion = false,
  className,
}: CoinChestIslandProps) {
  // Cosmetic count is frozen at mount: CoinChest remounts the island
  // (key={coins}) only when the count itself changes while open, so a profile
  // refresh that keeps the count never disturbs a spill in flight.
  const [coins] = useState(() => chestCoinCount(balance))
  const spawns = useMemo(() => coinSpawnPlan(coins), [coins])
  const coinGeometry = getCoinGeometry()
  const coinMaterial = useMemo(() => createCoinMaterial(), [])
  const [frozen, setFrozen] = useState(false)
  const elapsedRef = useRef(0)

  // Own material → free it on close/unmount (geometry is shared + cached).
  useEffect(
    () => () => {
      coinMaterial.dispose()
    },
    [coinMaterial]
  )

  // Cosmetic settle timer: counts active simulation time only, so parent
  // pauses (hidden tab) never eat into the 2.6 s spill window. Once frozen,
  // `<Physics paused>` stops stepping and the coins stay where they settled.
  useFrame((_state, delta) => {
    if (frozen || paused || reducedMotion) return
    const dt = Number.isFinite(delta) ? Math.min(Math.max(delta, 0), 0.5) : 0
    elapsedRef.current += dt
    if (elapsedRef.current >= COIN_SETTLE_SECONDS) setFrozen(true)
  })

  // Empty chest (0 coins) or reduced motion (parent renders CoinHeapStatic).
  if (reducedMotion || coins === 0) return null

  return (
    <group
      name="coin-chest-island"
      userData={{ className: className ?? null, coins }}
    >
      <Physics
        gravity={COIN_GRAVITY}
        timeStep={COIN_TIME_STEP}
        paused={paused || frozen}
        colliders={false}
      >
        {/* Invisible fixed tray: floor + low walls + containment lid (cuboids). */}
        <RigidBody type="fixed" colliders={false} name="coin-tray">
          {TRAY_COLLIDERS.map((collider, index) => (
            <CuboidCollider
              key={index}
              args={collider.halfExtents}
              position={collider.position}
              friction={COIN_FRICTION}
              restitution={COIN_TRAY_RESTITUTION}
            />
          ))}
        </RigidBody>

        {/* Dynamic coin bodies: low-poly brass cylinder + auto ball collider. */}
        {spawns.map((spawn, index) => (
          <RigidBody
            key={index}
            name={`coin-${index}`}
            colliders="ball"
            restitution={COIN_RESTITUTION}
            friction={COIN_FRICTION}
            linearDamping={COIN_LINEAR_DAMPING}
            angularDamping={COIN_ANGULAR_DAMPING}
            position={spawn.position}
            rotation={spawn.rotation}
            linearVelocity={spawn.linearVelocity}
            angularVelocity={spawn.angularVelocity}
          >
            <mesh geometry={coinGeometry} material={coinMaterial} />
          </RigidBody>
        ))}
      </Physics>
    </group>
  )
}

export default CoinChestIsland
