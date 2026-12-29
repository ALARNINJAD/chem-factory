/**
 * `ContainerFallback` — procedural R3F container meshes used whenever the
 * 32×32 container sprite is unavailable (MinIO down / first frame before the
 * sprite arrives) and for decorative pantry jars (design 04 §7.4, §13.2;
 * HVR §3; AM §2.7).
 *
 * One unit container = a 1×1×1 box centred at the origin, base at y = −0.42,
 * so the component snaps into the same slot as a 32×32 sprite plane. Four
 * distinguishable silhouettes:
 * - `solid`   wide wooden bowl + heaped mound (widest, low)
 * - `gas`     tall stoppered glass bottle with vapour band (tallest, slim)
 * - `liquid`  round bulb flask with blue liquid fill + cork
 * - `unknown` sealed jar with lid + knob
 *
 * Materials are shared `MeshLambertMaterial`s per palette colour (lit by the
 * hub's warm lights; no shadow maps). The logo is the same 10×10 `LogoDecal`
 * quad used on sprite containers (1 logo texel = 1 container texel), mounted
 * on the front of the vessel.
 */
import type { ThreeElements } from "@react-three/fiber"
import * as THREE from "three"

import {
  CONTAINER_ACCENTS,
  CONTAINER_LOGO_SIZE,
  CONTAINER_SPRITE_SIZE,
  toContainerType,
  type ContainerType,
} from "@/lib/container"
import type { LogoGrid, SigilSeed } from "@/lib/logo"
import { LogoDecal } from "@/three/logos/LogoDecal"
import { getCylinderGeometry } from "@/three/materials/geometries"
import { PALETTE } from "@/three/materials/palette"

/** One stacked cylinder of a procedural container (unit-container coords). */
export interface FallbackPart {
  readonly color: string
  readonly radiusTop: number
  readonly radiusBottom: number
  readonly height: number
  readonly segments: number
  /** Centre Y in unit-container coordinates (+Y up, container centred at 0). */
  readonly y: number
}

const SEGMENTS = 10

/**
 * Stacked-cylinder recipes per container kind (unit container, edge 1).
 * Every silhouette stays inside x ∈ [−0.5, 0.5], y ∈ [−0.5, 0.5].
 */
export const FALLBACK_PARTS: Readonly<
  Record<ContainerType, readonly FallbackPart[]>
> = {
  // Wide wooden bowl (foot + tapered body + rim) with heaped mound.
  solid: [
    { color: PALETTE.deepWood, radiusTop: 0.24, radiusBottom: 0.24, height: 0.04, segments: SEGMENTS, y: -0.4 },
    { color: CONTAINER_ACCENTS.solid, radiusTop: 0.33, radiusBottom: 0.22, height: 0.28, segments: SEGMENTS, y: -0.245 },
    { color: PALETTE.oakBrown, radiusTop: 0.37, radiusBottom: 0.35, height: 0.05, segments: SEGMENTS, y: -0.08 },
    { color: PALETTE.amber, radiusTop: 0.1, radiusBottom: 0.3, height: 0.16, segments: SEGMENTS, y: 0.025 },
  ],
  // Tall stoppered glassy gas bottle: foot + body + tinted vapour band + cap + stopper.
  gas: [
    { color: PALETTE.deepWood, radiusTop: 0.2, radiusBottom: 0.2, height: 0.04, segments: SEGMENTS, y: -0.4 },
    { color: PALETTE.glassBlue, radiusTop: 0.17, radiusBottom: 0.19, height: 0.44, segments: SEGMENTS, y: -0.16 },
    { color: CONTAINER_ACCENTS.gas, radiusTop: 0.195, radiusBottom: 0.195, height: 0.16, segments: SEGMENTS, y: -0.27 },
    { color: PALETTE.amber, radiusTop: 0.2, radiusBottom: 0.175, height: 0.08, segments: SEGMENTS, y: 0.1 },
    { color: PALETTE.oakBrown, radiusTop: 0.07, radiusBottom: 0.085, height: 0.09, segments: SEGMENTS, y: 0.185 },
  ],
  // Round bulb flask: blue liquid fill + glass cone + neck + lip + cork.
  liquid: [
    { color: PALETTE.potionBlue, radiusTop: 0.27, radiusBottom: 0.2, height: 0.12, segments: SEGMENTS, y: -0.36 },
    { color: PALETTE.glassBlue, radiusTop: 0.09, radiusBottom: 0.27, height: 0.26, segments: SEGMENTS, y: -0.17 },
    { color: PALETTE.glassBlue, radiusTop: 0.075, radiusBottom: 0.085, height: 0.13, segments: SEGMENTS, y: 0.025 },
    { color: PALETTE.glassBlue, radiusTop: 0.11, radiusBottom: 0.11, height: 0.035, segments: SEGMENTS, y: 0.108 },
    { color: CONTAINER_ACCENTS.solid, radiusTop: 0.065, radiusBottom: 0.055, height: 0.085, segments: SEGMENTS, y: 0.165 },
  ],
  // Sealed jar: parchment body + shoulder + oak lid + knob.
  unknown: [
    { color: PALETTE.parchment, radiusTop: 0.29, radiusBottom: 0.25, height: 0.34, segments: SEGMENTS, y: -0.25 },
    { color: PALETTE.parchment, radiusTop: 0.2, radiusBottom: 0.29, height: 0.08, segments: SEGMENTS, y: -0.02 },
    { color: PALETTE.oakBrown, radiusTop: 0.22, radiusBottom: 0.22, height: 0.07, segments: SEGMENTS, y: 0.055 },
    { color: PALETTE.deepWood, radiusTop: 0.06, radiusBottom: 0.06, height: 0.05, segments: SEGMENTS, y: 0.115 },
  ],
}

/**
 * Centre of the logo decal on the front (+Z) of each procedural vessel
 * (unit-container coordinates). Decal quad edge = 10/32 = 0.3125.
 */
export const FALLBACK_DECAL_ANCHORS: Readonly<
  Record<ContainerType, { readonly y: number; readonly z: number }>
> = {
  solid: { y: -0.245, z: 0.318 },
  gas: { y: -0.24, z: 0.207 },
  liquid: { y: -0.17, z: 0.288 },
  unknown: { y: -0.25, z: 0.282 },
}

/** Decal quad edge in unit-container coordinates (10/32). */
export const FALLBACK_DECAL_SIZE = CONTAINER_LOGO_SIZE / CONTAINER_SPRITE_SIZE

// ── Shared lit materials (one per palette colour) ────────────────────────────

const fallbackMaterials = new Map<string, THREE.MeshLambertMaterial>()

/** Shared `MeshLambertMaterial` for a palette hex (created lazily). */
export function getFallbackMaterial(hex: string): THREE.MeshLambertMaterial {
  const existing = fallbackMaterials.get(hex)
  if (existing) return existing
  const material = new THREE.MeshLambertMaterial({ color: new THREE.Color(hex) })
  material.name = `container-fallback:${hex}`
  fallbackMaterials.set(hex, material)
  return material
}

/** Disposes all shared fallback materials (scene unmount / tests). */
export function disposeContainerFallbackMaterials(): void {
  for (const material of fallbackMaterials.values()) {
    try {
      material.dispose()
    } catch {
      // Disposal must never break unmount.
    }
  }
  fallbackMaterials.clear()
}

/** Number of live shared fallback materials (tests / diagnostics). */
export function containerFallbackMaterialCount(): number {
  return fallbackMaterials.size
}

// ── Component ────────────────────────────────────────────────────────────────

/** Props of {@link ContainerFallback}. */
export interface ContainerFallbackProps {
  /** Container kind (invalid/unknown → sealed jar). */
  type?: ContainerType | string | null
  /** Server 10×10 logo hex grid; missing/malformed → sigil fallback. */
  logo?: LogoGrid | null
  /** Material id (sigil fallback seed). */
  materialId?: SigilSeed | null
  /** Uniform scale in parent-local units (default 1 = unit container). */
  size?: number
  position?: readonly [number, number, number]
  rotation?: readonly [number, number, number]
  /** Hide the logo decal (e.g. decorative pantry jars). */
  showLogo?: boolean
}

/**
 * Procedural container meshes + logo decal in unit-container coordinates
 * (edge 1). `Container` scales it into the slot; standalone callers (decor
 * nook, hero diorama) pass `size` / `position`.
 */
export function ContainerFallback({
  type,
  logo = null,
  materialId = "",
  size = 1,
  position,
  rotation,
  showLogo = true,
}: ContainerFallbackProps) {
  const kind = toContainerType(type)
  const parts = FALLBACK_PARTS[kind]
  const anchor = FALLBACK_DECAL_ANCHORS[kind]

  const pos: [number, number, number] | undefined = position
    ? [position[0], position[1], position[2]]
    : undefined
  const rot: [number, number, number] | undefined = rotation
    ? [rotation[0], rotation[1], rotation[2]]
    : undefined

  return (
    <group
      position={pos}
      rotation={rot}
      scale={size}
      name={`container-fallback-${kind}`}
    >
      {parts.map((part, index) => (
        <mesh
          key={index}
          geometry={getCylinderGeometry(
            part.radiusTop,
            part.radiusBottom,
            part.height,
            part.segments
          )}
          material={getFallbackMaterial(part.color)}
          position={[0, part.y, 0]}
        />
      ))}
      {showLogo ? (
        <LogoDecal
          logo={logo}
          materialId={materialId}
          type={kind}
          containerSize={1}
          scale={FALLBACK_DECAL_SIZE}
          position={[0, anchor.y, anchor.z]}
          renderOrder={3}
        />
      ) : null}
    </group>
  )
}

/** R3F element type re-exported for hosts that type fallback slots. */
export type ContainerFallbackElements = ThreeElements["group"]
