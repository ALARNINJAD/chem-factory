/**
 * Real-3D asset pipeline for the v2 hub (true GLB models + PBR textures).
 *
 * Two independent loading channels, both cached by URL:
 *
 * 1. **Models** — `GLTFLoader` via R3F `useLoader` + `<Suspense>`. Each URL is
 *    parsed once, then `optimizeRealModel` collapses the GLB's many small
 *    meshes into one mesh per material family (keeping animated / overridden
 *    nodes such as `brew`, `chest_lid`, `robot_head` as separate units). Every
 *    mounted instance gets a cheap `clone(true)` of that optimized template
 *    (geometries and materials stay shared).
 * 2. **Textures** — a small `useSyncExternalStore` cache around
 *    `THREE.TextureLoader` so surfaces upgrade in place when the 512 px
 *    background textures arrive (no Suspense needed for albedo maps). Every
 *    texture is `SRGBColorSpace`, `RepeatWrapping`, anisotropy 4.
 *
 * URLs follow `${env.assetBaseUrl}/game/v2/{models,textures}/<name>.{glb,png}`.
 * Failures reject the loader promise and are caught by the per-model error
 * boundary in `RealModel.tsx`, which renders a procedural 3D fallback — the
 * hub never depends on MinIO being reachable.
 */
import { useCallback, useEffect, useMemo, useSyncExternalStore } from "react"
import { useLoader } from "@react-three/fiber"
import * as THREE from "three"
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js"
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js"

import { env } from "@/lib/env"
import { canonicalMaterial } from "./realMaterials"

// ── Asset names & URLs ───────────────────────────────────────────────────────

/** All 12 v2 GLB models. */
export const REAL_MODELS = [
  "bowl",
  "cauldron",
  "chest",
  "coin",
  "crate",
  "gas_bottle",
  "lantern",
  "liquid_bottle",
  "market_stall",
  "pedestal",
  "robot",
  "shelf_bay",
] as const
export type RealModelName = (typeof REAL_MODELS)[number]

/** All 8 v2 PBR base-colour textures. */
export const REAL_TEXTURES = [
  "awning_fabric",
  "banner_cloth",
  "brass_brushed",
  "parchment",
  "plaster_wall",
  "stone_hearth",
  "wood_floor",
  "wood_walnut",
] as const
export type RealTextureName = (typeof REAL_TEXTURES)[number]

/** Public URL of a v2 GLB model (resolved live from `env.assetBaseUrl`). */
export function modelUrl(name: RealModelName): string {
  return `${env.assetBaseUrl}/game/v2/models/${name}.glb`
}

/** Public URL of a v2 texture PNG (resolved live from `env.assetBaseUrl`). */
export function textureUrl(name: RealTextureName): string {
  return `${env.assetBaseUrl}/game/v2/textures/${name}.png`
}

// ── Texture store (useSyncExternalStore, no Suspense) ────────────────────────

/** Anisotropy applied to every real texture. */
export const REAL_TEXTURE_ANISOTROPY = 4

interface TextureRecord {
  texture: THREE.Texture | null
  failed: boolean
  started: boolean
  listeners: Set<() => void>
}

const textureRecords = new Map<string, TextureRecord>()
const textureLoader = new THREE.TextureLoader()

function recordFor(url: string): TextureRecord {
  let record = textureRecords.get(url)
  if (!record) {
    record = {
      texture: null,
      failed: false,
      started: false,
      listeners: new Set(),
    }
    textureRecords.set(url, record)
  }
  return record
}

function notifyRecord(record: TextureRecord): void {
  for (const listener of [...record.listeners]) listener()
}

/** Configures a freshly loaded texture for sRGB albedo tiling. */
export function configureRealTexture(
  texture: THREE.Texture,
  name = "real:texture"
): THREE.Texture {
  texture.name = name
  texture.colorSpace = THREE.SRGBColorSpace
  texture.wrapS = THREE.RepeatWrapping
  texture.wrapT = THREE.RepeatWrapping
  texture.anisotropy = REAL_TEXTURE_ANISOTROPY
  texture.magFilter = THREE.LinearFilter
  texture.minFilter = THREE.LinearMipmapLinearFilter
  texture.generateMipmaps = true
  texture.needsUpdate = true
  return texture
}

/** Starts (or joins) the load of a texture URL; resolves `null` on failure. */
export function loadRealTextureUrl(url: string): Promise<THREE.Texture | null> {
  const record = recordFor(url)
  if (record.texture) return Promise.resolve(record.texture)
  if (record.failed) return Promise.resolve(null)
  if (record.started) {
    return new Promise((resolve) => {
      const check = () => {
        if (record.texture || record.failed) {
          record.listeners.delete(check)
          resolve(record.texture)
        }
      }
      record.listeners.add(check)
    })
  }
  record.started = true
  return new Promise((resolve) => {
    textureLoader.load(
      url,
      (texture) => {
        configureRealTexture(texture, `real:${url}`)
        record.texture = texture
        notifyRecord(record)
        resolve(texture)
      },
      undefined,
      () => {
        record.failed = true
        notifyRecord(record)
        resolve(null)
      }
    )
  })
}

/** Joins (and starts on first subscriber) the load for a named v2 texture. */
export function loadRealTexture(
  name: RealTextureName
): Promise<THREE.Texture | null> {
  return loadRealTextureUrl(textureUrl(name))
}

/** Synchronous peek at a cached texture (never starts a load). */
export function peekRealTexture(name: RealTextureName): THREE.Texture | null {
  return textureRecords.get(textureUrl(name))?.texture ?? null
}

function subscribeRealTexture(url: string, listener: () => void): () => void {
  const record = recordFor(url)
  record.listeners.add(listener)
  if (!record.started && !record.texture && !record.failed) {
    void loadRealTextureUrl(url)
  }
  return () => {
    record.listeners.delete(listener)
  }
}

const noopSubscribe = () => () => {}
const nullSnapshot = () => null

/**
 * Returns the v2 texture for `name`, or `null` while loading / when the asset
 * is unavailable (callers fall back to a solid PBR colour).
 */
export function useRealTexture(
  name: RealTextureName | null | undefined
): THREE.Texture | null {
  const url = name ? textureUrl(name) : null
  const subscribe = useCallback(
    (listener: () => void) =>
      url ? subscribeRealTexture(url, listener) : () => {},
    [url]
  )
  const getSnapshot = useCallback(
    () => (url ? (textureRecords.get(url)?.texture ?? null) : null),
    [url]
  )
  return useSyncExternalStore(
    url ? subscribe : noopSubscribe,
    url ? getSnapshot : nullSnapshot,
    nullSnapshot
  )
}

/**
 * Returns a tiled clone of a named texture (repeat `rx` × `ry`), disposed when
 * the repeat changes or the component unmounts. `null` while unavailable.
 */
export function useTiledRealTexture(
  name: RealTextureName,
  repeatX: number,
  repeatY: number
): THREE.Texture | null {
  const source = useRealTexture(name)
  const tiled = useMemo(() => {
    if (!source) return null
    const clone = source.clone()
    clone.wrapS = THREE.RepeatWrapping
    clone.wrapT = THREE.RepeatWrapping
    clone.repeat.set(repeatX, repeatY)
    clone.anisotropy = REAL_TEXTURE_ANISOTROPY
    clone.colorSpace = THREE.SRGBColorSpace
    clone.needsUpdate = true
    return clone
  }, [source, repeatX, repeatY])
  useEffect(
    () => () => {
      tiled?.dispose()
    },
    [tiled]
  )
  return tiled
}

/** Test helper: drops every cached texture record (and disposes textures). */
export function clearRealTextureCache(): void {
  for (const record of textureRecords.values()) {
    record.texture?.dispose()
    record.listeners.clear()
  }
  textureRecords.clear()
}

// ── Model optimization (merge static meshes by material) ─────────────────────

/**
 * Per-model merge rules: node names listed in `keep` stay separate units
 * (animated pivots or meshes whose material is overridden individually).
 * Every other mesh is merged into its nearest kept ancestor (or the root) by
 * resolved material — see `optimizeRealModel`.
 */
export interface RealModelOptimizeSpec {
  readonly keep: readonly string[]
}

/** Node names kept unmerged for each model. */
export const REAL_MODEL_OPTIMIZE: Readonly<
  Record<RealModelName, RealModelOptimizeSpec>
> = {
  bowl: { keep: [] },
  cauldron: { keep: ["brew"] },
  chest: { keep: ["chest_base", "chest_lid"] },
  coin: { keep: [] },
  crate: { keep: [] },
  gas_bottle: { keep: [] },
  lantern: { keep: ["lantern_glass"] },
  liquid_bottle: { keep: [] },
  market_stall: { keep: [] },
  pedestal: { keep: [] },
  robot: { keep: ["robot_head", "robot_arm_left", "robot_arm_right"] },
  shelf_bay: { keep: [] },
}

/** Keeps only position / normal / uv on a non-indexed geometry copy. */
function normalizeGeometry(
  mesh: THREE.Mesh
): THREE.BufferGeometry | null {
  const source = mesh.geometry
  if (!(source instanceof THREE.BufferGeometry)) return null
  const geometry = source.index ? source.toNonIndexed() : source.clone()
  const position = geometry.getAttribute("position")
  if (!position) {
    geometry.dispose()
    return null
  }
  if (!geometry.getAttribute("normal")) geometry.computeVertexNormals()
  if (!geometry.getAttribute("uv")) {
    geometry.setAttribute(
      "uv",
      new THREE.BufferAttribute(new Float32Array(position.count * 2), 2)
    )
  }
  for (const key of Object.keys(geometry.attributes)) {
    if (key !== "position" && key !== "normal" && key !== "uv") {
      geometry.deleteAttribute(key)
    }
  }
  geometry.morphAttributes = {}
  return geometry
}

/**
 * Collapses a parsed GLB scene into a low-draw-call template.
 *
 * - `keep` node names become "units". Meshes that are descendants of a unit
 *   are merged together per resolved material and baked into that unit's
 *   local space, so pivots (chest hinge, robot head/arms) keep working.
 * - A kept node that is itself a mesh (e.g. `brew`, `lantern_glass`) is left
 *   untouched.
 * - Materials pass through `canonicalMaterial` (brass / walnut / stone / iron
 *   families collapse to one shared material each).
 * - Meshes outside any unit are merged into the root.
 *
 * The function mutates `root` and returns it. The root's own transform is
 * baked out of the merged geometry relative to `root.matrixWorld`, so the
 * template can be cloned and placed like the original scene.
 */
export function optimizeRealModel(
  name: RealModelName,
  root: THREE.Object3D
): THREE.Object3D {
  const spec = REAL_MODEL_OPTIMIZE[name]
  const keepNames = new Set(spec.keep)
  const units = new Set<THREE.Object3D>()
  root.traverse((object) => {
    if (keepNames.has(object.name)) units.add(object)
  })

  root.updateMatrixWorld(true)

  const unitFor = (object: THREE.Object3D): THREE.Object3D => {
    let parent = object.parent
    while (parent && parent !== root) {
      if (units.has(parent)) return parent
      parent = parent.parent
    }
    return root
  }

  const buckets = new Map<
    THREE.Object3D,
    Map<THREE.Material, THREE.BufferGeometry[]>
  >()
  const removals: THREE.Mesh[] = []

  root.traverse((object) => {
    const mesh = object as THREE.Mesh
    if (!mesh.isMesh) return
    if (units.has(mesh)) return // kept leaf mesh (brew, lantern_glass)
    if (Array.isArray(mesh.material)) return
    const material = canonicalMaterial(mesh.material as THREE.Material)
    const unit = unitFor(mesh)
    const geometry = normalizeGeometry(mesh)
    if (!geometry) return
    const matrix = new THREE.Matrix4()
      .copy(unit.matrixWorld)
      .invert()
      .multiply(mesh.matrixWorld)
    geometry.applyMatrix4(matrix)
    let unitBuckets = buckets.get(unit)
    if (!unitBuckets) {
      unitBuckets = new Map()
      buckets.set(unit, unitBuckets)
    }
    const list = unitBuckets.get(material) ?? []
    list.push(geometry)
    unitBuckets.set(material, list)
    removals.push(mesh)
  })

  for (const mesh of removals) mesh.removeFromParent()

  for (const [unit, unitBuckets] of buckets) {
    for (const [material, geometries] of unitBuckets) {
      let merged: THREE.BufferGeometry | null
      if (geometries.length === 1) {
        merged = geometries[0]
      } else {
        merged = mergeGeometries(geometries, false)
        for (const geometry of geometries) geometry.dispose()
      }
      if (!merged) continue
      merged.computeBoundingBox()
      merged.computeBoundingSphere()
      const mesh = new THREE.Mesh(merged, material)
      mesh.name = `merged_${material.name || "material"}`
      mesh.castShadow = true
      mesh.receiveShadow = true
      unit.add(mesh)
    }
  }

  root.updateMatrixWorld(true)
  return root
}

/** Counts the meshes under an object (test helper for draw-call budgets). */
export function countMeshes(root: THREE.Object3D): number {
  let count = 0
  root.traverse((object) => {
    if ((object as THREE.Mesh).isMesh) count += 1
  })
  return count
}

/**
 * Per-URL cache of optimized templates keyed by the parsed GLTF scene, so the
 * (CPU-heavy) merge runs once no matter how many instances are mounted.
 */
const optimizedTemplates = new WeakMap<THREE.Object3D, THREE.Object3D>()

/** Returns the shared optimized template for a parsed GLTF scene. */
export function getOptimizedTemplate(
  name: RealModelName,
  scene: THREE.Object3D
): THREE.Object3D {
  let template = optimizedTemplates.get(scene)
  if (!template) {
    template = optimizeRealModel(name, scene)
    optimizedTemplates.set(scene, template)
  }
  return template
}

/**
 * Loads a v2 model (suspends until parsed) and returns a fresh instance
 * (geometries + materials shared with the template; safe to swap materials on
 * individual meshes, never mutate shared materials in place).
 */
export function useRealModelInstance(name: RealModelName): THREE.Object3D {
  const gltf = useLoader(GLTFLoader, modelUrl(name))
  const template = useMemo(
    () => getOptimizedTemplate(name, gltf.scene),
    [name, gltf]
  )
  return useMemo(() => template.clone(true), [template])
}
