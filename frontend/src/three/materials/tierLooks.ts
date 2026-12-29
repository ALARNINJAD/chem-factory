/**
 * Mixer tier visual tokens (AM §5, HVR §4, design 04 §7.3 / C24).
 *
 * Maps backend mixer tier data (`tier` 0..7, `tier_key`) to the tier sprite
 * asset, body palette / fallback tint, liquid & glow colours, ring colour,
 * silhouette cue and FX token. Pure data + pure functions: no React/Three
 * imports, so the same table drives the 3D cauldron, particles and tests.
 *
 * Game values (names shown on cards, speeds, costs) always come from the
 * server; only art tokens live here. Unknown `tier_key` renders as `woody`.
 */
import {
  TIER_ASSET_IDS,
  TIER_KEYS,
  isTierKey,
  tierAssetKey,
  type AssetId,
  type TierAssetKey,
  type TierKey,
} from "@/assets/manifest"
import { PALETTE, RAINBOW_RIM } from "./palette"

/** Procedural silhouette fallback cue for each tier (unique per tier). */
export type TierCueId =
  | "staves"
  | "boulder"
  | "rivets"
  | "ring-handles"
  | "chevron"
  | "gem-winged"
  | "crystal"
  | "wizard-hat"

/** All art tokens for one mixer tier. */
export interface TierLook {
  /** Backend `tier` index, 0..7. */
  readonly tier: number
  /** Backend `tier_key`. */
  readonly key: TierKey
  /** Logical sprite asset id (`tierWoody` … `tierRainbow`). */
  readonly assetId: AssetId
  /** MinIO object key of the tier sprite (C24). */
  readonly assetKey: TierAssetKey
  /** Short HVR §4 plate name (`WOODY` … `RAINBOW`). */
  readonly plateName: string
  /** AM §5 body palette (3 colours; 9 for rainbow: `#A66BFF` + `PALETTE_8`). */
  readonly body: readonly string[]
  /** Primary body colour used to tint the woody fallback sprite. */
  readonly tint: string
  /** Brew / bubble liquid colour. */
  readonly liquid: string
  /** Cauldron glow / point-light colour (matches `liquid`). */
  readonly glow: string
  /** Static ring colour; `null` for the rainbow tier (use `ringCycle`). */
  readonly ring: string | null
  /** Rainbow rim cycle (`PALETTE_8`, ≤ 2 Hz); `null` for static tiers. */
  readonly ringCycle: readonly string[] | null
  /** Unique silhouette cue (AM §5 phrase). */
  readonly cue: string
  /** Machine-readable cue for procedural silhouette fallbacks. */
  readonly cueId: TierCueId
  /** FX token (AM §5 FX column). */
  readonly fx: string
  /** True only for `woody`, the single P0 tier sprite. */
  readonly isP0: boolean
  /** True for the rainbow tier's animated rim strip (static under reduced motion). */
  readonly rimAnimated: boolean
}

interface TierDefinition {
  readonly key: TierKey
  readonly plateName: string
  readonly body: readonly string[]
  readonly tint: string
  readonly liquid: string
  readonly ring: string | null
  readonly ringCycle?: readonly string[]
  readonly cue: string
  readonly cueId: TierCueId
  readonly fx: string
  readonly isP0?: boolean
  readonly rimAnimated?: boolean
}

const RAINBOW_BODY = [
  "#A66BFF",
  "#FFF6E5",
  "#F2B33D",
  "#E08A2C",
  "#E05A7A",
  "#7DB85C",
  "#38B6FF",
  "#A77BE0",
  "#2FBFAF",
] as const

/** Definitions in backend tier order 0..7 (must match `TIER_KEYS`). */
const DEFINITIONS: readonly TierDefinition[] = [
  {
    key: "woody",
    plateName: "WOODY",
    body: ["#6B4426", "#8C5A2E", "#5E8C4A"],
    tint: "#6B4426",
    liquid: "#E08A2C",
    ring: "#F2B33D",
    cue: "bark staves + rope bands + moss tuft",
    cueId: "staves",
    fx: "embers, smoke",
    isP0: true,
  },
  {
    key: "rocky",
    plateName: "ROCKY",
    body: ["#8A8F96", "#5E646C", "#B4B9BF"],
    tint: "#8A8F96",
    liquid: "#38B6FF",
    ring: "#F2B33D",
    cue: "chiselled boulder + rune inlay",
    cueId: "boulder",
    fx: "dust puffs",
  },
  {
    key: "iron",
    plateName: "IRON",
    body: ["#2A2A2E", "#4A4A52", "#6C6C76"],
    tint: "#2A2A2E",
    liquid: "#38B6FF",
    ring: "#F2B33D",
    cue: "smooth round belly + rivet row (4 rivets)",
    cueId: "rivets",
    fx: "steam",
  },
  {
    key: "bronze",
    plateName: "BRONZE",
    body: ["#B87333", "#E0A45C", "#4FA38A"],
    tint: "#B87333",
    liquid: "#5FD38A",
    ring: "#F2B33D",
    cue: "brass ring handles + patina drip",
    cueId: "ring-handles",
    fx: "verdigris sparks",
  },
  {
    key: "silver",
    plateName: "SILVER",
    body: ["#C9CED6", "#8E96A3", "#F4F7FB"],
    tint: "#C9CED6",
    liquid: "#BFF3FF",
    ring: "#9FE3FF",
    cue: "chevron etched band + tall rim",
    cueId: "chevron",
    fx: "cold glints",
  },
  {
    key: "golden",
    plateName: "GOLDEN",
    body: ["#F2B33D", "#FFD86B", "#B8791A"],
    tint: "#F2B33D",
    liquid: "#FFE08A",
    ring: "#FFF3B0",
    cue: "gem studs + winged handles",
    cueId: "gem-winged",
    fx: "gold sparkles",
  },
  {
    key: "diamond",
    plateName: "DIAMOND",
    body: ["#BFF3FF", "#7FD9F5", "#FFFFFF"],
    tint: "#BFF3FF",
    liquid: "#EAFBFF",
    ring: "#BFF3FF",
    cue: "faceted 6-sided crystal basin + prism shards",
    cueId: "crystal",
    fx: "crystal twinkles",
  },
  {
    key: "rainbow_magician",
    plateName: "RAINBOW",
    body: RAINBOW_BODY,
    tint: "#A66BFF",
    liquid: "#FFFFFF",
    ring: null,
    ringCycle: RAINBOW_RIM,
    cue: "wizard hat + stars + rainbow rim strip (≤2 Hz)",
    cueId: "wizard-hat",
    fx: "confetti + stars",
    rimAnimated: true,
  },
]

/** The 8 tier looks indexed by backend `tier` (0 = woody … 7 = rainbow). */
export const TIER_LOOKS: readonly TierLook[] = DEFINITIONS.map((def, tier) => ({
  tier,
  key: def.key,
  assetId: TIER_ASSET_IDS[def.key],
  assetKey: tierAssetKey(tier, def.key),
  plateName: def.plateName,
  body: def.body,
  tint: def.tint,
  liquid: def.liquid,
  glow: def.liquid,
  ring: def.ring,
  ringCycle: def.ringCycle ?? null,
  cue: def.cue,
  cueId: def.cueId,
  fx: def.fx,
  isP0: def.isP0 ?? false,
  rimAnimated: def.rimAnimated ?? false,
}))

/** Tier looks keyed by backend `tier_key`. */
export const TIER_LOOK_BY_KEY: Readonly<Record<TierKey, TierLook>> =
  TIER_LOOKS.reduce(
    (acc, look) => {
      acc[look.key] = look
      return acc
    },
    {} as Record<TierKey, TierLook>
  )

/** Fallback look for unknown tier data: tier 0, woody (HVR §4, AM §5). */
export const DEFAULT_TIER_LOOK: TierLook = TIER_LOOKS[0]

function isTierIndex(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isInteger(value) &&
    value >= 0 &&
    value < TIER_LOOKS.length
  )
}

/**
 * Resolves the art look for a mixer.
 *
 * 1. A known `tierKey` always wins (even when `tier` is missing/invalid).
 * 2. When `tierKey` is absent (`undefined`/`null`/`""`), a valid `tier`
 *    index 0..7 selects the look at that index.
 * 3. Any unknown `tierKey` (or everything invalid) → `woody`.
 */
export function resolveTierLook(tier: unknown, tierKey?: unknown): TierLook {
  if (isTierKey(tierKey)) return TIER_LOOK_BY_KEY[tierKey]
  const keyMissing = tierKey === undefined || tierKey === null || tierKey === ""
  if (keyMissing && isTierIndex(tier)) return TIER_LOOKS[tier]
  return DEFAULT_TIER_LOOK
}

/** Recipe for the procedural / P1-missing fallback rendering of a tier. */
export interface TierFallbackLook {
  /** P0 woody sprite, tinted by `tint` when the tier's own sprite is missing. */
  readonly assetId: AssetId
  readonly tint: string
  readonly liquid: string
  readonly glow: string
  /** Static ring colour (first rainbow swatch for the cycling tier). */
  readonly ring: string
  readonly ringCycle: readonly string[] | null
  readonly cueId: TierCueId
}

/**
 * Fallback recipe when the tier's own sprite is unavailable (P0 only ships
 * `tier-01-woody.png`): draw the woody sprite tinted with `tint` and add a
 * procedural cue ring — never blank (design 04 §7.3, AM §5).
 */
export function tierFallback(look: TierLook): TierFallbackLook {
  return {
    assetId: "tierWoody",
    tint: look.tint,
    liquid: look.liquid,
    glow: look.glow,
    ring: look.ring ?? look.ringCycle?.[0] ?? PALETTE.brassGold,
    ringCycle: look.ringCycle,
    cueId: look.cueId,
  }
}

/** Ordered backend tier keys, re-exported for convenience. */
export { TIER_KEYS }
