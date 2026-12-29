/**
 * Local typed asset manifest (design 04 §13.1, C19/C24; AM §1–§3).
 *
 * Logical `AssetId` → immutable MinIO object key. There is NO runtime
 * `asset-manifest.json` fetch: the mapping is compiled into the bundle, and
 * every asset is optional (the scene renders from procedural fallbacks when a
 * key is missing or MinIO is unreachable).
 *
 * Prefix map (C19, mechanical):
 * - landing/brand files → `landing/v1/...`:
 *     `v1/images/landing-hero.png`, `v1/images/landing-hero-1280.webp`,
 *     `v1/images/landing-loading.png`, `v1/ui/logo-flask.png`,
 *     `v1/ui/logo-wordmark.png`, `v1/ui/og-card.png`
 * - every other AM key → `game/v1/...` (textures, sprites incl. `sprites/ui/*`,
 *   `ui/fog-vignette.png`, `ui/icons/*`, `logos/seeded/*`)
 *
 * Reconciliation notes (AM vs design 04 §13.1):
 * - `coin` is the prop coin sprite (`sprites/props/coin.png`); the coin UI
 *   icon (`ui/icons/coin.png`) is `coinIcon` so both logical ids stay unique.
 * - `market` / `chest` are the UI icons; the stall and chest sprites are
 *   `marketStall` / `chestClosed` / `chestOpen`.
 * - `tierRainbow` uses the C24 hyphenated file name
 *   `tier-08-rainbow-magician.png` (AM §3.3 writes `rainbow_magician`).
 * - The 9 optional baked seeded-logo PNGs (AM §3.6, P1) are exposed as
 *   `logoWater` … `logoWeedCigarette`; they are never loaded for gameplay
 *   (logos render from server hex grids or `sigilColors`, C26).
 *
 * Counts: 82 image keys = 40 P0 (AM §2 slice) + 42 P1 (AM §3 extras).
 */
import { env } from "@/lib/env"

/** Object-key prefix for landing/brand assets (C19). */
export const LANDING_PREFIX = "landing/v1/" as const

/** Object-key prefix for every hub/game asset (C19). */
export const GAME_PREFIX = "game/v1/" as const

type AssetObjectKey = `landing/v1/${string}` | `game/v1/${string}`

/**
 * Every AM P0 + P1 file, logical id → MinIO object key.
 * The 9 fileless seeded logo grids (AM §4) are data, not files.
 */
export const ASSETS = {
  // ── P0 · AM §2.1 Landing & brand (3) → landing/v1 ─────────────────────────
  heroLanding: "landing/v1/images/landing-hero.png",
  heroLandingSmall: "landing/v1/images/landing-hero-1280.webp",
  logoFlask: "landing/v1/ui/logo-flask.png",

  // ── P0 · AM §2.2 Textures & stage (6) → game/v1 ───────────────────────────
  woodFloor: "game/v1/textures/wood-floor.png",
  woodWall: "game/v1/textures/wood-wall.png",
  stoneHearth: "game/v1/textures/stone-hearth.png",
  shelfWood: "game/v1/textures/shelf-wood.png",
  awningStripes: "game/v1/textures/awning-stripes.png",
  fogVignette: "game/v1/ui/fog-vignette.png",

  // ── P0 · AM §2.3 Mixer stations (3) ───────────────────────────────────────
  tierWoody: "game/v1/sprites/mixers/tier-01-woody.png",
  pedestalEmpty: "game/v1/sprites/mixers/pedestal-empty.png",
  padlock: "game/v1/sprites/ui/padlock.png",

  // ── P0 · AM §2.4 Chest, market & props (8) ────────────────────────────────
  chestClosed: "game/v1/sprites/props/chest-closed.png",
  chestOpen: "game/v1/sprites/props/chest-open.png",
  coin: "game/v1/sprites/props/coin.png",
  plaque: "game/v1/sprites/props/plaque.png",
  marketStall: "game/v1/sprites/props/market-stall.png",
  shelfSection: "game/v1/sprites/props/shelf-section.png",
  crate: "game/v1/sprites/props/crate.png",
  crateOpen: "game/v1/sprites/props/crate-open.png",

  // ── P0 · AM §2.5 Wall banner & sign (2) ───────────────────────────────────
  bannerFrame: "game/v1/sprites/banner/banner-frame.png",
  bannerSign: "game/v1/sprites/banner/banner-sign.png",

  // ── P0 · AM §2.6 Robot (1) ────────────────────────────────────────────────
  robotSheet: "game/v1/sprites/robot/robot-sheet.png",

  // ── P0 · AM §2.7 Material containers (4) ──────────────────────────────────
  containerSolidBowl: "game/v1/sprites/containers/container-solid-bowl.png",
  containerGasBottle: "game/v1/sprites/containers/container-gas-bottle.png",
  containerLiquidBottle:
    "game/v1/sprites/containers/container-liquid-bottle.png",
  containerEmpty: "game/v1/sprites/containers/container-empty.png",

  // ── P0 · AM §2.8 FX (2) ───────────────────────────────────────────────────
  bubble: "game/v1/sprites/fx/bubble.png",
  sparkle: "game/v1/sprites/fx/sparkle.png",

  // ── P0 · AM §2.9 UI fallback icons (11) ───────────────────────────────────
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

  // ── P1 · AM §3.1 Landing extras (3) → landing/v1 ──────────────────────────
  landingLoading: "landing/v1/images/landing-loading.png",
  logoWordmark: "landing/v1/ui/logo-wordmark.png",
  ogCard: "landing/v1/ui/og-card.png",

  // ── P1 · AM §3.2 Texture extras (4) ───────────────────────────────────────
  woodBeam: "game/v1/textures/wood-beam.png",
  recipePaper: "game/v1/textures/recipe-paper.png",
  bannerCloth: "game/v1/textures/banner-cloth.png",
  brassTrim: "game/v1/textures/brass-trim.png",

  // ── P1 · AM §3.3 Mixer tiers & station extras (9) ─────────────────────────
  tierRocky: "game/v1/sprites/mixers/tier-02-rocky.png",
  tierIron: "game/v1/sprites/mixers/tier-03-iron.png",
  tierBronze: "game/v1/sprites/mixers/tier-04-bronze.png",
  tierSilver: "game/v1/sprites/mixers/tier-05-silver.png",
  tierGolden: "game/v1/sprites/mixers/tier-06-golden.png",
  tierDiamond: "game/v1/sprites/mixers/tier-07-diamond.png",
  tierRainbow: "game/v1/sprites/mixers/tier-08-rainbow-magician.png",
  pedestalLocked: "game/v1/sprites/mixers/pedestal-locked.png",
  selectionRing: "game/v1/sprites/ui/selection-ring.png",

  // ── P1 · AM §3.4 Prop & interaction extras (9) ────────────────────────────
  chestGlow: "game/v1/sprites/props/chest-glow.png",
  coinSpin: "game/v1/sprites/props/coin-spin.png",
  recipeBoard: "game/v1/sprites/props/recipe-board.png",
  recipeNote1: "game/v1/sprites/props/recipe-note-1.png",
  recipeNote2: "game/v1/sprites/props/recipe-note-2.png",
  lantern: "game/v1/sprites/props/lantern.png",
  plantPot: "game/v1/sprites/props/plant-pot.png",
  cursorHand: "game/v1/sprites/ui/cursor-hand.png",
  cursorHandGrab: "game/v1/sprites/ui/cursor-hand-grab.png",

  // ── P1 · AM §3.5 Robot extras (1) ─────────────────────────────────────────
  robotShadow: "game/v1/sprites/robot/robot-shadow.png",

  // ── P1 · AM §3.6 Container & seeded logo extras (1 + 9) ───────────────────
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

  // ── P1 · AM §3.7 FX extras (4) ────────────────────────────────────────────
  sparkleSheet: "game/v1/sprites/fx/sparkle-sheet.png",
  steamSheet: "game/v1/sprites/fx/steam-sheet.png",
  upgradeBurst: "game/v1/sprites/fx/upgrade-burst.png",
  blobShadow: "game/v1/sprites/fx/blob-shadow.png",

  // ── P1 · AM §3.8 UI icon extras (2) ───────────────────────────────────────
  back: "game/v1/ui/icons/back.png",
  xp: "game/v1/ui/icons/xp.png",
} as const satisfies Readonly<Record<string, AssetObjectKey>>

/** Logical asset id (key of {@link ASSETS}). */
export type AssetId = keyof typeof ASSETS

/** Literal MinIO object key for an asset id. */
export type AssetKey = (typeof ASSETS)[AssetId]

/** Release slice of an asset (AM §2 = P0 vertical slice, AM §3 = P1 full). */
export type AssetSlice = "p0" | "p1"

/** The 40 P0 image files of the vertical slice, in manifest order. */
export const P0_ASSET_IDS = [
  "heroLanding",
  "heroLandingSmall",
  "logoFlask",
  "woodFloor",
  "woodWall",
  "stoneHearth",
  "shelfWood",
  "awningStripes",
  "fogVignette",
  "tierWoody",
  "pedestalEmpty",
  "padlock",
  "chestClosed",
  "chestOpen",
  "coin",
  "plaque",
  "marketStall",
  "shelfSection",
  "crate",
  "crateOpen",
  "bannerFrame",
  "bannerSign",
  "robotSheet",
  "containerSolidBowl",
  "containerGasBottle",
  "containerLiquidBottle",
  "containerEmpty",
  "bubble",
  "sparkle",
  "typeSolid",
  "typeGas",
  "typeLiquid",
  "coinIcon",
  "chest",
  "star",
  "robotPickup",
  "mixer",
  "shelf",
  "market",
  "recipes",
] as const satisfies readonly AssetId[]

/** The 42 P1 image files (tiers 2–8, extras, seeded-logo caches). */
export const P1_ASSET_IDS = [
  "landingLoading",
  "logoWordmark",
  "ogCard",
  "woodBeam",
  "recipePaper",
  "bannerCloth",
  "brassTrim",
  "tierRocky",
  "tierIron",
  "tierBronze",
  "tierSilver",
  "tierGolden",
  "tierDiamond",
  "tierRainbow",
  "pedestalLocked",
  "selectionRing",
  "chestGlow",
  "coinSpin",
  "recipeBoard",
  "recipeNote1",
  "recipeNote2",
  "lantern",
  "plantPot",
  "cursorHand",
  "cursorHandGrab",
  "robotShadow",
  "containerAtlas",
  "logoWater",
  "logoDirt",
  "logoWeedSeed",
  "logoWarmAir",
  "logoPaper",
  "logoPlantedWeed",
  "logoWeed",
  "logoDriedWeed",
  "logoWeedCigarette",
  "sparkleSheet",
  "steamSheet",
  "upgradeBurst",
  "blobShadow",
  "back",
  "xp",
] as const satisfies readonly AssetId[]

/** The 6 landing/brand files served under `landing/v1/` (C19). */
export const LANDING_ASSET_IDS = [
  "heroLanding",
  "heroLandingSmall",
  "logoFlask",
  "landingLoading",
  "logoWordmark",
  "ogCard",
] as const satisfies readonly AssetId[]

const P0_SET: ReadonlySet<AssetId> = new Set(P0_ASSET_IDS)
const ASSET_ID_SET: ReadonlySet<string> = new Set(Object.keys(ASSETS))
const LANDING_SET: ReadonlySet<AssetId> = new Set(LANDING_ASSET_IDS)

/** Release slice of a logical asset. */
export function assetSlice(id: AssetId): AssetSlice {
  return P0_SET.has(id) ? "p0" : "p1"
}

/** True for the 40 P0 vertical-slice assets. */
export function isP0Asset(id: AssetId): boolean {
  return P0_SET.has(id)
}

/** True when `value` is a logical asset id present in {@link ASSETS}. */
export function isAssetId(value: unknown): value is AssetId {
  return typeof value === "string" && ASSET_ID_SET.has(value)
}

/** Runtime-safe lookup: returns the object key, or `null` for unknown ids. */
export function lookupAsset(value: unknown): AssetKey | null {
  return isAssetId(value) ? ASSETS[value] : null
}

/** Object key for a logical asset id (`getAsset("woodFloor")`). */
export function getAsset(id: AssetId): AssetKey {
  return ASSETS[id]
}

/** True when the asset is served from the `landing/v1/` prefix. */
export function isLandingAsset(id: AssetId): boolean {
  return LANDING_SET.has(id)
}

/**
 * Public URL for a MinIO object key: `${ASSET_BASE_URL}/${key}`
 * (`VITE_ASSET_BASE_URL`, default `http://localhost:9000/chem-factory-assets`,
 * trailing `/` stripped by `env`). Leading slashes on `key` are ignored.
 */
export function assetUrl(key: string): string {
  return `${env.assetBaseUrl}/${String(key).replace(/^\/+/, "")}`
}

/** Convenience: public URL for a logical asset id. */
export function assetUrlFor(id: AssetId): string {
  return assetUrl(ASSETS[id])
}

// ── Mixer tiers (C24, AM §5) ─────────────────────────────────────────────────

/** Backend `tier_key` values, ordered by backend `tier` index 0..7. */
export const TIER_KEYS = [
  "woody",
  "rocky",
  "iron",
  "bronze",
  "silver",
  "golden",
  "diamond",
  "rainbow_magician",
] as const

/** Backend mixer `tier_key`. */
export type TierKey = (typeof TIER_KEYS)[number]

/** Number of mixer tiers (backend indices 0..7). */
export const TIER_COUNT = TIER_KEYS.length

/** Canonical tier asset id for each backend `tier_key`. */
export const TIER_ASSET_IDS = {
  woody: "tierWoody",
  rocky: "tierRocky",
  iron: "tierIron",
  bronze: "tierBronze",
  silver: "tierSilver",
  golden: "tierGolden",
  diamond: "tierDiamond",
  rainbow_magician: "tierRainbow",
} as const satisfies Record<TierKey, AssetId>

/** Object-key union of the 8 tier sprites. */
export type TierAssetKey = (typeof ASSETS)[(typeof TIER_ASSET_IDS)[TierKey]]

const TIER_SPRITE_DIR = `${GAME_PREFIX}sprites/mixers`
const TIER_FALLBACK_KEY: TierAssetKey = ASSETS.tierWoody

/** True when `value` is one of the 8 backend `tier_key` values. */
export function isTierKey(value: unknown): value is TierKey {
  return (
    typeof value === "string" &&
    (TIER_KEYS as readonly string[]).includes(value)
  )
}

/**
 * MinIO object key for a mixer tier sprite (C24):
 * `game/v1/sprites/mixers/tier-0${tier+1}-${key}.png`, with
 * `rainbow_magician` → `rainbow-magician`.
 *
 * - Unknown / missing `tierKey` → fallback `tier-01-woody.png` (never
 *   interpolates untrusted text into a URL).
 * - When both `tier` (integer 0..7) and `tierKey` are valid but disagree, the
 *   key's canonical index wins so the URL always names an existing sprite.
 */
export function tierAssetKey(
  tier: number | null | undefined,
  tierKey: string | null | undefined
): TierAssetKey {
  if (!isTierKey(tierKey)) return TIER_FALLBACK_KEY
  const keyIndex = TIER_KEYS.indexOf(tierKey)
  const index =
    typeof tier === "number" &&
    Number.isInteger(tier) &&
    tier >= 0 &&
    tier < TIER_COUNT &&
    tier === keyIndex
      ? tier
      : keyIndex
  const suffix = tierKey === "rainbow_magician" ? "rainbow-magician" : tierKey
  return `${TIER_SPRITE_DIR}/tier-0${index + 1}-${suffix}.png` as TierAssetKey
}
