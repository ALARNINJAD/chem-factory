/**
 * Chest — the money chest at `CHEST.ground` (front-right floor; design 04 §9,
 * C22/C23; HVR §6; AM §2.4).
 *
 * - Closed (rest): `chestClosed` sprite (or a procedural oak + brass chest
 *   whose lid group is hinged at the back edge) — **no number, no coins**.
 * - Open: swaps to `chestOpen`, adds a warm inner point light and a soft
 *   additive `chestGlow` shimmer (≤ 0.8 Hz, static under reduced motion; the
 *   procedural lid swings to −1.9 rad in ≤ 300 ms, snapped under reduced
 *   motion). With `coins === 0` the chest stays visibly empty (dim light, no
 *   shimmer); omitted `coins` shows the lit interior.
 * - Coin bodies / Rapier physics are **not** here: there is no `@react-three/
 *   rapier` import in this file. FE-3e mounts its lazy island or static heap
 *   through `children`, which renders at `CHEST_COIN_ORIGIN` (mouth-local
 *   coordinates; the exported world point is `[3.4, 0.72, 2.6]`). The tray
 *   size `CHEST_TRAY_SIZE` (1.5 × 0.6 × 1.2) and `chestCoinCount(balance)`
 *   (`clamp(round(balance / 25), 0, 28)`) are exported for the same handoff.
 * - `onOpen` (optional) attaches an invisible click plane (stopPropagation) so
 *   a world click can open the chest; DOM hotspot plates remain the primary
 *   control. No text is ever rendered in WebGL (F8).
 */
import { useEffect, useMemo, useRef, type ReactNode } from "react"
import { useFrame } from "@react-three/fiber"
import * as THREE from "three"

import { CHEST, type Vec3 } from "../anchors"
import { dampFactor } from "../cameraPoses"
import { getBoxGeometry, getPlaneGeometry } from "../materials/geometries"
import { PALETTE } from "../materials/palette"
import { useSprite } from "../materials/spriteLoader"
import { getLanternGlowTexture } from "./Lantern"
import { stationBasicMaterial, stationLambertMaterial } from "./Pedestal"

// ── World anchors & layout (exported for FE-3e / tests) ──────────────────────

/** 64×64 chest sprites are drawn on a 1.25 × 1.25 u plane resting on the floor. */
export const CHEST_SPRITE_SIZE = CHEST.width
/** Plane centre height (art bottom sits 0.025 u below the floor line). */
export const CHEST_SPRITE_CENTER_Y = CHEST_SPRITE_SIZE / 2
/** Procedural lid hinge angle when open (UX §4.4: −1.9 rad). */
export const CHEST_LID_OPEN_ANGLE = -1.9
/** Lid damping rate (1/s): ≈ 95 % closed in 0.19 s, ≈ 99 % in 0.29 s. */
export const CHEST_LID_LAMBDA = 16

/**
 * World-space mouth origin where the coin spill / Rapier island mounts
 * (`[x, y, z]`; 0.1 u above the procedural base top). `Chest` renders its
 * `children` at this point inside the chest group (mouth-local coordinates).
 */
export const CHEST_COIN_ORIGIN: Vec3 = Object.freeze([
  CHEST.ground[0],
  0.72,
  CHEST.ground[2],
])

/** Low invisible tray around the chest mouth that keeps coins in the band (HVR §6). */
export const CHEST_TRAY_SIZE = {
  width: 1.5,
  height: 0.6,
  depth: 1.2,
} as const

/** Maximum cosmetic coin bodies (balance-independent, HVR §6). */
export const CHEST_MAX_COINS = 28
/** Balance → cosmetic coin count divisor (HVR §6: `round(balance / 25)`). */
export const CHEST_COIN_DIVISOR = 25

/**
 * Cosmetic coin-body count for a balance: `clamp(round(balance / 25), 0, 28)`.
 * Never equals the balance and never gates a game rule.
 */
export function chestCoinCount(balance: number): number {
  if (!Number.isFinite(balance) || balance <= 0) return 0
  return Math.min(CHEST_MAX_COINS, Math.round(balance / CHEST_COIN_DIVISOR))
}

// ── Shared click plane material ──────────────────────────────────────────────

let chestHitMaterial: THREE.MeshBasicMaterial | null = null

function getChestHitMaterial(): THREE.MeshBasicMaterial {
  if (!chestHitMaterial) {
    chestHitMaterial = new THREE.MeshBasicMaterial({
      transparent: true,
      opacity: 0,
      depthWrite: false,
      toneMapped: false,
    })
    chestHitMaterial.name = "chest-hit"
  }
  return chestHitMaterial
}

// ── Component ────────────────────────────────────────────────────────────────

/** Props of {@link Chest}. */
export interface ChestProps {
  /** Open state (layer `{ kind: 'chest' }`): open sprite + glow + inner light. */
  open?: boolean
  /** Reduced motion: lid snaps, glow shimmer is static. */
  reducedMotion?: boolean
  /** World ground position override (default `CHEST.ground`). */
  position?: Vec3
  /** Optional world-click handler (invisible hit plane). */
  onOpen?: () => void
  /**
   * Coin count hint (`chestCoinCount(balance)`): `0` keeps the open chest
   * empty (dim light, no shimmer); omitted → lit interior. Cosmetic only.
   */
  coins?: number
  /** Coin island / static heap, rendered at `CHEST_COIN_ORIGIN` (mouth-local). */
  children?: ReactNode
}

/**
 * Money chest: closed / open sprite swap (or procedural hinged chest), warm
 * inner light and soft additive glow. No numbers, no text, no physics.
 */
export function Chest({
  open = false,
  reducedMotion = false,
  position,
  onOpen,
  coins,
  children,
}: ChestProps) {
  const closedSprite = useSprite("chestClosed")
  const openSprite = useSprite("chestOpen")
  const glowSprite = useSprite("chestGlow")
  const woodSprite = useSprite("shelfWood")

  const origin = position ?? CHEST.ground
  const spriteTexture = open
    ? (openSprite.texture ?? closedSprite.texture)
    : closedSprite.texture
  const glowTexture = glowSprite.texture ?? getLanternGlowTexture()

  const lidRef = useRef<THREE.Group>(null)
  const lightRef = useRef<THREE.PointLight>(null)
  const glowRef = useRef<THREE.Mesh>(null)

  // Exact coin state: omitted → lit; 0 → empty chest (no shimmer, dim light).
  const hasCoins = coins === undefined || coins !== 0

  const glowMaterial = useMemo(() => {
    if (!glowTexture) return null
    const material = new THREE.MeshBasicMaterial({
      map: glowTexture,
      color: PALETTE.coinHighlight,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
    })
    material.name = "chest-glow"
    return material
  }, [glowTexture])
  useEffect(
    () => () => {
      glowMaterial?.dispose()
    },
    [glowMaterial]
  )

  useFrame((state, delta) => {
    const dt = Math.min(Math.max(Number.isFinite(delta) ? delta : 0, 0), 0.1)

    // Procedural lid: damped swing (≤ 300 ms), instant under reduced motion.
    const lid = lidRef.current
    if (lid) {
      const target = open ? CHEST_LID_OPEN_ANGLE : 0
      if (reducedMotion) {
        lid.rotation.x = target
      } else {
        lid.rotation.x +=
          (target - lid.rotation.x) * dampFactor(CHEST_LID_LAMBDA, dt)
        if (Math.abs(target - lid.rotation.x) < 1e-4) lid.rotation.x = target
      }
    }

    // Warm inner light + soft additive shimmer ≤ 0.8 Hz (static under reduced motion).
    const t = state.clock.elapsedTime
    const wave = Math.sin(t * Math.PI * 2 * 0.8)
    if (lightRef.current) {
      const base = open ? (hasCoins ? 3.2 : 1.1) : 0
      const pulse = reducedMotion || !hasCoins ? 1 : 0.86 + 0.14 * wave
      lightRef.current.intensity = base * pulse
    }
    const glow = glowRef.current
    if (glow) {
      const material = glow.material as THREE.MeshBasicMaterial
      const shimmer = reducedMotion ? 0.5 : 0.44 + 0.14 * wave
      material.opacity = open && hasCoins ? shimmer : 0
      glow.visible = open && hasCoins
    }
  })

  const woodMaterial = woodSprite.texture
    ? stationLambertMaterial("#ffffff", {
        map: woodSprite.texture,
        emissive: PALETTE.deepWood,
        emissiveIntensity: 0.35,
      })
    : stationLambertMaterial(PALETTE.oakBrown)
  const brassMaterial = stationLambertMaterial(PALETTE.brassGold, {
    emissive: PALETTE.amber,
    emissiveIntensity: 0.3,
  })
  const latchMaterial = stationLambertMaterial(PALETTE.amber)

  return (
    <group name="chest" position={[origin[0], origin[1], origin[2]]}>
      {spriteTexture ? (
        <mesh
          geometry={getPlaneGeometry(CHEST_SPRITE_SIZE, CHEST_SPRITE_SIZE)}
          position={[0, CHEST_SPRITE_CENTER_Y, 0]}
          material={stationBasicMaterial("#ffffff", {
            map: spriteTexture,
            transparent: true,
            alphaTest: 0.5,
          })}
          name="chest-sprite"
        />
      ) : (
        <group name="chest-fallback">
          {/* Base box + brass bands + lock plate. */}
          <mesh
            geometry={getBoxGeometry(CHEST.width, 0.62, CHEST.depth)}
            position={[0, 0.31, 0]}
            material={woodMaterial}
          />
          <mesh
            geometry={getBoxGeometry(0.1, 0.64, CHEST.depth + 0.02)}
            position={[-0.38, 0.32, 0]}
            material={brassMaterial}
          />
          <mesh
            geometry={getBoxGeometry(0.1, 0.64, CHEST.depth + 0.02)}
            position={[0.38, 0.32, 0]}
            material={brassMaterial}
          />
          <mesh
            geometry={getBoxGeometry(0.18, 0.18, 0.04)}
            position={[0, 0.5, CHEST.depth / 2 + 0.02]}
            material={latchMaterial}
          />

          {/* Hinged lid: pivot on the back top edge, opens to −1.9 rad. */}
          <group
            ref={lidRef}
            position={[0, 0.62, -CHEST.depth / 2]}
            name="chest-lid"
          >
            <mesh
              geometry={getBoxGeometry(CHEST.width, 0.34, CHEST.depth)}
              position={[0, 0.17, CHEST.depth / 2]}
              material={woodMaterial}
            />
            <mesh
              geometry={getBoxGeometry(0.1, 0.36, CHEST.depth + 0.02)}
              position={[-0.38, 0.17, CHEST.depth / 2]}
              material={brassMaterial}
            />
            <mesh
              geometry={getBoxGeometry(0.1, 0.36, CHEST.depth + 0.02)}
              position={[0.38, 0.17, CHEST.depth / 2]}
              material={brassMaterial}
            />
            <mesh
              geometry={getBoxGeometry(0.2, 0.12, 0.05)}
              position={[0, 0.05, CHEST.depth + 0.01]}
              material={latchMaterial}
            />
          </group>
        </group>
      )}

      {/* Warm interior light (only meaningful while open). */}
      <pointLight
        ref={lightRef}
        position={[0, 0.9, 0.25]}
        color={PALETTE.coinHighlight}
        intensity={open ? (hasCoins ? 3.2 : 1.1) : 0}
        distance={3.2}
        decay={2}
      />

      {glowMaterial ? (
        <mesh
          ref={glowRef}
          geometry={getPlaneGeometry(1.5, 1.5)}
          material={glowMaterial}
          position={[0, 0.82, 0.3]}
          renderOrder={5}
          visible={open && hasCoins}
          name="chest-glow"
        />
      ) : null}

      {/* Coin island / static heap mount point (FE-3e). */}
      {children ? (
        <group position={[0, CHEST_COIN_ORIGIN[1], 0]} name="chest-coin-origin">
          {children}
        </group>
      ) : null}

      {onOpen ? (
        <mesh
          geometry={getPlaneGeometry(CHEST.width, CHEST.height)}
          position={[0, 0.55, 0.06]}
          material={getChestHitMaterial()}
          onClick={(event) => {
            event.stopPropagation()
            onOpen()
          }}
          name="chest-hotspot"
        />
      ) : null}
    </group>
  )
}
