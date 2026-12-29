/**
 * `LogoDecal` — a separate 10×10 logo quad layered over a container plane
 * (design 04 §7.4; AM §4 decal contract; HVR §3).
 *
 * - Texture: shared 10×10 `DataTexture` from `LogoTextureCache` (nearest, no
 *   mipmaps, sRGB, `flipY=false`) — valid server `material_logo` hex grid or
 *   deterministic sigil fallback; never blank.
 * - Placement: pass `rect` (the container's logo pixel rect on its 32×32
 *   sprite) plus `containerSize` (edge length of the container plane). The
 *   decal is then placed at the rect centre and sized to the rect so 1 logo
 *   texel = 1 container texel, lifted 0.25 sprite texels (+Z) in front of the
 *   container plane. Explicit `position` / `scale` override the automatic
 *   placement for custom hosts (crates, notes, previews).
 * - Material: shared per texture (`getLogoDecalMaterial`), `MeshBasicMaterial`
 *   (`toneMapped=false`), `depthWrite=false` + `polygonOffset` + a higher
 *   `renderOrder` so it never z-fights or gets tone-shifted under `flat`.
 * - The plane geometry is the shared unit plane from `geometries.ts`, scaled
 *   by the mesh; nothing here is disposed on unmount (shared caches).
 */
import { useMemo } from "react"
import type { ThreeElements } from "@react-three/fiber"
import * as THREE from "three"

import {
  CONTAINER_BASE_SIZE,
  CONTAINER_LOGO_SIZE,
  CONTAINER_SPRITE_SIZE,
  logoDecalOffsetZ,
  logoDecalPlacement,
  type LogoRect,
} from "@/lib/container"
import type { LogoGrid, SigilSeed } from "@/lib/logo"
import { getPlaneGeometry } from "@/three/materials/geometries"
import { getLogoTexture } from "./LogoTextureCache"

/** Default render order of a decal (containers render at 0). */
export const LOGO_DECAL_RENDER_ORDER = 2

// ── Shared decal materials (one per logo texture) ────────────────────────────

let decalMaterials = new WeakMap<THREE.Texture, THREE.MeshBasicMaterial>()
const liveDecalMaterials = new Set<THREE.MeshBasicMaterial>()

/**
 * Shared decal material for a logo texture: unlit, exact colours
 * (`toneMapped=false`), no depth writes, polygon offset towards the camera
 * and alpha-tested opaque sampling. Cached per texture so the scene stays
 * within its material budget.
 */
export function getLogoDecalMaterial(
  texture: THREE.Texture
): THREE.MeshBasicMaterial {
  const existing = decalMaterials.get(texture)
  if (existing) return existing
  const material = new THREE.MeshBasicMaterial({
    map: texture,
    transparent: false,
    depthWrite: false,
    depthTest: true,
    toneMapped: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -4,
  })
  material.name = "logo-decal"
  decalMaterials.set(texture, material)
  liveDecalMaterials.add(material)
  return material
}

/**
 * Disposes every shared decal material and clears the cache (scene unmount /
 * tests). Only call after decals are unmounted; decals mounted later get fresh
 * materials.
 */
export function clearLogoDecalMaterials(): void {
  for (const material of liveDecalMaterials) {
    try {
      material.dispose()
    } catch {
      // Disposal must never break unmount.
    }
  }
  liveDecalMaterials.clear()
  decalMaterials = new WeakMap()
}

/** Number of live shared decal materials (tests / diagnostics). */
export function logoDecalMaterialCount(): number {
  return liveDecalMaterials.size
}

// ── Component ────────────────────────────────────────────────────────────────

/** Props of {@link LogoDecal}. */
export interface LogoDecalProps {
  /** Server `material_logo` hex grid; missing/malformed → sigil fallback. */
  logo?: LogoGrid | null
  /** Material id seeding the sigil fallback (decorative when `logo` is valid). */
  materialId?: SigilSeed | null
  /** Material/container type for the sigil accent (`solid` | `gas` | `liquid`). */
  type?: string | null
  /** Decal centre in parent-local space. Default: over `rect` at `offsetZ`. */
  position?: readonly [number, number, number]
  rotation?: readonly [number, number, number]
  /** Quad width & height (parent-local units). Default: `rect` size or 10/32 base. */
  scale?: number | readonly [number, number]
  /** Logo pixel rect on the 32×32 container sprite (top-left origin). */
  rect?: LogoRect
  /** Edge length of the container plane in parent-local units. */
  containerSize?: number
  /** +Z lift in front of the container plane (default 0.25 sprite texels). */
  offsetZ?: number
  visible?: boolean
  /** Default {@link LOGO_DECAL_RENDER_ORDER}. */
  renderOrder?: number
}

/**
 * Renders the 10×10 logo quad for one material. Use inside a container group:
 *
 * ```tsx
 * <LogoDecal
 *   logo={logo}
 *   materialId={materialId}
 *   type={spec.type}
 *   rect={spec.logoRect}
 *   containerSize={size}
 * />
 * ```
 */
export function LogoDecal({
  logo = null,
  materialId = "",
  type,
  position,
  rotation,
  scale,
  rect,
  containerSize = CONTAINER_BASE_SIZE,
  offsetZ,
  visible = true,
  renderOrder = LOGO_DECAL_RENDER_ORDER,
}: LogoDecalProps) {
  const texture = useMemo(
    () => getLogoTexture(logo, materialId, type),
    [logo, materialId, type]
  )
  const material = useMemo(() => getLogoDecalMaterial(texture), [texture])

  const placement = rect ? logoDecalPlacement(rect, containerSize) : null
  const zLift = offsetZ ?? logoDecalOffsetZ(containerSize)

  let width: number
  let height: number
  if (scale !== undefined) {
    if (Array.isArray(scale)) {
      width = scale[0]
      height = scale[1]
    } else {
      width = scale as number
      height = width
    }
  } else if (placement) {
    width = placement.width
    height = placement.height
  } else {
    width = (CONTAINER_BASE_SIZE * CONTAINER_LOGO_SIZE) / CONTAINER_SPRITE_SIZE
    height = width
  }

  const pos: [number, number, number] = position
    ? [position[0], position[1], position[2]]
    : placement
      ? [placement.x, placement.y, zLift]
      : [0, 0, zLift]

  const rot: [number, number, number] | undefined = rotation
    ? [rotation[0], rotation[1], rotation[2]]
    : undefined

  return (
    <mesh
      geometry={getPlaneGeometry(1, 1)}
      material={material}
      position={pos}
      rotation={rot}
      scale={[width, height, 1]}
      renderOrder={renderOrder}
      visible={visible}
      name="logo-decal"
    />
  )
}

/** R3F element type re-exported for host components that type decal slots. */
export type LogoDecalElements = ThreeElements["mesh"]
