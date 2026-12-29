/**
 * Dark-fantasy gothic set dressing for the real-3D workshop (all procedural
 * real 3D geometry — never sprites or pixel art):
 *
 * gothic stained-glass window + moon shaft, stone pillars, iron chandelier
 * with candles / hanging herbs / tattered cloth, floor candelabras, a
 * grimoire bookcase, an alchemy worktable (glowing potions, skull, arcane
 * orb), oak barrels, arcane crystal clusters, cobweb lines, soft contact
 * shadow discs and floating dust motes.
 *
 * Geometry/texture builders live in `realDressingGeo.ts` and are cached once.
 */
import { useEffect, useMemo, useRef } from "react"
import { useFrame } from "@react-three/fiber"
import { chandelierSway } from "./ambientMotion"
import * as THREE from "three"

import { RealContainer } from "./RealContainer"
import {
  getAlchemyTableGeometry,
  getBarrelGeometries,
  getBookcaseBooks,
  getBookcaseGeometry,
  getCandelabraGeometries,
  getChandelierGeometries,
  getCobwebGeometry,
  getCrystalClusterGeometry,
  getGothicWindowGeometries,
  getMoonShaftTexture,
  getScrollGeometry,
  getSkullGeometries,
  getSoftGlowTexture,
  getSoftShadowTexture,
  getStainedGlassTexture,
  trs,
  type BookPose,
} from "./realDressingGeo"
import {
  DARK_PALETTE,
  sharedRealMaterial,
} from "./realMaterials"

// ── Shared dressing materials (process-wide, lazy) ───────────────────────────

const mat = {
  _flame: null as THREE.MeshStandardMaterial | null,
  _wax: null as THREE.MeshStandardMaterial | null,
  _herb: null as THREE.MeshStandardMaterial | null,
  _tatter: null as THREE.MeshStandardMaterial | null,
  _book: null as THREE.MeshStandardMaterial | null,
  _bone: null as THREE.MeshStandardMaterial | null,
  _socket: null as THREE.MeshStandardMaterial | null,
  _scroll: null as THREE.MeshStandardMaterial | null,
  _cobweb: null as THREE.LineBasicMaterial | null,
  get flame() {
    return (this._flame ??= new THREE.MeshStandardMaterial({
      name: "real_flame",
      color: "#ffe2a2",
      emissive: "#ff8324",
      emissiveIntensity: 3.1,
      roughness: 0.5,
      metalness: 0,
    }))
  },
  get wax() {
    return (this._wax ??= new THREE.MeshStandardMaterial({
      name: "real_candle_wax",
      color: "#b6a68c",
      roughness: 0.72,
      metalness: 0,
      emissive: "#4a2a10",
      emissiveIntensity: 0.35,
    }))
  },
  get herb() {
    return (this._herb ??= new THREE.MeshStandardMaterial({
      name: "real_dried_herb",
      color: "#5e6142",
      roughness: 0.9,
      metalness: 0,
    }))
  },
  get tatter() {
    return (this._tatter ??= new THREE.MeshStandardMaterial({
      name: "real_tattered_cloth",
      color: "#4a1c2c",
      roughness: 0.95,
      metalness: 0,
      side: THREE.DoubleSide,
    }))
  },
  get book() {
    return (this._book ??= new THREE.MeshStandardMaterial({
      name: "real_grimoire",
      color: "#ffffff",
      roughness: 0.82,
      metalness: 0.02,
    }))
  },
  get bone() {
    return (this._bone ??= new THREE.MeshStandardMaterial({
      name: "real_bone",
      color: "#bfb39b",
      roughness: 0.78,
      metalness: 0,
    }))
  },
  get socket() {
    return (this._socket ??= new THREE.MeshStandardMaterial({
      name: "real_skull_socket",
      color: "#0b0910",
      roughness: 0.9,
      metalness: 0,
    }))
  },
  get scroll() {
    return (this._scroll ??= new THREE.MeshStandardMaterial({
      name: "real_scroll",
      color: "#9c8868",
      roughness: 0.9,
      metalness: 0,
    }))
  },
  get cobweb() {
    return (this._cobweb ??= new THREE.LineBasicMaterial({
      name: "real_cobweb",
      color: "#9aa8c8",
      transparent: true,
      opacity: 0.22,
      depthWrite: false,
      toneMapped: false,
    }))
  },
}

// ── Soft contact shadow disc (real geometry, dark transparent) ───────────────

export interface ContactShadowProps {
  position: readonly [number, number, number]
  width: number
  depth: number
  opacity?: number
  rotationY?: number
}

/** Soft contact shadow disc (smooth radial gradient on a flat 3D plane). */
export function ContactShadow({
  position,
  width,
  depth,
  opacity = 0.62,
  rotationY = 0,
}: ContactShadowProps) {
  const texture = useMemo(() => getSoftShadowTexture(), [])
  const material = useMemo(
    () =>
      new THREE.MeshBasicMaterial({
        map: texture,
        color: "#000000",
        transparent: true,
        opacity,
        depthWrite: false,
        toneMapped: false,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -1,
      }),
    [texture, opacity]
  )
  useEffect(() => () => material.dispose(), [material])
  if (!texture) return null
  return (
    <mesh
      position={[position[0], position[1], position[2]]}
      rotation={[-Math.PI / 2, 0, rotationY]}
      scale={[width, depth, 1]}
      material={material}
      renderOrder={1}
      name="contact-shadow"
    >
      <planeGeometry args={[1, 1]} />
    </mesh>
  )
}

// ── Gothic stained-glass window ──────────────────────────────────────────────

/** Arched stained-glass window with stone frame + iron tracery (back wall). */
export function GothicWindow({
  position = [-3.65, 2.0, -3.94],
}: {
  position?: readonly [number, number, number]
}) {
  const geometries = useMemo(() => getGothicWindowGeometries(), [])
  const glassTexture = useMemo(() => getStainedGlassTexture(), [])
  const glassMaterial = useMemo(
    () =>
      new THREE.MeshStandardMaterial({
        name: "real_stained_glass",
        map: glassTexture,
        emissive: new THREE.Color("#b8ccff"),
        emissiveMap: glassTexture,
        emissiveIntensity: 1.55,
        roughness: 0.32,
        metalness: 0.15,
        side: THREE.DoubleSide,
      }),
    [glassTexture]
  )
  useEffect(() => () => glassMaterial.dispose(), [glassMaterial])
  const stone = sharedRealMaterial("stone")
  const iron = sharedRealMaterial("iron")

  return (
    <group name="gothic-window" position={[position[0], position[1], position[2]]}>
      <mesh geometry={geometries.frame} material={stone} castShadow receiveShadow />
      <mesh
        geometry={geometries.glass}
        material={glassMaterial}
        position={[0, 0, 0.015]}
        name="stained-glass"
      />
      <mesh geometry={geometries.tracery} material={iron} castShadow />
      <mesh geometry={geometries.stonework} material={stone} castShadow receiveShadow />
    </group>
  )
}

// ── Stone pillar (gothic colonnette along the back wall) ─────────────────────

export function StonePillar({ x, z = -3.82 }: { x: number; z?: number }) {
  const geometry = useMemo(
    () =>
      new THREE.CylinderGeometry(0.15, 0.16, 4.1, 12)
        .translate(0, 2.45, 0)
        .toNonIndexed(),
    []
  )
  const baseGeometry = useMemo(
    () =>
      new THREE.BoxGeometry(0.48, 0.4, 0.48)
        .translate(0, 0.2, 0)
        .toNonIndexed(),
    []
  )
  const capitalGeometry = useMemo(
    () =>
      new THREE.BoxGeometry(0.44, 0.26, 0.46)
        .translate(0, 4.62, 0)
        .toNonIndexed(),
    []
  )
  useEffect(
    () => () => {
      geometry.dispose()
      baseGeometry.dispose()
      capitalGeometry.dispose()
    },
    [geometry, baseGeometry, capitalGeometry]
  )
  const stone = sharedRealMaterial("stone")
  const brass = sharedRealMaterial("brass")
  return (
    <group position={[x, 0, z]} name="stone-pillar">
      <mesh geometry={baseGeometry} material={stone} castShadow receiveShadow />
      <mesh geometry={geometry} material={stone} castShadow receiveShadow />
      <mesh geometry={capitalGeometry} material={stone} castShadow />
      <mesh position={[0, 0.42, 0]} rotation={[Math.PI / 2, 0, 0]} material={brass}>
        <torusGeometry args={[0.18, 0.022, 8, 24]} />
      </mesh>
      <mesh position={[0, 4.44, 0]} rotation={[Math.PI / 2, 0, 0]} material={brass}>
        <torusGeometry args={[0.17, 0.02, 8, 24]} />
      </mesh>
    </group>
  )
}

// ── Iron chandelier + shadow-casting candle spotlight ────────────────────────

export interface ChandelierProps {
  position?: readonly [number, number, number]
  reducedMotion?: boolean
  /** Cast a warm shadow-mapped spotlight from the chandelier (default true). */
  light?: boolean
}

/** Ring chandelier with six candles, hanging herbs, tattered cloth + spot. */
export function Chandelier({
  position = [-0.3, 4.62, 1.1],
  reducedMotion = false,
  light = true,
}: ChandelierProps) {
  const geometries = useMemo(() => getChandelierGeometries(), [])
  const flamesRef = useRef<THREE.Mesh>(null)
  const spotRef = useRef<THREE.SpotLight>(null)
  const swayRef = useRef<THREE.Group>(null)
  const iron = sharedRealMaterial("iron")

  useFrame((state) => {
    const t = state.clock.elapsedTime
    const wobble = reducedMotion
      ? 0.25
      : 0.25 +
        0.16 * Math.sin(t * 7.3) +
        0.08 * Math.sin(t * 3.1 + 1.4) +
        0.05 * Math.sin(t * 13.1)
    const flames = flamesRef.current?.material as
      | THREE.MeshStandardMaterial
      | undefined
    if (flames) flames.emissiveIntensity = 2.7 + wobble * 2.2
    if (spotRef.current) spotRef.current.intensity = 46 * (0.9 + wobble * 0.4)
    // Visible body sways; the spot light + halo below stay steady outside the group.
    const sway = chandelierSway(t, reducedMotion)
    if (swayRef.current) swayRef.current.rotation.set(sway.x, 0, sway.z)
  })

  return (
    <group name="chandelier" position={[position[0], position[1], position[2]]}>
      <group ref={swayRef} name="chandelier-body">
        <mesh geometry={geometries.iron} material={iron} castShadow />
        <mesh geometry={geometries.wax} material={mat.wax} castShadow />
        <mesh
          ref={flamesRef}
          geometry={geometries.flames}
          material={mat.flame}
          name="chandelier-flames"
        />
        <mesh geometry={geometries.herbs} material={mat.herb} castShadow />
        <mesh geometry={geometries.cloth} material={mat.tatter} />
      </group>

      {light ? (
        <spotLight
          ref={spotRef}
          position={[0, -0.16, 0]}
          color={DARK_PALETTE.candle}
          intensity={46}
          distance={16}
          decay={2}
          angle={1.02}
          penumbra={0.72}
          castShadow
          shadow-mapSize={[1024, 1024]}
          shadow-bias={-0.0006}
          shadow-normalBias={0.035}
          shadow-camera-near={0.4}
          shadow-camera-far={14}
        />
      ) : null}
      {/* Emissive additive floor halo under the candles (no bloom pass needed). */}
      <ChandelierHalo y={-position[1] + 0.05} />
    </group>
  )
}

function ChandelierHalo({ y }: { y: number }) {
  const texture = useMemo(() => getSoftGlowTexture(), [])
  const material = useMemo(
    () =>
      new THREE.MeshBasicMaterial({
        map: texture,
        color: DARK_PALETTE.candle,
        transparent: true,
        opacity: 0.16,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        toneMapped: false,
      }),
    [texture]
  )
  useEffect(() => () => material.dispose(), [material])
  if (!texture) return null
  return (
    <mesh
      position={[0, y, 0]}
      rotation={[-Math.PI / 2, 0, 0]}
      scale={[2.6, 2.4, 1]}
      material={material}
      renderOrder={2}
      name="chandelier-halo"
    >
      <planeGeometry args={[1, 1]} />
    </mesh>
  )
}

// ── Floor candelabra ─────────────────────────────────────────────────────────

export interface CandelabraProps {
  position: readonly [number, number, number]
  rotationY?: number
  reducedMotion?: boolean
  /** Point-light intensity (0 → no light, flames only). */
  lightIntensity?: number
}

export function Candelabra({
  position,
  rotationY = 0,
  reducedMotion = false,
  lightIntensity = 5,
}: CandelabraProps) {
  const geometries = useMemo(() => getCandelabraGeometries(), [])
  const flamesRef = useRef<THREE.Mesh>(null)
  const lightRef = useRef<THREE.PointLight>(null)
  const iron = sharedRealMaterial("iron")

  useFrame((state) => {
    const t = state.clock.elapsedTime + position[0] * 1.7
    const wobble = reducedMotion
      ? 0.25
      : 0.25 +
        0.17 * Math.sin(t * 8.1) +
        0.09 * Math.sin(t * 3.7 + 0.6)
    const flames = flamesRef.current?.material as
      | THREE.MeshStandardMaterial
      | undefined
    if (flames) flames.emissiveIntensity = 2.7 + wobble * 2.2
    if (lightRef.current) {
      lightRef.current.intensity = lightIntensity * (0.86 + wobble * 0.55)
    }
  })

  return (
    <group position={[position[0], position[1], position[2]]} rotation={[0, rotationY, 0]} name="candelabra">
      <mesh geometry={geometries.iron} material={iron} castShadow />
      <mesh geometry={geometries.wax} material={mat.wax} castShadow />
      <mesh ref={flamesRef} geometry={geometries.flames} material={mat.flame} />
      {lightIntensity > 0 ? (
        <pointLight
          ref={lightRef}
          position={[geometries.flameCentre[0], geometries.flameCentre[1], geometries.flameCentre[2]]}
          color={DARK_PALETTE.candle}
          intensity={lightIntensity}
          distance={5}
          decay={2}
        />
      ) : null}
    </group>
  )
}

// ── Grimoire bookcase ────────────────────────────────────────────────────────

export function Bookcase({
  position,
  rotationY = Math.PI / 2,
}: {
  position: readonly [number, number, number]
  rotationY?: number
}) {
  const frame = useMemo(() => getBookcaseGeometry(), [])
  const books = useMemo<BookPose[]>(() => getBookcaseBooks(), [])
  const meshRef = useRef<THREE.InstancedMesh>(null)
  const wood = sharedRealMaterial("walnut")

  useEffect(() => {
    const mesh = meshRef.current
    if (!mesh) return
    const dummy = new THREE.Object3D()
    const color = new THREE.Color()
    for (let i = 0; i < books.length; i++) {
      const b = books[i]
      dummy.position.set(b.x, b.y, b.z)
      dummy.rotation.set(0, 0, b.tilt)
      dummy.scale.set(b.width, b.height, b.depth)
      dummy.updateMatrix()
      mesh.setMatrixAt(i, dummy.matrix)
      color.set(b.color)
      mesh.setColorAt(i, color)
    }
    mesh.instanceMatrix.needsUpdate = true
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true
    mesh.computeBoundingSphere()
  }, [books])

  return (
    <group position={[position[0], position[1], position[2]]} rotation={[0, rotationY, 0]} name="bookcase">
      <mesh geometry={frame} material={wood} castShadow receiveShadow />
      <instancedMesh
        ref={meshRef}
        args={[undefined, mat.book, books.length]}
        frustumCulled={false}
        castShadow
        name="grimoires"
      >
        <boxGeometry args={[1, 1, 1]} />
      </instancedMesh>
      {/* A skull resting on the top shelf edge. */}
      <Skull position={[-0.1, 2.58, 0.1]} rotationY={0.3} scale={0.85} />
    </group>
  )
}

// ── Skull ────────────────────────────────────────────────────────────────────

export function Skull({
  position,
  rotationY = 0,
  scale = 1,
}: {
  position: readonly [number, number, number]
  rotationY?: number
  scale?: number
}) {
  const geometries = useMemo(() => getSkullGeometries(), [])
  return (
    <group
      position={[position[0], position[1], position[2]]}
      rotation={[0, rotationY, 0]}
      scale={scale}
      name="skull"
    >
      <mesh geometry={geometries.bone} material={mat.bone} castShadow />
      <mesh geometry={geometries.sockets} material={mat.socket} />
    </group>
  )
}

// ── Alchemy worktable with glowing potions, skull, scrolls + arcane orb ──────

export function AlchemyTable({
  position,
  rotationY = 0.14,
}: {
  position: readonly [number, number, number]
  rotationY?: number
}) {
  const table = useMemo(() => getAlchemyTableGeometry(), [])
  const scroll = useMemo(() => getScrollGeometry(), [])
  const wood = sharedRealMaterial("walnut")
  const brass = sharedRealMaterial("brass")
  const glass = useMemo(
    () =>
      new THREE.MeshPhysicalMaterial({
        name: "real_orb_glass",
        color: "#e8f1ff",
        roughness: 0.03,
        metalness: 0,
        transmission: 1,
        ior: 1.4,
        thickness: 0.08,
        transparent: true,
        opacity: 0.32,
        depthWrite: false,
        envMapIntensity: 1.6,
      }),
    []
  )
  const coreMaterial = useMemo(
    () =>
      new THREE.MeshStandardMaterial({
        name: "real_orb_core",
        color: "#c8b8ff",
        emissive: DARK_PALETTE.arcaneViolet,
        emissiveIntensity: 2.2,
        roughness: 0.3,
      }),
    []
  )
  useEffect(
    () => () => {
      glass.dispose()
      coreMaterial.dispose()
    },
    [glass, coreMaterial]
  )
  const orbRef = useRef<THREE.Mesh>(null)
  useFrame((state) => {
    const t = state.clock.elapsedTime
    if (orbRef.current) {
      orbRef.current.rotation.y = t * 0.6
      orbRef.current.rotation.x = Math.sin(t * 0.5) * 0.3
      const material = orbRef.current.material as THREE.MeshStandardMaterial
      material.emissiveIntensity = 1.9 + 0.5 * Math.sin(t * 1.8)
    }
  })

  const top = 0.81
  return (
    <group name="alchemy-table" position={[position[0], position[1], position[2]]} rotation={[0, rotationY, 0]}>
      <mesh geometry={table} material={wood} castShadow receiveShadow />

      {/* Glowing potions (real container GLBs, tinted arcane). */}
      <RealContainer
        type="liquid"
        materialId={731}
        logo={null}
        size={0.34}
        position={[-0.44, top, 0.02]}
        rotation={[0, 0.35, 0]}
        showLabel={false}
        tint="#2fe0b4"
      />
      <RealContainer
        type="gas"
        materialId={732}
        logo={null}
        size={0.38}
        position={[-0.2, top, -0.14]}
        rotation={[0, -0.3, 0]}
        showLabel={false}
        tint="#b07bff"
      />
      <RealContainer
        type="liquid"
        materialId={733}
        logo={null}
        size={0.3}
        position={[0.48, top, -0.14]}
        rotation={[0, 0.7, 0]}
        showLabel={false}
        tint="#ff8a3c"
      />
      <RealContainer
        type="solid"
        materialId={734}
        logo={null}
        size={0.28}
        position={[0.26, top, 0.1]}
        rotation={[0, -0.4, 0]}
        showLabel={false}
        tint="#7bffd9"
      />

      {/* Skull + arcane crystal orb on its iron ring stand. */}
      <Skull position={[-0.06, top, 0.24]} rotationY={0.2} scale={0.86} />
      <group position={[0.52, top, 0.17]} name="arcane-orb">
        <mesh rotation={[Math.PI / 2, 0, 0]} material={brass} castShadow>
          <torusGeometry args={[0.095, 0.02, 10, 28]} />
        </mesh>
        <mesh position={[0, 0.135, 0]} material={glass} renderOrder={3}>
          <sphereGeometry args={[0.12, 28, 20]} />
        </mesh>
        <mesh ref={orbRef} position={[0, 0.135, 0]} material={coreMaterial}>
          <icosahedronGeometry args={[0.06, 1]} />
        </mesh>
        <pointLight position={[0, 0.16, 0]} color={DARK_PALETTE.arcaneViolet} intensity={2.4} distance={2.2} decay={2} />
      </group>

      {/* Scrolls on the lower shelf + scattered on the floor by the front leg. */}
      <mesh geometry={scroll} material={mat.scroll} position={[0, 0.225, 0.08]} rotation={[0, 0.5, 0]} castShadow />
      <mesh geometry={scroll} material={mat.scroll} position={[0.62, 0.0, 0.42]} rotation={[0, 1.1, 0]} castShadow />
    </group>
  )
}

// ── Barrel ───────────────────────────────────────────────────────────────────

export function Barrel({
  position,
  rotationY = 0,
  scale = 1,
}: {
  position: readonly [number, number, number]
  rotationY?: number
  scale?: number
}) {
  const geometries = useMemo(() => getBarrelGeometries(), [])
  const wood = sharedRealMaterial("walnut")
  const iron = sharedRealMaterial("iron")
  return (
    <group
      position={[position[0], position[1], position[2]]}
      rotation={[0, rotationY, 0]}
      scale={scale}
      name="barrel"
    >
      <mesh geometry={geometries.wood} material={wood} castShadow receiveShadow />
      <mesh geometry={geometries.hoops} material={iron} castShadow />
    </group>
  )
}

// ── Arcane crystal cluster ───────────────────────────────────────────────────

export function CrystalCluster({
  position,
  color = DARK_PALETTE.arcaneViolet,
  seed = 1,
  scale = 1,
}: {
  position: readonly [number, number, number]
  color?: string
  seed?: number
  scale?: number
}) {
  const geometry = useMemo(() => getCrystalClusterGeometry(seed), [seed])
  const material = useMemo(
    () =>
      new THREE.MeshStandardMaterial({
        name: "real_crystal",
        color: new THREE.Color(color).multiplyScalar(0.55),
        emissive: color,
        emissiveIntensity: 1.15,
        roughness: 0.15,
        metalness: 0.25,
        flatShading: true,
        envMapIntensity: 1.3,
      }),
    [color]
  )
  useEffect(() => () => material.dispose(), [material])
  return (
    <group position={[position[0], position[1], position[2]]} scale={scale} name="crystal-cluster">
      <mesh geometry={geometry} material={material} castShadow />
      <pointLight position={[0, 0.35, 0]} color={color} intensity={1.6} distance={2.4} decay={2} />
    </group>
  )
}

// ── Cobwebs (thin line geometry in the top corners) ──────────────────────────

export function Cobwebs() {
  const web = useMemo(() => getCobwebGeometry(0.95, 7, 3), [])
  const webSmall = useMemo(() => getCobwebGeometry(0.7, 6, 3), [])
  const material = mat.cobweb
  // Web geometry lives in the +X/+Y quadrant: rotate z by −π/2 so the fan
  // hangs from the corner point (top-left) toward +X / −Y.
  return (
    <group name="cobwebs">
      <lineSegments
        geometry={web}
        material={material}
        position={[-4.94, 5.2, -3.94]}
        rotation={[0, 0, -Math.PI / 2]}
      />
      <lineSegments
        geometry={webSmall}
        material={material}
        position={[4.94, 5.2, -3.9]}
        rotation={[0, Math.PI, Math.PI / 2]}
      />
      <lineSegments
        geometry={webSmall}
        material={material}
        position={[-4.94, 4.1, 3.9]}
        rotation={[0, Math.PI / 2, -Math.PI / 2]}
      />
    </group>
  )
}

// ── Moon shaft (soft volumetric-looking additive planes + floor pool) ────────

export const MOON_SHAFT = {
  from: [-3.7, 4.55, -3.86] as const,
  to: [-0.95, 0.05, -0.1] as const,
  width: 1.75,
} as const

export function MoonShaft() {
  const texture = useMemo(() => getMoonShaftTexture(), [])
  const glow = useMemo(() => getSoftGlowTexture(), [])
  const shaftGeometry = useMemo(() => {
    const from = new THREE.Vector3(...MOON_SHAFT.from)
    const to = new THREE.Vector3(...MOON_SHAFT.to)
    const dir = to.clone().sub(from)
    const length = dir.length()
    dir.normalize()
    const quaternion = new THREE.Quaternion().setFromUnitVectors(
      new THREE.Vector3(0, 1, 0),
      dir
    )
    const mid = from.clone().add(to).multiplyScalar(0.5)
    return { length, quaternion, mid }
  }, [])

  const beamMaterial = useMemo(
    () =>
      new THREE.MeshBasicMaterial({
        map: texture,
        color: DARK_PALETTE.moon,
        transparent: true,
        opacity: 0.17,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
        toneMapped: false,
        fog: false,
      }),
    [texture]
  )
  const poolMaterial = useMemo(
    () =>
      new THREE.MeshBasicMaterial({
        map: glow,
        color: DARK_PALETTE.moon,
        transparent: true,
        opacity: 0.22,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        toneMapped: false,
      }),
    [glow]
  )
  useEffect(
    () => () => {
      beamMaterial.dispose()
      poolMaterial.dispose()
    },
    [beamMaterial, poolMaterial]
  )
  if (!texture || !glow) return null

  const { length, quaternion, mid } = shaftGeometry
  return (
    <group name="moon-shaft">
      {[0, 0.62, -0.62].map((yaw, index) => (
        <group key={yaw} position={mid} quaternion={quaternion}>
          <mesh
            rotation={[0, yaw, 0]}
            scale={[MOON_SHAFT.width * (index === 0 ? 1.15 : 0.85), length, 1]}
            material={beamMaterial}
            renderOrder={2}
          >
            <planeGeometry args={[1, 1]} />
          </mesh>
        </group>
      ))}
      {/* Cold light pool where the moonbeam lands. */}
      <mesh
        position={[-1.05, 0.034, -0.08]}
        rotation={[-Math.PI / 2, 0, 0.5]}
        scale={[3.0, 2.1, 1]}
        material={poolMaterial}
        renderOrder={2}
        name="moon-pool"
      >
        <planeGeometry args={[1, 1]} />
      </mesh>
    </group>
  )
}

// ── Moonlit dust motes drifting in the beam (instanced micro-spheres) ────────

const ROOM_MOTE_COUNT = 22

export function RoomDustMotes({ reducedMotion = false }: { reducedMotion?: boolean }) {
  const meshRef = useRef<THREE.InstancedMesh>(null)
  const seeds = useMemo(
    () =>
      Array.from({ length: ROOM_MOTE_COUNT }, (_, i) => {
        const h = (n: number) => {
          const v = Math.sin((i + 1) * n * 12.9898) * 43758.5453
          return v - Math.floor(v)
        }
        const t = 0.18 + h(1) * 0.72
        const spread = 0.16 + t * 0.5
        return {
          x: MOON_SHAFT.from[0] + (MOON_SHAFT.to[0] - MOON_SHAFT.from[0]) * t + (h(2) - 0.5) * spread * 2,
          y: MOON_SHAFT.from[1] + (MOON_SHAFT.to[1] - MOON_SHAFT.from[1]) * t + (h(3) - 0.5) * 0.5,
          z: MOON_SHAFT.from[2] + (MOON_SHAFT.to[2] - MOON_SHAFT.from[2]) * t + (h(4) - 0.5) * spread * 2,
          size: 0.012 + h(5) * 0.016,
          phase: h(6) * Math.PI * 2,
          speed: 0.2 + h(7) * 0.4,
        }
      }),
    []
  )
  const dummy = useMemo(() => new THREE.Object3D(), [])
  const material = useMemo(
    () =>
      new THREE.MeshBasicMaterial({
        name: "real_dust_mote",
        color: "#c8d8ff",
        transparent: true,
        opacity: 0.55,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        toneMapped: false,
      }),
    []
  )
  useEffect(() => () => material.dispose(), [material])

  useEffect(() => {
    const mesh = meshRef.current
    if (!mesh) return
    for (let i = 0; i < seeds.length; i++) {
      const s = seeds[i]
      dummy.position.set(s.x, s.y, s.z)
      dummy.scale.setScalar(s.size)
      dummy.updateMatrix()
      mesh.setMatrixAt(i, dummy.matrix)
    }
    mesh.instanceMatrix.needsUpdate = true
  }, [seeds, dummy])

  useFrame((state) => {
    const mesh = meshRef.current
    if (!mesh || reducedMotion) return
    const t = state.clock.elapsedTime
    for (let i = 0; i < seeds.length; i++) {
      const s = seeds[i]
      dummy.position.set(
        s.x + Math.sin(t * s.speed + s.phase) * 0.2,
        s.y + Math.sin(t * s.speed * 0.7 + s.phase * 1.6) * 0.16,
        s.z + Math.cos(t * s.speed * 0.6 + s.phase) * 0.14
      )
      dummy.scale.setScalar(s.size * (0.7 + 0.3 * Math.sin(t * 1.3 + s.phase * 2)))
      dummy.updateMatrix()
      mesh.setMatrixAt(i, dummy.matrix)
    }
    mesh.instanceMatrix.needsUpdate = true
  })

  return (
    <instancedMesh
      ref={meshRef}
      args={[undefined, material, ROOM_MOTE_COUNT]}
      frustumCulled={false}
      name="room-dust-motes"
    >
      <icosahedronGeometry args={[1, 1]} />
    </instancedMesh>
  )
}

/** Re-exported helper for building custom merged props in tests/tools. */
export { trs }
