/**
 * Mixer pedestal (design 04 §7.2/§7.5, HVR §4, AM §2.3).
 *
 * Renders one empty or locked mixer slot, front-facing +Z:
 * - `pedestalEmpty` sprite (or optional `pedestalLocked` sprite when locked)
 *   with nearest-filtered alpha-test plane; locked ×0.65 dim on the empty art;
 * - procedural stone cylinder fallback (shared `stone-hearth` texture) when no
 *   pedestal sprite is available (MinIO down / jsdom);
 * - modelled stone numeral 1–4 (3×5 pixel blocks, one instanced draw call) so
 *   the DOM plate can stay two short lines (HVR §4);
 * - locked only: tarp strip + rope over the mouth, `padlock` tag on the
 *   front-right rim and the price `plaque` at front-centre. No text is baked
 *   into WebGL (F8): the DOM plate reads the price and is projected from
 *   `mixerPlaqueAnchor(slot)` / anchor ids from `mixerAnchorIds(slot)`.
 *
 * No interactivity (HubScene + DOM hotspot plates own clicks). `price` is
 * accepted as visual metadata for API symmetry; it never changes geometry.
 *
 * This file also exports the tiny shared "station kit" (material caches and
 * the `PixelBlocks` instanced primitive) imported by `Cauldron.tsx`, so all
 * four stations share one material pool and stay inside the scene budget.
 */
import { useLayoutEffect, useMemo, useRef } from "react"
import * as THREE from "three"

import type { MixerSlot } from "@/api/types"
import {
  getBoxGeometry,
  getCylinderGeometry,
  getPlaneGeometry,
} from "../materials/geometries"
import { PALETTE } from "../materials/palette"
import { useSprite } from "../materials/spriteLoader"
import {
  MIXER_LOCK,
  MIXER_PLAQUE,
  PEDESTAL,
  mixerStation,
  type Vec3,
} from "../hearthLayout"

// ── Shared station kit (materials + instanced pixel blocks) ──────────────────

/** Options of {@link stationBasicMaterial}. */
export interface StationBasicOptions {
  map?: THREE.Texture | null
  transparent?: boolean
  opacity?: number
  alphaTest?: number
  depthWrite?: boolean
  blending?: THREE.Blending
  side?: THREE.Side
}

const basicCache = new Map<string, THREE.MeshBasicMaterial>()
const lambertCache = new Map<string, THREE.MeshLambertMaterial>()

/**
 * Shared unlit `MeshBasicMaterial` (`toneMapped: false`, exact palette /
 * sprite colours under the flat canvas) keyed by colour + options. Cached for
 * the lifetime of the scene: callers must not mutate the returned material
 * (animate mesh transforms, or allocate a dedicated material).
 */
export function stationBasicMaterial(
  color: string,
  options: StationBasicOptions = {}
): THREE.MeshBasicMaterial {
  const map = options.map ?? null
  const transparent = options.transparent ?? false
  const opacity = options.opacity ?? 1
  const alphaTest = options.alphaTest ?? 0
  const depthWrite = options.depthWrite ?? true
  const blending = options.blending ?? THREE.NormalBlending
  const side = options.side ?? THREE.FrontSide
  const key = [
    color,
    map?.uuid ?? "-",
    transparent ? 1 : 0,
    opacity,
    alphaTest,
    depthWrite ? 1 : 0,
    blending,
    side,
  ].join("|")
  const cached = basicCache.get(key)
  if (cached) return cached
  const material = new THREE.MeshBasicMaterial({
    color,
    map,
    transparent,
    opacity,
    alphaTest,
    depthWrite,
    blending,
    side,
    toneMapped: false,
  })
  material.name = `station-basic:${color}`
  basicCache.set(key, material)
  return material
}

/** Options of {@link stationLambertMaterial}. */
export interface StationLambertOptions {
  map?: THREE.Texture | null
  /** Emissive colour floor (defaults to `color`). */
  emissive?: string
  /** Emissive strength (default 0.35) so bodies stay readable without lights. */
  emissiveIntensity?: number
}

/** Shared lit `MeshLambertMaterial` keyed by colour + options. */
export function stationLambertMaterial(
  color: string,
  options: StationLambertOptions = {}
): THREE.MeshLambertMaterial {
  const map = options.map ?? null
  const emissive = options.emissive ?? color
  const emissiveIntensity = options.emissiveIntensity ?? 0.35
  const key = [color, map?.uuid ?? "-", emissive, emissiveIntensity].join("|")
  const cached = lambertCache.get(key)
  if (cached) return cached
  const material = new THREE.MeshLambertMaterial({
    color,
    map,
    emissive,
    emissiveIntensity,
  })
  material.name = `station-lambert:${color}`
  lambertCache.set(key, material)
  return material
}

/** One box of a {@link PixelBlocks} glyph, positioned in the parent's space. */
export interface PixelBlock {
  readonly x: number
  readonly y: number
  readonly z: number
  readonly w?: number
  readonly h?: number
  readonly d?: number
}

/**
 * Instanced unit cubes forming a pixel-art glyph/trim (stone numerals, tier
 * cues). One draw call, shared unit box geometry, shared material.
 */
export function PixelBlocks({
  blocks,
  color,
}: {
  blocks: readonly PixelBlock[]
  color: string
}) {
  const ref = useRef<THREE.InstancedMesh>(null)
  const geometry = getBoxGeometry(1, 1, 1)
  const material = stationBasicMaterial(color)
  useLayoutEffect(() => {
    const mesh = ref.current
    if (!mesh) return
    const matrix = new THREE.Matrix4()
    const position = new THREE.Vector3()
    const quaternion = new THREE.Quaternion()
    const scale = new THREE.Vector3()
    for (let i = 0; i < blocks.length; i++) {
      const block = blocks[i]
      position.set(block.x, block.y, block.z)
      scale.set(block.w ?? 1, block.h ?? 1, block.d ?? 1)
      matrix.compose(position, quaternion, scale)
      mesh.setMatrixAt(i, matrix)
    }
    mesh.instanceMatrix.needsUpdate = true
  }, [blocks])
  return (
    <instancedMesh
      ref={ref}
      args={[geometry, material, blocks.length]}
      frustumCulled={false}
    />
  )
}

// ── Stone numerals 1–4 (HVR §4: modelled, not baked text) ────────────────────

/** 3×5 pixel bitmaps for the pedestal numerals 1–4 (rows top → bottom). */
export const PEDESTAL_NUMERALS: Readonly<Record<MixerSlot, readonly string[]>> =
  {
    1: [".#.", "##.", ".#.", ".#.", "###"],
    2: ["###", "..#", "###", "#..", "###"],
    3: ["###", "..#", "###", "..#", "###"],
    4: ["#.#", "#.#", "###", "..#", "..#"],
  }

/**
 * Converts a slot numeral into pixel blocks centred on `origin`. Pure helper
 * (unit-tested): `cell` is the block size, `depth` its thickness along Z.
 */
export function numeralBlocks(
  slot: MixerSlot,
  origin: Vec3,
  cell: number,
  depth = 0.04
): PixelBlock[] {
  const rows = PEDESTAL_NUMERALS[slot]
  const width = rows[0].length * cell
  const height = rows.length * cell
  const blocks: PixelBlock[] = []
  for (let r = 0; r < rows.length; r++) {
    for (let c = 0; c < rows[r].length; c++) {
      if (rows[r][c] !== "#") continue
      blocks.push({
        x: origin[0] - width / 2 + (c + 0.5) * cell,
        y: origin[1] + height / 2 - (r + 0.5) * cell,
        z: origin[2],
        w: cell,
        h: cell,
        d: depth,
      })
    }
  }
  return blocks
}

// ── Pedestal component ───────────────────────────────────────────────────────

/** Locked pedestal dim tint (×0.65 on sprite art, HVR §4 / §7.5). */
export const PEDESTAL_LOCKED_TINT = "#a6a6a6"

export interface PedestalProps {
  /** Mixer slot 1..4 (stone numeral + anchor ids). */
  slot: MixerSlot
  /** Locked/purchasable look: dimmed stone, tarp + rope, padlock. */
  locked?: boolean
  /**
   * Server `purchase_cost` (visual metadata only; text lives in DOM plates).
   * `null`/`undefined` still draws the plaque frame — the DOM plate shows
   * `LOCKED` without a number.
   */
  price?: number | null
  /**
   * Padlock tag visibility (default: `locked`). The overlay tag is skipped
   * when the baked `pedestal-locked` art is loaded (that sprite already
   * paints a padlock + chain); it is drawn for the empty-art ×0.65 and
   * procedural pedestal paths.
   */
  showLock?: boolean
  /** Stone numeral visibility (default: true). */
  showNumeral?: boolean
  /**
   * Price/state plaque frame at front-centre (default: true — HVR §4: one
   * compact plate per pedestal; the DOM plate projects onto this anchor).
   */
  showPlaque?: boolean
  /** Root position override (default `[0, 0, 0]`, parent places the station). */
  position?: [number, number, number]
}

/**
 * Static pedestal for a mixer slot. Purely presentational — no pointer
 * handlers, no animation loops, no state.
 */
export function Pedestal({
  slot,
  locked = false,
  showLock,
  showNumeral = true,
  showPlaque = true,
  position = [0, 0, 0],
}: PedestalProps) {
  const withLock = showLock ?? locked
  const empty = useSprite("pedestalEmpty")
  const lockedSprite = useSprite("pedestalLocked")
  const stone = useSprite("stoneHearth")
  const plaque = useSprite("plaque")
  const padlock = useSprite("padlock")

  const layout = mixerStation(slot)
  const plaqueLocal: [number, number, number] = [
    layout.plaqueAnchor[0] - layout.position[0],
    layout.plaqueAnchor[1],
    layout.plaqueAnchor[2] - layout.position[2],
  ]
  const lockLocal: [number, number, number] = [
    layout.lockAnchor[0] - layout.position[0],
    layout.lockAnchor[1],
    layout.lockAnchor[2] - layout.position[2],
  ]

  // Locked prefers the dedicated P1 art; else the empty art dimmed ×0.65.
  const usesLockedArt = locked && lockedSprite.texture !== null
  const spriteTexture = locked
    ? (lockedSprite.texture ?? empty.texture)
    : empty.texture
  const spriteTint = locked && !usesLockedArt ? PEDESTAL_LOCKED_TINT : "#ffffff"

  const stoneMaterial = stationLambertMaterial(
    locked ? PEDESTAL_LOCKED_TINT : "#ffffff",
    {
      map: stone.texture,
      emissive: locked ? "#3D4248" : "#8A8F96",
      emissiveIntensity: 0.32,
    }
  )
  const tarpMaterial = stationLambertMaterial("#8C6A46")
  const ropeMaterial = stationLambertMaterial("#D8BC92")
  const plaqueFallback = stationLambertMaterial(PALETTE.oakBrown)
  const plaqueInset = stationLambertMaterial(PALETTE.deepWood)
  const lockBody = stationLambertMaterial(PALETTE.brassGold)
  const lockShackle = stationLambertMaterial("#B8791A")

  // Numeral sits on the drum front; the sprite path places it just in front
  // of the sprite plane at the painted front-face height.
  const numeral = useMemo(
    () =>
      spriteTexture
        ? numeralBlocks(slot, [0, 0.3, 0.06], 0.045, 0.03)
        : numeralBlocks(slot, [0, 0.4, 0.53], 0.055, 0.04),
    [slot, spriteTexture]
  )
  const numeralColor = locked ? "#CFC5AE" : PALETTE.parchment

  return (
    <group position={position}>
      {spriteTexture ? (
        <mesh
          geometry={getPlaneGeometry(1, 1)}
          position={[0, PEDESTAL.spriteCenterY, 0]}
          scale={[PEDESTAL.spriteSize, PEDESTAL.spriteSize, 1]}
          material={stationBasicMaterial(spriteTint, {
            map: spriteTexture,
            transparent: true,
            alphaTest: 0.5,
          })}
        />
      ) : (
        <group name="pedestal-stone">
          <mesh
            geometry={getCylinderGeometry(0.52, PEDESTAL.baseRadius, 0.22, 12)}
            position={[0, 0.11, 0]}
            material={stoneMaterial}
          />
          <mesh
            geometry={getCylinderGeometry(PEDESTAL.topRadius, 0.56, 0.4, 12)}
            position={[0, 0.42, 0]}
            material={stoneMaterial}
          />
        </group>
      )}

      {showNumeral ? (
        <PixelBlocks blocks={numeral} color={numeralColor} />
      ) : null}

      {locked ? (
        // Tarp strip + rope over the mouth (HVR §4 locked look), sized to
        // sit inside the 0.7 u wide top rim of the locked/empty pedestal art.
        <group
          name="pedestal-tarp"
          position={[0, PEDESTAL.height + 0.05, 0.0]}
          rotation={[0, 0.5, 0]}
        >
          <mesh
            geometry={getBoxGeometry(0.56, 0.03, 0.15)}
            material={tarpMaterial}
          />
          <mesh
            geometry={getBoxGeometry(0.62, 0.026, 0.045)}
            position={[0, 0.028, 0]}
            material={ropeMaterial}
          />
        </group>
      ) : null}

      {showPlaque ? (
        plaque.texture ? (
          <mesh
            geometry={getPlaneGeometry(1, 1)}
            position={plaqueLocal}
            scale={[MIXER_PLAQUE.width, MIXER_PLAQUE.height, 1]}
            material={stationBasicMaterial("#ffffff", {
              map: plaque.texture,
              transparent: true,
              alphaTest: 0.5,
            })}
            renderOrder={1}
          />
        ) : (
          // Procedural plaque frame: oak plate + dark inset for the DOM text.
          <group name="pedestal-plaque" position={plaqueLocal}>
            <mesh
              geometry={getBoxGeometry(
                MIXER_PLAQUE.width - 0.02,
                MIXER_PLAQUE.height - 0.02,
                0.05
              )}
              material={plaqueFallback}
            />
            <mesh
              geometry={getBoxGeometry(
                MIXER_PLAQUE.width - 0.12,
                MIXER_PLAQUE.height - 0.09,
                0.02
              )}
              position={[0, 0, 0.03]}
              material={plaqueInset}
            />
          </group>
        )
      ) : null}

      {withLock && !usesLockedArt ? (
        // The P1 `pedestal-locked` art already paints a padlock + chain, so
        // the overlay tag is only added for the empty-art ×0.65 and
        // procedural pedestal paths (HVR §4: padlock tag on locked slots).
        padlock.texture ? (
          <mesh
            geometry={getPlaneGeometry(1, 1)}
            position={lockLocal}
            scale={[MIXER_LOCK.size, MIXER_LOCK.size, 1]}
            material={stationBasicMaterial("#ffffff", {
              map: padlock.texture,
              transparent: true,
              alphaTest: 0.5,
            })}
            renderOrder={2}
          />
        ) : (
          <group name="pedestal-padlock" position={lockLocal}>
            <mesh
              geometry={getBoxGeometry(0.17, 0.14, 0.05)}
              material={lockBody}
            />
            <mesh
              geometry={getBoxGeometry(0.1, 0.11, 0.04)}
              position={[0, 0.09, -0.01]}
              material={lockShackle}
            />
          </group>
        )
      ) : null}
    </group>
  )
}
