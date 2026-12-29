/**
 * Container resolution & shelf layout helpers (design 04 §2 C1/C20/C27,
 * §7.2–7.4, §13.1; HVR §3; AM §2.7, §4).
 *
 * Pure TypeScript (no React/Three/DOM imports) so the shelf, mixer result and
 * 2D previews all share the same container type, logo rect and groove layout
 * numbers.
 *
 * - `containerType(meta, name?)` (C27): a valid `material_type` wins → seeded
 *   name map (`water` → liquid, `warm_air` → gas, the other 7 seeds → solid)
 *   → `unknown` (`container-empty`).
 * - Every container type maps to its 32×32 sprite asset id, label, accent and
 *   the 10×10 logo rect `(x, y, w, h)` in sprite pixels (top-left origin, AM
 *   §2.7 / HVR §3).
 * - Shelf layout (C1/C20): 4 standard functional shelves × 10 grooves per
 *   section in 2 rows × 5; `slotIndex = (section − 1) · 10 + row · 5 + col + 1`,
 *   rendered at that physical position. `slots_total` is authoritative for
 *   owned sections (max 40 slots = 4 shelves); legacy users above 40 slots get
 *   extra owned bays.
 * - Bank layout: 2×2 functional bays — S1 bottom-near, S2 bottom-far, S3
 *   top-far, S4 top-near; legacy sections ≥ 5 continue in extra columns
 *   towards "far". Local bank space: +X = far (towards the back wall, world
 *   −Z after the default `rotation.y = +π/2`), +Y = up, +Z = out of the wall
 *   (+X world).
 */
import {
  ASSETS,
  type AssetId,
  type AssetKey,
} from "@/assets/manifest"
import {
  SIGIL_TYPE_ACCENTS,
  SIGIL_UNKNOWN_ACCENT,
  type SigilSeed,
} from "@/lib/logo"

// ── Container types (C27) ────────────────────────────────────────────────────

/** All resolved container kinds, including the unknown/legacy empty jar. */
export const CONTAINER_TYPES = ["solid", "gas", "liquid", "unknown"] as const

/** Resolved container kind (`unknown` → `container-empty` sprite). */
export type ContainerType = (typeof CONTAINER_TYPES)[number]

/** A material type that has its own container sprite (excludes `unknown`). */
export type MaterialKind = Exclude<ContainerType, "unknown">

/** The three real backend material types, in HVR §3 order. */
export const MATERIAL_KINDS = ["solid", "gas", "liquid"] as const

/**
 * Seeded material name → type (AM §4): `water` is liquid, `warm_air` is gas,
 * and the other 7 seeded materials are solid. Keys are normalized names.
 */
export const SEEDED_MATERIAL_TYPES = {
  water: "liquid",
  warm_air: "gas",
  dirt: "solid",
  weed_seed: "solid",
  paper: "solid",
  planted_weed: "solid",
  weed: "solid",
  dried_weed: "solid",
  weed_cigarette: "solid",
} as const satisfies Readonly<Record<string, MaterialKind>>

/** The 9 seeded material keys (`water`, `warm_air`, …). */
export const SEEDED_MATERIAL_NAMES = Object.keys(
  SEEDED_MATERIAL_TYPES
) as readonly (keyof typeof SEEDED_MATERIAL_TYPES)[]

/** True for `solid` | `gas` | `liquid` (the only valid backend `material_type` values). */
export function isMaterialKind(value: unknown): value is MaterialKind {
  return value === "solid" || value === "gas" || value === "liquid"
}

/** True for any resolved container kind (`solid` | `gas` | `liquid` | `unknown`). */
export function isContainerType(value: unknown): value is ContainerType {
  return isMaterialKind(value) || value === "unknown"
}

/** Normalizes a material name for the seeded map: `"Warm Air"` → `"warm_air"`. */
export function normalizeMaterialName(name: unknown): string {
  if (typeof name !== "string") return ""
  return name
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, "_")
    .replace(/_+/g, "_")
    .replace(/^_|_$/g, "")
}

/** Seeded name lookup only (no meta): `"water"` → `liquid`, else `unknown`. */
export function seededTypeForName(name: unknown): ContainerType {
  const key = normalizeMaterialName(name)
  return Object.prototype.hasOwnProperty.call(SEEDED_MATERIAL_TYPES, key)
    ? SEEDED_MATERIAL_TYPES[key as keyof typeof SEEDED_MATERIAL_TYPES]
    : "unknown"
}

/** Minimal structural shape `containerType` needs (`MaterialMeta` fits). */
export interface ContainerTypeSource {
  readonly material_type?: string | null
  readonly material_name?: string | null
}

/**
 * Resolves the container kind for a material (C27).
 *
 * 1. A valid material type wins: `meta.material_type` (or a raw type string
 *    passed as `meta`) when it is `solid` | `gas` | `liquid`.
 * 2. Otherwise the seeded name map: `name` (the second argument, else
 *    `meta.material_name`), normalized (`"Warm Air"` → `warm_air`):
 *    `water` → liquid, `warm_air` → gas, the other 7 seeds → solid.
 * 3. Otherwise `unknown` (`container-empty` sprite, `?` sigil).
 */
export function containerType(
  meta?: ContainerTypeSource | string | null,
  name?: string | null
): ContainerType {
  const rawType = typeof meta === "string" ? meta : meta?.material_type
  if (isMaterialKind(rawType)) return rawType
  const candidate =
    name !== undefined && name !== null
      ? name
      : typeof meta === "object" && meta !== null
        ? meta.material_name
        : undefined
  return seededTypeForName(candidate)
}

/** Any raw type/name value → a valid {@link ContainerType} (`unknown` fallback). */
export function toContainerType(value: unknown): ContainerType {
  return isContainerType(value) ? value : "unknown"
}

// ── Container specs: sprites, labels, logo rects (AM §2.7, HVR §3) ───────────

/** Sprite edge in texels (all container sprites are 32×32). */
export const CONTAINER_SPRITE_SIZE = 32

/** Logo edge in texels/cells (10×10 grid, blitted 1:1 into the logo rect). */
export const CONTAINER_LOGO_SIZE = 10

/** A pixel rect on a sprite: top-left origin, x right, y down (AM §2.4/§2.7). */
export interface LogoRect {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

/** A rect normalized to a sprite's size (0..1, top-left origin). */
export type NormalizedRect = LogoRect

/**
 * Logo decal rects on the 32×32 container sprites, pixel coordinates with a
 * top-left origin (AM §2.7 table; HVR §3):
 * solid `(11, 14, 10, 10)`, gas `(11, 15, 10, 10)`, liquid `(11, 15, 10, 10)`,
 * unknown/empty `(11, 15, 10, 10)`.
 */
export const CONTAINER_LOGO_RECTS = {
  solid: { x: 11, y: 14, width: 10, height: 10 },
  gas: { x: 11, y: 15, width: 10, height: 10 },
  liquid: { x: 11, y: 15, width: 10, height: 10 },
  unknown: { x: 11, y: 15, width: 10, height: 10 },
} as const satisfies Readonly<Record<ContainerType, LogoRect>>

/** Logical manifest asset id per container type (32×32 sprites, P0). */
export const CONTAINER_ASSET_IDS = {
  solid: "containerSolidBowl",
  gas: "containerGasBottle",
  liquid: "containerLiquidBottle",
  unknown: "containerEmpty",
} as const satisfies Readonly<Record<ContainerType, AssetId>>

/** Logical manifest asset id of a container sprite. */
export type ContainerAssetId = (typeof CONTAINER_ASSET_IDS)[ContainerType]

/** Human label per container type (pills / list rows). */
export const CONTAINER_LABELS = {
  solid: "Solid",
  gas: "Gas",
  liquid: "Liquid",
  unknown: "Unknown",
} as const satisfies Readonly<Record<ContainerType, string>>

/** Accent colour per container type (matches the sigil accents, uppercase). */
export const CONTAINER_ACCENTS = {
  solid: SIGIL_TYPE_ACCENTS.solid.toUpperCase(),
  gas: SIGIL_TYPE_ACCENTS.gas.toUpperCase(),
  liquid: SIGIL_TYPE_ACCENTS.liquid.toUpperCase(),
  unknown: SIGIL_UNKNOWN_ACCENT.toUpperCase(),
} as const satisfies Readonly<Record<ContainerType, string>>

/** Everything a renderer needs for one container kind. */
export interface ContainerSpec {
  readonly type: ContainerType
  readonly assetId: ContainerAssetId
  /** MinIO object key of the sprite (`ASSETS[assetId]`). */
  readonly assetKey: AssetKey
  readonly label: string
  readonly accent: string
  readonly spriteSize: typeof CONTAINER_SPRITE_SIZE
  /** Logo rect in sprite pixels (top-left origin). */
  readonly logoRect: LogoRect
  /** Logo rect normalized to the sprite (0..1, top-left origin). */
  readonly logoRectNormalized: NormalizedRect
}

/** Normalizes a top-left-origin pixel rect to 0..1 of `spriteSize`. */
export function normalizeSpriteRect(
  rect: LogoRect,
  spriteSize = CONTAINER_SPRITE_SIZE
): NormalizedRect {
  const size = spriteSize > 0 ? spriteSize : CONTAINER_SPRITE_SIZE
  return {
    x: rect.x / size,
    y: rect.y / size,
    width: rect.width / size,
    height: rect.height / size,
  }
}

function buildContainerSpec(type: ContainerType): ContainerSpec {
  const logoRect = CONTAINER_LOGO_RECTS[type]
  const assetId = CONTAINER_ASSET_IDS[type]
  return {
    type,
    assetId,
    assetKey: ASSETS[assetId],
    label: CONTAINER_LABELS[type],
    accent: CONTAINER_ACCENTS[type],
    spriteSize: CONTAINER_SPRITE_SIZE,
    logoRect,
    logoRectNormalized: normalizeSpriteRect(logoRect),
  }
}

/** Precomputed specs for the 4 container kinds. */
export const CONTAINER_SPECS: Readonly<Record<ContainerType, ContainerSpec>> = {
  solid: buildContainerSpec("solid"),
  gas: buildContainerSpec("gas"),
  liquid: buildContainerSpec("liquid"),
  unknown: buildContainerSpec("unknown"),
}

/** Spec for any type value; anything not a known kind falls back to `unknown`. */
export function containerSpec(type: unknown): ContainerSpec {
  return CONTAINER_SPECS[toContainerType(type)]
}

// ── Decal placement ──────────────────────────────────────────────────────────

/** Centre + size of a decal quad in the local plane space of a container. */
export interface DecalPlacement {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

/**
 * Converts a sprite pixel logo rect (top-left origin) into the local
 * coordinates of a container plane of edge `containerSize` (centred at 0,0,
 * +Y up, as Three.js `PlaneGeometry`): the decal quad that sits over the logo
 * rect so 1 logo texel = 1 sprite texel.
 *
 * Pinned example: solid rect `(11, 14, 10, 10)` at size 0.42 → centre
 * `(0, −0.039375)`, quad `0.13125 × 0.13125`.
 */
export function logoDecalPlacement(
  rect: LogoRect,
  containerSize = CONTAINER_BASE_SIZE,
  spriteSize = CONTAINER_SPRITE_SIZE
): DecalPlacement {
  const size =
    Number.isFinite(containerSize) && containerSize > 0
      ? containerSize
      : CONTAINER_BASE_SIZE
  const sprite = spriteSize > 0 ? spriteSize : CONTAINER_SPRITE_SIZE
  const unit = size / sprite
  return {
    x: (rect.x + rect.width / 2 - sprite / 2) * unit,
    y: (sprite / 2 - (rect.y + rect.height / 2)) * unit,
    width: rect.width * unit,
    height: rect.height * unit,
  }
}

/** Decal placement for a container type at `containerSize`. */
export function containerDecalPlacement(
  type: unknown,
  containerSize = CONTAINER_BASE_SIZE
): DecalPlacement {
  return logoDecalPlacement(containerSpec(type).logoRect, containerSize)
}

/** Decal quad is nudged 0.25 sprite pixels in front of the container plane (AM §4.2). */
export const LOGO_DECAL_Z_OFFSET_PX = 0.25

/**
 * Local +Z offset (world units for a container plane of `containerSize`)
 * that lifts the decal 0.25 sprite texels in front of the container plane.
 * Pinned: 0.42 → 0.00328125.
 */
export function logoDecalOffsetZ(
  containerSize = CONTAINER_BASE_SIZE,
  offsetPx = LOGO_DECAL_Z_OFFSET_PX
): number {
  const size =
    Number.isFinite(containerSize) && containerSize > 0
      ? containerSize
      : CONTAINER_BASE_SIZE
  return (size / CONTAINER_SPRITE_SIZE) * offsetPx
}

// ── Shelf bay geometry (C1, C20) ─────────────────────────────────────────────

/** Ten grooves per shelf section (2 rows × 5 columns, C20). */
export const SLOTS_PER_SECTION = 10

/**
 * Functional shelf bays of the 2×2 bank (4 shelves × 10 slots = max 40 slots):
 * fresh account S1 owned, S2 300, S3 600, S4 1200.
 */
export const STANDARD_FUNCTIONAL_BAYS = 4

/** Columns per shelf section grid. */
export const SHELF_GRID_COLS = 5

/** Rows per shelf section grid (row 0 = top row). */
export const SHELF_GRID_ROWS = 2

/**
 * Reference costs of the 4 standard shelf sections (C1): S1 free, S2 300,
 * S3 600, S4 1200. Server `next_shelf_cost` is authoritative at runtime; this
 * table only prices a not-yet-purchasable bay (e.g. S3/S4 while an earlier
 * shelf is still locked) and acts as a fallback when server cost is unavailable.
 */
export const SHELF_COSTS = [0, 300, 600, 1200] as const

/**
 * Reference cost of a standard shelf section
 * (1 → 0, 2 → 300, 3 → 600, 4 → 1200), else `null`.
 */
export function defaultShelfCost(section: number): number | null {
  if (!Number.isInteger(section) || section < 1 || section > SHELF_COSTS.length)
    return null
  return SHELF_COSTS[section - 1]
}

/** Bay frame size in world units (matches the 128×96 `shelf-section` sprite, 4:3). */
export const SHELF_BAY_SIZE = { width: 2.4, height: 1.8 } as const

/** Gap between adjacent bays in world units. */
export const SHELF_BAY_GAP = { x: 0.12, y: 0.12 } as const

/** Bay grid centre-to-centre pitch in world units. */
export const SHELF_BAY_PITCH = {
  x: SHELF_BAY_SIZE.width + SHELF_BAY_GAP.x,
  y: SHELF_BAY_SIZE.height + SHELF_BAY_GAP.y,
} as const

/** Groove grid inside a bay (bay-local, origin = bay centre, +Y up). */
export const SHELF_GROOVE_GRID = {
  cols: SHELF_GRID_COLS,
  rows: SHELF_GRID_ROWS,
  /** Horizontal / vertical centre-to-centre distance of grooves. */
  pitchX: 0.45,
  pitchY: 0.62,
  /** Centre of the groove grid inside the bay. */
  centerX: 0,
  centerY: 0,
} as const

/** Default container sprite plane size in world units (32 px at bay scale). */
export const CONTAINER_BASE_SIZE = 0.42

/** A physical slot mapped to its section and 2×5 groove. */
export interface SlotCell {
  /** 1-based shelf section. */
  readonly section: number
  /** 1..10 position inside the section (row-major, row 0 = top). */
  readonly indexInSection: number
  /** 0..1 (0 = top row). */
  readonly row: number
  /** 0..4 (0 = leftmost from the front of the bay). */
  readonly col: number
  /** 1-based global `slot_index` (C20). */
  readonly slotIndex: number
}

/** 1-based section of a 1-based `slot_index`, or `null` for invalid input. */
export function sectionOfSlot(slotIndex: number): number | null {
  if (!Number.isInteger(slotIndex) || slotIndex < 1) return null
  return Math.floor((slotIndex - 1) / SLOTS_PER_SECTION) + 1
}

/** 1..10 position of a global `slot_index` inside its section, else `null`. */
export function sectionSlotOf(slotIndex: number): number | null {
  if (!Number.isInteger(slotIndex) || slotIndex < 1) return null
  return ((slotIndex - 1) % SLOTS_PER_SECTION) + 1
}

/**
 * Maps a global 1-based `slot_index` to its physical section/row/col (C20):
 * `section = floor((i−1)/10)+1`, `row = floor(((i−1)%10)/5)`,
 * `col = ((i−1)%10)%5`. Invalid indices → `null`.
 */
export function slotCell(slotIndex: number): SlotCell | null {
  const section = sectionOfSlot(slotIndex)
  const indexInSection = sectionSlotOf(slotIndex)
  if (section === null || indexInSection === null) return null
  const zero = indexInSection - 1
  return {
    section,
    indexInSection,
    row: Math.floor(zero / SHELF_GRID_COLS),
    col: zero % SHELF_GRID_COLS,
    slotIndex,
  }
}

/**
 * Inverse of {@link slotCell}: global `slotIndex` for `(section, row, col)`
 * (all 1-based section; row 0..1; col 0..4). Invalid input → `null`.
 */
export function slotIndexAt(
  section: number,
  row: number,
  col: number
): number | null {
  if (
    !Number.isInteger(section) ||
    section < 1 ||
    !Number.isInteger(row) ||
    row < 0 ||
    row >= SHELF_GRID_ROWS ||
    !Number.isInteger(col) ||
    col < 0 ||
    col >= SHELF_GRID_COLS
  )
    return null
  return (
    (section - 1) * SLOTS_PER_SECTION + row * SHELF_GRID_COLS + col + 1
  )
}

/**
 * Groove centre inside a bay (bay-local, origin = bay centre, +Y up) for a
 * 1..10 in-section slot (row 0 = top row, col 0 = leftmost). `null` when out
 * of 1..10.
 */
export function groovePosition(
  indexInSection: number
): { readonly x: number; readonly y: number } | null {
  if (
    !Number.isInteger(indexInSection) ||
    indexInSection < 1 ||
    indexInSection > SLOTS_PER_SECTION
  )
    return null
  const zero = indexInSection - 1
  const row = Math.floor(zero / SHELF_GRID_COLS)
  const col = zero % SHELF_GRID_COLS
  const { pitchX, pitchY, centerX, centerY } = SHELF_GROOVE_GRID
  return {
    x: roundToMicrounit(
      centerX + (col - (SHELF_GRID_COLS - 1) / 2) * pitchX
    ),
    y: roundToMicrounit(
      centerY + ((SHELF_GRID_ROWS - 1) / 2 - row) * pitchY
    ),
  }
}

/** Bay-local position of a global `slot_index`, plus its cell; `null` if invalid. */
export function slotPosition(
  slotIndex: number
): { readonly x: number; readonly y: number; readonly cell: SlotCell } | null {
  const cell = slotCell(slotIndex)
  if (!cell) return null
  const groove = groovePosition(cell.indexInSection)
  if (!groove) return null
  return { x: groove.x, y: groove.y, cell }
}

/** Rounds layout coordinates to 3 decimals so pinned values stay exact. */
function roundToMicrounit(value: number): number {
  const rounded = Math.round(value * 1000) / 1000
  return Object.is(rounded, -0) ? 0 : rounded
}

/** Bank-local bay centre (origin = centre of the standard 2×2 bank, +Y up). */
export interface BayPosition {
  readonly x: number
  readonly y: number
}

/**
 * Bank-local centre of a functional section bay.
 *
 * Standard 2×2 functional bank (4 shelves, C1), with +X = far (towards the
 * back wall after the default `rotation.y = +π/2`), −X = near:
 * - S1 → bottom-near `(−1.26, −0.96)`
 * - S2 → bottom-far `(+1.26, −0.96)`
 * - S3 → top-far `(+1.26, +0.96)`
 * - S4 → top-near `(−1.26, +0.96)` (slots 31–40)
 * - legacy sections ≥ 5 continue in extra columns towards +X (far):
 *   section 5 → column 2 bottom `(+3.78, −0.96)`, section 6 → column 2 top,
 *   section 7 → column 3 bottom, … `null` for invalid sections.
 *
 * `"decor"` is accepted only as a deprecated alias of section 4 (the former
 * top-near decorative nook); new code must pass a numeric section.
 */
export function bankBayPosition(section: number | "decor"): BayPosition | null {
  const px = SHELF_BAY_PITCH.x
  const py = SHELF_BAY_PITCH.y
  const colX = (col: number): number => roundToMicrounit((col - 0.5) * px)
  const rowY = (row: number): number => roundToMicrounit((row - 0.5) * py)
  if (section === "decor") section = 4
  if (!Number.isInteger(section) || section < 1) return null
  if (section === 1) return { x: colX(0), y: rowY(0) }
  if (section === 2) return { x: colX(1), y: rowY(0) }
  if (section === 3) return { x: colX(1), y: rowY(1) }
  if (section === 4) return { x: colX(0), y: rowY(1) }
  const extra = section - 5
  return { x: colX(2 + Math.floor(extra / 2)), y: rowY(extra % 2) }
}

/**
 * World offset (relative to the ShelfBank group, default rotation
 * `[0, +π/2, 0]`) of a bay centre: bank-local X maps to world −Z (far), Y
 * stays up, bank-local Z maps to world +X. Pinned: S1 →
 * `(0, −0.96, +1.26)`, S2 → `(0, −0.96, −1.26)`, S4 →
 * `(0, +0.96, +1.26)`. `"decor"` is a deprecated alias of section 4.
 */
export function bankBayWorldOffset(
  section: number | "decor"
): readonly [number, number, number] | null {
  const p = bankBayPosition(section)
  if (!p) return null
  return [0, p.y, -p.x]
}

// ── Bay ownership plan (C1, HVR §9) ──────────────────────────────────────────

/** Server-side shelf state needed to plan the bank. */
export interface ShelfBankInput {
  /** `inventory.slots_total` — authoritative slot count. */
  readonly slotsTotal: number
  /** `inventory.next_shelf_cost`; `null` = fully expanded, no locked bay. */
  readonly nextShelfCost?: number | null
  /** Optional `inventory.shelves_owned` fallback when `slotsTotal` is unusable. */
  readonly shelvesOwned?: number | null
}

/** Visual/interaction state of one functional shelf bay. */
export interface BayPlan {
  /** 1-based section. */
  readonly section: number
  /** Owned bays show their containers; locked bays show no containers. */
  readonly owned: boolean
  readonly locked: boolean
  /**
   * Hotspot-eligible: every owned bay, plus the next locked bay (S2 while S1
   * is owned, S3 once S2 is owned, S4 once S3 is owned). Later locked bays
   * (e.g. S3/S4 while S2 is still locked) are drawn dimmed but are not
   * interactive.
   */
  readonly interactive: boolean
  /** Drawn dimmed ×0.65 with padlock/price tag (locked and not yet interactive). */
  readonly dimmed: boolean
  /** Price shown on the lock plaque (`null` when owned or unknown). */
  readonly cost: number | null
}

/**
 * Number of owned sections: `max(1, ceil(slots_total / 10))` (server
 * `slots_total` authoritative, C1). `shelvesOwned` is only used as a
 * fallback when `slotsTotal` is not a usable positive number.
 */
export function ownedSectionCount(
  slotsTotal: number,
  shelvesOwned?: number | null
): number {
  if (typeof slotsTotal === "number" && Number.isFinite(slotsTotal) && slotsTotal > 0) {
    return Math.max(1, Math.ceil(slotsTotal / SLOTS_PER_SECTION))
  }
  if (
    typeof shelvesOwned === "number" &&
    Number.isFinite(shelvesOwned) &&
    shelvesOwned >= 1
  ) {
    return Math.trunc(shelvesOwned)
  }
  return 1
}

function isValidCost(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0
}

/**
 * Plans the functional bays of the shelf bank from server inventory data.
 *
 * - Fresh user (`slots_total = 10`, `next_shelf_cost = 300`): S1 owned, S2
 *   locked · 300 interactive, S3 locked · 600 dimmed/non-interactive, S4
 *   locked · 1200 dimmed/non-interactive.
 * - Shelf 2 owned (`slots_total = 20`, `next_shelf_cost = 600`): S1–S2
 *   owned, S3 locked · 600 interactive, S4 locked · 1200 dimmed.
 * - Shelf 3 owned (`slots_total = 30`, `next_shelf_cost = 1200`): S1–S3
 *   owned, S4 locked · 1200 interactive.
 * - Fully expanded (`slots_total = 40`, `next_shelf_cost = null`): S1–S4
 *   owned — no locked bay, no unlock CTA.
 * - Legacy users (`slots_total > 40`): `ceil(slots_total / 10)` owned bays;
 *   sections ≥ 5 are extra owned bays in columns to the far side.
 * - If the server still reports a positive `next_shelf_cost` although the
 *   standard bays are owned, one extra locked bay is appended and priced with
 *   the server cost (counts are never hardcoded, HVR §9).
 */
export function planShelfBays(input: ShelfBankInput): BayPlan[] {
  const ownedCount = ownedSectionCount(input.slotsTotal, input.shelvesOwned)
  const nextCost = input.nextShelfCost
  const hasServerCost = isValidCost(nextCost)
  const fullyExpanded = nextCost === null

  let functionalCount = Math.max(STANDARD_FUNCTIONAL_BAYS, ownedCount)
  if (fullyExpanded) {
    functionalCount = Math.max(1, ownedCount)
  } else if (hasServerCost && ownedCount >= functionalCount) {
    functionalCount = ownedCount + 1
  }

  const plans: BayPlan[] = []
  for (let section = 1; section <= functionalCount; section++) {
    const owned = section <= ownedCount
    if (owned) {
      plans.push({
        section,
        owned: true,
        locked: false,
        interactive: true,
        dimmed: false,
        cost: null,
      })
      continue
    }
    const isNext = section === ownedCount + 1
    const cost = isNext
      ? hasServerCost
        ? nextCost
        : defaultShelfCost(section)
      : defaultShelfCost(section)
    const interactive = isNext
    plans.push({
      section,
      owned: false,
      locked: true,
      interactive,
      dimmed: !interactive,
      cost,
    })
  }
  return plans
}

/**
 * @deprecated The top-near bay is now functional Shelf 4 (section `4`, slots
 * 31–40). Kept only as `bankBayPosition`'s legacy `"decor"` alias; new code
 * must use section `4`.
 */
export const SHELF_DECOR_BAY = "decor" as const

/**
 * Items of `slots` that physically belong to `section` (C20: by `slot_index`,
 * never re-ordered by favorite/type), sorted by ascending `slot_index`. Each
 * entry carries its 1..10 in-section groove index.
 */
export function sectionSlots<T extends { readonly slot_index: number }>(
  slots: readonly T[],
  section: number
): {
  readonly indexInSection: number
  readonly slotIndex: number
  readonly item: T
}[] {
  if (!Number.isInteger(section) || section < 1) return []
  const first = (section - 1) * SLOTS_PER_SECTION + 1
  const last = first + SLOTS_PER_SECTION - 1
  const result: {
    readonly indexInSection: number
    readonly slotIndex: number
    readonly item: T
  }[] = []
  for (const item of slots) {
    const idx = item.slot_index
    if (!Number.isInteger(idx) || idx < first || idx > last) continue
    result.push({ indexInSection: idx - first + 1, slotIndex: idx, item })
  }
  return result.sort((a, b) => a.slotIndex - b.slotIndex)
}

// ── Slot qty chip (design 04 §7.4, HVR §3) ───────────────────────────────────

/** Qty chip canvas size in pixels (2× density chip, Pixelify 8 px). */
export const QTY_CHIP_SIZE = { width: 32, height: 16 } as const

/** Base qty chip font size on the 32×16 canvas. */
export const QTY_CHIP_FONT_PX = 8

/**
 * Qty chip placement in container-local unit coordinates (container plane edge = 1,
 * origin = container centre, +Y up): bottom-right corner, 16×8 "sprite px"
 * (0.5 × 0.25 of the container edge) drawn from the 32×16 canvas texture.
 */
export const QTY_CHIP_LOCAL = {
  x: 0.27,
  y: -0.4,
  width: 0.5,
  height: 0.25,
  zOffsetPx: 0.5,
} as const

/** Favorite star sticker quad (outside the logo, top-right), container-local units. */
export const FAVORITE_STAR_LOCAL = {
  x: 0.38,
  y: 0.38,
  size: 0.34,
  zOffsetPx: 0.5,
} as const

/** True when a slot holds more units than its capacity (legacy overfull slot). */
export function isOverfullSlot(
  amount: number | null | undefined,
  capacity: number | null | undefined
): boolean {
  return (
    typeof amount === "number" &&
    typeof capacity === "number" &&
    capacity > 0 &&
    Number.isFinite(amount) &&
    Number.isFinite(capacity) &&
    amount > capacity
  )
}

/**
 * Label of the 3D qty chip, or `null` when the chip is hidden.
 *
 * - Hidden when there is no usable quantity (missing, ≤ 1 and not overfull).
 * - Overfull legacy slot (`amount > capacity`): `"{amount}/{capacity}"`.
 * - Otherwise (`amount > 1`): `"×{amount}"`.
 */
export function qtyChipLabel(
  amount: number | null | undefined,
  capacity?: number | null
): string | null {
  if (typeof amount !== "number" || !Number.isFinite(amount) || amount <= 0)
    return null
  if (isOverfullSlot(amount, capacity)) {
    return `${Math.trunc(amount)}/${Math.trunc(capacity as number)}`
  }
  return amount > 1 ? `×${Math.trunc(amount)}` : null
}

/** Re-exported for callers that only need the sigil seed type. */
export type { SigilSeed }
