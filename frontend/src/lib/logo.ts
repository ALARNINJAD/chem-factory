/**
 * 10×10 material logo utilities (design 04 §2 C5/C26, §11.3, §11.4, §7.4;
 * AM §4).
 *
 * Wire format: `material_logo` is a 10×10 `string[][]` where every cell is a
 * lowercase `#rrggbb` hex colour (the backend rejects transparency).
 * Editor format: a `LogoDraft` keeps `null` for erased cells. Serialization
 * maps erased cells to `#241a14` (Night Walnut — visually identical to the
 * tile gap), loading lowercases server hex and keeps it raw.
 *
 * Rendering payloads (3D `DataTexture`, DOM `LogoBadge`) should use
 * `parseLogoDraft(logo) ?? sigilColors(materialId, type)` so a missing or
 * malformed logo is never blank.
 *
 * Pure TypeScript: no React/Three/DOM imports.
 */

/** Grid side length: logos are always 10×10 cells. */
export const LOGO_SIZE = 10

/** Total cells in a logo grid. */
export const LOGO_CELLS = LOGO_SIZE * LOGO_SIZE

/** Night Walnut — the cell written for erased cells and the logo tile backdrop. */
export const ERASER_HEX = "#241a14"

/**
 * The 8 editor swatches, in palette-index order (AM §4 / HVR §1, §11.3):
 * 0 Snow, 1 Brass Gold, 2 Amber, 3 Berry, 4 Moss Sprout, 5 Potion Blue,
 * 6 Plum, 7 Teal. Always lowercase so draft cells compare and serialize
 * canonically.
 */
export const PALETTE_8 = [
  "#fff6e5",
  "#f2b33d",
  "#e08a2c",
  "#e05a7a",
  "#7db85c",
  "#38b6ff",
  "#a77be0",
  "#2fbfaf",
] as const

/** A hex colour from `PALETTE_8`. */
export type PaletteHex = (typeof PALETTE_8)[number]

/** Display names for the 8 palette colours (swatch tooltips, cell labels). */
export const PALETTE_NAMES: Readonly<Record<PaletteHex, string>> = {
  "#fff6e5": "Snow",
  "#f2b33d": "Brass Gold",
  "#e08a2c": "Amber",
  "#e05a7a": "Berry",
  "#7db85c": "Moss Sprout",
  "#38b6ff": "Potion Blue",
  "#a77be0": "Plum",
  "#2fbfaf": "Teal",
}

/** Default brush colour: Potion Blue (§11.3). */
export const DEFAULT_LOGO_COLOR: PaletteHex = "#38b6ff"

/** One editor cell: a `#rrggbb` hex string, or `null` for erased. */
export type LogoCell = string | null

/** Editor grid: exactly 10 rows of 10 cells. */
export type LogoDraft = LogoCell[][]

/** Wire/render grid: 10×10 `#rrggbb` hex strings. */
export type LogoGrid = string[][]

/** Input accepted by `sigilColors`: a material id or seeded key. */
export type SigilSeed = number | string

/** Type accents for sigils (§11.4). */
export const SIGIL_TYPE_ACCENTS: Readonly<Record<"solid" | "gas" | "liquid", string>> = {
  solid: "#a97142",
  gas: "#9fe3ff",
  liquid: "#38b6ff",
}

/** Neutral accent for unknown/empty material types (Parchment on Night Walnut). */
export const SIGIL_UNKNOWN_ACCENT = "#f2dfb8"

const HEX_COLOR_PATTERN = /^#[0-9a-fA-F]{6}$/
const UINT32_RANGE = 0x1_0000_0000
const FNV1A_OFFSET_BASIS = 0x811c9dc5
const FNV1A_PRIME = 0x01000193
const ZERO_SEED_FALLBACK = 0x9e3779b9
/** p ≈ 0.55 fill probability per mirrored cell pair in `defaultPattern`. */
const FILL_THRESHOLD = Math.floor(0.55 * UINT32_RANGE)

/**
 * True when `value` is a `#rrggbb` hex colour string in either case.
 * Surrounding whitespace is not accepted.
 */
export function isHexColor(value: unknown): value is string {
  return typeof value === "string" && HEX_COLOR_PATTERN.test(value)
}

/** True when `logo` is exactly 10×10 cells, each a `#rrggbb` hex string (either case). */
export function isValidLogoGrid(logo: unknown): logo is LogoGrid {
  if (!Array.isArray(logo) || logo.length !== LOGO_SIZE) return false
  for (let row = 0; row < LOGO_SIZE; row++) {
    const cells: unknown = logo[row]
    if (!Array.isArray(cells) || cells.length !== LOGO_SIZE) return false
    for (let col = 0; col < LOGO_SIZE; col++) {
      if (!isHexColor(cells[col])) return false
    }
  }
  return true
}

/** Design-doc name for {@link isValidLogoGrid} (§11.3). */
export const isValidLogo = isValidLogoGrid

/** A fresh 10×10 draft with every cell erased (`null`). */
export function emptyLogoDraft(): LogoDraft {
  return Array.from({ length: LOGO_SIZE }, () => Array<LogoCell>(LOGO_SIZE).fill(null))
}

/** Deep copy of a draft, so undo snapshots and edits never alias rows. */
export function cloneLogoDraft(draft: LogoDraft): LogoDraft {
  return draft.map((row) => row.slice())
}

/**
 * Serializes an editor draft to the wire format: always exactly 10×10 cells of
 * lowercase `#rrggbb`.
 *
 * - `null` (erased), missing cells, malformed cells and non-string values
 *   become `ERASER_HEX` (`#241a14`).
 * - Valid hex cells (either case) are lowercased.
 * - Missing rows/columns are padded with `ERASER_HEX`; rows/columns past the
 *   tenth are dropped.
 *
 * The result always satisfies `isValidLogoGrid`.
 */
export function serializeLogoDraft(draft: LogoDraft): LogoGrid {
  const grid: LogoGrid = []
  for (let row = 0; row < LOGO_SIZE; row++) {
    const source: unknown = Array.isArray(draft) ? draft[row] : undefined
    const cells: string[] = []
    for (let col = 0; col < LOGO_SIZE; col++) {
      const cell: unknown = Array.isArray(source) ? source[col] : undefined
      cells.push(isHexColor(cell) ? cell.toLowerCase() : ERASER_HEX)
    }
    grid.push(cells)
  }
  return grid
}

/** Design-doc name for {@link serializeLogoDraft} (§11.3). */
export const serializeLogo = serializeLogoDraft

/**
 * Parses a server logo grid into an editor draft.
 *
 * Valid 10×10 hex grids (either case) become drafts with lowercase raw hex
 * cells. Anything else (`null`, `undefined`, wrong shape, malformed cells)
 * returns `null` — the fallback signal telling callers to use `sigilColors`
 * (for rendering) or `emptyLogoDraft` / `randomLogoDraft` (for a new draft).
 */
export function parseLogoDraft(logo: unknown): LogoDraft | null {
  if (!isValidLogoGrid(logo)) return null
  return logo.map((row) => row.map((cell) => cell.toLowerCase()))
}

/**
 * Design-doc loader (§11.3): lowercases and keeps raw hex. Unlike
 * {@link parseLogoDraft} it never returns `null`; missing/malformed input
 * yields a fresh `emptyLogoDraft()`.
 */
export function toEditorCells(logo: unknown): LogoDraft {
  return parseLogoDraft(logo) ?? emptyLogoDraft()
}

/**
 * Human-readable name of a palette hex (`"#38b6ff"` / `"#38B6FF"` →
 * `"Potion Blue"`). Returns `null` for hexes that are not in `PALETTE_8`.
 */
export function paletteName(hex: string): string | null {
  if (typeof hex !== "string") return null
  const key = hex.toLowerCase()
  return Object.prototype.hasOwnProperty.call(PALETTE_NAMES, key)
    ? PALETTE_NAMES[key as PaletteHex]
    : null
}

/**
 * Accessible cell description used by the logo editor (§11.3):
 * palette name, `"custom colour"` for non-palette hexes, or `"empty"` for
 * erased/`null` cells.
 */
export function logoCellLabel(cell: LogoCell | undefined): string {
  if (cell === null || cell === undefined) return "empty"
  return paletteName(cell) ?? "custom colour"
}

/**
 * 32-bit FNV-1a hash of the UTF-8 bytes of `input` (unsigned, 0..2^32−1).
 * Pinned vectors: `""` → 2166136261, `"a"` → 3826002220, `"foobar"` → 3214735720.
 */
export function fnv1a32(input: string): number {
  const bytes = new TextEncoder().encode(String(input))
  let hash = FNV1A_OFFSET_BASIS
  for (const byte of bytes) {
    hash ^= byte
    hash = Math.imul(hash, FNV1A_PRIME)
  }
  return hash >>> 0
}

/**
 * One xorshift32 step (`x ^= x<<13; x ^= x>>17; x ^= x<<5`, unsigned 32-bit).
 * State 0 is a fixed point; `defaultPattern` never seeds it with 0.
 */
export function xorshift32(state: number): number {
  let x = state >>> 0
  x = (x ^ (x << 13)) >>> 0
  x = (x ^ (x >>> 17)) >>> 0
  x = (x ^ (x << 5)) >>> 0
  return x
}

function seedState(seed: string | number): number {
  const hashed = fnv1a32(String(seed))
  return hashed === 0 ? ZERO_SEED_FALLBACK : hashed
}

/**
 * Deterministic mirror-symmetric starter pattern (§11.3), used for the
 * naming dialog's initial logo (`defaultPattern("mix-" + mixId)`) and by the
 * Random action.
 *
 * Algorithm (pinned by tests): state = FNV-1a 32 of `String(seed)` (0 is
 * replaced by 0x9e3779b9); for each row 0..9 and each left-half column 0..4,
 * advance xorshift32 once. The cell is `PALETTE_8[state % 8]` when
 * `state < floor(0.55 · 2^32)` (≈55 %), otherwise `null` (erased). Columns
 * 0–4 are mirrored to 9–5. `randomLogoDraft` repeats it without a seed.
 */
export function defaultPattern(seed: string | number): LogoDraft {
  const draft = emptyLogoDraft()
  let state = seedState(seed)
  for (let row = 0; row < LOGO_SIZE; row++) {
    for (let col = 0; col < LOGO_SIZE / 2; col++) {
      state = xorshift32(state)
      const cell: LogoCell = state < FILL_THRESHOLD ? PALETTE_8[state % PALETTE_8.length] : null
      draft[row][col] = cell
      draft[row][LOGO_SIZE - 1 - col] = cell
    }
  }
  return draft
}

/** Fresh seed for the Random action: crypto when available, else Date + Math.random. */
export function randomSeed(): string {
  const cryptoApi = typeof globalThis === "undefined" ? undefined : globalThis.crypto
  if (cryptoApi && typeof cryptoApi.getRandomValues === "function") {
    try {
      const buffer = new Uint32Array(1)
      cryptoApi.getRandomValues(buffer)
      return `rand-${buffer[0].toString(36)}`
    } catch {
      // Fall through to the Date + Math.random seed.
    }
  }
  return `rand-${Date.now().toString(36)}-${Math.floor(Math.random() * UINT32_RANGE).toString(36)}`
}

/**
 * A new mirror-symmetric draft. With a `seed` it is exactly
 * `defaultPattern(seed)`; without one a fresh `randomSeed()` is used (the
 * Random action of the logo editor).
 */
export function randomLogoDraft(seed?: string | number): LogoDraft {
  return defaultPattern(seed ?? randomSeed())
}

/**
 * Six symmetric 8×8 emblem templates (left half only; mirrored on render).
 * Rows/columns 0 and 9 of the 10×10 sigil stay background, so every emblem
 * sits "inside the box".
 */
const SIGIL_TEMPLATES: readonly (readonly string[])[] = [
  // 0 — gem / diamond
  ["...#", "..##", ".###", "####", "####", ".###", "..##", "...#"],
  // 1 — flask
  [".##.", ".##.", "####", "#..#", "#..#", "#..#", "####", "####"],
  // 2 — spark (plus)
  ["...#", "...#", "...#", "####", "####", "...#", "...#", "...#"],
  // 3 — shield
  ["####", "####", "####", "####", ".###", "..##", "...#", "...."],
  // 4 — ring
  ["..##", ".###", "####", "##..", "##..", "####", ".###", "..##"],
  // 5 — hourglass
  ["####", "####", ".##.", "..#.", "..#.", ".##.", "####", "####"],
]

function sigilAccent(type: unknown): string {
  if (type === "solid" || type === "gas" || type === "liquid") return SIGIL_TYPE_ACCENTS[type]
  return SIGIL_UNKNOWN_ACCENT
}

/**
 * Deterministic fallback sigil for a missing or malformed logo (§11.4, C26,
 * AM §4.4) — never blank.
 *
 * Returns a 10×10 hex grid: Night Walnut (`#241a14`) background with one of 6
 * mirror-symmetric emblem templates (rows/cols 1–8, chosen by
 * `fnv1a32(String(materialId)) % 6`) painted in the material type's accent
 * (`solid #a97142`, `gas #9fe3ff`, `liquid #38b6ff`; unknown/`""` types use
 * Parchment `#f2dfb8`). Vectors are pinned in `logo.test.ts`.
 */
export function sigilColors(
  materialId: SigilSeed,
  type?: string | null
): LogoGrid {
  const accent = sigilAccent(type)
  const key = materialId === null || materialId === undefined ? "" : String(materialId)
  const template = SIGIL_TEMPLATES[fnv1a32(key) % SIGIL_TEMPLATES.length]
  const grid: LogoGrid = Array.from({ length: LOGO_SIZE }, () =>
    Array<string>(LOGO_SIZE).fill(ERASER_HEX)
  )
  for (let row = 0; row < template.length; row++) {
    for (let half = 0; half < template[row].length; half++) {
      if (template[row][half] !== "#") continue
      grid[row + 1][half + 1] = accent
      grid[row + 1][LOGO_SIZE - 2 - half] = accent
    }
  }
  return grid
}

/** Descriptive alias of {@link sigilColors} (C26 wording). */
export const sigilFallbackColors = sigilColors
