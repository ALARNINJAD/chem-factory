/**
 * `RealContainer` — one material vessel rendered with the v2 GLB models
 * (`bowl.glb` for solids, `liquid_bottle.glb` for potions, `gas_bottle.glb`
 * for gases / unknown), physical glass, logo-tinted fill and a physical logo
 * label.
 *
 * Origin = base centre (the models stand on their shelf board / float above a
 * cauldron); `size` is the reference vessel edge (0.42 = natural GLB scale,
 * matching `CONTAINER_BASE_SIZE`). No floating 2D badges: quantity lives in the
 * DOM overlays; favorites get a tiny 3D brass star.
 */
import { useCallback, useMemo, useRef } from "react"
import * as THREE from "three"

import {
  CONTAINER_BASE_SIZE,
  type ContainerType,
  type ContainerTypeSource,
} from "@/lib/container"
import type { LogoGrid, SigilSeed } from "@/lib/logo"
import { LogoDecal } from "@/three/logos/LogoDecal"
import { FallbackContainer } from "./ProceduralFallbacks"
import { RealModel } from "./RealModel"
import type { RealModelName } from "./realAssets"
import {
  REAL_CONTAINER_MODELS,
  containerLabelPlacement,
  containerLook,
  mixHex,
  resolveRealContainerKind,
} from "./realLayout"
import {
  applyRealGlass,
  sharedRealMaterial,
} from "./realMaterials"

// ── Shared brass star (favorite marker) ──────────────────────────────────────

let favoriteStarGeometry: THREE.ExtrudeGeometry | null = null
let favoriteStarMaterial: THREE.MeshStandardMaterial | null = null

function getFavoriteStarGeometry(): THREE.ExtrudeGeometry {
  if (favoriteStarGeometry) return favoriteStarGeometry
  const shape = new THREE.Shape()
  const outer = 0.044
  const inner = 0.019
  for (let i = 0; i < 10; i++) {
    const radius = i % 2 === 0 ? outer : inner
    const angle = (i / 10) * Math.PI * 2 + Math.PI / 2
    const x = Math.cos(angle) * radius
    const y = Math.sin(angle) * radius
    if (i === 0) shape.moveTo(x, y)
    else shape.lineTo(x, y)
  }
  shape.closePath()
  favoriteStarGeometry = new THREE.ExtrudeGeometry(shape, {
    depth: 0.014,
    bevelEnabled: true,
    bevelThickness: 0.006,
    bevelSize: 0.006,
    bevelSegments: 2,
  })
  favoriteStarGeometry.center()
  favoriteStarGeometry.computeVertexNormals()
  return favoriteStarGeometry
}

function getFavoriteStarMaterial(): THREE.MeshStandardMaterial {
  if (favoriteStarMaterial) return favoriteStarMaterial
  favoriteStarMaterial = new THREE.MeshStandardMaterial({
    name: "real_favorite_star",
    color: "#f2b33d",
    metalness: 0.9,
    roughness: 0.24,
    emissive: "#b06f18",
    emissiveIntensity: 0.35,
  })
  return favoriteStarMaterial
}

/** Star offset (model space, scale 1) per container kind. */
const STAR_POSITION: Readonly<Record<ContainerType, readonly [number, number, number]>> = {
  solid: [0.152, 0.225, 0.15],
  liquid: [0.115, 0.305, 0.1],
  gas: [0.105, 0.3, 0.09],
  unknown: [0.105, 0.3, 0.09],
}

// ── Component ────────────────────────────────────────────────────────────────

export interface RealContainerProps {
  /** Material meta (`material_type` / `material_name`) for type resolution. */
  meta?: ContainerTypeSource | null
  /** Explicit container kind (or raw material type); wins over `meta` when set. */
  type?: ContainerType | string | null
  /** Server 10×10 `material_logo` hex grid; missing/malformed → sigil fallback. */
  logo?: LogoGrid | null
  /** Material id (sigil fallback seed). */
  materialId: SigilSeed
  /** Material name (seeded-name type fallback). */
  materialName?: string | null
  /** Vessel reference edge in parent units (default 0.42 = GLB scale 1). */
  size?: number
  /** Base-centre position in parent space. */
  position?: readonly [number, number, number]
  rotation?: readonly [number, number, number]
  /** Extra uniform scale multiplier (default 1). */
  scale?: number
  visible?: boolean
  /** Attach the physical logo label + plaque (default true). */
  showLabel?: boolean
  /** Tiny 3D brass star for favorites. */
  favorite?: boolean
  /** Skip the label decal even when `showLabel` is true (unlabelled props). */
  hideLogo?: boolean
  /** Explicit arcane fill/glow colour override (dressing potions / wells). */
  tint?: string | null
  name?: string
}

function sanitizeScale(value: number | undefined): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? value
    : 1
}

/** One real 3D material container. Presentational only. */
export function RealContainer({
  meta,
  type,
  logo = null,
  materialId,
  materialName,
  size = CONTAINER_BASE_SIZE,
  position,
  rotation,
  scale = 1,
  visible = true,
  showLabel = true,
  favorite = false,
  hideLogo = false,
  tint = null,
  name,
}: RealContainerProps) {
  const kind = resolveRealContainerKind({ type, meta, materialName })
  const modelName = REAL_CONTAINER_MODELS[kind] as RealModelName
  const baseLook = useMemo(() => containerLook(kind, logo), [kind, logo])
  const look = useMemo(() => {
    if (!tint) return baseLook
    return {
      fill: tint,
      glow: mixHex(tint, "#0a0a18", 0.35),
      glaze: mixHex("#24444c", tint, 0.72),
    }
  }, [baseLook, tint])
  const label = useMemo(() => containerLabelPlacement(kind), [kind])

  const edge =
    Number.isFinite(size) && size > 0 ? size : CONTAINER_BASE_SIZE
  const groupScale = (edge / CONTAINER_BASE_SIZE) * sanitizeScale(scale)

  const ownedRef = useRef<THREE.Material[]>([])

  // Per-instance material overrides (never mutate shared template materials).
  const handleInstance = useCallback(
    (scene: THREE.Object3D | null) => {
      for (const material of ownedRef.current) {
        try {
          material.dispose()
        } catch {
          // ignore
        }
      }
      ownedRef.current = []
      if (!scene) return
      applyRealGlass(scene)

      scene.traverse((object) => {
        const mesh = object as THREE.Mesh
        if (!mesh.isMesh || Array.isArray(mesh.material) || !mesh.material) return
        const material = mesh.material as THREE.MeshStandardMaterial
        const materialNameKey = material.name
        const recolor = (
          fill: string,
          glow: string,
          emissiveIntensity: number,
          roughness: number,
          opacity?: number
        ) => {
          const clone = material.clone() as THREE.MeshStandardMaterial
          clone.color.set(fill)
          clone.emissive.set(glow)
          clone.emissiveIntensity = emissiveIntensity
          clone.roughness = roughness
          if (opacity !== undefined) {
            clone.transparent = true
            clone.opacity = opacity
            clone.depthWrite = false
            mesh.renderOrder = 1
          }
          mesh.material = clone
          mesh.castShadow = opacity === undefined
          ownedRef.current.push(clone)
        }
        switch (materialNameKey) {
          case "potion_liquid":
            recolor(look.fill, look.glow, 0.85, 0.14, 0.94)
            break
          case "gas_volume":
            recolor(look.fill, look.glow, 0.75, 0.4, 0.2)
            break
          case "gas_swirl":
            recolor(look.fill, look.glow, 1.5, 0.3, 0.72)
            break
          case "ceramic_glaze_inner": {
            const clone = material.clone() as THREE.MeshStandardMaterial
            clone.color.set(look.glaze)
            clone.roughness = 0.2
            mesh.material = clone
            ownedRef.current.push(clone)
            break
          }
          default:
            break
        }
      })
    },
    [look.fill, look.glow, look.glaze]
  )

  const pos: [number, number, number] | undefined = position
    ? [position[0], position[1], position[2]]
    : undefined
  const rot: [number, number, number] | undefined = rotation
    ? [rotation[0], rotation[1], rotation[2]]
    : undefined

  const starPosition = STAR_POSITION[kind]

  return (
    <group
      name={name ?? `real-container-${kind}`}
      position={pos}
      rotation={rot}
      scale={groupScale}
      visible={visible}
    >
      <RealModel
        model={modelName}
        fallback={<FallbackContainer kind={kind} />}
        onInstance={handleInstance}
        name="container-model"
      />

      {showLabel ? (
        <>
          {label.plaque ? (
            <mesh
              position={[
                label.plaque.position[0],
                label.plaque.position[1],
                label.plaque.position[2],
              ]}
              material={sharedRealMaterial("brass")}
              castShadow
            >
              <boxGeometry
                args={[label.plaque.width, label.plaque.height, label.plaque.depth]}
              />
            </mesh>
          ) : null}
          {!hideLogo ? (
            <LogoDecal
              logo={logo}
              materialId={materialId}
              type={kind}
              position={label.position}
              scale={label.size}
              renderOrder={3}
            />
          ) : null}
        </>
      ) : null}

      {favorite ? (
        <mesh
          geometry={getFavoriteStarGeometry()}
          material={getFavoriteStarMaterial()}
          position={[starPosition[0], starPosition[1], starPosition[2]]}
          rotation={[0, 0.25, -0.12]}
          castShadow
          name="favorite-star-3d"
        />
      ) : null}
    </group>
  )
}

export default RealContainer
