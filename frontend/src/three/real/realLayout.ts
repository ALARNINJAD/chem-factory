/**
 * Pure layout / look helpers for the real-3D (v2) hub scene.
 *
 * No React, Three or DOM imports so the same numbers drive the scene
 * components, the DOM overlays and the unit tests. World positions that the
 * DOM overlays project (shelf grooves, mixer result anchors, chest mouth,
 * board notes) are derived from the existing single sources of truth
 * (`anchors.ts`, `hearthLayout.ts`, `lib/container.ts`) and match the old
 * pixel scene so drag chips, hotspots and camera poses stay aligned.
 */
import type {
  ActiveMix,
  MaterialType,
  MixerSlot,
  MixerState,
} from "@/api/types"
import {
  CONTAINER_BASE_SIZE,
  containerType,
  groovePosition,
  isContainerType,
  slotPosition,
  type ContainerType,
  type ContainerTypeSource,
} from "@/lib/container"
import { ERASER_HEX, type LogoGrid } from "@/lib/logo"
import { CHEST, ROBOT_PATH, type RobotPathSample, type Vec3 } from "../anchors"
import { MIXER_STATIONS } from "../hearthLayout"
import { DEFAULT_TIER_LOOK, resolveTierLook, type TierLook } from "../materials/tierLooks"

// ── Real container models & placement ────────────────────────────────────────

/** GLB model used for each container kind. */
export const REAL_CONTAINER_MODELS = {
  solid: "bowl",
  liquid: "liquid_bottle",
  gas: "gas_bottle",
  unknown: "gas_bottle",
} as const satisfies Record<ContainerType, string>

/** Base-origin containers sit this far out from the shelf's bay plane. */
export const REAL_SHELF_CONTAINER_Z = 0.04

/** Deterministic 0..1 hash for stable cosmetic variation. */
export function hash01(seed: number): number {
  const x = Math.sin(seed * 127.1 + 311.7) * 43758.5453123
  return x - Math.floor(x)
}

export interface ShelfContainerPose {
  /** Bay-local position of the container's base-centre origin. */
  readonly position: readonly [number, number, number]
  /** Small deterministic yaw so every jar looks hand-placed. */
  readonly rotationY: number
}

/**
 * Bay-local pose of a shelf container for a global 1-based `slot_index`
 * (or a direct `indexInSection` when `slotIndex` is omitted).
 *
 * x / y follow `groovePosition`; the base-centre origin sits
 * `CONTAINER_BASE_SIZE / 2` below the groove centre so the vessel rests on
 * the shelf board (README: `container.position.set(g.x, g.y - 0.21, 0.04)`).
 * The x/y centre of the DOM drag chip therefore still lines up with the
 * vessel's visual centre.
 */
export function shelfContainerPose(
  slotIndex: number,
  indexInSection?: number
): ShelfContainerPose | null {
  let grooveX: number
  let grooveY: number
  let seed: number
  if (indexInSection !== undefined) {
    const groove = groovePosition(indexInSection)
    if (!groove) return null
    grooveX = groove.x
    grooveY = groove.y
    seed = slotIndex * 13 + indexInSection
  } else {
    const slot = slotPosition(slotIndex)
    if (!slot) return null
    grooveX = slot.x
    grooveY = slot.y
    seed = slotIndex
  }
  const jitterX = (hash01(seed) - 0.5) * 0.03
  const jitterZ = (hash01(seed + 7) - 0.5) * 0.03
  const yaw = (hash01(seed + 3) - 0.5) * 0.5
  return {
    position: [
      grooveX + jitterX,
      grooveY - CONTAINER_BASE_SIZE / 2,
      REAL_SHELF_CONTAINER_Z + jitterZ,
    ],
    rotationY: yaw,
  }
}

/**
 * Resolves the container kind exactly like the legacy `Container`:
 * explicit resolved kind → raw `type` via `containerType` → `meta` / name.
 */
export function resolveRealContainerKind(input: {
  readonly type?: string | null
  readonly meta?: ContainerTypeSource | null
  readonly materialName?: string | null
}): ContainerType {
  const { type, meta, materialName } = input
  if (isContainerType(type)) return type
  if (type !== undefined && type !== null) {
    return containerType(
      { material_type: type },
      materialName ?? meta?.material_name
    )
  }
  return containerType(meta, materialName)
}

// ── Logo-derived container colours ───────────────────────────────────────────

const FALLBACK_TINTS: Readonly<Record<ContainerType, string>> = {
  solid: "#e0903a",
  liquid: "#3fb6e8",
  gas: "#5fd6b2",
  unknown: "#c9b89a",
}

function parseHex(value: string): readonly [number, number, number] | null {
  const match = /^#?([0-9a-f]{6})$/i.exec(value.trim())
  if (!match) return null
  const n = Number.parseInt(match[1], 16)
  return [(n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff]
}

function toHex(rgb: readonly [number, number, number]): string {
  const channel = (v: number) =>
    Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0")
  return `#${channel(rgb[0])}${channel(rgb[1])}${channel(rgb[2])}`
}

/**
 * Picks a representative (saturated, bright) colour from a 10×10 logo grid,
 * skipping eraser cells. Missing / malformed logos and all-eraser grids fall
 * back to `fallback`.
 */
export function dominantLogoColor(
  logo: LogoGrid | null | undefined,
  fallback = "#b9a37e"
): string {
  if (!Array.isArray(logo)) return fallback
  let r = 0
  let g = 0
  let b = 0
  let weight = 0
  for (const row of logo) {
    if (!Array.isArray(row)) continue
    for (const raw of row) {
      if (typeof raw !== "string") continue
      const hex = raw.trim().toLowerCase()
      if (hex === ERASER_HEX) continue
      const rgb = parseHex(hex)
      if (!rgb) continue
      const max = Math.max(...rgb)
      const min = Math.min(...rgb)
      const saturation = max === 0 ? 0 : (max - min) / max
      const brightness = max / 255
      // Dark browns are the logo "ink" background; favour vivid fills.
      const w = 0.15 + saturation * brightness
      if (brightness < 0.16) continue
      r += rgb[0] * w
      g += rgb[1] * w
      b += rgb[2] * w
      weight += w
    }
  }
  if (weight <= 0) return fallback
  return toHex([r / weight, g / weight, b / weight])
}

/** Linear blend of two `#rrggbb` colours (`t = 0` → a, `t = 1` → b). */
export function mixHex(a: string, b: string, t: number): string {
  const ca = parseHex(a)
  const cb = parseHex(b)
  if (!ca || !cb) return a
  const u = Math.max(0, Math.min(1, Number.isFinite(t) ? t : 0))
  return toHex([
    ca[0] + (cb[0] - ca[0]) * u,
    ca[1] + (cb[1] - ca[1]) * u,
    ca[2] + (cb[2] - ca[2]) * u,
  ])
}

/** Tint colours for one container instance (liquid / gas / bowl glaze). */
export interface RealContainerLook {
  /** Primary fill colour (liquid or gas). */
  readonly fill: string
  /** Emissive glow colour for the fill. */
  readonly glow: string
  /** Tinted inner glaze for the solid bowl. */
  readonly glaze: string
}

/** Resolves fill / glow / glaze colours for a container kind + logo. */
export function containerLook(
  kind: ContainerType,
  logo: LogoGrid | null | undefined
): RealContainerLook {
  const base = dominantLogoColor(logo, FALLBACK_TINTS[kind])
  switch (kind) {
    case "solid":
      return {
        fill: base,
        glow: mixHex(base, "#1a0f06", 0.5),
        glaze: mixHex("#24444c", base, 0.7),
      }
    case "gas":
      return {
        fill: mixHex(base, "#d6fff4", 0.16),
        glow: base,
        glaze: mixHex("#24444c", base, 0.7),
      }
    case "liquid":
      return {
        fill: base,
        glow: mixHex(base, "#0c1a2c", 0.3),
        glaze: mixHex("#24444c", base, 0.7),
      }
    case "unknown":
    default:
      return {
        fill: mixHex(base, "#d8c8a8", 0.3),
        glow: mixHex(base, "#3a2a1a", 0.45),
        glaze: mixHex("#24444c", base, 0.7),
      }
  }
}

/** Local placement of the physical logo label on each container model. */
export interface ContainerLabelPlacement {
  /** Decal centre in container-model space (base at y = 0, scale 1). */
  readonly position: readonly [number, number, number]
  /** Square decal edge (model units). */
  readonly size: number
  /** Backing plaque centre/size, or `null` when the model has its own. */
  readonly plaque: {
    readonly position: readonly [number, number, number]
    readonly width: number
    readonly height: number
    readonly depth: number
  } | null
}

/** Physical logo label placement per container kind (model scale 1). */
export function containerLabelPlacement(
  kind: ContainerType
): ContainerLabelPlacement {
  switch (kind) {
    case "solid":
      return {
        position: [0, 0.108, 0.205],
        size: 0.082,
        plaque: { position: [0, 0.108, 0.197], width: 0.108, height: 0.108, depth: 0.014 },
      }
    case "liquid":
      return {
        position: [0, 0.112, 0.1405],
        size: 0.078,
        plaque: { position: [0, 0.112, 0.129], width: 0.1, height: 0.1, depth: 0.016 },
      }
    case "gas":
    case "unknown":
    default:
      // The apothecary jar ships its own hanging brass plaque (front inset at
      // z ≈ 0.121); the decal sits right on it.
      return { position: [0, 0.132, 0.1245], size: 0.058, plaque: null }
  }
}

// ── Discovery board note layout (mirrors props/DiscoveryBoard) ───────────────

/** Note card size in board-local world units. */
export const REAL_NOTE_SIZE = { width: 0.336, height: 0.42, thickness: 0.012 } as const
/** Logo decal placement inside a note card (card-local). */
export const REAL_NOTE_LOGO = { y: 0.066, size: 0.2, zOffset: 0.0075 } as const
/** Brass pin placement inside a note card (card-local). */
export const REAL_NOTE_PIN = { y: 0.172, zOffset: 0.012 } as const
/** Maximum pinned notes. */
export const REAL_NOTE_MAX = 7
/** Blank decorative notes shown while the board is empty. */
export const REAL_NOTE_EMPTY_COUNT = 3
/** Column pitch and two-row centre offset of pinned notes. */
export const REAL_NOTE_INSET = { x: 0.46, y: 0.3 } as const
/** Single-row centre height (slightly above the board centre). */
export const REAL_NOTE_SINGLE_ROW_Y = 0.06
/** Deterministic small tilts in radians (≤ 3°), cycled by note index. */
export const REAL_NOTE_TILTS = [
  0.05, -0.04, 0.035, -0.05, -0.03, 0.045, -0.02,
] as const

/** One pinned note position in board-local coordinates. */
export interface RealNotePlacement {
  readonly index: number
  readonly x: number
  readonly y: number
  /** Roll around the board normal (radians). */
  readonly rotation: number
  /** Small forward pitch so cards do not look pasted flat. */
  readonly pitch: number
}

const round4 = (value: number): number => Math.round(value * 1e4) / 1e4

/**
 * Pure note layout: clamps `count` to `0..min(max, 7)`; 1–4 notes sit in one
 * centred row, 5–7 notes fill two centred rows (`ceil(n/2)` on top, rest
 * below). Same grid as the legacy board so the DOM count overlay lines up.
 */
export function realBoardNoteLayout(
  count: number,
  max: number = REAL_NOTE_MAX
): RealNotePlacement[] {
  const cap = Math.min(
    REAL_NOTE_MAX,
    Number.isFinite(max) ? Math.max(0, Math.floor(max)) : REAL_NOTE_MAX
  )
  const total = Number.isFinite(count)
    ? Math.min(cap, Math.max(0, Math.floor(count)))
    : 0
  if (total === 0) return []
  const topCount = total <= 4 ? total : Math.ceil(total / 2)
  const rows = total <= 4 ? [total] : [topCount, total - topCount]
  const placements: RealNotePlacement[] = []
  let index = 0
  for (let row = 0; row < rows.length; row++) {
    const columns = rows[row]
    const y =
      rows.length === 1
        ? REAL_NOTE_SINGLE_ROW_Y
        : row === 0
          ? REAL_NOTE_INSET.y
          : -REAL_NOTE_INSET.y
    for (let col = 0; col < columns; col++) {
      placements.push({
        index,
        x: round4((col - (columns - 1) / 2) * REAL_NOTE_INSET.x),
        y,
        rotation: REAL_NOTE_TILTS[index % REAL_NOTE_TILTS.length],
        pitch: round4(-0.05 + (hash01(index * 17 + 5) - 0.5) * 0.08),
      })
      index += 1
    }
  }
  return placements
}

// ── Mixer visual state (mirrors props/MixerStation) ──────────────────────────

/** Fallback purchase prices when no server payload exists for a slot. */
export const DEFAULT_MIXER_PRICES: Readonly<Record<MixerSlot, number | null>> = {
  1: null,
  2: 800,
  3: 1600,
  4: 3200,
}

export type RealMixerState = "locked" | "idle" | "mixing" | "finishing" | "ready"

/** Resolved, render-ready description of one mixer slot. */
export interface RealMixerVisual {
  readonly slot: MixerSlot
  readonly state: RealMixerState
  readonly owned: boolean
  readonly locked: boolean
  /** Resolved tier art tokens (`woody` for locked/unknown). */
  readonly look: TierLook
  readonly tier: number
  readonly activeMix: ActiveMix | null
  /** Ready but unnamed / unresolved → mystery orb. */
  readonly readyUnnamed: boolean
  /** Price for locked, purchasable slots. */
  readonly price: number | null
}

function validPrice(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0
    ? value
    : null
}

function hasNamedResult(result: {
  readonly materialId?: number | null
  readonly materialName?: string | null
} | null | undefined): boolean {
  if (!result) return false
  const hasId =
    typeof result.materialId === "number" &&
    Number.isFinite(result.materialId) &&
    result.materialId > 0
  const hasName =
    typeof result.materialName === "string" &&
    result.materialName.trim() !== ""
  return hasId && hasName
}

/**
 * Maps server mixer state to the visual state of a slot (identical rules to
 * the legacy `mixerVisualState`): absent payload → starter layout (slot 1
 * owned Woody idle, 2–4 locked with fallback prices).
 */
export function realMixerVisual(
  mixer: MixerState | null | undefined,
  slot: MixerSlot = 1,
  options: {
    readonly finishing?: boolean
    readonly result?: {
      readonly materialId?: number | null
      readonly materialName?: string | null
      readonly type?: MaterialType | string | null
    } | null
  } = {}
): RealMixerVisual {
  const owned = mixer ? mixer.owned : slot === 1
  if (!owned) {
    return {
      slot,
      state: "locked",
      owned: false,
      locked: true,
      look: DEFAULT_TIER_LOOK,
      tier: DEFAULT_TIER_LOOK.tier,
      activeMix: null,
      readyUnnamed: false,
      price: validPrice(mixer?.purchase_cost) ?? DEFAULT_MIXER_PRICES[slot] ?? null,
    }
  }
  const look = mixer
    ? resolveTierLook(mixer.tier, mixer.tier_key)
    : DEFAULT_TIER_LOOK
  const activeMix = mixer?.active_mix ?? null
  const state: RealMixerState = !activeMix
    ? "idle"
    : activeMix.status === "ready"
      ? "ready"
      : options.finishing
        ? "finishing"
        : "mixing"
  const readyUnnamed = state === "ready" && !hasNamedResult(options.result)
  return {
    slot,
    state,
    owned: true,
    locked: false,
    look,
    tier: look.tier,
    activeMix,
    readyUnnamed,
    price: null,
  }
}

// ── Mixer cauldron geometry (v2 GLB) ─────────────────────────────────────────

/** Pedestal top face height (pedestal.glb, metres). */
export const REAL_PEDESTAL_TOP_Y = 0.62
/** Cauldron brew surface height above the station floor (0.62 + 0.95). */
export const REAL_BREW_SURFACE_Y = REAL_PEDESTAL_TOP_Y + 0.95
/** Bubble rise height above the brew surface. */
export const REAL_BUBBLE_RISE = 0.42
/** Bubble spawn radius on the brew disc (brew radius 0.42). */
export const REAL_BUBBLE_SPREAD = 0.27
/** Number of instanced bubbles per mixing cauldron. */
export const REAL_BUBBLE_COUNT = 9
/** Result float anchor height (matches `mixerResultAnchor` = [x, 2.2, z]). */
export const REAL_RESULT_ANCHOR_Y = MIXER_STATIONS[1].resultAnchor[1]
/** Mystery orb radius at the result anchor. */
export const REAL_MYSTERY_ORB_RADIUS = 0.24

/** Tier silhouette / glow recipe on top of the cauldron GLB. */
export interface TierAccentSpec {
  /** Number of gem studs around the shoulder band. */
  readonly gems: number
  readonly gemColor: string
  /** Thin emissive rim ring for upper tiers. */
  readonly rimRing: boolean
  /** Static ring colour (first rainbow swatch for the cycling tier). */
  readonly ringColor: string
  /** True when the rim/ring cycles through `ringCycle`. */
  readonly animatedRing: boolean
}

/** Resolves the tier accent geometry recipe for a tier look. */
export function tierAccentSpec(look: TierLook): TierAccentSpec {
  const gems = look.tier === 0 ? 0 : Math.min(12, 4 + look.tier)
  const hex = (value: string) => value.toLowerCase()
  return {
    gems,
    gemColor: hex(look.body[2] ?? look.tint),
    rimRing: look.tier >= 4,
    ringColor: hex(
      look.ring ?? look.ringCycle?.[0] ?? look.body[0] ?? "#f2b33d"
    ),
    animatedRing: look.rimAnimated && (look.ringCycle?.length ?? 0) > 0,
  }
}

/**
 * Mixes the canonical cast-iron colour of the cauldron body with a tier's
 * tint / body colours. Returns sRGB hex + metalness / roughness for the body.
 */
export function cauldronBodyLook(look: TierLook): {
  readonly color: string
  readonly metalness: number
  readonly roughness: number
} {
  // Dark-fantasy tier bodies: blackened iron, tarnished bronze, aged gold,
  // moonlit crystal steel and arcane violet — all deeper than the raw GLB.
  switch (look.key) {
    case "woody":
      return { color: "#44322b", metalness: 0.38, roughness: 0.68 }
    case "rocky":
      return { color: "#464857", metalness: 0.24, roughness: 0.8 }
    case "iron":
      return { color: "#20202a", metalness: 0.86, roughness: 0.42 }
    case "bronze":
      return { color: "#7a5228", metalness: 0.9, roughness: 0.34 }
    case "silver":
      return { color: "#8e97ac", metalness: 0.95, roughness: 0.24 }
    case "golden":
      return { color: "#b8862f", metalness: 0.96, roughness: 0.22 }
    case "diamond":
      return { color: "#6fa9c4", metalness: 0.82, roughness: 0.16 }
    case "rainbow_magician":
    default:
      return { color: "#5c3d92", metalness: 0.72, roughness: 0.28 }
  }
}

/** Brew surface material recipe for a mixer state + tier look. */
export interface BrewLook {
  readonly color: string
  readonly emissive: string
  readonly emissiveIntensity: number
  /** Point-light colour for the cauldron glow. */
  readonly lightColor: string
  readonly lightIntensity: number
  /** True while bubbles rise. */
  readonly bubbling: boolean
}

/** Resolves brew colour / glow / light for a visual state. */
export function brewLook(state: RealMixerState, look: TierLook): BrewLook {
  switch (state) {
    case "mixing":
      return {
        color: look.liquid,
        emissive: look.glow,
        emissiveIntensity: 2.0,
        lightColor: look.glow,
        lightIntensity: 7.5,
        bubbling: true,
      }
    case "finishing":
      return {
        color: mixHex(look.liquid, "#ffffff", 0.12),
        emissive: look.glow,
        emissiveIntensity: 1.0,
        lightColor: look.glow,
        lightIntensity: 2.4,
        bubbling: false,
      }
    case "ready":
      return {
        color: look.liquid,
        emissive: look.glow,
        emissiveIntensity: 1.7,
        lightColor: look.glow,
        lightIntensity: 6.5,
        bubbling: false,
      }
    case "idle":
    case "locked":
    default:
      return {
        color: mixHex(look.liquid, "#0d0a14", 0.32),
        emissive: look.glow,
        emissiveIntensity: 0.55,
        lightColor: look.glow,
        lightIntensity: 1.3,
        bubbling: false,
      }
  }
}

/**
 * Vertical offset of a floating ready-result container's base-centre origin
 * relative to `mixerResultAnchor(slot)` (the anchor is the vessel centre).
 */
export function resultBaseOffset(size: number): number {
  const s = Number.isFinite(size) && size > 0 ? size : 0.5
  return -s / 2
}

// ── Market stall cues (mirrors props/MarketStall `stallCueState`) ────────────

/** Stall cues derived from the market export. */
export interface RealStallCues {
  readonly spacesTotal: number
  readonly expanded: boolean
  readonly listingCount: number
}

/** Maps a market payload to stall dressing cues (expanded → extra crates). */
export function realStallCues(
  market:
    | {
        readonly market_slots_total?: number | null
        readonly market_list?: readonly unknown[] | null
      }
    | null
    | undefined
): RealStallCues {
  const spacesTotal =
    market &&
    typeof market.market_slots_total === "number" &&
    Number.isFinite(market.market_slots_total) &&
    market.market_slots_total > 0
      ? market.market_slots_total
      : 10
  const listings = Array.isArray(market?.market_list)
    ? market.market_list.length
    : 0
  return {
    spacesTotal,
    expanded: spacesTotal > 10,
    listingCount: Math.min(2, listings),
  }
}

// ── Chest (v2 GLB) ───────────────────────────────────────────────────────────

/**
 * Lid opening angle for `chest.glb`: negative local-X rotation lifts the
 * front lip up and back over the back-edge hinge (README: −1.75 nominal,
 * −1.85 max).
 */
export const REAL_CHEST_LID_OPEN_ANGLE = -1.82
/** Lid damping rate (1/s) — ≈ 95 % closed in 0.19 s. */
export const REAL_CHEST_LID_LAMBDA = 14
/**
 * Chest cavity cloth floor height (chest.glb interior lining top, y ≈ 0.083).
 * `CoinChestIsland` rests settled coins `COIN_TRAY_DROP` below its mount.
 */
export const REAL_CHEST_CAVITY_FLOOR_Y = 0.083
/** `COIN_BODY_RADIUS − COIN_CYLINDER.height / 2` from CoinChestIsland (0.086). */
export const REAL_COIN_TRAY_DROP = 0.086
/**
 * Uniform scale applied to the coin island (tray + coins) inside chest.glb.
 * The FE-3e tray footprint is 1.5 × 1.2 while the real chest cavity is only
 * 1.15 × 0.65, so an unscaled tray lets coins slide through the chest walls.
 * At 0.58 the tray (0.87 × 0.70) stays inside the cavity and the 0.2 m coins
 * render at 0.116 m — still clearly embossed brass coins.
 */
export const REAL_COIN_SCALE = 0.58
/** Rendered height of the coin-tray floor (inside the cavity, above lining). */
export const REAL_COIN_FLOOR_RENDER_Y = 0.23
/**
 * Physical mount height of the coin island inside `chest.glb`: the tray floor
 * (`COIN_TRAY_FLOOR_Y` = −0.086 in tray space) lands at 0.23, so settled
 * coins stack from 0.23 up to ~0.43 — visible above the 0.50 rim line from
 * the chest camera while staying hidden behind the chest walls.
 */
export const REAL_CHEST_MOUTH_Y = Number(
  (REAL_COIN_FLOOR_RENDER_Y + REAL_COIN_TRAY_DROP * REAL_COIN_SCALE).toFixed(3)
)
/**
 * Logical mouth offset kept for the `CHEST_COIN_ORIGIN` contract. The coin
 * island is mounted inside a `chest-coin-origin` group at this height and
 * seated into the real cavity by `chestMouthAlignOffset()` + `REAL_COIN_SCALE`.
 */
export const CHEST_COIN_ORIGIN_Y = 0.72

/** Offset that seats the coin island inside the real chest cavity. */
export function chestMouthAlignOffset(): number {
  return Number((REAL_CHEST_MOUTH_Y - CHEST_COIN_ORIGIN_Y).toFixed(3))
}

/** World position of the chest's physical coin mouth. */
export function realChestMouthWorld(): Vec3 {
  return [CHEST.ground[0], CHEST.ground[1] + REAL_CHEST_MOUTH_Y, CHEST.ground[2]]
}

/** Open-chest warm light intensity (`coins === 0` → dim empty interior). */
export function chestLightIntensity(
  open: boolean,
  coins: number | undefined
): number {
  if (!open) return 0
  return coins === 0 ? 1.2 : 5.2
}

// ── Robot wayfinding (v2 GLB) ────────────────────────────────────────────────

/**
 * Heading (rotation.y, radians) for a robot path sample: the GLB faces +Z, so
 * `atan2(dx, dz)` of the current leg's travel direction turns it along the
 * lane. The in-place pickup hold (`leg === "pickup"`) returns `null` so the
 * caller keeps the previous heading.
 */
export function robotHeadingForLeg(
  leg: RobotPathSample["leg"]
): number | null {
  const indexByLeg: Record<RobotPathSample["leg"], number> = {
    hatch: 0,
    pickup: 1,
    lift: 2,
    lane: 3,
    turn: 4,
  }
  if (leg === "pickup") return null
  const from = ROBOT_PATH[indexByLeg[leg]]
  const to = ROBOT_PATH[indexByLeg[leg] + 1]
  if (!from || !to) return null
  const dx = to.position[0] - from.position[0]
  const dz = to.position[2] - from.position[2]
  if (Math.abs(dx) < 1e-5 && Math.abs(dz) < 1e-5) return null
  return Math.atan2(dx, dz)
}

/** Shortest signed angular delta from `from` to `to` (radians, −π…π). */
export function shortestAngleDelta(from: number, to: number): number {
  let delta = (to - from) % (Math.PI * 2)
  if (delta > Math.PI) delta -= Math.PI * 2
  if (delta < -Math.PI) delta += Math.PI * 2
  return delta
}

/** Robot height reference (must stay ≤ 0.5 u vs the 1.2 u cauldron). */
export const REAL_ROBOT_HEIGHT = 0.4805
/** Crate scale while the robot carries it overhead (0.45 m × 0.62 ≈ 0.28 m). */
export const ROBOT_CRATE_SCALE = 0.6
/** Crate centre offset above the robot root while carried. */
export const ROBOT_CRATE_LIFT_Y = 0.62
/** Degrees around local Z that raise the arms to hold the crate. */
export const ROBOT_ARM_CARRY_Z = 2.35
