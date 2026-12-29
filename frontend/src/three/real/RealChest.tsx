/**
 * RealChest — the money chest at `CHEST.ground` (3.4, 0, 2.6) built from
 * `chest.glb` (1.30 × 0.81 × 0.85, back-edge hinge at [0, 0.5, −0.4]).
 *
 * - `chest_lid` is the GLB's own hinge-pivoted group: closed at rotation.x 0,
 *   open at −1.82 rad (front lip swings up and back over the hinge), damped
 *   per frame (`REAL_CHEST_LID_LAMBDA`), snapped under `reducedMotion`.
 * - Open → warm interior point light (0.8 Hz gentle pulse) that dims when
 *   `coins === 0` (visibly empty interior; the model's burgundy lining shows).
 * - Coins: FE-3e's `CoinChest` island is mounted inside `children` under a
 *   `chest-coin-origin` group at the legacy mouth height (`CHEST_COIN_ORIGIN`
 *   y = 0.72) and seated into the real cavity by `chest-coin-mouth`
 *   (y = 0.28, uniform scale 0.58): the 1.5 × 1.2 Rapier tray shrinks to
 *   0.87 × 0.70 so coins settle INSIDE the 1.15 × 0.65 cavity and pile up to
 *   the rim instead of hovering at the old sprite height or sliding through
 *   the chest walls.
 * - Optional `onOpen` world click (invisible hit box); DOM plates stay primary.
 */
import { useCallback, useEffect, useMemo, useRef, type ReactNode } from "react"
import { useFrame } from "@react-three/fiber"
import * as THREE from "three"

import { CHEST, type Vec3 } from "../anchors"
import { dampFactor } from "../cameraPoses"
import { FallbackChest } from "./ProceduralFallbacks"
import { RealModel } from "./RealModel"
import { CHEST_HIT_BOX } from "./realHitVolumes"
import {
  CHEST_COIN_ORIGIN_Y,
  REAL_CHEST_LID_LAMBDA,
  REAL_CHEST_LID_OPEN_ANGLE,
  REAL_COIN_SCALE,
  chestLightIntensity,
  chestMouthAlignOffset,
} from "./realLayout"

// ── Shared invisible click material ──────────────────────────────────────────

let chestHitMaterial: THREE.MeshBasicMaterial | null = null
function getChestHitMaterial(): THREE.MeshBasicMaterial {
  if (!chestHitMaterial) {
    chestHitMaterial = new THREE.MeshBasicMaterial({
      transparent: true,
      opacity: 0,
      depthWrite: false,
      toneMapped: false,
    })
    chestHitMaterial.name = "real-chest-hit"
  }
  return chestHitMaterial
}

// ── Component ────────────────────────────────────────────────────────────────

export interface RealChestProps {
  /** Open state (layer `{ kind: 'chest' }`): lid swings, interior light on. */
  open?: boolean
  /** Reduced motion: lid snaps, light pulse is static. */
  reducedMotion?: boolean
  /** World ground position override (default `CHEST.ground`). */
  position?: Vec3
  /** Optional world-click handler (invisible hit box). */
  onOpen?: () => void
  /** Coin count hint: `0` keeps the open chest visibly empty / dim. */
  coins?: number
  /** Coin island / static heap, mounted at the chest mouth. */
  children?: ReactNode
}

/** Real-3D money chest with a hinged lid and warm interior light. */
export function RealChest({
  open = false,
  reducedMotion = false,
  position,
  onOpen,
  coins,
  children,
}: RealChestProps) {
  const origin = position ?? CHEST.ground
  const lidRef = useRef<THREE.Group>(null)
  const lightRef = useRef<THREE.PointLight>(null)
  const hasCoins = coins === undefined || coins !== 0
  const targetLight = chestLightIntensity(open, coins)

  useEffect(
    () => () => {
      lidRef.current = null
    },
    []
  )

  const handleInstance = useCallback((scene: THREE.Object3D | null) => {
    const lid = scene?.getObjectByName("chest_lid")
    lidRef.current = (lid as THREE.Group | undefined) ?? null
  }, [])

  const fallback = useMemo(() => <FallbackChest lidRef={lidRef} />, [])

  useFrame((state, delta) => {
    const dt = Math.min(Math.max(Number.isFinite(delta) ? delta : 0, 0), 0.1)

    // Hinged lid: damped swing (~200 ms), instant under reduced motion.
    const lid = lidRef.current
    if (lid) {
      const target = open ? REAL_CHEST_LID_OPEN_ANGLE : 0
      if (reducedMotion) {
        lid.rotation.x = target
      } else {
        lid.rotation.x += (target - lid.rotation.x) * dampFactor(REAL_CHEST_LID_LAMBDA, dt)
        if (Math.abs(target - lid.rotation.x) < 1e-4) lid.rotation.x = target
      }
    }

    // Warm interior light, gentle 0.8 Hz pulse (static under reduced motion).
    const t = state.clock.elapsedTime
    const wave = Math.sin(t * Math.PI * 2 * 0.8)
    const pulse = reducedMotion || !hasCoins ? 1 : 0.86 + 0.14 * wave
    if (lightRef.current) lightRef.current.intensity = targetLight * pulse
  })

  return (
    <group name="chest" position={[origin[0], origin[1], origin[2]]}>
      <RealModel
        model="chest"
        fallback={fallback}
        onInstance={handleInstance}
        name="chest-model"
      />

      <pointLight
        ref={lightRef}
        position={[0, 0.92, 0.2]}
        color="#ffdc8c"
        intensity={targetLight}
        distance={3.8}
        decay={2}
      />

      {children ? (
        <group position={[0, CHEST_COIN_ORIGIN_Y, 0]} name="chest-coin-origin">
          <group
            position={[0, chestMouthAlignOffset(), 0]}
            scale={REAL_COIN_SCALE}
            name="chest-coin-mouth"
          >
            {children}
          </group>
        </group>
      ) : null}

      {onOpen ? (
        <mesh
          position={[
            CHEST_HIT_BOX.center[0],
            CHEST_HIT_BOX.center[1],
            CHEST_HIT_BOX.center[2],
          ]}
          material={getChestHitMaterial()}
          onClick={(event) => {
            event.stopPropagation()
            onOpen()
          }}
          name="chest-hotspot"
        >
          <boxGeometry
            args={[
              CHEST_HIT_BOX.half[0] * 2,
              CHEST_HIT_BOX.half[1] * 2,
              CHEST_HIT_BOX.half[2] * 2,
            ]}
          />
        </mesh>
      ) : null}
    </group>
  )
}

export default RealChest
