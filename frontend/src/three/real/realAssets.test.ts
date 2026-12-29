import { afterEach, describe, expect, it, vi } from "vitest"
import * as THREE from "three"

import { DEFAULT_ASSET_BASE_URL } from "@/lib/env"
import {
  REAL_MODEL_OPTIMIZE,
  REAL_MODELS,
  REAL_TEXTURES,
  clearRealTextureCache,
  configureRealTexture,
  countMeshes,
  modelUrl,
  optimizeRealModel,
  textureUrl,
} from "./realAssets"
import {
  DARK_FANTASY_OVERRIDES,
  GLASS_MATERIAL_NAMES,
  applyRealGlass,
  canonicalMaterial,
  canonicalMaterialKind,
  cloneAndTintInstance,
  getRealGlassMaterial,
  sharedRealMaterial,
} from "./realMaterials"

afterEach(() => {
  vi.unstubAllEnvs()
  clearRealTextureCache()
})

function namedMesh(
  name: string,
  material: THREE.Material,
  position: [number, number, number] = [0, 0, 0]
): THREE.Mesh {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), material)
  mesh.name = name
  mesh.position.set(...position)
  return mesh
}

describe("real asset URLs", () => {
  it("lists the 12 v2 GLBs and 8 v2 textures", () => {
    expect(REAL_MODELS).toHaveLength(12)
    expect(REAL_TEXTURES).toHaveLength(8)
    expect(REAL_MODELS).toContain("cauldron")
    expect(REAL_TEXTURES).toContain("wood_floor")
  })

  it("resolves model + texture URLs from env.assetBaseUrl", () => {
    expect(modelUrl("cauldron")).toBe(
      `${DEFAULT_ASSET_BASE_URL}/game/v2/models/cauldron.glb`
    )
    expect(textureUrl("banner_cloth")).toBe(
      `${DEFAULT_ASSET_BASE_URL}/game/v2/textures/banner_cloth.png`
    )
    vi.stubEnv("VITE_ASSET_BASE_URL", "https://cdn.example.test/cf///")
    expect(modelUrl("chest")).toBe(
      "https://cdn.example.test/cf/game/v2/models/chest.glb"
    )
    expect(textureUrl("parchment")).toBe(
      "https://cdn.example.test/cf/game/v2/textures/parchment.png"
    )
  })
})

describe("configureRealTexture", () => {
  it("applies sRGB, repeat wrapping, anisotropy 4 and linear mipmap filtering", () => {
    const texture = configureRealTexture(new THREE.Texture(), "t")
    expect(texture.colorSpace).toBe(THREE.SRGBColorSpace)
    expect(texture.wrapS).toBe(THREE.RepeatWrapping)
    expect(texture.wrapT).toBe(THREE.RepeatWrapping)
    expect(texture.anisotropy).toBe(4)
    expect(texture.magFilter).toBe(THREE.LinearFilter)
    expect(texture.minFilter).toBe(THREE.LinearMipmapLinearFilter)
    expect(texture.generateMipmaps).toBe(true)
  })
})

describe("optimizeRealModel (merge by material, keep animated nodes)", () => {
  it("keeps the brew mesh separate and collapses the cauldron body by canonical material", () => {
    const root = new THREE.Group()
    root.name = "cauldron"
    const body = new THREE.Group()
    body.name = "cauldron_body"
    const iron = new THREE.MeshStandardMaterial({ name: "cast_iron" })
    const ironEdge = new THREE.MeshStandardMaterial({ name: "cast_iron_edge" })
    const brass = new THREE.MeshStandardMaterial({ name: "brass_aged" })
    body.add(namedMesh("m1", iron, [0, 0.4, 0]))
    body.add(namedMesh("m2", iron, [0.2, 0.5, 0]))
    body.add(namedMesh("m3", ironEdge, [0, 0.8, 0]))
    body.add(namedMesh("m4", brass, [0.6, 0.7, 0]))
    const brewMat = new THREE.MeshStandardMaterial({ name: "brew_surface" })
    const brew = namedMesh("brew", brewMat, [0, 0.95, 0])
    root.add(body, brew)

    expect(countMeshes(root)).toBe(5)
    optimizeRealModel("cauldron", root)

    const keptBrew = root.getObjectByName("brew") as THREE.Mesh
    expect(keptBrew).toBe(brew)
    expect(keptBrew.material).toBe(brewMat)
    expect(keptBrew.position.y).toBeCloseTo(0.95)

    // 2 canonical materials on the body (real_iron + real_brass) + brew mesh.
    expect(countMeshes(root)).toBe(3)
    const materialNames = new Set<string>()
    root.traverse((o) => {
      const m = o as THREE.Mesh
      if (m.isMesh) materialNames.add((m.material as THREE.Material).name)
    })
    expect(materialNames.has("real_iron")).toBe(true)
    expect(materialNames.has("real_brass")).toBe(true)
    expect(materialNames.has("brew_surface")).toBe(true)
    expect(materialNames.has("cast_iron")).toBe(false)
  })

  it("keeps chest_lid + chest_base as pivoted units with merged children", () => {
    const root = new THREE.Group()
    root.name = "chest"
    const base = new THREE.Group()
    base.name = "chest_base"
    const lid = new THREE.Group()
    lid.name = "chest_lid"
    lid.position.set(0, 0.5, -0.4)
    const walnut = new THREE.MeshStandardMaterial({ name: "walnut" })
    const brass = new THREE.MeshStandardMaterial({ name: "brass_polished" })
    base.add(namedMesh("b1", walnut), namedMesh("b2", walnut), namedMesh("b3", brass))
    lid.add(namedMesh("l1", walnut, [0, 0.1, 0.2]), namedMesh("l2", brass, [0, 0.1, 0.4]))
    root.add(base, lid)

    optimizeRealModel("chest", root)

    const keptLid = root.getObjectByName("chest_lid")
    const keptBase = root.getObjectByName("chest_base")
    expect(keptLid).toBe(lid)
    expect(keptBase).toBe(base)
    expect(keptLid?.position.toArray()).toEqual([0, 0.5, -0.4])
    // base: walnut + brass = 2; lid: walnut + brass = 2.
    expect(countMeshes(root)).toBe(4)
  })

  it("documents the kept nodes per model (brew, chest lid, robot pivots, lantern glass)", () => {
    expect(REAL_MODEL_OPTIMIZE.cauldron.keep).toContain("brew")
    expect(REAL_MODEL_OPTIMIZE.chest.keep).toEqual(["chest_base", "chest_lid"])
    expect(REAL_MODEL_OPTIMIZE.robot.keep).toContain("robot_head")
    expect(REAL_MODEL_OPTIMIZE.robot.keep).toContain("robot_arm_left")
    expect(REAL_MODEL_OPTIMIZE.robot.keep).toContain("robot_arm_right")
    expect(REAL_MODEL_OPTIMIZE.lantern.keep).toContain("lantern_glass")
    expect(REAL_MODEL_OPTIMIZE.gas_bottle.keep).toEqual([])
  })
})

describe("dark-fantasy material system", () => {
  it("maps brass / wood / stone / iron families to one shared canonical material each", () => {
    expect(canonicalMaterialKind("brass_aged")).toBe("brass")
    expect(canonicalMaterialKind("lantern_brass_polished")).toBe("brass")
    expect(canonicalMaterialKind("walnut_dark")).toBe("walnut")
    expect(canonicalMaterialKind("oak_light")).toBe("walnut")
    expect(canonicalMaterialKind("carved_stone_dark")).toBe("stone")
    expect(canonicalMaterialKind("cast_iron_edge")).toBe("iron")
    expect(canonicalMaterialKind("ceramic_cream_glaze")).toBeNull()
    expect(canonicalMaterialKind(null)).toBeNull()

    const a = new THREE.MeshStandardMaterial({ name: "brass" })
    const b = new THREE.MeshStandardMaterial({ name: "brass_polished" })
    expect(canonicalMaterial(a)).toBe(sharedRealMaterial("brass"))
    expect(canonicalMaterial(b)).toBe(canonicalMaterial(a))
  })

  it("applies the dark-fantasy overrides (burgundy awning, deep-slate stone, blackened iron)", () => {
    expect(DARK_FANTASY_OVERRIDES.awning_terracotta.color).toBe("#651c2b")
    expect(DARK_FANTASY_OVERRIDES.awning_cream.color).toBe("#8d8172")
    expect(DARK_FANTASY_OVERRIDES.chest_lining_burgundy.color).toBe("#3f1420")
    expect(sharedRealMaterial("stone").color.getHexString()).toBe("4a4a5e")
    expect(sharedRealMaterial("iron").color.getHexString()).toBe("26242e")
    // Cloning: overrides are cached per original material, never mutate it.
    const awning = new THREE.MeshStandardMaterial({ name: "awning_terracotta" })
    const resolved = canonicalMaterial(awning)
    expect(resolved).not.toBe(awning)
    expect((resolved as THREE.MeshStandardMaterial).color.getHexString()).toBe("651c2b")
    expect(awning.color.getHexString()).toBe("ffffff")
    expect(canonicalMaterial(awning)).toBe(resolved)
  })

  it("applyRealGlass swaps GLB glass materials for the shared physical glass", () => {
    const root = new THREE.Group()
    const flask = new THREE.MeshStandardMaterial({ name: "flask_glass" })
    const liquid = new THREE.MeshStandardMaterial({ name: "potion_liquid" })
    const glassMesh = namedMesh("glass", flask)
    const liquidMesh = namedMesh("liquid_inner", liquid)
    root.add(glassMesh, liquidMesh)

    applyRealGlass(root)

    expect(glassMesh.material).toBe(getRealGlassMaterial())
    expect(glassMesh.renderOrder).toBe(2)
    expect(getRealGlassMaterial().transmission).toBeGreaterThan(0.8)
    expect(liquidMesh.material).toBe(liquid)
    expect(GLASS_MATERIAL_NAMES.has("apothecary_glass")).toBe(true)
  })

  it("cloneAndTintInstance dims clones without touching the shared originals", () => {
    const shared = sharedRealMaterial("walnut")
    const original = shared.color.clone()
    const root = new THREE.Group()
    const mesh = namedMesh("m", shared)
    root.add(mesh)

    const owned = cloneAndTintInstance(root, 0.5, 0.3)

    expect(owned).toHaveLength(1)
    expect(mesh.material).not.toBe(shared)
    expect((mesh.material as THREE.MeshStandardMaterial).color.r).toBeLessThan(original.r)
    expect(shared.color.r).toBeCloseTo(original.r)
  })
})
