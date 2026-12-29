import { afterEach, describe, expect, it, vi } from "vitest"
import {
  ASSETS,
  GAME_PREFIX,
  LANDING_ASSET_IDS,
  LANDING_PREFIX,
  P0_ASSET_IDS,
  P1_ASSET_IDS,
  TIER_ASSET_IDS,
  TIER_COUNT,
  TIER_KEYS,
  assetSlice,
  assetUrl,
  assetUrlFor,
  getAsset,
  isAssetId,
  isLandingAsset,
  isP0Asset,
  isTierKey,
  lookupAsset,
  tierAssetKey,
  type AssetId,
  type TierKey,
} from "./manifest"

const ALL_IDS = Object.keys(ASSETS) as AssetId[]
const ALL_KEYS: string[] = Object.values(ASSETS)

afterEach(() => {
  vi.unstubAllEnvs()
})

describe("ASSETS map (C19 prefix map, AM P0 + P1)", () => {
  it("contains exactly the 40 P0 + 42 P1 image keys (82 total)", () => {
    expect(ALL_IDS).toHaveLength(82)
    expect(P0_ASSET_IDS).toHaveLength(40)
    expect(P1_ASSET_IDS).toHaveLength(42)
    expect(new Set(P0_ASSET_IDS).size).toBe(40)
    expect(new Set(P1_ASSET_IDS).size).toBe(42)
    expect([...P0_ASSET_IDS, ...P1_ASSET_IDS].sort()).toEqual(
      [...ALL_IDS].sort()
    )
    expect(
      P0_ASSET_IDS.filter((id) =>
        (P1_ASSET_IDS as readonly string[]).includes(id)
      )
    ).toEqual([])
  })

  it("classifies every asset as P0 or P1 consistently", () => {
    for (const id of ALL_IDS) {
      const inP0 = (P0_ASSET_IDS as readonly string[]).includes(id)
      expect(assetSlice(id)).toBe(inP0 ? "p0" : "p1")
      expect(isP0Asset(id)).toBe(inP0)
    }
  })

  it("uses only uploader-legal game/v1 or landing/v1 prefixes and unique keys", () => {
    for (const key of ALL_KEYS) {
      expect(
        key.startsWith(GAME_PREFIX) || key.startsWith(LANDING_PREFIX)
      ).toBe(true)
    }
    expect(new Set(ALL_KEYS).size).toBe(ALL_KEYS.length)
  })

  it("maps exactly the 6 landing/brand files to landing/v1 and everything else to game/v1", () => {
    expect([...LANDING_ASSET_IDS].sort()).toEqual(
      [
        "heroLanding",
        "heroLandingSmall",
        "landingLoading",
        "logoFlask",
        "logoWordmark",
        "ogCard",
      ].sort()
    )
    const landingKeys = LANDING_ASSET_IDS.map((id) => ASSETS[id]).sort()
    expect(landingKeys).toEqual(
      [
        "landing/v1/images/landing-hero.png",
        "landing/v1/images/landing-hero-1280.webp",
        "landing/v1/images/landing-loading.png",
        "landing/v1/ui/logo-flask.png",
        "landing/v1/ui/logo-wordmark.png",
        "landing/v1/ui/og-card.png",
      ].sort()
    )
    for (const id of ALL_IDS) {
      const isLandingKey = ASSETS[id].startsWith(LANDING_PREFIX)
      expect(isLandingAsset(id)).toBe(isLandingKey)
      expect((LANDING_ASSET_IDS as readonly string[]).includes(id)).toBe(
        isLandingKey
      )
    }
  })

  it("pins every P0 object key to the AM §2 file path (after C19 mapping)", () => {
    const expectedP0: Record<string, string> = {
      heroLanding: "landing/v1/images/landing-hero.png",
      heroLandingSmall: "landing/v1/images/landing-hero-1280.webp",
      logoFlask: "landing/v1/ui/logo-flask.png",
      woodFloor: "game/v1/textures/wood-floor.png",
      woodWall: "game/v1/textures/wood-wall.png",
      stoneHearth: "game/v1/textures/stone-hearth.png",
      shelfWood: "game/v1/textures/shelf-wood.png",
      awningStripes: "game/v1/textures/awning-stripes.png",
      fogVignette: "game/v1/ui/fog-vignette.png",
      tierWoody: "game/v1/sprites/mixers/tier-01-woody.png",
      pedestalEmpty: "game/v1/sprites/mixers/pedestal-empty.png",
      padlock: "game/v1/sprites/ui/padlock.png",
      chestClosed: "game/v1/sprites/props/chest-closed.png",
      chestOpen: "game/v1/sprites/props/chest-open.png",
      coin: "game/v1/sprites/props/coin.png",
      plaque: "game/v1/sprites/props/plaque.png",
      marketStall: "game/v1/sprites/props/market-stall.png",
      shelfSection: "game/v1/sprites/props/shelf-section.png",
      crate: "game/v1/sprites/props/crate.png",
      crateOpen: "game/v1/sprites/props/crate-open.png",
      bannerFrame: "game/v1/sprites/banner/banner-frame.png",
      bannerSign: "game/v1/sprites/banner/banner-sign.png",
      robotSheet: "game/v1/sprites/robot/robot-sheet.png",
      containerSolidBowl: "game/v1/sprites/containers/container-solid-bowl.png",
      containerGasBottle: "game/v1/sprites/containers/container-gas-bottle.png",
      containerLiquidBottle:
        "game/v1/sprites/containers/container-liquid-bottle.png",
      containerEmpty: "game/v1/sprites/containers/container-empty.png",
      bubble: "game/v1/sprites/fx/bubble.png",
      sparkle: "game/v1/sprites/fx/sparkle.png",
      typeSolid: "game/v1/ui/icons/type-solid.png",
      typeGas: "game/v1/ui/icons/type-gas.png",
      typeLiquid: "game/v1/ui/icons/type-liquid.png",
      coinIcon: "game/v1/ui/icons/coin.png",
      chest: "game/v1/ui/icons/chest.png",
      star: "game/v1/ui/icons/star.png",
      robotPickup: "game/v1/ui/icons/robot-pickup.png",
      mixer: "game/v1/ui/icons/mixer.png",
      shelf: "game/v1/ui/icons/shelf.png",
      market: "game/v1/ui/icons/market.png",
      recipes: "game/v1/ui/icons/recipes.png",
    }
    expect(Object.keys(expectedP0).sort()).toEqual([...P0_ASSET_IDS].sort())
    for (const [id, key] of Object.entries(expectedP0)) {
      expect(ASSETS[id as AssetId]).toBe(key)
    }
  })

  it("pins the P1 keys (landing extras, textures, tiers, props, seeded logos, FX, icons)", () => {
    const expectedP1: Record<string, string> = {
      landingLoading: "landing/v1/images/landing-loading.png",
      logoWordmark: "landing/v1/ui/logo-wordmark.png",
      ogCard: "landing/v1/ui/og-card.png",
      woodBeam: "game/v1/textures/wood-beam.png",
      recipePaper: "game/v1/textures/recipe-paper.png",
      bannerCloth: "game/v1/textures/banner-cloth.png",
      brassTrim: "game/v1/textures/brass-trim.png",
      tierRocky: "game/v1/sprites/mixers/tier-02-rocky.png",
      tierIron: "game/v1/sprites/mixers/tier-03-iron.png",
      tierBronze: "game/v1/sprites/mixers/tier-04-bronze.png",
      tierSilver: "game/v1/sprites/mixers/tier-05-silver.png",
      tierGolden: "game/v1/sprites/mixers/tier-06-golden.png",
      tierDiamond: "game/v1/sprites/mixers/tier-07-diamond.png",
      tierRainbow: "game/v1/sprites/mixers/tier-08-rainbow-magician.png",
      pedestalLocked: "game/v1/sprites/mixers/pedestal-locked.png",
      selectionRing: "game/v1/sprites/ui/selection-ring.png",
      chestGlow: "game/v1/sprites/props/chest-glow.png",
      coinSpin: "game/v1/sprites/props/coin-spin.png",
      recipeBoard: "game/v1/sprites/props/recipe-board.png",
      recipeNote1: "game/v1/sprites/props/recipe-note-1.png",
      recipeNote2: "game/v1/sprites/props/recipe-note-2.png",
      lantern: "game/v1/sprites/props/lantern.png",
      plantPot: "game/v1/sprites/props/plant-pot.png",
      cursorHand: "game/v1/sprites/ui/cursor-hand.png",
      cursorHandGrab: "game/v1/sprites/ui/cursor-hand-grab.png",
      robotShadow: "game/v1/sprites/robot/robot-shadow.png",
      containerAtlas: "game/v1/sprites/containers/container-atlas.png",
      logoWater: "game/v1/logos/seeded/water.png",
      logoDirt: "game/v1/logos/seeded/dirt.png",
      logoWeedSeed: "game/v1/logos/seeded/weed_seed.png",
      logoWarmAir: "game/v1/logos/seeded/warm_air.png",
      logoPaper: "game/v1/logos/seeded/paper.png",
      logoPlantedWeed: "game/v1/logos/seeded/planted_weed.png",
      logoWeed: "game/v1/logos/seeded/weed.png",
      logoDriedWeed: "game/v1/logos/seeded/dried_weed.png",
      logoWeedCigarette: "game/v1/logos/seeded/weed_cigarette.png",
      sparkleSheet: "game/v1/sprites/fx/sparkle-sheet.png",
      steamSheet: "game/v1/sprites/fx/steam-sheet.png",
      upgradeBurst: "game/v1/sprites/fx/upgrade-burst.png",
      blobShadow: "game/v1/sprites/fx/blob-shadow.png",
      back: "game/v1/ui/icons/back.png",
      xp: "game/v1/ui/icons/xp.png",
    }
    expect(Object.keys(expectedP1).sort()).toEqual([...P1_ASSET_IDS].sort())
    for (const [id, key] of Object.entries(expectedP1)) {
      expect(ASSETS[id as AssetId]).toBe(key)
    }
  })

  it("keeps prop `coin` and UI icon `coinIcon` distinct, and never references a runtime manifest", () => {
    expect(ASSETS.coin).toBe("game/v1/sprites/props/coin.png")
    expect(ASSETS.coinIcon).toBe("game/v1/ui/icons/coin.png")
    const joined = ALL_KEYS.join(" ")
    expect(joined).not.toContain("asset-manifest")
    expect(joined).not.toContain("v1/sprites/mixers/tier-08-rainbow_magician")
    expect(joined).toContain("tier-08-rainbow-magician.png")
  })

  it("only heroLandingSmall is a .webp; every other key is a .png", () => {
    for (const [id, key] of Object.entries(ASSETS)) {
      if (id === "heroLandingSmall") expect(key.endsWith(".webp")).toBe(true)
      else expect(key.endsWith(".png")).toBe(true)
    }
  })
})

describe("asset lookups", () => {
  it("getAsset returns the object key for a logical id", () => {
    expect(getAsset("woodFloor")).toBe("game/v1/textures/wood-floor.png")
    expect(getAsset("heroLanding")).toBe("landing/v1/images/landing-hero.png")
  })

  it("isAssetId / lookupAsset validate unknown values safely", () => {
    expect(isAssetId("padlock")).toBe(true)
    expect(isAssetId("nope")).toBe(false)
    expect(isAssetId("toString")).toBe(false)
    expect(isAssetId("__proto__")).toBe(false)
    expect(isAssetId(42)).toBe(false)
    expect(isAssetId(null)).toBe(false)
    expect(isAssetId(undefined)).toBe(false)
    expect(isAssetId({})).toBe(false)

    expect(lookupAsset("padlock")).toBe("game/v1/sprites/ui/padlock.png")
    expect(lookupAsset("nope")).toBeNull()
    expect(lookupAsset("constructor")).toBeNull()
    expect(lookupAsset(123)).toBeNull()
  })
})

describe("assetUrl", () => {
  it("joins the env asset base URL and object key", () => {
    vi.stubEnv("VITE_ASSET_BASE_URL", "https://cdn.example.com/bucket")
    expect(assetUrl("game/v1/textures/wood-floor.png")).toBe(
      "https://cdn.example.com/bucket/game/v1/textures/wood-floor.png"
    )
  })

  it("strips trailing slashes from the env base and leading slashes from the key", () => {
    vi.stubEnv("VITE_ASSET_BASE_URL", "https://cdn.example.com/bucket///")
    expect(assetUrl("/landing/v1/ui/logo-flask.png")).toBe(
      "https://cdn.example.com/bucket/landing/v1/ui/logo-flask.png"
    )
  })

  it("falls back to the local MinIO default when the env var is empty", () => {
    vi.stubEnv("VITE_ASSET_BASE_URL", "")
    expect(assetUrl("game/v1/ui/fog-vignette.png")).toBe(
      "http://localhost:9000/chem-factory-assets/game/v1/ui/fog-vignette.png"
    )
  })

  it("assetUrlFor builds the full URL from a logical id", () => {
    vi.stubEnv("VITE_ASSET_BASE_URL", "https://assets.test/cf")
    expect(assetUrlFor("tierRainbow")).toBe(
      "https://assets.test/cf/game/v1/sprites/mixers/tier-08-rainbow-magician.png"
    )
    expect(assetUrlFor("heroLandingSmall")).toBe(
      "https://assets.test/cf/landing/v1/images/landing-hero-1280.webp"
    )
  })
})

describe("mixer tiers (C24)", () => {
  it("lists the 8 backend tier keys in index order", () => {
    expect(TIER_COUNT).toBe(8)
    expect(TIER_KEYS).toEqual([
      "woody",
      "rocky",
      "iron",
      "bronze",
      "silver",
      "golden",
      "diamond",
      "rainbow_magician",
    ])
  })

  it("isTierKey accepts exactly the 8 backend keys", () => {
    for (const key of TIER_KEYS) expect(isTierKey(key)).toBe(true)
    for (const bad of [
      "rainbow-magician",
      "plasma",
      "",
      undefined,
      null,
      1,
      "WOODY",
    ]) {
      expect(isTierKey(bad)).toBe(false)
    }
  })

  it.each([
    [0, "woody", "tier-01-woody.png"],
    [1, "rocky", "tier-02-rocky.png"],
    [2, "iron", "tier-03-iron.png"],
    [3, "bronze", "tier-04-bronze.png"],
    [4, "silver", "tier-05-silver.png"],
    [5, "golden", "tier-06-golden.png"],
    [6, "diamond", "tier-07-diamond.png"],
    [7, "rainbow_magician", "tier-08-rainbow-magician.png"],
  ])("tierAssetKey(%i, %s) → game/v1/sprites/mixers/%s", (tier, key, file) => {
    const objectKey = `game/v1/sprites/mixers/${file}`
    expect(tierAssetKey(tier, key)).toBe(objectKey)
    // The C24 formula and the manifest table must never drift apart.
    expect(ASSETS[TIER_ASSET_IDS[key as TierKey]]).toBe(objectKey)
  })

  it("falls back to tier-01-woody for unknown or missing keys", () => {
    const fallback = "game/v1/sprites/mixers/tier-01-woody.png"
    expect(tierAssetKey(3, "plasma")).toBe(fallback)
    expect(tierAssetKey(3, "rainbow-magician")).toBe(fallback)
    expect(tierAssetKey(3, "../secrets")).toBe(fallback)
    expect(tierAssetKey(3, "../../etc/passwd")).toBe(fallback)
    expect(tierAssetKey(3, "")).toBe(fallback)
    expect(tierAssetKey(3, null)).toBe(fallback)
    expect(tierAssetKey(3, undefined)).toBe(fallback)
    expect(tierAssetKey(3, "WOODY")).toBe(fallback)
  })

  it("uses the tier key's canonical index when tier is invalid, missing or disagrees", () => {
    expect(tierAssetKey(99, "iron")).toBe(
      "game/v1/sprites/mixers/tier-03-iron.png"
    )
    expect(tierAssetKey(-1, "golden")).toBe(
      "game/v1/sprites/mixers/tier-06-golden.png"
    )
    expect(tierAssetKey(1.5, "diamond")).toBe(
      "game/v1/sprites/mixers/tier-07-diamond.png"
    )
    expect(tierAssetKey(Number.NaN, "silver")).toBe(
      "game/v1/sprites/mixers/tier-05-silver.png"
    )
    expect(tierAssetKey(null, "bronze")).toBe(
      "game/v1/sprites/mixers/tier-04-bronze.png"
    )
    expect(tierAssetKey(7, "rocky")).toBe(
      "game/v1/sprites/mixers/tier-02-rocky.png"
    )
    expect(tierAssetKey(0, "rainbow_magician")).toBe(
      "game/v1/sprites/mixers/tier-08-rainbow-magician.png"
    )
  })

  it("every tier object key exists in ASSETS", () => {
    const tierKeys: string[] = Object.values(TIER_ASSET_IDS).map(
      (id) => ASSETS[id]
    )
    for (const key of TIER_KEYS) {
      expect(tierKeys).toContain(tierAssetKey(TIER_KEYS.indexOf(key), key))
    }
    expect(new Set(tierKeys).size).toBe(8)
  })
})
