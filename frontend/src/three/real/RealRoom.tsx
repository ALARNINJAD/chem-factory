/**
 * RealRoom — the real-3D hub shell for the **dark-fantasy gothic alchemist
 * laboratory** direction.
 *
 * Geometry matches the hub anchors exactly (floor 10 × 8 at y = 0, back wall
 * inner face z = −4, left wall inner face x = −5, stone hearth inlay
 * 4.6 × 3.4 top at y = 0.02, top-cap beams and corner post) so every camera
 * pose, hotspot and drag anchor keeps working.
 *
 * Mood & lighting:
 * - deep indigo/obsidian stone walls, blackened walnut trim, dark slate floor
 *   (all driven by the v2 PBR textures with dark-fantasy tints);
 * - cool moonlit key directional light streaming through the gothic
 *   stained-glass window (shadow-mapped 2048² PCF), low indigo hemisphere
 *   fill, cold rim fill;
 * - warm candlelight: iron chandelier (shadow-mapped SpotLight 1024²),
 *   floor candelabras (flickering point lights), three hanging `lantern.glb`
 *   fixtures, arcane emissive crystals / orb / runes;
 * - PMREM `RoomEnvironment` for cold glass + tarnished brass reflections,
 *   dark fog, additive moon shaft + dust motes, soft contact-shadow discs.
 *
 * Dressing: gothic stained-glass window, stone pillars, iron chandelier with
 * candles / dried herbs / tattered cloth, candelabras, grimoire bookcase,
 * alchemy worktable with glowing potions, skull + crystal orb, barrels, arcane
 * crystal clusters, cobwebs, dark arcane rug, dead-ish potted plants, brass
 * pipe runs and parchment notes. Everything is real geometry — no sprites.
 */
import { useEffect, useMemo, useRef } from "react"
import { useFrame, useThree } from "@react-three/fiber"
import { NOTE_FLUTTER, PLANT_SWAY } from "./ambientMotion"
import { SwayGroup } from "./SwayGroup"
import * as THREE from "three"
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js"

import {
  HANGING_NOTES,
  LANTERNS,
  NOTES_STRING,
  PIPE_RUNS,
  PLANTS,
  ROOM,
  RUG,
  HEARTH_SLAB,
  ROOM_TRIM,
  type LanternAnchor,
  type Vec3,
} from "../anchors"
import {
  AlchemyTable,
  Barrel,
  Bookcase,
  Candelabra,
  Chandelier,
  Cobwebs,
  ContactShadow,
  CrystalCluster,
  GothicWindow,
  MoonShaft,
  RoomDustMotes,
  StonePillar,
} from "./RealDressing"
import { FallbackLantern } from "./ProceduralFallbacks"
import { RealModel } from "./RealModel"
import { useRealTexture, useTiledRealTexture } from "./realAssets"
import {
  DARK_PALETTE,
  bindSharedWalnutTexture,
  sharedRealMaterial,
} from "./realMaterials"

// ── Environment (PMREM RoomEnvironment → scene.environment) ──────────────────

/** Cold studio reflections for glass, tarnished brass and arcane crystals. */
export function RealEnvironment({ intensity = 0.42 }: { intensity?: number }) {
  const gl = useThree((state) => state.gl)
  const anchorRef = useRef<THREE.Group>(null)

  useEffect(() => {
    // Climb from our own mount point to the enclosing THREE.Scene.
    let scene: THREE.Object3D | null = anchorRef.current
    while (scene && scene.parent) scene = scene.parent
    if (!scene) return
    const target3d = scene as THREE.Scene
    const pmrem = new THREE.PMREMGenerator(gl)
    const room = new RoomEnvironment()
    const target = pmrem.fromScene(room, 0.04)
    target3d.environment = target.texture
    target3d.environmentIntensity = intensity
    return () => {
      if (target3d.environment === target.texture) target3d.environment = null
      target.dispose()
      pmrem.dispose()
      room.traverse((object) => {
        const mesh = object as THREE.Mesh
        if (!mesh.isMesh) return
        mesh.geometry?.dispose()
      })
    }
  }, [gl, intensity])

  return <group ref={anchorRef} name="real-environment-anchor" />
}

// ── Shared texture bindings (walnut family) ──────────────────────────────────

function RealTextureBindings() {
  const walnut = useRealTexture("wood_walnut")
  useEffect(() => {
    bindSharedWalnutTexture(walnut)
    return () => bindSharedWalnutTexture(null)
  }, [walnut])
  return null
}

// ── Lantern fixture (lantern.glb + wrought arm + ember point light) ──────────

const UP = new THREE.Vector3(0, 1, 0)
/** Visual scale of the hanging lantern fixtures. */
const LANTERN_SCALE = 1.3
/** Ember colour of the lantern globe / light in the dark-fantasy lab. */
const LANTERN_GLOW_COLOR = "#ff983f"

function LanternFixture({
  anchor,
  reducedMotion,
}: {
  anchor: LanternAnchor
  reducedMotion: boolean
}) {
  const [px, py, pz] = anchor.position
  const [mx, my, mz] = anchor.mount
  // lantern.glb is origin-at-hook, globe centre 0.24 below the hook.
  const hookY = py + 0.24 * LANTERN_SCALE

  const lightRef = useRef<THREE.PointLight>(null)
  const glowMaterialRef = useRef<THREE.MeshStandardMaterial | null>(null)
  const ownedRef = useRef<THREE.Material[]>([])

  const arm = useMemo(() => {
    const dx = px - mx
    const dz = pz - mz
    const length = Math.hypot(dx, dz)
    const direction = new THREE.Vector3(dx, 0, dz).normalize()
    return {
      length: Math.max(0.02, length),
      mid: [(mx + px) / 2, my, (mz + pz) / 2] as [number, number, number],
      quaternion: new THREE.Quaternion().setFromUnitVectors(UP, direction),
      yaw: Math.atan2(dx, dz),
    }
  }, [mx, my, mz, px, pz])

  useEffect(
    () => () => {
      for (const material of ownedRef.current) material.dispose()
      ownedRef.current = []
    },
    []
  )

  const handleInstance = useMemo(
    () => (scene: THREE.Object3D | null) => {
      if (!scene) {
        glowMaterialRef.current = null
        return
      }
      scene.traverse((object) => {
        const mesh = object as THREE.Mesh
        if (!mesh.isMesh || Array.isArray(mesh.material) || !mesh.material) return
        const material = mesh.material as THREE.MeshStandardMaterial
        if (material.name === "lantern_glass_glow") {
          const clone = material.clone() as THREE.MeshStandardMaterial
          clone.color.set("#ffbe6e")
          clone.emissive.set(LANTERN_GLOW_COLOR)
          clone.emissiveIntensity = 3.4
          mesh.material = clone
          mesh.castShadow = false
          glowMaterialRef.current = clone
          ownedRef.current.push(clone)
        }
      })
    },
    []
  )

  const baseIntensity = anchor.intensity * 2.2

  useFrame((state) => {
    const t = state.clock.elapsedTime
    const wobble = reducedMotion
      ? 0
      : Math.sin(t * 6.1 + px) * 0.6 +
        Math.sin(t *2.3 + pz + 1.7) * 0.3 +
        Math.sin(t * 13.7 + px * 0.7) * 0.1
    const light = lightRef.current
    if (light) light.intensity = baseIntensity * (1 + 0.1 * wobble)
    const glow = glowMaterialRef.current
    if (glow) glow.emissiveIntensity = 3.4 + 0.6 * wobble
  })

  const iron = sharedRealMaterial("iron")
  const brass = sharedRealMaterial("brass")

  return (
    <group name={`lantern-${anchor.id}`}>
      {/* Wrought-iron wall plate + arm + drop link + hook ring. */}
      <mesh position={[mx, my, mz]} quaternion={arm.quaternion} material={iron} castShadow>
        <cylinderGeometry args={[0.085, 0.085, 0.04, 20]} />
      </mesh>
      <mesh position={arm.mid} quaternion={arm.quaternion} material={iron} castShadow>
        <cylinderGeometry args={[0.024, 0.024, arm.length, 12]} />
      </mesh>
      {/* Decorative scroll bracket under the arm. */}
      <mesh
        position={[mx + (px - mx) * 0.3, my - 0.11, mz + (pz - mz) * 0.3]}
        rotation={[Math.PI / 2, 0, arm.yaw + Math.PI / 2]}
        material={iron}
      >
        <torusGeometry args={[0.12, 0.016, 8, 20, Math.PI]} />
      </mesh>
      <mesh
        position={[px, (my + hookY) / 2, pz]}
        material={iron}
      >
        <cylinderGeometry args={[0.013, 0.013, Math.max(0.02, Math.abs(hookY - my)), 10]} />
      </mesh>
      <mesh position={[px, my - 0.015, pz]} rotation={[Math.PI / 2, 0, arm.yaw]} material={brass}>
        <torusGeometry args={[0.045, 0.012, 10, 24]} />
      </mesh>

      <RealModel
        model="lantern"
        fallback={<FallbackLantern />}
        position={[px, hookY, pz]}
        scale={LANTERN_SCALE}
        onInstance={handleInstance}
        castShadow={false}
        name="lantern-model"
      />

      <pointLight
        ref={lightRef}
        position={[px, py, pz + 0.18]}
        color={LANTERN_GLOW_COLOR}
        intensity={baseIntensity}
        distance={anchor.distance}
        decay={2}
      />
    </group>
  )
}

// ── Procedural dark-fantasy decor (plants, pipes, notes, arcane rug, runes) ──

function DecorPlants({ reducedMotion = false }: { reducedMotion?: boolean }) {
  const pot = useMemo(
    () =>
      new THREE.MeshStandardMaterial({
        color: "#4f3a34",
        roughness: 0.84,
        metalness: 0.05,
      }),
    []
  )
  const soil = useMemo(
    () => new THREE.MeshStandardMaterial({ color: "#1d1410", roughness: 0.96 }),
    []
  )
  const leaves = useMemo(
    () => [
      new THREE.MeshStandardMaterial({ color: "#33472f", roughness: 0.86 }),
      new THREE.MeshStandardMaterial({ color: "#425a37", roughness: 0.84 }),
      new THREE.MeshStandardMaterial({ color: "#58683f", roughness: 0.82 }),
    ],
    []
  )
  useEffect(
    () => () => {
      pot.dispose()
      soil.dispose()
      for (const leaf of leaves) leaf.dispose()
    },
    [pot, soil, leaves]
  )

  const foliage: ReadonlyArray<readonly [number, number, number, number, number]> = [
    [0, 0.6, 0, 0.28, 0],
    [-0.17, 0.52, 0.06, 0.2, 1],
    [0.15, 0.58, -0.08, 0.22, 2],
    [0.04, 0.8, 0.05, 0.18, 1],
  ]

  return (
    <group name="decor-plants">
      {PLANTS.map((plant, index) => (
        <group
          key={plant.id}
          position={[plant.position[0], plant.position[1], plant.position[2]]}
          scale={plant.scale * 0.94}
          rotation={[0, index * 1.3, 0]}
        >
          {/* Sway pivots at the plant base (local origin of the positioned group). */}
          <SwayGroup
            amplitudeRad={PLANT_SWAY.amplitudeRad}
            periodSec={PLANT_SWAY.periodSec}
            phase={index * 1.7}
            reducedMotion={reducedMotion}
          >
          <mesh position={[0, 0.17, 0]} material={pot} castShadow receiveShadow>
            <cylinderGeometry args={[0.2, 0.145, 0.34, 24]} />
          </mesh>
          <mesh position={[0, 0.33, 0]} rotation={[Math.PI / 2, 0, 0]} material={pot}>
            <torusGeometry args={[0.195, 0.026, 10, 28]} />
          </mesh>
          <mesh position={[0, 0.335, 0]} rotation={[-Math.PI / 2, 0, 0]} material={soil}>
            <circleGeometry args={[0.175, 20]} />
          </mesh>
          {foliage.map(([x, y, z, radius, matIndex], leafIndex) => (
            <mesh
              key={leafIndex}
              position={[x, y, z]}
              scale={[1, 0.92, 1]}
              material={leaves[(matIndex + index) % leaves.length]}
              castShadow
            >
              <icosahedronGeometry args={[radius, 2]} />
            </mesh>
          ))}
          </SwayGroup>
        </group>
      ))}
    </group>
  )
}

function DecorPipes() {
  const pipes = useMemo(
    () =>
      PIPE_RUNS.map((run) => {
        const dx = run.to[0] - run.from[0]
        const dy = run.to[1] - run.from[1]
        const dz = run.to[2] - run.from[2]
        const length = Math.hypot(dx, dy, dz)
        const direction = new THREE.Vector3(dx, dy, dz).normalize()
        return {
          id: run.id,
          radius: run.radius * 0.72,
          length,
          mid: [
            (run.from[0] + run.to[0]) / 2,
            (run.from[1] + run.to[1]) / 2,
            (run.from[2] + run.to[2]) / 2,
          ] as [number, number, number],
          quaternion: new THREE.Quaternion().setFromUnitVectors(UP, direction),
        }
      }),
    []
  )
  const iron = sharedRealMaterial("iron")
  return (
    <group name="decor-pipes">
      {pipes.map((pipe) => (
        <mesh key={pipe.id} position={pipe.mid} quaternion={pipe.quaternion} material={iron}>
          <cylinderGeometry args={[pipe.radius, pipe.radius, pipe.length, 16]} />
        </mesh>
      ))}
    </group>
  )
}

function DecorNotes({ reducedMotion = false }: { reducedMotion?: boolean }) {
  const parchment = useRealTexture("parchment")
  const material = useMemo(
    () =>
      new THREE.MeshStandardMaterial({
        color: parchment ? "#b09c84" : "#8f7c66",
        map: parchment ?? null,
        roughness: 0.92,
        metalness: 0,
      }),
    [parchment]
  )
  useEffect(() => () => material.dispose(), [material])
  const brass = sharedRealMaterial("brass")

  const twine = useMemo(() => {
    const dx = NOTES_STRING.to[0] - NOTES_STRING.from[0]
    const dy = NOTES_STRING.to[1] - NOTES_STRING.from[1]
    const dz = NOTES_STRING.to[2] - NOTES_STRING.from[2]
    const length = Math.hypot(dx, dy, dz)
    const direction = new THREE.Vector3(dx, dy, dz).normalize()
    return {
      mid: [
        (NOTES_STRING.from[0] + NOTES_STRING.to[0]) / 2,
        (NOTES_STRING.from[1] + NOTES_STRING.to[1]) / 2,
        (NOTES_STRING.from[2] + NOTES_STRING.to[2]) / 2,
      ] as [number, number, number],
      length,
      quaternion: new THREE.Quaternion().setFromUnitVectors(UP, direction),
    }
  }, [])

  return (
    <group name="decor-notes">
      <mesh position={twine.mid} quaternion={twine.quaternion} material={brass}>
        <cylinderGeometry args={[0.01, 0.01, twine.length, 8]} />
      </mesh>
      {HANGING_NOTES.map((note, index) => (
        <group
          key={index}
          position={[note.position[0], note.position[1], note.position[2]]}
          rotation={[0, Math.PI / 2, note.tilt]}
        >
          {/* Sway pivots at the note itself, not the room origin. */}
          <SwayGroup
            amplitudeRad={NOTE_FLUTTER.amplitudeRad}
            periodSec={NOTE_FLUTTER.periodSec}
            phase={index * 0.9}
            reducedMotion={reducedMotion}
          >
          <mesh material={material} castShadow>
            <boxGeometry args={[0.34, 0.42, 0.012]} />
          </mesh>
          <mesh position={[0, 0.175, 0.012]} material={brass}>
            <sphereGeometry args={[0.018, 14, 10]} />
          </mesh>
          </SwayGroup>
        </group>
      ))}
    </group>
  )
}

function DecorRug() {
  const cloth = useTiledRealTexture("banner_cloth", 1, 2)
  const base = useMemo(
    () =>
      new THREE.MeshStandardMaterial({
        color: cloth ? "#8f8cc0" : "#242a44",
        map: cloth ?? null,
        roughness: 0.95,
        metalness: 0,
      }),
    [cloth]
  )
  const trimGold = useMemo(
    () =>
      new THREE.MeshStandardMaterial({
        color: "#8f7440",
        roughness: 0.5,
        metalness: 0.65,
        emissive: "#3a2a10",
        emissiveIntensity: 0.25,
      }),
    []
  )
  const trimDark = useMemo(
    () =>
      new THREE.MeshStandardMaterial({
        color: "#221c30",
        roughness: 0.88,
      }),
    []
  )
  useEffect(
    () => () => {
      base.dispose()
      trimGold.dispose()
      trimDark.dispose()
    },
    [base, trimGold, trimDark]
  )
  const { center, width, depth } = RUG
  const y = center[1] + 0.004
  const strip = 0.075
  return (
    <group name="decor-rug">
      <mesh
        position={[center[0], y, center[2]]}
        rotation={[-Math.PI / 2, 0, 0]}
        material={base}
        receiveShadow
      >
        <planeGeometry args={[width, depth]} />
      </mesh>
      {[-1, 1].map((side) => (
        <group key={side}>
          <mesh
            position={[center[0] + side * (width / 2 - strip / 2 - 0.02), y + 0.004, center[2]]}
            rotation={[-Math.PI / 2, 0, 0]}
            material={trimGold}
            receiveShadow
          >
            <planeGeometry args={[strip, depth - 0.1]} />
          </mesh>
          <mesh
            position={[center[0], y + 0.004, center[2] + side * (depth / 2 - strip / 2 - 0.02)]}
            rotation={[-Math.PI / 2, 0, 0]}
            material={trimGold}
            receiveShadow
          >
            <planeGeometry args={[width - 0.1, strip]} />
          </mesh>
          <mesh
            position={[center[0] + side * (width / 2 - strip - 0.04), y + 0.006, center[2]]}
            rotation={[-Math.PI / 2, 0, 0]}
            material={trimDark}
            receiveShadow
          >
            <planeGeometry args={[0.035, depth - 0.24]} />
          </mesh>
        </group>
      ))}
      {/* Central arcane sigil: ring + nested diamonds (real flat geometry). */}
      <mesh position={[center[0], y + 0.008, center[2]]} rotation={[-Math.PI / 2, 0, 0]} material={trimGold}>
        <ringGeometry args={[0.3, 0.345, 40]} />
      </mesh>
      <mesh
        position={[center[0], y + 0.008, center[2] + 0.62]}
        rotation={[-Math.PI / 2, 0, Math.PI / 4]}
        material={trimGold}
      >
        <planeGeometry args={[0.22, 0.22]} />
      </mesh>
      <mesh
        position={[center[0], y + 0.008, center[2] - 0.62]}
        rotation={[-Math.PI / 2, 0, Math.PI / 4]}
        material={trimGold}
      >
        <planeGeometry args={[0.22, 0.22]} />
      </mesh>
      <mesh
        position={[center[0], y + 0.01, center[2]]}
        rotation={[-Math.PI / 2, 0, Math.PI / 4]}
        material={trimGold}
        receiveShadow
      >
        <planeGeometry args={[0.24, 0.24]} />
      </mesh>
      <mesh
        position={[center[0], y + 0.012, center[2]]}
        rotation={[-Math.PI / 2, 0, Math.PI / 4]}
        material={trimDark}
        receiveShadow
      >
        <planeGeometry args={[0.13, 0.13]} />
      </mesh>
    </group>
  )
}

// ── Cauldron rune circle on the hearth (pulsing additive arcane inlay) ───────

const RUNE_BARS = 16

function HearthRuneCircle({ reducedMotion }: { reducedMotion: boolean }) {
  const glowRef = useRef<THREE.Mesh>(null)
  const material = useMemo(
    () =>
      new THREE.MeshBasicMaterial({
        name: "real_hearth_runes",
        color: DARK_PALETTE.arcane,
        transparent: true,
        opacity: 0.34,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
        toneMapped: false,
      }),
    []
  )
  useEffect(() => () => material.dispose(), [material])
  const bars = useMemo(
    () =>
      Array.from({ length: RUNE_BARS }, (_, i) => {
        const angle = (i / RUNE_BARS) * Math.PI * 2
        const radius = 1.66
        return {
          key: i,
          x: Math.cos(angle) * radius,
          z: Math.sin(angle) * radius,
          rotation: -angle + Math.PI / 2,
          long: i % 2 === 0,
        }
      }),
    []
  )

  useFrame((state) => {
    const mesh = glowRef.current
    if (!mesh) return
    const t = state.clock.elapsedTime
    const base = reducedMotion ? 0.34 : 0.28 + 0.1 * Math.sin(t * 0.9)
    const m = mesh.material as THREE.MeshBasicMaterial
    m.opacity = base
  })

  const center = HEARTH_SLAB.center
  const y = HEARTH_SLAB.topY + 0.006
  return (
    <group position={[center[0], y, center[2]]} name="hearth-rune-circle">
      <mesh
        ref={glowRef}
        rotation={[-Math.PI / 2, 0, 0]}
        material={material}
        renderOrder={2}
      >
        <ringGeometry args={[1.84, 1.92, 72]} />
      </mesh>
      <mesh rotation={[-Math.PI / 2, 0, 0]} material={material} renderOrder={2}>
        <ringGeometry args={[1.3, 1.34, 60]} />
      </mesh>
      <mesh rotation={[-Math.PI / 2, 0, 0]} material={material} renderOrder={2}>
        <ringGeometry args={[0.92, 0.95, 48]} />
      </mesh>
      {bars.map((bar) => (
        <mesh
          key={bar.key}
          position={[bar.x, 0.001, bar.z]}
          rotation={[-Math.PI / 2, 0, bar.rotation]}
          material={material}
          renderOrder={2}
        >
          <planeGeometry args={[bar.long ? 0.05 : 0.035, bar.long ? 0.24 : 0.16]} />
        </mesh>
      ))}
    </group>
  )
}

// ── Room ─────────────────────────────────────────────────────────────────────

export interface RealRoomProps {
  /** Reduced motion: lanterns/candles stop flickering, runes hold still. */
  reducedMotion?: boolean
  /** Render the three lantern fixtures + lights (default true). */
  lanterns?: boolean
  /** Render the global lighting rig (default true). */
  lights?: boolean
  /** Bind the PMREM environment (default true; only one per canvas). */
  environment?: boolean
  /** Render the cozy-gothic decor & set dressing (default true). */
  decor?: boolean
  /** Environment reflection strength (default 0.42). */
  environmentIntensity?: number
}

/** Real-3D dark-fantasy workshop shell, lighting and dressing. */
export function RealRoom({
  reducedMotion = false,
  lanterns = true,
  lights = true,
  environment = true,
  decor = true,
  environmentIntensity = 0.42,
}: RealRoomProps) {
  const floorMap = useTiledRealTexture("stone_hearth", 4, 3.2)
  const wallBackMap = useTiledRealTexture("plaster_wall", 2.6, 1.7)
  const wallLeftMap = useTiledRealTexture("plaster_wall", 2.2, 1.7)
  const hearthMap = useTiledRealTexture("stone_hearth", ROOM.stoneRepeat[0], ROOM.stoneRepeat[1])

  const materials = useMemo(() => {
    const standard = (
      name: string,
      map: THREE.Texture | null,
      fallback: string,
      roughness: number,
      metalness = 0,
      extra: Partial<THREE.MeshStandardMaterialParameters> = {}
    ) =>
      new THREE.MeshStandardMaterial({
        name,
        color: map ? "#ffffff" : fallback,
        map,
        roughness,
        metalness,
        ...extra,
      })
    // When a texture is bound the colour multiplies the albedo map: these
    // dark-fantasy tints turn the raw maps into indigo stone / blackened wood.
    return {
      floor: standard("real_floor", floorMap, "#2f3040", 0.52, 0.1, {
        color: floorMap ? "#565a7c" : "#2f3040",
        envMapIntensity: 0.75,
      }),
      wallBack: standard("real_wall_back", wallBackMap, "#2b2c3e", 0.9, 0.02, {
        color: wallBackMap ? "#53577a" : "#2b2c3e",
        envMapIntensity: 0.35,
      }),
      wallLeft: standard("real_wall_left", wallLeftMap, "#2b2c3e", 0.9, 0.02, {
        color: wallLeftMap ? "#50547a" : "#2b2c3e",
        envMapIntensity: 0.35,
      }),
      stone: standard("real_hearth_stone", hearthMap, "#3a3c50", 0.62, 0.12, {
        color: hearthMap ? "#9a9cbc" : "#3a3c50",
        envMapIntensity: 0.7,
      }),
      dark: standard("real_slab", null, "#0c0a12", 0.7),
      walnut: sharedRealMaterial("walnut"),
      brass: sharedRealMaterial("brass"),
      iron: sharedRealMaterial("iron"),
    }
  }, [floorMap, wallBackMap, wallLeftMap, hearthMap])

  useEffect(
    () => () => {
      materials.floor.dispose()
      materials.wallBack.dispose()
      materials.wallLeft.dispose()
      materials.stone.dispose()
      materials.dark.dispose()
    },
    [materials]
  )

  const wallMidY = ROOM.wallHeight / 2
  const capY = ROOM.wallHeight + ROOM_TRIM.capHeight / 2
  const capDepth = ROOM.wallThickness + ROOM_TRIM.capOverhang * 2
  const postHeight = ROOM.wallHeight + ROOM_TRIM.capHeight
  const hearth = HEARTH_SLAB
  const hearthBorder = 0.08

  return (
    <group name="real-room">
      <color attach="background" args={[DARK_PALETTE.stage]} />
      <fog attach="fog" args={[DARK_PALETTE.fog, 20, 44]} />
      {environment ? <RealEnvironment intensity={environmentIntensity} /> : null}
      <RealTextureBindings />

      {lights ? (
        <>
          {/* Low indigo ambient fill. */}
          <hemisphereLight args={["#46508a", "#110d16", 0.34]} />
          {/* Cold moonlit key through the stained-glass window (real shadows). */}
          <directionalLight
            position={[-6.4, 9.4, -8.6]}
            intensity={2.9}
            color={DARK_PALETTE.moon}
            castShadow
            shadow-mapSize={[2048, 2048]}
            shadow-camera-near={2}
            shadow-camera-far={32}
            shadow-camera-left={-9}
            shadow-camera-right={9}
            shadow-camera-top={8.5}
            shadow-camera-bottom={-8.5}
            shadow-bias={-0.0005}
            shadow-normalBias={0.04}
          />
          {/* Cold rim/fill from the open front-right cutaway. */}
          <directionalLight position={[8.5, 6.5, 10]} intensity={0.3} color="#4d61b0" />
          {/* Warm hearth-side bounce (subtle, keeps the cauldrons readable). */}
          <pointLight position={[-0.4, 2.2, 2.3]} intensity={3.2} distance={7.5} decay={2} color="#ff9a50" />
        </>
      ) : null}

      {/* Floor + slab base (dark indigo flagstones, damp sheen). */}
      <mesh
        position={[0, ROOM.floorY, 0]}
        rotation={[-Math.PI / 2, 0, 0]}
        material={materials.floor}
        receiveShadow
      >
        <planeGeometry args={[ROOM.width, ROOM.depth]} />
      </mesh>
      <mesh
        position={[0, -ROOM.floorThickness / 2 - 0.004, 0]}
        material={materials.dark}
        receiveShadow
      >
        <boxGeometry args={[ROOM.width, ROOM.floorThickness, ROOM.depth]} />
      </mesh>

      {/* Back wall (inner face z = −4) and left wall (inner face x = −5). */}
      <mesh
        position={[0, wallMidY, ROOM.backWallZ - ROOM.wallThickness / 2]}
        material={materials.wallBack}
        receiveShadow
      >
        <boxGeometry args={[ROOM.width, ROOM.wallHeight, ROOM.wallThickness]} />
      </mesh>
      <mesh
        position={[ROOM.leftWallX - ROOM.wallThickness / 2, wallMidY, 0]}
        material={materials.wallLeft}
        receiveShadow
      >
        <boxGeometry args={[ROOM.wallThickness, ROOM.wallHeight, ROOM.depth]} />
      </mesh>

      {/* Blackened-walnut wainscot + baseboard + chair rail. */}
      <mesh position={[0, 0.46, ROOM.backWallZ + 0.03]} material={materials.walnut} receiveShadow>
        <boxGeometry args={[ROOM.width, 0.92, 0.06]} />
      </mesh>
      <mesh position={[ROOM.leftWallX + 0.03, 0.46, 0]} material={materials.walnut} receiveShadow>
        <boxGeometry args={[0.06, 0.92, ROOM.depth]} />
      </mesh>
      <mesh position={[0, 0.95, ROOM.backWallZ + 0.06]} material={materials.walnut} castShadow>
        <boxGeometry args={[ROOM.width, 0.09, 0.1]} />
      </mesh>
      <mesh position={[ROOM.leftWallX + 0.06, 0.95, 0]} material={materials.walnut} castShadow>
        <boxGeometry args={[0.1, 0.09, ROOM.depth]} />
      </mesh>

      {/* Top-cap beams + inner corner post. */}
      <mesh
        position={[-ROOM.wallThickness / 2, capY, ROOM.backWallZ - ROOM.wallThickness / 2 + 0.02]}
        material={materials.walnut}
        castShadow
      >
        <boxGeometry args={[ROOM.width + ROOM.wallThickness, ROOM_TRIM.capHeight, capDepth]} />
      </mesh>
      <mesh
        position={[ROOM.leftWallX - ROOM.wallThickness / 2 + 0.02, capY, -ROOM.wallThickness / 2]}
        material={materials.walnut}
        castShadow
      >
        <boxGeometry args={[capDepth, ROOM_TRIM.capHeight, ROOM.depth + ROOM.wallThickness]} />
      </mesh>
      <mesh
        position={[ROOM_TRIM.cornerPost.x, postHeight / 2, ROOM_TRIM.cornerPost.z]}
        material={materials.walnut}
        castShadow
        receiveShadow
      >
        <boxGeometry
          args={[ROOM_TRIM.cornerPost.width, postHeight, ROOM_TRIM.cornerPost.depth]}
        />
      </mesh>
      <mesh position={[ROOM_TRIM.cornerPost.x, 0.98, ROOM_TRIM.cornerPost.z]} material={materials.brass}>
        <boxGeometry args={[ROOM_TRIM.cornerPost.width + 0.06, 0.08, ROOM_TRIM.cornerPost.depth + 0.06]} />
      </mesh>
      <mesh position={[ROOM_TRIM.cornerPost.x, 4.98, ROOM_TRIM.cornerPost.z]} material={materials.brass}>
        <boxGeometry args={[ROOM_TRIM.cornerPost.width + 0.06, 0.07, ROOM_TRIM.cornerPost.depth + 0.06]} />
      </mesh>

      {/* Stone-hearth inlay under the mixer diamond (top at y = 0.02). */}
      <mesh
        position={[hearth.center[0], hearth.center[1], hearth.center[2]]}
        material={materials.stone}
        receiveShadow
      >
        <boxGeometry args={[hearth.width, hearth.thickness, hearth.depth]} />
      </mesh>
      <group name="hearth-border">
        {[-1, 1].map((side) => (
          <group key={side}>
            <mesh
              position={[hearth.center[0] + side * (hearth.width / 2 + hearthBorder / 2 - 0.02), 0.014, hearth.center[2]]}
              material={materials.walnut}
              receiveShadow
            >
              <boxGeometry args={[hearthBorder, 0.028, hearth.depth + hearthBorder * 2]} />
            </mesh>
            <mesh
              position={[hearth.center[0], 0.014, hearth.center[2] + side * (hearth.depth / 2 + hearthBorder / 2 - 0.02)]}
              material={materials.walnut}
              receiveShadow
            >
              <boxGeometry args={[hearth.width + hearthBorder * 2, 0.028, hearthBorder]} />
            </mesh>
          </group>
        ))}
      </group>
      <HearthRuneCircle reducedMotion={reducedMotion} />

      {/* Gothic stained-glass window + cold moon shaft. */}
      <GothicWindow />
      <MoonShaft />

      {/* Stone pillars along the back wall (gothic rhythm). */}
      {[-2.66, 0.075, 2.68].map((x) => (
        <StonePillar key={x} x={x} />
      ))}

      {/* Iron chandelier over the hearth with shadow-casting candle spot. */}
      <Chandelier
        position={[-0.3, 4.62, 1.1]}
        reducedMotion={reducedMotion}
        light={lights}
      />

      {/* Floor candelabras (flickering point lights). */}
      <Candelabra
        position={[-2.45, 0, 3.45]}
        rotationY={0.5}
        reducedMotion={reducedMotion}
        lightIntensity={lights ? 5.5 : 0}
      />
      <Candelabra
        position={[1.95, 0, -3.32]}
        rotationY={-0.4}
        reducedMotion={reducedMotion}
        lightIntensity={lights ? 5 : 0}
      />

      {decor ? (
        <>
          {/* Grimoire bookcase, alchemy worktable, barrels, crystals. */}
          <Bookcase position={[-4.74, 0, 3.05]} rotationY={Math.PI / 2} />
          <AlchemyTable position={[-3.55, 0, 3.28]} rotationY={0.14} />
          <Barrel position={[-3.68, 0, -3.38]} rotationY={0.4} />
          <Barrel position={[4.92, 0, -0.62]} rotationY={-0.3} scale={0.95} />
          <CrystalCluster
            position={[-3.02, 0, -3.42]}
            color={DARK_PALETTE.arcaneViolet}
            seed={3}
            scale={1.05}
          />
          <CrystalCluster
            position={[-4.32, 0, 2.42]}
            color={DARK_PALETTE.arcaneCyan}
            seed={5}
            scale={0.72}
          />
          <Cobwebs />
          <RoomDustMotes reducedMotion={reducedMotion} />
          <DecorPlants reducedMotion={reducedMotion} />
          <DecorPipes />
          <DecorNotes reducedMotion={reducedMotion} />
          <DecorRug />
        </>
      ) : null}

      {lanterns
        ? LANTERNS.map((lantern) => (
            <LanternFixture
              key={lantern.id}
              anchor={lantern}
              reducedMotion={reducedMotion}
            />
          ))
        : null}

      {/* Soft contact shadows under the big free-standing props. */}
      <ContactShadow position={[4.2, 0.014, -2.12]} width={3.8} depth={2.6} opacity={0.72} />
      <ContactShadow position={[2.42, 0.014, -0.68]} width={1.95} depth={1.25} opacity={0.66} rotationY={0.24} />
      <ContactShadow position={[3.4, 0.014, 2.62]} width={1.85} depth={1.35} opacity={0.68} />
      <ContactShadow position={[-3.55, 0.014, 3.28]} width={1.7} depth={1.1} opacity={0.66} rotationY={0.14} />
      <ContactShadow position={[-4.54, 0.014, 3.05]} width={0.95} depth={1.95} opacity={0.6} />
      <ContactShadow position={[-3.68, 0.014, -3.38]} width={1.0} depth={1.0} opacity={0.62} />
      <ContactShadow position={[4.92, 0.014, -0.62]} width={1.0} depth={1.0} opacity={0.62} />
      <ContactShadow position={[-2.45, 0.014, 3.45]} width={0.78} depth={0.78} opacity={0.55} />
      <ContactShadow position={[1.95, 0.014, -3.32]} width={0.74} depth={0.74} opacity={0.55} />
      <ContactShadow position={[-3.02, 0.014, -3.42]} width={0.95} depth={0.95} opacity={0.5} />
    </group>
  )
}

/** Convenience tuple re-export for callers placing decor. */
export type RealRoomVec3 = Vec3

export default RealRoom
