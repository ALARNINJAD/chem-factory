/**
 * RealMixerStation — one of the four mixer stations (M1–M4) in real 3D, dark
 * fantasy gothic alchemist laboratory.
 *
 * Placement matches `hearthLayout.MIXER_STATIONS[slot].position` exactly
 * (M1 −1.4, 0.2 · M2 1.0, 0.2 · M3 −1.9, 1.9 · M4 0.5, 1.9) so the DOM
 * projection, drop zones and result anchors stay aligned.
 *
 * - Locked slot → obsidian `pedestal.glb` + floating tarnished-brass padlock.
 * - Owned slot → `pedestal.glb` (top y = 0.62) + `cauldron.glb`:
 *   blackened-iron body tinted per tier (`cauldronBodyLook`), arcane glowing
 *   brew (`brewLook`), gem studs + emissive rim ring for upper tiers (rainbow
 *   cycles), instanced 3D bubbles while mixing, warm/arcane cauldron light.
 * - Close-up props for the object-interaction layer:
 *     · two offering vessels (well A / well B) flanking the pedestal with
 *       glowing rune basins — pass `wells={{ a, b }}` to show real ingredient
 *       vessels resting inside them;
 *     · a brass start lever on a rune plinth in front of the pedestal
 *       (animates with the mixer state, amber glow);
 *     · a tier-upgrade rune tablet at the back-right (pulsing sigil).
 *   World anchors: `mixerWellAnchor`, `mixerLeverAnchor`, `mixerUpgradeAnchor`
 *   (`realAnchors.ts`) and `mixerResultAnchor` (`hearthLayout.ts`).
 * - States: idle / mixing (bubbles + pulsing glow) / finishing (settles) /
 *   ready (gold/arcane pulse + floating result at `mixerResultAnchor(slot)`:
 *   named → `RealContainer`, unnamed → faceted glass mystery orb).
 * - Selection: brass/arcane floor ring (brighter, pulsing when selected).
 * - `onSelect` adds an invisible 3D hit volume for world-click close-ups.
 */
import { useCallback, useEffect, useMemo, useRef, type ReactNode } from "react"
import { useFrame } from "@react-three/fiber"
import * as THREE from "three"

import type { MaterialType, MixerSlot, MixerState } from "@/api/types"
import type { LogoGrid } from "@/lib/logo"
import { MIXER_DROP_RADIUS, MIXER_STATIONS } from "../hearthLayout"
import { FallbackCauldron, FallbackPedestal } from "./ProceduralFallbacks"
import { ContactShadow } from "./RealDressing"
import { RealContainer } from "./RealContainer"
import { RealModel } from "./RealModel"
import { MIXER_PROP_LAYOUT } from "./realAnchors"
import { hitBoxesFor } from "./realHitVolumes"
import {
  REAL_BREW_SURFACE_Y,
  REAL_BUBBLE_COUNT,
  REAL_BUBBLE_RISE,
  REAL_BUBBLE_SPREAD,
  REAL_MYSTERY_ORB_RADIUS,
  REAL_PEDESTAL_TOP_Y,
  REAL_RESULT_ANCHOR_Y,
  brewLook,
  cauldronBodyLook,
  hash01,
  realMixerVisual,
  resultBaseOffset,
  tierAccentSpec,
} from "./realLayout"
import { getRealGlassMaterial, sharedRealMaterial } from "./realMaterials"

// ── Constants ────────────────────────────────────────────────────────────────

/** Size of a floating named result vessel at `mixerResultAnchor`. */
export const READY_RESULT_SIZE = 0.5
const TAU = Math.PI * 2

/** Result info a resolved ready mix / ingredient can supply. */
export interface RealMixerResultInfo {
  materialName?: string | null
  type?: MaterialType | "" | string | null
  logo?: LogoGrid | null
  materialId?: number | null
}

/** Offering-vessel contents (ingredient A / B) for the close-up props. */
export interface RealMixerWells {
  a?: RealMixerResultInfo | null
  b?: RealMixerResultInfo | null
}

function isNamedResult(result: RealMixerResultInfo | null | undefined): boolean {
  if (!result) return false
  const hasId =
    typeof result.materialId === "number" &&
    Number.isFinite(result.materialId) &&
    result.materialId > 0
  const hasName =
    typeof result.materialName === "string" && result.materialName.trim() !== ""
  return hasId && hasName
}

// ── Shared geometries / materials ────────────────────────────────────────────

let bubbleGeometry: THREE.SphereGeometry | null = null
function getBubbleGeometry(): THREE.SphereGeometry {
  if (!bubbleGeometry) {
    bubbleGeometry = new THREE.SphereGeometry(1, 16, 12)
    bubbleGeometry.name = "real-bubble"
  }
  return bubbleGeometry
}

let gemGeometry: THREE.OctahedronGeometry | null = null
function getGemGeometry(): THREE.OctahedronGeometry {
  if (!gemGeometry) {
    gemGeometry = new THREE.OctahedronGeometry(0.055, 0)
    gemGeometry.name = "real-tier-gem"
  }
  return gemGeometry
}

let orbOuterGeometry: THREE.IcosahedronGeometry | null = null
let orbCoreGeometry: THREE.IcosahedronGeometry | null = null
function getOrbOuterGeometry(): THREE.IcosahedronGeometry {
  if (!orbOuterGeometry) {
    orbOuterGeometry = new THREE.IcosahedronGeometry(REAL_MYSTERY_ORB_RADIUS, 2)
    orbOuterGeometry.name = "real-mystery-orb"
  }
  return orbOuterGeometry
}
function getOrbCoreGeometry(): THREE.IcosahedronGeometry {
  if (!orbCoreGeometry) {
    orbCoreGeometry = new THREE.IcosahedronGeometry(0.12, 1)
    orbCoreGeometry.name = "real-mystery-core"
  }
  return orbCoreGeometry
}

let orbGlassMaterial: THREE.MeshPhysicalMaterial | null = null
function getOrbGlassMaterial(): THREE.MeshPhysicalMaterial {
  if (!orbGlassMaterial) {
    const base = getRealGlassMaterial()
    orbGlassMaterial = base.clone()
    orbGlassMaterial.name = "real_orb_glass"
    orbGlassMaterial.roughness = 0.03
    orbGlassMaterial.ior = 1.32
    orbGlassMaterial.thickness = 0.08
    orbGlassMaterial.opacity = 0.28
    orbGlassMaterial.envMapIntensity = 1.7
  }
  return orbGlassMaterial
}

let invisibleHitMaterial: THREE.MeshBasicMaterial | null = null
function getStationHitMaterial(): THREE.MeshBasicMaterial {
  if (!invisibleHitMaterial) {
    invisibleHitMaterial = new THREE.MeshBasicMaterial({
      transparent: true,
      opacity: 0,
      depthWrite: false,
      toneMapped: false,
    })
    invisibleHitMaterial.name = "real-mixer-hit"
  }
  return invisibleHitMaterial
}

let wellRimGeometry: THREE.TorusGeometry | null = null
function getWellRimGeometry(): THREE.TorusGeometry {
  if (!wellRimGeometry) {
    wellRimGeometry = new THREE.TorusGeometry(0.25, 0.024, 12, 36)
    wellRimGeometry.rotateX(Math.PI / 2)
  }
  return wellRimGeometry
}

let wellBowlGeometry: THREE.LatheGeometry | null = null
function getWellBowlGeometry(): THREE.LatheGeometry {
  if (!wellBowlGeometry) {
    const profile = [
      new THREE.Vector2(0.001, 0.27),
      new THREE.Vector2(0.13, 0.275),
      new THREE.Vector2(0.21, 0.33),
      new THREE.Vector2(0.25, 0.41),
      new THREE.Vector2(0.26, 0.47),
      new THREE.Vector2(0.225, 0.47),
      new THREE.Vector2(0.215, 0.41),
      new THREE.Vector2(0.175, 0.35),
      new THREE.Vector2(0.11, 0.315),
      new THREE.Vector2(0.001, 0.31),
    ]
    wellBowlGeometry = new THREE.LatheGeometry(profile, 24)
    wellBowlGeometry.computeVertexNormals()
  }
  return wellBowlGeometry
}

// ── Locked padlock (real 3D, hovering over the empty pedestal) ───────────────

function LockedPadlock({
  slot,
  reducedMotion,
}: {
  slot: MixerSlot
  reducedMotion: boolean
}) {
  const groupRef = useRef<THREE.Group>(null)
  const brass = sharedRealMaterial("brass")
  const iron = sharedRealMaterial("iron")
  const dark = useMemo(
    () =>
      new THREE.MeshStandardMaterial({
        name: "real-lock-keyhole",
        color: "#0c0a10",
        roughness: 0.6,
        metalness: 0.5,
      }),
    []
  )
  useEffect(() => () => dark.dispose(), [dark])

  useFrame((state) => {
    const group = groupRef.current
    if (!group) return
    if (reducedMotion) {
      group.position.y = 0.96
      group.rotation.y = 0.3
      return
    }
    const t = state.clock.elapsedTime
    group.position.y = 0.96 + Math.sin(t * 1.5 + slot * 1.1) * 0.035
    group.rotation.y = 0.3 + Math.sin(t * 0.75 + slot) * 0.35
  })

  return (
    <group ref={groupRef} position={[0, 0.96, 0]} scale={1.18} name="mixer-lock-3d">
      <mesh material={brass} castShadow>
        <boxGeometry args={[0.34, 0.27, 0.11]} />
      </mesh>
      <mesh position={[0, 0.21, 0]} material={iron} castShadow>
        <torusGeometry args={[0.105, 0.034, 14, 30, Math.PI]} />
      </mesh>
      <mesh position={[0, -0.015, 0.06]} rotation={[Math.PI / 2, 0, 0]} material={dark}>
        <cylinderGeometry args={[0.036, 0.036, 0.02, 18]} />
      </mesh>
      <mesh position={[0, -0.075, 0.06]} material={dark}>
        <boxGeometry args={[0.032, 0.09, 0.02]} />
      </mesh>
    </group>
  )
}

// ── Selection ring (floor torus + additive halo) ─────────────────────────────

function SelectionRing({
  slot,
  selected,
  reducedMotion,
  ringColor,
  ringCycle,
}: {
  slot: MixerSlot
  selected: boolean
  reducedMotion: boolean
  ringColor: string
  ringCycle: readonly string[] | null
}) {
  const torusRef = useRef<THREE.Mesh>(null)
  const glowRef = useRef<THREE.Mesh>(null)
  const torusMaterial = useMemo(
    () =>
      new THREE.MeshStandardMaterial({
        name: "real-selection-ring",
        color: ringColor,
        emissive: ringColor,
        emissiveIntensity: 0.2,
        metalness: 0.88,
        roughness: 0.32,
        transparent: true,
        opacity: 0.9,
      }),
    [ringColor]
  )
  const glowMaterial = useMemo(
    () =>
      new THREE.MeshBasicMaterial({
        name: "real-selection-glow",
        color: ringColor,
        transparent: true,
        opacity: 0.05,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
        toneMapped: false,
      }),
    // Opacity / selection pulse are written every frame in `useFrame`.
    [ringColor]
  )
  useEffect(
    () => () => {
      torusMaterial.dispose()
      glowMaterial.dispose()
    },
    [torusMaterial, glowMaterial]
  )

  useFrame((state) => {
    const t = state.clock.elapsedTime
    const pulse = selected && !reducedMotion ? 0.5 + 0.5 * Math.sin((t * TAU) / 1.6 + slot) : 0
    const torus = torusRef.current?.material as THREE.MeshStandardMaterial | undefined
    const glow = glowRef.current?.material as THREE.MeshBasicMaterial | undefined
    if (torus) {
      torus.emissiveIntensity = selected ? 0.85 + 0.7 * pulse : 0.2
      if (ringCycle && ringCycle.length > 0) {
        const index = reducedMotion
          ? 0
          : Math.floor((t * 1.5 + slot * 0.2) % ringCycle.length)
        const color =
          ringCycle[((index % ringCycle.length) + ringCycle.length) % ringCycle.length]
        torus.color.set(color)
        torus.emissive.set(color)
        glow?.color.set(color)
      }
    }
    if (glow) glow.opacity = selected ? 0.26 + 0.18 * pulse : 0.05
  })

  const radius = (MIXER_DROP_RADIUS + (MIXER_DROP_RADIUS - 0.12)) / 2 - 0.03
  return (
    <group position={[0, 0.04, 0]} name="mixer-selection-ring">
      <mesh ref={torusRef} rotation={[Math.PI / 2, 0, 0]} material={torusMaterial} receiveShadow>
        <torusGeometry args={[radius, 0.022, 12, 64]} />
      </mesh>
      <mesh
        ref={glowRef}
        position={[0, -0.008, 0]}
        rotation={[-Math.PI / 2, 0, 0]}
        material={glowMaterial}
      >
        <ringGeometry args={[radius - 0.1, radius + 0.1, 56]} />
      </mesh>
    </group>
  )
}

// ── Tier accents (gem studs + emissive rim ring) ─────────────────────────────

function TierAccents({
  look,
  reducedMotion,
}: {
  look: ReturnType<typeof realMixerVisual>["look"]
  reducedMotion: boolean
}) {
  const spec = useMemo(() => tierAccentSpec(look), [look])
  const rimRef = useRef<THREE.Mesh>(null)
  const gemMaterial = useMemo(
    () =>
      new THREE.MeshStandardMaterial({
        name: "real-tier-gem",
        color: spec.gemColor,
        emissive: spec.gemColor,
        emissiveIntensity: 0.85,
        metalness: 0.35,
        roughness: 0.2,
      }),
    [spec.gemColor]
  )
  const rimMaterial = useMemo(
    () =>
      new THREE.MeshStandardMaterial({
        name: "real-tier-rim",
        color: spec.ringColor,
        emissive: spec.ringColor,
        emissiveIntensity: 1.4,
        metalness: 0.7,
        roughness: 0.25,
      }),
    [spec.ringColor]
  )
  useEffect(
    () => () => {
      gemMaterial.dispose()
      rimMaterial.dispose()
    },
    [gemMaterial, rimMaterial]
  )

  useFrame((state) => {
    if (!spec.rimRing) return
    const rim = rimRef.current?.material as THREE.MeshStandardMaterial | undefined
    if (!rim) return
    const t = state.clock.elapsedTime
    const cycle = look.ringCycle
    if (cycle && cycle.length > 0) {
      const index = reducedMotion ? 0 : Math.floor((t * 1.6) % cycle.length)
      const color = cycle[((index % cycle.length) + cycle.length) % cycle.length]
      rim.color.set(color)
      rim.emissive.set(color)
    }
    rim.emissiveIntensity = reducedMotion ? 1.4 : 1.25 + 0.4 * Math.sin(t * 2.1)
  })

  if (spec.gems === 0 && !spec.rimRing) return null

  return (
    <group name="mixer-tier-accents">
      {Array.from({ length: spec.gems }, (_, i) => {
        const angle = (i / spec.gems) * TAU + 0.26
        return (
          <mesh
            key={i}
            geometry={getGemGeometry()}
            material={gemMaterial}
            position={[Math.sin(angle) * 0.635, 0.74, Math.cos(angle) * 0.635]}
            rotation={[0, angle, 0]}
            scale={[1, 1.3, 1]}
            castShadow
          />
        )
      })}
      {spec.rimRing ? (
        <mesh
          ref={rimRef}
          position={[0, 1.035, 0]}
          rotation={[Math.PI / 2, 0, 0]}
          material={rimMaterial}
        >
          <torusGeometry args={[0.548, 0.022, 12, 56]} />
        </mesh>
      ) : null}
    </group>
  )
}

// ── Bubbles (instanced real 3D spheres rising off the brew) ──────────────────

interface BubbleSeed {
  phase: number
  x: number
  z: number
  rate: number
  wobblePhase: number
  size: number
}

function makeBubbleSeeds(seed: number, count = REAL_BUBBLE_COUNT): BubbleSeed[] {
  return Array.from({ length: count }, (_, i) => {
    const angle = hash01(seed * 31 + i * 7 + 1) * TAU
    const radius = Math.sqrt(hash01(seed * 17 + i * 11 + 5))
    return {
      phase: (i + hash01(seed + i * 3)) / count,
      x: Math.cos(angle) * radius,
      z: Math.sin(angle) * radius * 0.72,
      rate: 0.42 + hash01(seed * 3 + i) * 0.3,
      wobblePhase: hash01(seed + i * 13) * TAU,
      size: 0.042 + hash01(seed * 7 + i * 5) * 0.034,
    }
  })
}

/** Pure bubble offset (station-local x/z, height above the brew surface). */
export function realBubbleOffset(
  seed: BubbleSeed,
  t: number
): { readonly x: number; readonly y: number; readonly z: number; readonly scale: number } {
  const raw = t * seed.rate + seed.phase
  const u = ((raw % 1) + 1) % 1
  const grow = 0.55 + 0.45 * u
  const wobble = Math.sin(t * 3.2 + seed.wobblePhase) * 0.025 * u
  const envelope = Math.sin(Math.PI * Math.min(1, u * 1.04))
  return {
    x: seed.x * REAL_BUBBLE_SPREAD * grow + wobble,
    y: 0.03 + u * REAL_BUBBLE_RISE,
    z: seed.z * REAL_BUBBLE_SPREAD * grow,
    scale: seed.size * (0.35 + 0.85 * Math.max(0, envelope)),
  }
}

function BrewBubbles({
  slot,
  active,
  reducedMotion,
  fill,
  glow,
}: {
  slot: MixerSlot
  active: boolean
  reducedMotion: boolean
  fill: string
  glow: string
}) {
  const meshRef = useRef<THREE.InstancedMesh>(null)
  const seeds = useMemo(() => makeBubbleSeeds(10 + slot * 7), [slot])
  const material = useMemo(
    () =>
      new THREE.MeshStandardMaterial({
        name: "real-bubble",
        color: fill,
        emissive: glow,
        emissiveIntensity: 2.1,
        roughness: 0.08,
        metalness: 0,
        transparent: true,
        opacity: 0.9,
      }),
    [fill, glow]
  )
  useEffect(() => () => material.dispose(), [material])
  const dummy = useMemo(() => new THREE.Object3D(), [])

  useFrame((state) => {
    const mesh = meshRef.current
    if (!mesh) return
    const running = active && !reducedMotion
    mesh.visible = running
    if (!running) return
    const t = state.clock.elapsedTime
    for (let i = 0; i < seeds.length; i++) {
      const offset = realBubbleOffset(seeds[i], t)
      dummy.position.set(offset.x, REAL_BREW_SURFACE_Y + offset.y, offset.z)
      dummy.scale.setScalar(offset.scale)
      dummy.rotation.set(0, 0, 0)
      dummy.updateMatrix()
      mesh.setMatrixAt(i, dummy.matrix)
    }
    mesh.instanceMatrix.needsUpdate = true
  })

  return (
    <instancedMesh
      ref={meshRef}
      args={[getBubbleGeometry(), material, REAL_BUBBLE_COUNT]}
      frustumCulled={false}
      visible={false}
      name="mixer-bubbles"
    />
  )
}

// ── Mystery result orb (unnamed ready mix) ───────────────────────────────────

const ORB_COLOR = "#b98cff"

function MysteryOrb({ reducedMotion }: { reducedMotion: boolean }) {
  const outerRef = useRef<THREE.Group>(null)
  const coreRef = useRef<THREE.Mesh>(null)
  const lightRef = useRef<THREE.PointLight>(null)
  const coreMaterial = useMemo(
    () =>
      new THREE.MeshStandardMaterial({
        name: "real-mystery-core",
        color: "#f2dfb8",
        emissive: ORB_COLOR,
        emissiveIntensity: 2.2,
        roughness: 0.25,
        metalness: 0.1,
      }),
    []
  )
  useEffect(() => () => coreMaterial.dispose(), [coreMaterial])

  useFrame((state) => {
    const t = state.clock.elapsedTime
    const outer = outerRef.current
    if (outer) {
      outer.rotation.y = reducedMotion ? 0.4 : t * 0.55
      outer.position.y = reducedMotion ? 0 : Math.sin((t * TAU) / 2.4) * 0.04
    }
    const core = coreRef.current
    if (core) {
      core.rotation.y = reducedMotion ? 0 : -t * 1.4
      core.rotation.x = reducedMotion ? 0.3 : t * 0.7
      const material = core.material as THREE.MeshStandardMaterial
      material.emissiveIntensity = reducedMotion
        ? 2.2
        : 1.9 + 0.55 * Math.sin((t * TAU) / 1.6)
    }
    if (lightRef.current) {
      lightRef.current.intensity = reducedMotion
        ? 2.6
        : 2.3 + 0.7 * Math.sin((t * TAU) / 1.6)
    }
  })

  return (
    <group ref={outerRef} name="mixer-mystery-orb">
      <mesh geometry={getOrbOuterGeometry()} material={getOrbGlassMaterial()} renderOrder={3} />
      <mesh ref={coreRef} geometry={getOrbCoreGeometry()} material={coreMaterial} />
      <mesh rotation={[Math.PI / 2.4, 0, 0]} material={coreMaterial}>
        <torusGeometry args={[0.17, 0.012, 8, 36]} />
      </mesh>
      <pointLight ref={lightRef} position={[0, 0.05, 0]} color={ORB_COLOR} intensity={2.6} distance={2} decay={2} />
    </group>
  )
}

// ── Floating result wrapper (bobs + turns gently at the anchor) ──────────────

function ResultFloat({
  reducedMotion,
  children,
}: {
  reducedMotion: boolean
  children: ReactNode
}) {
  const groupRef = useRef<THREE.Group>(null)
  useFrame((state) => {
    const group = groupRef.current
    if (!group) return
    if (reducedMotion) {
      group.position.y = 0
      group.rotation.y = 0.25
      return
    }
    const t = state.clock.elapsedTime
    group.position.y = Math.sin((t * TAU) / 2.3) * 0.04
    group.rotation.y = 0.25 + Math.sin(t * 0.7) * 0.45
  })
  return (
    <group ref={groupRef} name="mixer-result-float">
      {children}
    </group>
  )
}

// ── Offering vessel (well A / well B) ────────────────────────────────────────

function OfferingWell({
  side,
  ringColor,
  reducedMotion,
  content,
}: {
  side: "a" | "b"
  ringColor: string
  reducedMotion: boolean
  content?: RealMixerResultInfo | null
}) {
  const layout = side === "a" ? MIXER_PROP_LAYOUT.wellA : MIXER_PROP_LAYOUT.wellB
  const stone = sharedRealMaterial("stone")
  const iron = sharedRealMaterial("iron")
  const brass = sharedRealMaterial("brass")
  const glowRef = useRef<THREE.Mesh>(null)
  const glowMaterial = useMemo(
    () =>
      new THREE.MeshBasicMaterial({
        name: "real-well-rune-glow",
        color: ringColor,
        transparent: true,
        opacity: 0.5,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
        toneMapped: false,
      }),
    [ringColor]
  )
  useEffect(() => () => glowMaterial.dispose(), [glowMaterial])

  useFrame((state) => {
    const mesh = glowRef.current
    if (!mesh) return
    const material = mesh.material as THREE.MeshBasicMaterial
    const t = state.clock.elapsedTime
    material.opacity = reducedMotion ? 0.45 : 0.36 + 0.16 * Math.sin(t * 1.7 + (side === "a" ? 0 : 1.6))
    material.color.set(ringColor)
  })

  const hasContent = isNamedResult(content)
  const [lx, , lz] = layout.position

  return (
    <group position={[lx, 0, lz]} name={`mixer-well-${side}`}>
      <mesh position={[0, 0.13, 0]} material={stone} castShadow receiveShadow>
        <cylinderGeometry args={[0.15, 0.21, 0.26, 18]} />
      </mesh>
      <mesh position={[0, 0.27, 0]} rotation={[Math.PI / 2, 0, 0]} material={brass}>
        <torusGeometry args={[0.165, 0.018, 10, 28]} />
      </mesh>
      <mesh geometry={getWellBowlGeometry()} material={iron} castShadow receiveShadow />
      <mesh geometry={getWellRimGeometry()} position={[0, 0.472, 0]} material={iron} castShadow />

      {hasContent ? (
        <RealContainer
          meta={{ material_type: content?.type ?? null, material_name: content?.materialName ?? null }}
          type={content?.type ?? null}
          materialName={content?.materialName}
          logo={content?.logo ?? null}
          materialId={content?.materialId ?? 0}
          size={0.21}
          position={[0, 0.3, 0]}
          showLabel={false}
        />
      ) : (
        <>
          <mesh ref={glowRef} position={[0, 0.335, 0]} rotation={[-Math.PI / 2, 0, 0]} material={glowMaterial}>
            <circleGeometry args={[0.155, 28]} />
          </mesh>
          <mesh position={[0, 0.338, 0]} rotation={[-Math.PI / 2, 0, 0]} material={glowMaterial}>
            <ringGeometry args={[0.1, 0.125, 24]} />
          </mesh>
        </>
      )}
    </group>
  )
}

// ── Brass start lever on a rune plinth ───────────────────────────────────────

function MixerLever({
  state,
  reducedMotion,
}: {
  state: ReturnType<typeof realMixerVisual>["state"]
  reducedMotion: boolean
}) {
  const armRef = useRef<THREE.Group>(null)
  const knobRef = useRef<THREE.Mesh>(null)
  const [lx, , lz] = MIXER_PROP_LAYOUT.lever.position
  const stone = sharedRealMaterial("stone")
  const iron = sharedRealMaterial("iron")
  const brass = sharedRealMaterial("brass")
  const knobMaterial = useMemo(
    () =>
      new THREE.MeshStandardMaterial({
        name: "real-lever-knob",
        color: "#ffb04a",
        emissive: "#ff7a1f",
        emissiveIntensity: 1.6,
        roughness: 0.24,
        metalness: 0.4,
      }),
    []
  )
  useEffect(() => () => knobMaterial.dispose(), [knobMaterial])

  const targetTilt = state === "mixing" || state === "finishing" ? 0.55 : -0.5
  const active = state === "mixing" || state === "ready"

  useFrame((frameState, delta) => {
    const dt = Math.min(Math.max(Number.isFinite(delta) ? delta : 0, 0), 0.1)
    const arm = armRef.current
    if (arm) {
      arm.rotation.x = reducedMotion
        ? targetTilt
        : arm.rotation.x + (targetTilt - arm.rotation.x) * (1 - Math.exp(-8 * dt))
    }
    const knob = knobRef.current
    if (knob) {
      const t = frameState.clock.elapsedTime
      const material = knob.material as THREE.MeshStandardMaterial
      material.emissiveIntensity = reducedMotion
        ? active
          ? 1.9
          : 0.7
        : (active ? 1.6 : 0.6) +
          (active ? 0.7 : 0.2) * Math.sin(t * (state === "mixing" ? 4.2 : 2.4))
    }
  })

  return (
    <group position={[lx, 0, lz]} name="mixer-lever">
      {/* Rune plinth. */}
      <mesh position={[0, 0.095, 0]} material={stone} castShadow receiveShadow>
        <boxGeometry args={[0.42, 0.19, 0.3]} />
      </mesh>
      <mesh position={[0, 0.2, 0.02]} material={iron} castShadow>
        <boxGeometry args={[0.34, 0.035, 0.24]} />
      </mesh>
      {/* Pivot block + lever arm with a glowing ember knob. */}
      <mesh position={[0, 0.25, 0]} rotation={[0, 0, Math.PI / 2]} material={brass}>
        <cylinderGeometry args={[0.05, 0.05, 0.16, 16]} />
      </mesh>
      <group ref={armRef} position={[0, 0.25, 0]} rotation={[-0.5, 0, 0]}>
        <mesh position={[0, 0.14, 0]} material={brass} castShadow>
          <cylinderGeometry args={[0.022, 0.03, 0.32, 12]} />
        </mesh>
        <mesh ref={knobRef} position={[0, 0.32, 0]} material={knobMaterial} castShadow>
          <sphereGeometry args={[0.062, 18, 14]} />
        </mesh>
      </group>
    </group>
  )
}

// ── Tier-upgrade rune tablet ─────────────────────────────────────────────────

function UpgradeRune({
  ringColor,
  reducedMotion,
}: {
  ringColor: string
  reducedMotion: boolean
}) {
  const [lx, , lz] = MIXER_PROP_LAYOUT.upgrade.position
  const stone = sharedRealMaterial("stone")
  const brass = sharedRealMaterial("brass")
  const runeRef = useRef<THREE.Mesh>(null)
  const runeMaterial = useMemo(
    () =>
      new THREE.MeshBasicMaterial({
        name: "real-upgrade-rune",
        color: ringColor,
        transparent: true,
        opacity: 0.75,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
        toneMapped: false,
      }),
    [ringColor]
  )
  useEffect(() => () => runeMaterial.dispose(), [runeMaterial])

  useFrame((state) => {
    const mesh = runeRef.current
    if (!mesh) return
    const t = state.clock.elapsedTime
    const material = mesh.material as THREE.MeshBasicMaterial
    material.color.set(ringColor)
    material.opacity = reducedMotion ? 0.7 : 0.55 + 0.25 * Math.sin(t * 2.1)
    mesh.rotation.z = reducedMotion ? 0 : Math.sin(t * 0.8) * 0.15
  })

  return (
    <group position={[lx, 0, lz]} rotation={[0.08, -0.2, 0]} name="mixer-upgrade-rune">
      <mesh position={[0, 0.29, 0]} material={stone} castShadow receiveShadow>
        <boxGeometry args={[0.34, 0.58, 0.13]} />
      </mesh>
      <mesh position={[0, 0.6, 0]} material={stone} castShadow>
        <coneGeometry args={[0.22, 0.16, 4]} />
      </mesh>
      <mesh position={[0, 0.14, 0.02]} material={stone} castShadow>
        <boxGeometry args={[0.44, 0.14, 0.24]} />
      </mesh>
      <mesh position={[0, 0.5, 0.07]} rotation={[Math.PI / 2, 0, 0]} material={brass}>
        <torusGeometry args={[0.055, 0.014, 8, 20]} />
      </mesh>
      <mesh ref={runeRef} position={[0, 0.38, 0.07]} material={runeMaterial}>
        <ringGeometry args={[0.075, 0.105, 24]} />
      </mesh>
      <mesh position={[0, 0.38, 0.07]} rotation={[0, 0, Math.PI / 4]} material={runeMaterial}>
        <planeGeometry args={[0.085, 0.085]} />
      </mesh>
    </group>
  )
}

// ── Station ──────────────────────────────────────────────────────────────────

export interface RealMixerStationProps {
  /** Mixer slot 1..4. */
  slot: MixerSlot
  /** Server mixer entry for this slot (`null`/absent → starter fallback). */
  mixer?: MixerState | null
  /** Freezes bubbles, pulses, bobbing and flicker. */
  reducedMotion?: boolean
  /** Selected mixer: brighter, pulsing brass/arcane floor ring. */
  selected?: boolean
  /** §7.5 finishing: brew settles, bubbles stop. */
  finishing?: boolean
  /** Ready-result details (named → RealContainer, else mystery orb). */
  result?: RealMixerResultInfo | null
  /** Optional ready-result override rendered at `mixerResultAnchor(slot)`. */
  resultSlot?: ReactNode
  /** Offering-vessel contents (ingredient A / B) for owned mixers. */
  wells?: RealMixerWells | null
  /** World-click handler (no-menu interaction layer): select / open close-up. */
  onSelect?: () => void
}

/** One real-3D mixer station (locked pedestal or owned cauldron). */
export function RealMixerStation({
  slot,
  mixer,
  reducedMotion = false,
  selected = false,
  finishing = false,
  result = null,
  resultSlot,
  wells = null,
  onSelect,
}: RealMixerStationProps) {
  const visual = useMemo(
    () => realMixerVisual(mixer, slot, { finishing, result }),
    [mixer, slot, finishing, result]
  )
  const look = visual.look
  const state = visual.state
  const owned = visual.owned
  const brew = useMemo(() => brewLook(state, look), [state, look])
  const bodyLook = useMemo(() => cauldronBodyLook(look), [look])

  const stationPos = MIXER_STATIONS[slot].position
  const root: [number, number, number] = [stationPos[0], stationPos[1], stationPos[2]]
  // Tight, non-overlapping world-click hit volume (station-local box, see
  // `realHitVolumes.ts`): wraps pedestal + cauldron only.
  const mixerHit = hitBoxesFor(`mixer-${slot}`)[0]
  // Station-local offset of `mixerResultAnchor(slot)` (= [x, 2.2, z] world,
  // the point the DOM drag chip for a ready result projects from). The
  // station root already sits at [x, 0, z], so the local offset is [0, 2.2, 0].
  const resultAnchor: [number, number, number] = [0, REAL_RESULT_ANCHOR_Y, 0]

  const lightRef = useRef<THREE.PointLight>(null)
  const brewMaterialRef = useRef<THREE.MeshStandardMaterial | null>(null)
  const ownedRef = useRef<THREE.Material[]>([])

  useEffect(
    () => () => {
      for (const material of ownedRef.current) {
        try {
          material.dispose()
        } catch {
          // ignore
        }
      }
      ownedRef.current = []
    },
    []
  )

  // Cauldron instance: tier body tint + brew material (cloned per instance).
  const handleCauldronInstance = useCallback(
    (scene: THREE.Object3D | null) => {
      for (const material of ownedRef.current) {
        try {
          material.dispose()
        } catch {
          // ignore
        }
      }
      ownedRef.current = []
      brewMaterialRef.current = null
      if (!scene) return
      scene.traverse((object) => {
        const mesh = object as THREE.Mesh
        if (!mesh.isMesh || Array.isArray(mesh.material) || !mesh.material) return
        const material = mesh.material as THREE.MeshStandardMaterial
        if (material.name === "real_iron") {
          const clone = material.clone() as THREE.MeshStandardMaterial
          clone.color.set(bodyLook.color)
          clone.metalness = bodyLook.metalness
          clone.roughness = bodyLook.roughness
          mesh.material = clone
          mesh.castShadow = true
          ownedRef.current.push(clone)
        } else if (material.name === "brew_surface") {
          const clone = material.clone() as THREE.MeshStandardMaterial
          clone.color.set(brew.color)
          clone.emissive.set(brew.emissive)
          clone.emissiveIntensity = brew.emissiveIntensity
          clone.roughness = 0.14
          clone.metalness = 0
          mesh.material = clone
          mesh.castShadow = false
          mesh.receiveShadow = false
          brewMaterialRef.current = clone
          ownedRef.current.push(clone)
        } else if (material.name === "real_brass") {
          mesh.castShadow = true
        }
      })
    },
    [bodyLook.color, bodyLook.metalness, bodyLook.roughness, brew.color, brew.emissive, brew.emissiveIntensity]
  )

  useFrame((frameState) => {
    const t = frameState.clock.elapsedTime
    const light = lightRef.current
    if (light) {
      let intensity = brew.lightIntensity
      if (!reducedMotion) {
        if (state === "mixing") {
          intensity *= 0.84 + 0.16 * Math.sin((t * TAU) / 0.9 + slot)
        } else if (state === "ready") {
          intensity *= 0.84 + 0.16 * Math.sin((t * TAU) / 1.6 + slot * 0.5)
        }
      }
      light.intensity = owned ? intensity : 0
      light.color.set(brew.lightColor)
    }
    const brewMaterial = brewMaterialRef.current
    if (brewMaterial) {
      let pulse = 1
      if (!reducedMotion) {
        if (state === "mixing") {
          pulse = 0.86 + 0.24 * Math.sin((t * TAU) / 0.9 + slot * 0.7)
        } else if (state === "ready") {
          pulse = 0.88 + 0.3 * Math.sin((t * TAU) / 1.6 + slot * 0.4)
        }
      }
      brewMaterial.emissiveIntensity = brew.emissiveIntensity * pulse
    }
  })

  const ringColor =
    look.ring ?? look.ringCycle?.[0] ?? look.body[0] ?? "#f2b33d"

  // Ready-result content ------------------------------------------------------
  let readyContent: ReactNode = null
  if (owned && state === "ready") {
    if (resultSlot !== undefined && resultSlot !== null) {
      readyContent = resultSlot
    } else if (isNamedResult(result)) {
      readyContent = (
        <RealContainer
          meta={{ material_type: result?.type ?? null, material_name: result?.materialName ?? null }}
          type={result?.type ?? null}
          materialName={result?.materialName}
          logo={result?.logo ?? null}
          materialId={result?.materialId ?? 0}
          size={READY_RESULT_SIZE}
          position={[0, resultBaseOffset(READY_RESULT_SIZE), 0]}
        />
      )
    } else {
      readyContent = <MysteryOrb reducedMotion={reducedMotion} />
    }
  }

  return (
    <group position={root} name={`mixer-station-${slot}`}>
      <ContactShadow position={[0, 0.029, 0]} width={1.95} depth={1.8} opacity={0.62} />

      {/* Obsidian pedestal under every station (locked or owned). */}
      <RealModel model="pedestal" fallback={<FallbackPedestal />} name="mixer-pedestal" />

      {owned ? (
        <>
          <group position={[0, REAL_PEDESTAL_TOP_Y, 0]} name="mixer-cauldron">
            <RealModel
              model="cauldron"
              fallback={<FallbackCauldron />}
              onInstance={handleCauldronInstance}
              name="mixer-cauldron-model"
            />
            <TierAccents look={look} reducedMotion={reducedMotion} />
            <BrewBubbles
              slot={slot}
              active={brew.bubbling && !finishing && state === "mixing"}
              reducedMotion={reducedMotion}
              fill={brew.color}
              glow={brew.emissive}
            />
          </group>

          <pointLight
            ref={lightRef}
            position={[0, REAL_BREW_SURFACE_Y + 0.28, 0.12]}
            color={brew.lightColor}
            intensity={brew.lightIntensity}
            distance={4.6}
            decay={2}
          />

          {/* Close-up props: offering vessels, start lever, upgrade rune. */}
          <OfferingWell side="a" ringColor={ringColor} reducedMotion={reducedMotion} content={wells?.a ?? null} />
          <OfferingWell side="b" ringColor={ringColor} reducedMotion={reducedMotion} content={wells?.b ?? null} />
          <MixerLever state={state} reducedMotion={reducedMotion} />
          <UpgradeRune ringColor={ringColor} reducedMotion={reducedMotion} />

          {readyContent ? (
            <group position={resultAnchor} name={`mixer-result-${slot}`}>
              <ResultFloat reducedMotion={reducedMotion}>{readyContent}</ResultFloat>
            </group>
          ) : null}
        </>
      ) : (
        <LockedPadlock slot={slot} reducedMotion={reducedMotion} />
      )}

      <SelectionRing
        slot={slot}
        selected={selected}
        reducedMotion={reducedMotion}
        ringColor={ringColor}
        ringCycle={owned ? look.ringCycle : null}
      />

      {onSelect ? (
        <mesh
          position={[
            mixerHit.center[0],
            mixerHit.center[1],
            mixerHit.center[2],
          ]}
          material={getStationHitMaterial()}
          onClick={(event) => {
            event.stopPropagation()
            onSelect()
          }}
          name="mixer-station-hotspot"
        >
          <boxGeometry
            args={[
              mixerHit.half[0] * 2,
              mixerHit.half[1] * 2,
              mixerHit.half[2] * 2,
            ]}
          />
        </mesh>
      ) : null}
    </group>
  )
}

export default RealMixerStation
