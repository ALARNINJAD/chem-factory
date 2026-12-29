/**
 * Shared PBR materials for the real-3D hub (v2 art kit) — **dark-fantasy
 * gothic alchemist laboratory** palette.
 *
 * The GLB models ship neutral stylized-realistic materials. At runtime the
 * scene pushes them into the dark-fantasy direction without touching the
 * assets:
 *
 * - canonical families collapse many near-identical GLB materials into one
 *   shared material each (fewer draw calls + coherent look):
 *     `brass`  → tarnished brass (metalness 1, roughness 0.42);
 *     `walnut` → blackened walnut (binds `wood_walnut.png` with a dark tint);
 *     `stone`  → obsidian-indigo stone (the pedestals / plinths);
 *     `iron`   → blackened wrought iron (cauldrons clone this per tier);
 * - `DARK_FANTASY_OVERRIDES` re-tints selected model materials (aged burgundy
 *   / charcoal stall awning, muted fruit, deep crimson chest lining, darkened
 *   porcelain, tarnished coins, dim lantern glass …) by cloning the GLB
 *   material once per process and caching the clone;
 * - the shared glass `MeshPhysicalMaterial` (transmission) gives bottles,
 *   flasks and arcane orbs cold moonlit reflections.
 */
import * as THREE from "three"

// ── Canonical shared materials ───────────────────────────────────────────────

/** Canonical material families shared by the v2 GLB models. */
export type SharedRealMaterialKind = "brass" | "walnut" | "stone" | "iron"

const sharedMaterials = new Map<
  SharedRealMaterialKind,
  THREE.MeshStandardMaterial
>()

/** Base colour of the blackened walnut family when no texture is bound. */
export const REAL_WALNUT_COLOR = "#3c2c30"
/** Tint multiplied onto `wood_walnut.png` (blackened, cool-violet walnut). */
export const REAL_WALNUT_TINT = "#b3a2b4"

/** Returns the process-wide canonical material for a family (lazy, cached). */
export function sharedRealMaterial(
  kind: SharedRealMaterialKind
): THREE.MeshStandardMaterial {
  const existing = sharedMaterials.get(kind)
  if (existing) return existing
  let material: THREE.MeshStandardMaterial
  switch (kind) {
    case "brass":
      material = new THREE.MeshStandardMaterial({
        name: "real_brass",
        color: "#b48a48",
        metalness: 1,
        roughness: 0.42,
        envMapIntensity: 1.05,
      })
      break
    case "walnut":
      material = new THREE.MeshStandardMaterial({
        name: "real_walnut",
        color: REAL_WALNUT_COLOR,
        metalness: 0.04,
        roughness: 0.62,
        envMapIntensity: 0.55,
      })
      break
    case "stone":
      material = new THREE.MeshStandardMaterial({
        name: "real_stone",
        color: "#4a4a5e",
        metalness: 0.14,
        roughness: 0.7,
        envMapIntensity: 0.75,
      })
      break
    case "iron":
    default:
      material = new THREE.MeshStandardMaterial({
        name: "real_iron",
        color: "#26242e",
        metalness: 0.85,
        roughness: 0.46,
        envMapIntensity: 0.95,
      })
      break
  }
  sharedMaterials.set(kind, material)
  return material
}

/**
 * Maps a GLB material name onto a canonical shared family, or `null` when the
 * model's own tuned material (or a dark-fantasy override) should be used.
 */
export function canonicalMaterialKind(
  name: string | null | undefined
): SharedRealMaterialKind | null {
  if (!name) return null
  if (name.startsWith("brass") || name.startsWith("lantern_brass")) {
    return "brass"
  }
  if (name.startsWith("walnut") || name.startsWith("oak")) return "walnut"
  if (name.startsWith("carved_stone")) return "stone"
  if (name.startsWith("cast_iron")) return "iron"
  return null
}

// ── Dark-fantasy overrides for model-specific materials ──────────────────────

interface MaterialOverride {
  readonly color?: string
  readonly roughness?: number
  readonly metalness?: number
  readonly emissive?: string
  readonly emissiveIntensity?: number
  readonly envMapIntensity?: number
}

/**
 * Per-material dark-fantasy re-tints applied when a GLB is optimized
 * (cloned once per source material and cached).
 */
export const DARK_FANTASY_OVERRIDES: Readonly<Record<string, MaterialOverride>> = {
  // Market stall: aged burgundy / charcoal linen awning, sombre produce.
  awning_terracotta: { color: "#651c2b", roughness: 0.9 },
  awning_cream: { color: "#8d8172", roughness: 0.94 },
  fruit_orange: { color: "#8a4a28", roughness: 0.55 },
  fruit_amber: { color: "#8f6528", roughness: 0.55 },
  fruit_green: { color: "#586038", roughness: 0.58 },
  burlap: { color: "#6d5a42", roughness: 0.95 },
  rope: { color: "#65533f", roughness: 0.92 },
  // Containers / ceramics: aged bone porcelain, deep teal glaze.
  ceramic_cream_glaze: { color: "#b3a590", roughness: 0.5 },
  ceramic_glaze_inner: { color: "#24444c", roughness: 0.24 },
  terracotta: { color: "#6b4536", roughness: 0.8 },
  cork: { color: "#8a6a4a", roughness: 0.92 },
  // Chest lining: deep crimson velvet.
  chest_lining_burgundy: { color: "#3f1420", roughness: 0.94 },
  // Coins: tarnished gold.
  coin_gold: { color: "#c0923f", roughness: 0.3 },
  coin_gold_emboss: { color: "#d8ab58", roughness: 0.24 },
  // Robot: antique ivory + warm ember eyes (arcane cyan glow is set at runtime).
  robot_ivory_enamel: { color: "#c9bca4", roughness: 0.38 },
  robot_eye_emissive: { emissive: "#ff8a2a", emissiveIntensity: 3 },
  robot_dial_glow: { color: "#d99a4a", emissive: "#e07f28", emissiveIntensity: 1.8 },
  // Potion / gas defaults (instances re-tint from the logo palette).
  potion_liquid: { color: "#2a8a88", emissive: "#12706e", emissiveIntensity: 0.9 },
  gas_volume: { color: "#8fd8cf", emissive: "#3aa79e" },
  gas_swirl: { color: "#a8ece2", emissive: "#4fc0b4" },
  // Hanging lantern globe: ember glow.
  lantern_glass_glow: {
    color: "#ffbe6e",
    emissive: "#ff7a1f",
    emissiveIntensity: 3,
    roughness: 0.2,
  },
}

const overrideCache = new WeakMap<THREE.Material, THREE.Material>()

/**
 * Resolves a GLB material to its shared canonical material, or a cached
 * dark-fantasy override clone, or the original material unchanged.
 */
export function canonicalMaterial(
  material: THREE.Material
): THREE.Material {
  const kind = canonicalMaterialKind(material.name)
  if (kind) return sharedRealMaterial(kind)
  const override = DARK_FANTASY_OVERRIDES[material.name]
  if (!override) return material
  const cached = overrideCache.get(material)
  if (cached) return cached
  const clone = material.clone() as THREE.MeshStandardMaterial
  clone.name = material.name
  if (override.color && clone.color) clone.color.set(override.color)
  if (override.roughness !== undefined) clone.roughness = override.roughness
  if (override.metalness !== undefined) clone.metalness = override.metalness
  if (override.emissive && clone.emissive) clone.emissive.set(override.emissive)
  if (override.emissiveIntensity !== undefined) {
    clone.emissiveIntensity = override.emissiveIntensity
  }
  if (override.envMapIntensity !== undefined) {
    clone.envMapIntensity = override.envMapIntensity
  }
  clone.needsUpdate = true
  overrideCache.set(material, clone)
  return clone
}

/**
 * Binds (or clears) the tiled wood texture on the shared walnut material.
 * Called from `RealTextureBindings` whenever `wood_walnut.png` (re)loads.
 */
export function bindSharedWalnutTexture(texture: THREE.Texture | null): void {
  const material = sharedRealMaterial("walnut")
  material.map = texture
  material.color.set(texture ? REAL_WALNUT_TINT : REAL_WALNUT_COLOR)
  material.needsUpdate = true
}

// ── Shared glass (MeshPhysicalMaterial transmission) ─────────────────────────

let glassMaterial: THREE.MeshPhysicalMaterial | null = null

/**
 * Shared clear glass for bottles / flasks / arcane orbs. Physical
 * transmission with a thin volume so the moonlit environment reflections and
 * the glowing brew behind the glass read believably under ACES tone mapping.
 */
export function getRealGlassMaterial(): THREE.MeshPhysicalMaterial {
  if (glassMaterial) return glassMaterial
  glassMaterial = new THREE.MeshPhysicalMaterial({
    name: "real_glass",
    color: "#e8f1ff",
    metalness: 0,
    roughness: 0.06,
    transmission: 1,
    ior: 1.45,
    thickness: 0.025,
    transparent: true,
    opacity: 0.36,
    depthWrite: false,
    envMapIntensity: 1.55,
    specularIntensity: 1,
  })
  return glassMaterial
}

/** GLB material names of the physical glass shells. */
export const GLASS_MATERIAL_NAMES = new Set([
  "flask_glass",
  "apothecary_glass",
])

// ── Per-instance material helpers ────────────────────────────────────────────

/** Iterates every mesh of a model instance with its single material. */
export function forEachMeshMaterial(
  root: THREE.Object3D,
  visit: (mesh: THREE.Mesh, material: THREE.Material) => void
): void {
  root.traverse((object) => {
    const mesh = object as THREE.Mesh
    if (!mesh.isMesh || Array.isArray(mesh.material)) return
    if (!mesh.material) return
    visit(mesh, mesh.material as THREE.Material)
  })
}

/**
 * Replaces every material on the instance with its own cloned copy and
 * returns the new materials (callers dispose them on unmount).
 */
export function cloneInstanceMaterials(
  root: THREE.Object3D
): THREE.Material[] {
  const clones = new Map<THREE.Material, THREE.Material>()
  forEachMeshMaterial(root, (mesh, material) => {
    let clone = clones.get(material)
    if (!clone) {
      clone = material.clone()
      clones.set(material, clone)
    }
    mesh.material = clone
  })
  return [...clones.values()]
}

/**
 * Multiplies every material colour on a cloned instance by `factor`
 * (locked / dimmed shelf bays). Emissive is scaled too so glowing parts dim.
 * Materials are shared, so callers must clone first (see `cloneAndTintInstance`).
 */
export function tintInstanceMaterials(
  root: THREE.Object3D,
  factor: number,
  desaturate = 0
): void {
  forEachMeshMaterial(root, (_mesh, material) => {
    const standard = material as THREE.MeshStandardMaterial
    if (!standard.color) return
    if (desaturate > 0) {
      const hsl = { h: 0, s: 0, l: 0 }
      standard.color.getHSL(hsl)
      standard.color.setHSL(hsl.h, hsl.s * (1 - desaturate), hsl.l * factor)
    } else {
      standard.color.multiplyScalar(factor)
    }
    if (standard.emissive) standard.emissive.multiplyScalar(factor)
  })
}

/**
 * Clones every material on the instance and tints it (locked shelf bays).
 * Returns the cloned materials so callers can dispose them on unmount.
 */
export function cloneAndTintInstance(
  root: THREE.Object3D,
  factor: number,
  desaturate = 0
): THREE.Material[] {
  const owned = cloneInstanceMaterials(root)
  tintInstanceMaterials(root, factor, desaturate)
  return owned
}

/**
 * Adapts the shared glass material onto a bottle instance: every mesh using a
 * GLB glass material gets `getRealGlassMaterial()` and draws after the inner
 * liquid/gas (renderOrder 2, no depth write).
 */
export function applyRealGlass(root: THREE.Object3D): void {
  const glass = getRealGlassMaterial()
  forEachMeshMaterial(root, (mesh, material) => {
    if (material.name === glass.name) {
      mesh.renderOrder = 2
      return
    }
    if (GLASS_MATERIAL_NAMES.has(material.name)) {
      // The GLB material is shared with the cached template: swap the mesh
      // reference only, never dispose the original.
      mesh.material = glass
      mesh.castShadow = false
      mesh.renderOrder = 2
    }
  })
}

// ── Dark-fantasy floor / shell palette (exported for materials + tests) ──────

/** Hex colours shared by the room shell, dressing and fallback materials. */
export const DARK_PALETTE = {
  stage: "#0b0910",
  stageMid: "#12101a",
  fog: "#0d0b14",
  wallTint: "#565a78",
  wallFallback: "#2b2c3e",
  floorTint: "#6c7088",
  floorFallback: "#3a3b4c",
  stoneWallTint: "#4a4d66",
  moon: "#8ea6ff",
  moonFill: "#35406e",
  candle: "#ff9a4a",
  candleSoft: "#ffb066",
  ember: "#ff7a2a",
  arcane: "#5ce0c8",
  arcaneViolet: "#a97bff",
  arcaneCyan: "#63d8ff",
  woodPanel: "#33262c",
} as const
