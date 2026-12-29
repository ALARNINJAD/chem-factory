/**
 * `Container` — one material container (shelf slot, floating mixer result,
 * decorative jar) rendered as a 32×32 sprite plane plus a separate 10×10 logo
 * decal (design 04 §7.2, §7.4, §13.2; HVR §3; AM §2.7, §4).
 *
 * Render path:
 * 1. `useSprite(spec.assetId)` returns the procedural fallback synchronously
 *    (containers have none → `null`) and upgrades in place once the remote
 *    32×32 sprite loads.
 * 2. While the sprite texture is `null`, `ContainerFallback` draws the
 *    procedural bowl / gas bottle / bulb flask / sealed jar with the same
 *    `LogoDecal` quad.
 * 3. With a sprite, a single alpha-tested `MeshBasicMaterial` plane renders the
 *    sprite and `LogoDecal` sits over the type's logo rect (1 logo texel = 1
 *    container texel, 0.25 px in front; `polygonOffset` + renderOrder 2).
 * 4. Optional badges (both via `showBadges`, default on): qty chip at the
 *    bottom-right when `quantity > 1` or overfull (`qtyChipLabel`), favorite
 *    star sticker at the top-right when the `star` sprite is available.
 *
 * Everything is authored in a unit container (plane edge 1, origin at centre)
 * and the outer group is scaled by `size × scale` — so the decal, chip and
 * star offsets stay proportional at any size. No pointer handlers: the drag
 * layer / parent attaches interaction to the group or to an enclosing mesh.
 */
import { useMemo } from "react"
import type { ThreeElements } from "@react-three/fiber"
import * as THREE from "three"

import {
  CONTAINER_BASE_SIZE,
  FAVORITE_STAR_LOCAL,
  QTY_CHIP_FONT_PX,
  QTY_CHIP_LOCAL,
  QTY_CHIP_SIZE,
  containerSpec,
  containerType,
  isContainerType,
  logoDecalOffsetZ,
  logoDecalPlacement,
  qtyChipLabel,
  type ContainerType,
  type ContainerTypeSource,
} from "@/lib/container"
import type { LogoGrid, SigilSeed } from "@/lib/logo"
import { LOGO_DECAL_RENDER_ORDER, LogoDecal } from "@/three/logos/LogoDecal"
import { getPlaneGeometry } from "@/three/materials/geometries"
import { PALETTE } from "@/three/materials/palette"
import { useSprite } from "@/three/materials/spriteLoader"
import { ContainerFallback } from "./ContainerFallback"

// ── Shared sprite / overlay materials ────────────────────────────────────────

type SpriteMaterialVariant = "sprite" | "overlay"

interface SpriteMaterialPair {
  readonly sprite: THREE.MeshBasicMaterial
  readonly overlay: THREE.MeshBasicMaterial
}

let spriteMaterials = new WeakMap<THREE.Texture, SpriteMaterialPair>()
const liveSpriteMaterials = new Set<THREE.MeshBasicMaterial>()

function buildSpriteMaterial(
  texture: THREE.Texture,
  variant: SpriteMaterialVariant
): THREE.MeshBasicMaterial {
  // Alpha-tested cutout in the opaque pass: exact colours under `flat`
  // (`toneMapped=false`), depth-written so later decals/overlays layer cleanly.
  const material = new THREE.MeshBasicMaterial({
    map: texture,
    transparent: variant === "overlay",
    alphaTest: 0.5,
    toneMapped: false,
    depthWrite: variant !== "overlay",
    depthTest: true,
    ...(variant === "overlay"
      ? { polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -4 }
      : {}),
  })
  material.name = variant === "overlay" ? "container-overlay" : "container-sprite"
  liveSpriteMaterials.add(material)
  return material
}

/**
 * Shared `MeshBasicMaterial` for a sprite texture (nearest, alphaTest 0.5,
 * `toneMapped=false`). `"sprite"` is the opaque-pass container plane;
 * `"overlay"` is the transparent-pass sticker material for the qty chip and
 * favorite star (no depth writes, polygon offset).
 */
export function getContainerSpriteMaterial(
  texture: THREE.Texture,
  variant: SpriteMaterialVariant = "sprite"
): THREE.MeshBasicMaterial {
  let pair = spriteMaterials.get(texture)
  if (!pair) {
    pair = {
      sprite: buildSpriteMaterial(texture, "sprite"),
      overlay: buildSpriteMaterial(texture, "overlay"),
    }
    spriteMaterials.set(texture, pair)
  }
  return pair[variant]
}

/** Disposes every shared container sprite/overlay material (scene unmount / tests). */
export function disposeContainerSpriteMaterials(): void {
  for (const material of liveSpriteMaterials) {
    try {
      material.dispose()
    } catch {
      // Disposal must never break unmount.
    }
  }
  liveSpriteMaterials.clear()
  spriteMaterials = new WeakMap()
}

/** Number of live container sprite/overlay materials (tests / diagnostics). */
export function containerSpriteMaterialCount(): number {
  return liveSpriteMaterials.size
}

// ── Qty chip CanvasTexture (cached per label) ────────────────────────────────

const chipTextureCache = new Map<string, THREE.CanvasTexture | null>()

function drawQtyChip(label: string): THREE.CanvasTexture | null {
  try {
    if (typeof document === "undefined") return null
    const canvas = document.createElement("canvas")
    canvas.width = QTY_CHIP_SIZE.width
    canvas.height = QTY_CHIP_SIZE.height
    const ctx = canvas.getContext("2d")
    if (!ctx) return null
    // Plaque style (HVR §1/§3): Deep Wood fill, Oak border, Parchment text.
    ctx.fillStyle = PALETTE.deepWood
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    ctx.fillStyle = PALETTE.oakBrown
    ctx.fillRect(0, 0, canvas.width, 1)
    ctx.fillRect(0, canvas.height - 1, canvas.width, 1)
    ctx.fillRect(0, 0, 1, canvas.height)
    ctx.fillRect(canvas.width - 1, 0, 1, canvas.height)
    ctx.fillStyle = PALETTE.parchment
    ctx.textAlign = "center"
    ctx.textBaseline = "middle"
    let fontPx = QTY_CHIP_FONT_PX
    const maxWidth = canvas.width - 4
    const setFont = (px: number) => {
      ctx.font = `600 ${px}px "Pixelify Sans Variable", "Pixelify Sans", monospace`
    }
    setFont(fontPx)
    while (fontPx > 5 && ctx.measureText(label).width > maxWidth) {
      fontPx -= 1
      setFont(fontPx)
    }
    ctx.fillText(label, canvas.width / 2, canvas.height / 2 + 0.5)
    const texture = new THREE.CanvasTexture(canvas)
    texture.name = `qty-chip:${label}`
    texture.magFilter = THREE.NearestFilter
    texture.minFilter = THREE.NearestFilter
    texture.generateMipmaps = false
    texture.colorSpace = THREE.SRGBColorSpace
    texture.needsUpdate = true
    return texture
  } catch {
    return null
  }
}

/**
 * Cached 32×16 qty chip `CanvasTexture` for a label (`×3`, `12/10`), or `null`
 * when 2D canvas is unavailable (SSR/jsdom). Null results are cached too.
 * Painted 1:1: Deep Wood plaque, Oak 1 px border, Parchment Pixelify Sans 8 px
 * (auto-shrinks to fit 28 px width, min 5 px).
 */
export function getQtyChipTexture(label: string): THREE.CanvasTexture | null {
  if (chipTextureCache.has(label)) return chipTextureCache.get(label) ?? null
  const texture = drawQtyChip(label)
  chipTextureCache.set(label, texture)
  return texture
}

/** Disposes every cached qty chip texture and clears the cache. */
export function clearQtyChipTextureCache(): void {
  for (const texture of chipTextureCache.values()) {
    try {
      texture?.dispose()
    } catch {
      // ignore
    }
  }
  chipTextureCache.clear()
}

/** Number of cached qty chip labels (tests / diagnostics). */
export function qtyChipCacheSize(): number {
  return chipTextureCache.size
}

// ── Component ────────────────────────────────────────────────────────────────

/** Props of {@link Container}. */
export interface ContainerProps {
  /** Material meta (`material_type` / `material_name`) for C27 type resolution. */
  meta?: ContainerTypeSource | null
  /** Explicit container kind (or raw material type); wins over `meta` when set. */
  type?: ContainerType | string | null
  /** Server 10×10 `material_logo` hex grid; missing/malformed → sigil fallback. */
  logo?: LogoGrid | null
  /** Material id (sigil fallback seed, UI keys). */
  materialId: SigilSeed
  /** Material name (seeded-name type fallback when `meta`/`type` are absent). */
  materialName?: string | null
  /** Container plane edge in parent-local units (default 0.42). */
  size?: number
  position?: readonly [number, number, number]
  rotation?: readonly [number, number, number]
  /** Extra uniform scale multiplier on top of `size` (default 1; drag lift 1.12). */
  scale?: number
  /**
   * Accepted for API symmetry with other props: no shadow map is ever used and
   * shelf containers sit on boards, so nothing extra is drawn.
   */
  softShadow?: boolean
  /** Stack size for the qty chip (`×qty` when > 1, `qty/capacity` when overfull). */
  quantity?: number
  /** Slot capacity (10/20) for the overfull check. */
  capacity?: number
  /** Favorite star sticker at the top-right (outside the logo). */
  favorite?: boolean
  visible?: boolean
  /** Render the qty chip / favorite star stickers (default true). */
  showBadges?: boolean
  /** Force the procedural fallback even when a sprite texture exists. */
  forceFallback?: boolean
}

/**
 * Resolves the container kind for a `Container`:
 * - explicit resolved kind (`solid` | `gas` | `liquid` | `unknown`) → as is;
 * - other raw `type` strings (`""`, legacy/invalid values) → `containerType`
 *   with the raw value as `material_type`, falling back to the seeded name
 *   (`materialName`, else `meta.material_name`);
 * - no `type` → `containerType(meta, materialName)` (C27).
 */
export function resolveContainerKind(input: {
  readonly type?: string | null
  readonly meta?: ContainerTypeSource | null
  readonly materialName?: string | null
}): ContainerType {
  const { type, meta, materialName } = input
  if (isContainerType(type)) return type
  if (type !== undefined && type !== null) {
    return containerType(
      { material_type: type },
      materialName ?? meta?.material_name
    )
  }
  return containerType(meta, materialName)
}

function sanitizeScale(value: number | undefined): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? value
    : 1
}

/**
 * One material container (sprite plane or procedural fallback + logo decal +
 * optional qty chip / favorite star). No pointer handlers are attached.
 */
export function Container({
  meta,
  type,
  logo = null,
  materialId,
  materialName,
  size = CONTAINER_BASE_SIZE,
  position,
  rotation,
  scale = 1,
  quantity,
  capacity,
  favorite = false,
  visible = true,
  showBadges = true,
  forceFallback = false,
}: ContainerProps) {
  const kind: ContainerType = resolveContainerKind({ type, meta, materialName })
  const spec = containerSpec(kind)
  const sprite = useSprite(spec.assetId)
  const spriteTexture = forceFallback ? null : sprite.texture
  const star = useSprite("star")
  const starTexture = star.texture

  const chipLabel = showBadges ? qtyChipLabel(quantity, capacity) : null
  const chipTexture = useMemo(
    () => (chipLabel ? getQtyChipTexture(chipLabel) : null),
    [chipLabel]
  )

  const edge =
    Number.isFinite(size) && size > 0 ? size : CONTAINER_BASE_SIZE
  const groupScale = edge * sanitizeScale(scale)
  const pos: [number, number, number] | undefined = position
    ? [position[0], position[1], position[2]]
    : undefined
  const rot: [number, number, number] | undefined = rotation
    ? [rotation[0], rotation[1], rotation[2]]
    : undefined

  const overlayZ = logoDecalOffsetZ(1, QTY_CHIP_LOCAL.zOffsetPx)
  const starZ = logoDecalOffsetZ(1, FAVORITE_STAR_LOCAL.zOffsetPx)

  return (
    <group
      position={pos}
      rotation={rot}
      scale={groupScale}
      visible={visible}
      name={`container-${kind}`}
    >
      {spriteTexture ? (
        <>
          <mesh
            geometry={getPlaneGeometry(1, 1)}
            material={getContainerSpriteMaterial(spriteTexture, "sprite")}
            renderOrder={0}
            name="container-sprite"
          />
          <LogoDecal
            logo={logo}
            materialId={materialId}
            type={kind}
            rect={spec.logoRect}
            containerSize={1}
            renderOrder={LOGO_DECAL_RENDER_ORDER}
          />
        </>
      ) : (
        <ContainerFallback
          type={kind}
          logo={logo}
          materialId={materialId}
          size={1}
        />
      )}

      {showBadges && chipTexture ? (
        <mesh
          geometry={getPlaneGeometry(1, 1)}
          material={getContainerSpriteMaterial(chipTexture, "overlay")}
          position={[QTY_CHIP_LOCAL.x, QTY_CHIP_LOCAL.y, overlayZ]}
          scale={[QTY_CHIP_LOCAL.width, QTY_CHIP_LOCAL.height, 1]}
          renderOrder={4}
          name="qty-chip"
        />
      ) : null}

      {showBadges && favorite && starTexture ? (
        <mesh
          geometry={getPlaneGeometry(1, 1)}
          material={getContainerSpriteMaterial(starTexture, "overlay")}
          position={[FAVORITE_STAR_LOCAL.x, FAVORITE_STAR_LOCAL.y, starZ]}
          scale={[FAVORITE_STAR_LOCAL.size, FAVORITE_STAR_LOCAL.size, 1]}
          renderOrder={4}
          name="favorite-star"
        />
      ) : null}
    </group>
  )
}

/** Sample decal placement for a kind in unit-container coordinates (debug/tests). */
export function unitDecalPlacement(kind: ContainerType): {
  readonly x: number
  readonly y: number
  readonly z: number
  readonly width: number
  readonly height: number
} {
  const rect = containerSpec(kind).logoRect
  const placement = logoDecalPlacement(rect, 1)
  return { ...placement, z: logoDecalOffsetZ(1) }
}

/** R3F element type re-exported for hosts that type container slots. */
export type ContainerElements = ThreeElements["group"]
