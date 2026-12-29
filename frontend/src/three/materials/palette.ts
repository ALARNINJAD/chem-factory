/**
 * Direction A "Alchemist's Workbench" palette constants
 * (HVR §1, design 04 §7.3/§13.5, AM §2 palettes & §5 tier tokens).
 *
 * Pure data module: no React, Three or DOM imports, so it is safe to use from
 * the scene, procedural texture generators, tests and (if ever needed) 2D UI.
 *
 * Core tokens use the uppercase hex notation of the design tokens; the logo
 * palette re-uses `lib/logo.ts` (`PALETTE_8`, lowercase canonical draft hexes)
 * as the single source of truth.
 */
import {
  PALETTE_8,
  PALETTE_NAMES,
  SIGIL_TYPE_ACCENTS,
  type PaletteHex,
} from "@/lib/logo"

export { PALETTE_8 } from "@/lib/logo"

/**
 * HVR §1 + §13.5 semantic tokens (CSS `--cf-*` equivalents).
 * Every text/background pair built from these ships ≥ 4.5:1; `#C8553D` is
 * deliberately absent (fails contrast on both surfaces).
 */
export const PALETTE = {
  nightWalnut: "#241A14",
  deepWood: "#3A2214",
  stageShadow: "#120B07",
  stageCharcoal: "#1B1612",
  oakBrown: "#6B4426",
  parchment: "#F2DFB8",
  amber: "#E08A2C",
  brassGold: "#F2B33D",
  coinHighlight: "#FFE08A",
  frost: "#FFF3B0",
  mossGreen: "#5E8C4A",
  leafLight: "#8FC46B",
  potionBlue: "#38B6FF",
  glassBlue: "#BFE9FF",
  alertOnDark: "#FF7A5C",
  alertOnParchment: "#8F2A1A",
  berry: "#E05A7A",
} as const

/** Token key of {@link PALETTE}. */
export type PaletteKey = keyof typeof PALETTE

/** Hex value of a {@link PALETTE} token. */
export type PaletteColor = (typeof PALETTE)[PaletteKey]

/** One named palette token (hex + display name). */
export interface PaletteToken {
  readonly key: PaletteKey
  readonly name: string
  readonly hex: PaletteColor
}

/** {@link PALETTE} as an ordered array of `{ key, name, hex }` (HVR §1 names). */
export const PALETTE_TOKENS: readonly PaletteToken[] = [
  { key: "nightWalnut", name: "Night Walnut", hex: PALETTE.nightWalnut },
  { key: "deepWood", name: "Deep Wood", hex: PALETTE.deepWood },
  { key: "stageShadow", name: "Stage Shadow", hex: PALETTE.stageShadow },
  { key: "stageCharcoal", name: "Stage Charcoal", hex: PALETTE.stageCharcoal },
  { key: "oakBrown", name: "Oak Brown", hex: PALETTE.oakBrown },
  { key: "parchment", name: "Parchment", hex: PALETTE.parchment },
  { key: "amber", name: "Amber", hex: PALETTE.amber },
  { key: "brassGold", name: "Brass Gold", hex: PALETTE.brassGold },
  { key: "coinHighlight", name: "Coin Highlight", hex: PALETTE.coinHighlight },
  { key: "frost", name: "Frost", hex: PALETTE.frost },
  { key: "mossGreen", name: "Moss Green", hex: PALETTE.mossGreen },
  { key: "leafLight", name: "Leaf Light", hex: PALETTE.leafLight },
  { key: "potionBlue", name: "Potion Blue", hex: PALETTE.potionBlue },
  { key: "glassBlue", name: "Glass Blue", hex: PALETTE.glassBlue },
  { key: "alertOnDark", name: "Alert (on dark)", hex: PALETTE.alertOnDark },
  {
    key: "alertOnParchment",
    name: "Alert (on parchment)",
    hex: PALETTE.alertOnParchment,
  },
  { key: "berry", name: "Berry", hex: PALETTE.berry },
]

// ── Logo & rainbow palettes ──────────────────────────────────────────────────

/** One logo-editor swatch: palette index 0–7, display name, canonical hex. */
export interface LogoPaletteEntry {
  readonly index: number
  readonly name: string
  readonly hex: PaletteHex
}

/**
 * The 8 logo-editor swatches (AM §4, HVR §1, §11.3) as `{ index, name, hex }`,
 * in palette-index order. Hexes are lowercase canonical draft hexes from
 * `lib/logo.ts` (`PALETTE_8`).
 */
export const LOGO_PALETTE: readonly LogoPaletteEntry[] = PALETTE_8.map(
  (hex, index) => ({ index, name: PALETTE_NAMES[hex], hex })
)

/** Canonical logo-palette hexes (`PALETTE_8`, order 0–7). */
export const LOGO_PALETTE_HEXES = PALETTE_8

/**
 * Rainbow-magician rim cycle: `PALETTE_8` in index order (AM §5, HVR §1).
 * Animate at ≤ 2 Hz; freeze to a static frame under reduced motion.
 */
export const RAINBOW_RIM: readonly string[] = PALETTE_8

/**
 * `--cf-rainbow` accent strip from design 04 §13.5
 * (`#FF5A5F, #FFB020, #5E8C4A, #38B6FF, #A66BFF`).
 */
export const RAINBOW_ACCENTS = [
  "#FF5A5F",
  "#FFB020",
  "#5E8C4A",
  "#38B6FF",
  "#A66BFF",
] as const

// ── Material-type accents & light colours ───────────────────────────────────

/** Material-type accents (AM §2.7 icons/containers, §4 sigils, HVR §3). */
export const TYPE_ACCENTS = {
  solid: SIGIL_TYPE_ACCENTS.solid.toUpperCase(),
  gas: SIGIL_TYPE_ACCENTS.gas.toUpperCase(),
  liquid: SIGIL_TYPE_ACCENTS.liquid.toUpperCase(),
} as const

/** Accent for unknown / legacy / unnamed materials. */
export const UNKNOWN_ACCENT = PALETTE.parchment

/** Scene light colours (HVR §2, design 04 §7.2/§7.5, AM §2.5). */
export const LIGHT_COLORS = {
  /** Warm lantern point lights. */
  lantern: "#FFC66B",
  /** Brew surface / cauldron light while mixing. */
  cauldronMixing: PALETTE.potionBlue,
  /** Gold glow when a brew is ready. */
  cauldronReady: PALETTE.brassGold,
} as const

// ── AM material palettes (procedural textures & fallback fills) ──────────────

/**
 * Per-asset art palettes transcribed from AM §2.2, §2.3, §2.5, §2.8, §3.2,
 * §3.3, §3.5, §3.7. `textures.ts` paints its procedural fallbacks from these
 * so fallback colours stay within the approved Direction A palette.
 */
export const MATERIAL_COLORS = {
  // P0 tiles (AM §2.2)
  woodFloor: ["#6B4426", "#7C5230", "#8C6038", "#3A2214"],
  woodWall: ["#C9A77A", "#B8926A", "#9A7A55", "#D8BC92"],
  stoneHearth: ["#7A7F86", "#5E646C", "#9AA0A6", "#3D4248"],
  shelfWood: ["#6B4426", "#8C5A2E", "#A97142", "#3A2214"],
  awningStripes: ["#E08A2C", "#F2DFB8", "#B8661C", "#D9C294"],
  // P1 tiles (AM §3.2)
  woodBeam: ["#4A2E1A", "#6B4426", "#2E1B10"],
  recipePaper: ["#F2DFB8", "#D9C294", "#B89B6A", "#3A2214"],
  bannerCloth: ["#F2DFB8", "#E6CFA3", "#C9AD7C"],
  brassTrim: ["#F2B33D", "#B8791A", "#FFE08A"],
  // Stage & FX (AM §2.2, §2.8, §3.5, §3.7)
  fogVignette: ["#120B07"],
  bubble: ["#FFFFFF", "#E0E0E0"],
  sparkle: ["#FFE08A", "#FFF3B0"],
  blobShadow: ["#120B07"],
  robotShadow: ["#120B07"],
  // Coin / chest tokens (HVR §6, AM §2.4)
  coin: ["#FFE08A", "#F2B33D", "#B8791A", "#6B4426"],
} as const satisfies Readonly<Record<string, readonly string[]>>

/** Palette key of {@link MATERIAL_COLORS}. */
export type MaterialColorKey = keyof typeof MATERIAL_COLORS
